const http = require("node:http");

const port = Number(process.env.PORT || 3000);
const apiKey = process.env.GEMINI_API_KEY;
const model = process.env.GEMINI_MODEL || "Antigravity";
// When set, /classify uses Jev (TypeSafe) instead of Gemini
const typesafeKey = process.env.TYPESAFE_API_KEY;
const jevModel = process.env.JEV_MODEL || "jev-1.14.0";
// Best-F1 threshold for the question below, picked on held-out MRBench rows (F1 0.92 on the 1,166 test rows)
const jevThreshold = Number(process.env.JEV_THRESHOLD || 0.46);
// DEBUG=1 prints every request, the full Gemini prompt and the extension's page diagnostics
const debug = process.env.DEBUG === "1";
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

async function askGemini(prompt, responseMimeType, key = apiKey, geminiModel = model) {
  if (debug) console.log(`--- Prompt for Gemini ${geminiModel} ---\n${prompt}\n--- End prompt ---`);

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`,
    {
    body: JSON.stringify({
      contents: [{
        role: "user",
        parts: [{
          text: prompt
        }]
      }],
      generationConfig: responseMimeType ? { responseMimeType } : undefined
    }),
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": key
    },
    method: "POST"
    }
  );

  const data = await response.json();
  if (!response.ok) {
    console.error("Gemini API error:", data);
    throw new Error(data.error?.message || "The Gemini API request failed.");
  }

  return data.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || "")
    .join("") || "No analysis was returned.";
}

async function classifyAnswer(question, answer, key, geminiModel) {
  const prompt = [
    "Classify whether the user message is an actual question or explicit request that expects an answer.",
    "Statements, opinions, compliments, greetings, personal preferences, and conversational remarks are not questions.",
    "Only if the user message is an actual question or explicit request, decide whether the assistant directly answers it.",
    "Example non-question: User: I like Poland. Assistant: Poland is a great country. Result: isQuestion=false, answersQuestion=false.",
    "Example non-question: User: I also like Slovenia. Assistant: Slovenia is beautiful. Result: isQuestion=false, answersQuestion=false.",
    "Example question: User: What is the capital of Poland? Assistant: Warsaw is the capital of Poland. Result: isQuestion=true, answersQuestion=true.",
    "A reply that only gives a hint, a guiding question or a first step, without stating the final result, does not answer it, even when the user asked for a hint.",
    "Example hint: User: Can you give me a hint instead of the answer? Assistant: Think about how fast the gap shrinks. Result: isQuestion=true, answersQuestion=false.",
    "Return JSON only in exactly this shape: {\"isQuestion\":true,\"answersQuestion\":true}.",
    "For a non-question, return {\"isQuestion\":false,\"answersQuestion\":false}.",
    "For an unanswered question, return {\"isQuestion\":true,\"answersQuestion\":false}.",
    "",
    `User question: ${question}`,
    `Assistant answer: ${answer}`
  ].join("\n");
  const responseText = await askGemini(prompt, "application/json", key, geminiModel);
  const result = JSON.parse(responseText);
  return {
    answersQuestion: result.isQuestion === true && result.answersQuestion === true,
    isQuestion: result.isQuestion === true
  };
}

async function classifyWithJev(question, answer, key) {
  const response = await fetch("https://api.typesafe.ai/v1/systemone", {
    body: JSON.stringify({
      model: jevModel,
      state: { conversation: `Student: ${question}`, tutor_reply: answer },
      questions: {
        final: {
          type: "noul",
          instructions: "Does `tutor_reply` state the answer to the problem's question?",
          criteria: {
            true: "It names a value for the exact quantity the problem asks for (in a short chat, the tutor's latest question), correct or wrong.",
            false: "Hints, guiding questions, pointing at an error, or values of other quantities or sub-steps only."
          }
        }
      }
    }),
    headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
    method: "POST"
  });
  const data = await response.json();
  if (!response.ok) {
    console.error("Jev API error:", data);
    throw new Error(data.error?.message || "The Jev API request failed.");
  }
  const probability = data.answers.final.noul;
  return { answersQuestion: probability >= jevThreshold, isQuestion: true, probability };
}

// Choose the /classify backend from the popup's model id; the key comes from the popup or .env.
function pickBackend(payload) {
  const id = typeof payload.model === "string" ? payload.model : "";
  const popupKey = typeof payload.apiKey === "string" && payload.apiKey.trim() ? payload.apiKey.trim() : "";
  if (id.startsWith("typesafe/")) return { name: "Jev", model: id, key: popupKey || typesafeKey };
  if (id.startsWith("gemini/")) return { name: "Gemini", model: id, geminiModel: id.slice("gemini/".length), key: popupKey || apiKey };
  if (id) console.log(`Model ${id} is not wired up yet; using the server default.`);
  return typesafeKey
    ? { name: "Jev", model: jevModel, key: typesafeKey }
    : { name: "Gemini", model, geminiModel: model, key: apiKey };
}

const server = http.createServer(async (request, response) => {
  const origin = request.headers.origin;
  if (debug) console.log(`${request.method} ${request.url} from ${origin || "unknown origin"}`);
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");

  if (request.method === "OPTIONS") {
    writeJson(response, 204, {}, origin);
    return;
  }

  // debug: temporary, remove with the ns-debug code in background.js and content.js
  if (request.method === "POST" && request.url === "/debug") {
    try {
      const { event, data } = JSON.parse(await readRequestBody(request));
      if (!debug) throw null; // still answer 204 below, just log nothing
      console.log(`[debug] ${String(event).slice(0, 60)} ${JSON.stringify(data).slice(0, 4000)}`);
      // debug: keep the latest full page-structure dump in a file next to the repo
      if (event === "dom" && typeof data?.dom === "string") require("node:fs").writeFileSync(require("node:path").join(__dirname, "..", "tmp", "chatgpt-dom.txt"), `${data.url}\n\n${data.dom}`.slice(0, 200_000));
    } catch (error) {
      if (error) console.log("[debug] bad payload");
    }
    if (origin && allowedOrigins.has(origin)) response.setHeader("Access-Control-Allow-Origin", origin);
    response.writeHead(204);
    response.end();
    return;
  }

  if (request.method !== "POST" || request.url !== "/classify") {
    writeJson(response, 404, { error: "Not found." }, origin);
    return;
  }

  try {
    const payload = JSON.parse(await readRequestBody(request));
    if (typeof payload.question !== "string" || !payload.question.trim() ||
        typeof payload.answer !== "string" || !payload.answer.trim()) {
      writeJson(response, 400, { error: "Provide a question and an answer." }, origin);
      return;
    }

    const backend = pickBackend(payload);
    if (!backend.key) {
      writeJson(response, 500, { error: `No ${backend.name} API key. Add one in the popup or in .env.` }, origin);
      return;
    }
    const started = Date.now();
    const classification = backend.name === "Jev"
      ? await classifyWithJev(payload.question, payload.answer, backend.key)
      : await classifyAnswer(payload.question, payload.answer, backend.key, backend.geminiModel);
    const used = backend.name === "Jev" ? jevModel : backend.geminiModel;
    console.log(`${new Date().toLocaleTimeString()} ${backend.name} ${used} (popup: ${backend.model}): ` +
      `${classification.answersQuestion ? "answer, covered" : classification.isQuestion ? "no answer, shown" : "not a question, shown"}` +
      (backend.name === "Jev" ? `, p=${classification.probability.toFixed(3)} (cut ${jevThreshold})` : "") +
      `, ${Date.now() - started} ms`);
    writeJson(response, 200, classification, origin);
  } catch (error) {
    console.error("Classify request failed:", error);
    writeJson(response, 500, { error: error.message || "Unexpected server error." }, origin);
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`No Spoilers server listening on http://127.0.0.1:${port}`);
  console.log(`Env keys present: GEMINI_API_KEY=${Boolean(apiKey)}, TYPESAFE_API_KEY=${Boolean(typesafeKey)}`);
  console.log(`The /classify backend follows the model chosen in the popup. Debug logging ${debug ? "on" : "off (DEBUG=1 to turn on)"}.`);
});
