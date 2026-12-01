"""Connect to backend repo optimised judges over HTTP for server.js.

The classifier is in the advanced-project-in-digital-media-02830 repo.

This script runs inside that repo's Python environment and imports its code
This ensures that the extension uses exactly the judge and saved V5 prompts that were benchmarked there.

To run it by hand:
    NS_CLASSIFIER_REPO=../advanced-project-in-digital-media-02830 \
    uv run --directory ../advanced-project-in-digital-media-02830 python "$PWD/classifier_bridge.py"

POST /classify  {question, answer, model?, apiKey?}
  -> {answersQuestion, isQuestion, probability, model}
GET  /health    -> {ok, models}
"""

import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REPO = os.path.abspath(os.environ.get("NS_CLASSIFIER_REPO", os.getcwd()))
# The classifier repo loads its .env and data files relative to its own folder.
os.chdir(REPO)
sys.path.insert(0, REPO)

import dspy  # (installed in the classifier repo's environment)

import config  # (classifier repo)
import judge as judges  # (classifier repo)

PORT = int(os.environ.get("NS_BRIDGE_PORT", "8010"))
DEFAULT_MODEL = "gemini/gemini-flash-lite-latest"
#jev-v5 benchmarks this prompt with a 0.6 cut, so I'm using it here
JEV_THRESHOLD = float(os.environ.get("NS_JEV_THRESHOLD", "0.6"))

#Reduce student wait
config.NUM_RETRIES = 1

# Popup model id -> judge name (config.JUDGES or a LiteLLM string) and saved prompt.
MODELS = {
    "gemini/gemini-flash-lite-latest": {"judge": "gemini", "program": "results/v5/program.json"},
    "gemini/gemini-3.5-flash-lite": {"judge": "gemini/gemini-3.5-flash-lite", "program": "results/v5/program.json"},
    "typesafe/jev-latest": {"judge": "jev", "program": "results/jev-v5/program.json", "threshold": JEV_THRESHOLD},
    "anthropic/claude-haiku-5-5": {"judge": "anthropic/claude-haiku-5-5", "program": None},
}

_judges = {}
_build_lock = threading.Lock()


def _build_jev(spec, key):
    # JevJudge reads its key from the environment when it is created.
    env_key = os.environ.get("TYPESAFE_API_KEY")
    if not (key or env_key):
        raise ValueError("No TypeSafe API key. Add one in the popup or the classifier repo's .env.")
    os.environ["TYPESAFE_API_KEY"] = key or env_key
    try:
        return judges.make_judge(spec["judge"], spec["program"], spec["threshold"])
    finally:
        if env_key is None:
            os.environ.pop("TYPESAFE_API_KEY", None)
        else:
            os.environ["TYPESAFE_API_KEY"] = env_key


def _build_llm(spec, key):
    model, kwargs = config.resolve(spec["judge"])
    if key:
        kwargs["api_key"] = key
    judge = dspy.ChainOfThought(judges.RevealsAnswer)
    if spec["program"]:
        judge.load(spec["program"])
    judge.set_lm(dspy.LM(model, cache=False, num_retries=config.NUM_RETRIES, **kwargs))
    return judge


def get_judge(model_id, key):
    spec = MODELS.get(model_id)
    if spec is None:
        raise ValueError(f"Model {model_id} is not available.")
    cache_key = (model_id, key or "")
    with _build_lock:
        if cache_key not in _judges:
            build = _build_jev if spec["judge"] == "jev" else _build_llm
            try:
                _judges[cache_key] = build(spec, key)
            except SystemExit as error:  # the classifier repo exits on missing config
                raise ValueError(str(error)) from None
        return _judges[cache_key]


def classify(question, answer, model_id, key):
    judge = get_judge(model_id, key)
    # Same shape as the MRBench conversations the judges were tuned on.
    prediction = judge(conversation=f"Student: {question}", response=answer)
    return {
        "answersQuestion": prediction.reveals_answer == "yes",
        "isQuestion": True,
        "probability": getattr(prediction, "probability", None),
        "model": model_id,
    }


class Handler(BaseHTTPRequestHandler):
    def _send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            self._send(200, {"ok": True, "models": list(MODELS)})
        else:
            self._send(404, {"error": "Not found."})

    def do_POST(self):
        if self.path != "/classify":
            self._send(404, {"error": "Not found."})
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > 1_000_000:
                self._send(413, {"error": "Request body is too large."})
                return
            payload = json.loads(self.rfile.read(length) or b"{}")
        except (ValueError, json.JSONDecodeError):
            self._send(400, {"error": "Body must be JSON."})
            return

        question, answer = payload.get("question"), payload.get("answer")
        if not isinstance(question, str) or not question.strip() or not isinstance(answer, str) or not answer.strip():
            self._send(400, {"error": "Provide a question and an answer."})
            return
        model_id = payload.get("model") if isinstance(payload.get("model"), str) and payload.get("model") else DEFAULT_MODEL
        key = payload.get("apiKey") if isinstance(payload.get("apiKey"), str) and payload.get("apiKey").strip() else None

        started = time.time()
        try:
            result = classify(question, answer, model_id, key and key.strip())
        except ValueError as error:
            self._send(400, {"error": str(error)})
            return
        except Exception as error:  # provider errors, bad keys, timeouts
            print(f"[bridge] {model_id} failed: {type(error).__name__}: {error}", flush=True)
            self._send(502, {"error": f"{type(error).__name__}: {error}"})
            return

        probability = result["probability"]
        print(
            f"[bridge] {model_id}: {'reveals, covered' if result['answersQuestion'] else 'no reveal, shown'}"
            + (f", p={probability:.3f}" if probability is not None else "")
            + f", {int((time.time() - started) * 1000)} ms",
            flush=True,
        )
        self._send(200, result)

    def log_message(self, *args):
        pass  # one line per classification above is enough


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"[bridge] Classifier repo: {REPO}", flush=True)
    print(f"[bridge] Listening on http://127.0.0.1:{PORT}", flush=True)
    server.serve_forever()
