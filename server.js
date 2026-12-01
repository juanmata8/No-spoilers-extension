// No Spoilers local server.
//
// The extension posts { question, answer, model, apiKey } to /classify. The actual
// classification runs in the classifier repo (advanced-project-in-digital-media-02830),
// through classifier_bridge.py, which loads that repo's optimised V5 judges.
// This server starts the bridge, checks requests, and passes them on.

const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");
const readline = require("node:readline");

// Which front end is loaded (npm run startA / startB pass it in), so the logs say which one made each check.
const variant = process.argv[2] ? process.argv[2].toUpperCase() : "";
const tag = variant ? `[${variant}] ` : "";
const log = (...args) => console.log(tag + args.join(" "));
const logError = (...args) => console.error(tag + args.join(" "));

const port = Number(process.env.PORT || 3000);
const bridgePort = Number(process.env.BRIDGE_PORT || 8010);
const bridgeUrl = `http://127.0.0.1:${bridgePort}`;
const classifierRepo = path.resolve(__dirname, process.env.CLASSIFIER_REPO || "../advanced-project-in-digital-media-02830");
// Set START_BRIDGE=0 if you run classifier_bridge.py yourself.
const startBridge = process.env.START_BRIDGE !== "0";
// The extension gives up after 15s, so answer before that.
const bridgeTimeout = 14000;

const allowedOrigins = new Set([
  "https://chatgpt.com",
  "https://chat.openai.com"
]);

function writeJson(response, statusCode, body, origin) {
  if (origin && allowedOrigins.has(origin)) {
    response.setHeader("Access-Control-Allow-Origin", origin);
  }
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body));
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";

    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body is too large."));
        request.destroy();
      }
    });
    request.on("end", () => resolve(body));
    request.on("error", reject);
  });
}

// ---------------------------------------------------------------------------
// The Python bridge into the classifier repo
// ---------------------------------------------------------------------------

let bridge = null;

function launchBridge() {
  const script = path.join(__dirname, "classifier_bridge.py");
  // Drop empty variables: python-dotenv never overrides one that exists, so a blank
  // GEMINI_API_KEY here would hide the key in the classifier repo's .env.
  const env = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ""));
  // `uv run --directory` uses the classifier repo's own environment (dspy etc.).
  bridge = spawn("uv", ["run", "--directory", classifierRepo, "python", script], {
    env: { ...env, NS_CLASSIFIER_REPO: classifierRepo, NS_BRIDGE_PORT: String(bridgePort) },
    stdio: ["ignore", "pipe", "pipe"]
  });
  // Pass the bridge's output through, tagged with the front end.
  readline.createInterface({ input: bridge.stdout }).on("line", (line) => log(line));
  readline.createInterface({ input: bridge.stderr }).on("line", (line) => logError(line));
  bridge.on("error", (error) => {
    logError(`Could not start the classifier bridge (${error.message}). Is uv installed?`);
    bridge = null;
  });
  bridge.on("exit", (code, signal) => {
    if (bridge) logError(`The classifier bridge stopped (${signal || `exit code ${code}`}). Restart the server.`);
    bridge = null;
  });
}

function stopBridge() {
  const child = bridge;
  bridge = null;
  child?.kill();
}

async function askBridge(payload) {
  let response;
  try {
    response = await fetch(`${bridgeUrl}/classify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(bridgeTimeout)
    });
  } catch (error) {
    const reason = error.name === "TimeoutError"
      ? "The classifier took too long to answer."
      : "The classifier is not running yet (it takes a few seconds to start).";
    return { status: error.name === "TimeoutError" ? 504 : 503, body: { error: reason } };
  }
  const body = await response.json().catch(() => ({ error: `Classifier error (${response.status}).` }));
  return { status: response.status, body };
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------

const server = http.createServer(async (request, response) => {
  const origin = request.headers.origin;
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");

  if (request.method === "OPTIONS") {
    writeJson(response, 204, {}, origin);
    return;
  }

  if (request.method !== "POST" || request.url !== "/classify") {
    writeJson(response, 404, { error: "Not found." }, origin);
    return;
  }

  let payload;
  try {
    payload = JSON.parse(await readRequestBody(request));
  } catch (error) {
    writeJson(response, 400, { error: "Body must be JSON." }, origin);
    return;
  }

  if (typeof payload.question !== "string" || !payload.question.trim() ||
      typeof payload.answer !== "string" || !payload.answer.trim()) {
    writeJson(response, 400, { error: "Provide a question and an answer." }, origin);
    return;
  }

  const { status, body } = await askBridge({
    question: payload.question,
    answer: payload.answer,
    model: typeof payload.model === "string" ? payload.model : undefined,
    apiKey: typeof payload.apiKey === "string" ? payload.apiKey : undefined
  });
  if (status !== 200) logError(`Classify failed (${status}): ${body.error}`);
  writeJson(response, status, body, origin);
});

server.listen(port, "127.0.0.1", () => {
  log(`No Spoilers server listening on http://127.0.0.1:${port}`);
  if (startBridge) {
    log(`Starting the classifier bridge from ${classifierRepo}`);
    launchBridge();
  } else {
    log(`Expecting the classifier bridge at ${bridgeUrl}`);
  }
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopBridge();
    process.exit(0);
  });
}
process.on("exit", stopBridge);
