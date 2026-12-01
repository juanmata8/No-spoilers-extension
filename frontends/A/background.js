// Passes replies from the ChatGPT page to the No Spoilers server.
// The page itself cannot call 127.0.0.1 (CORS / local network rules), but the extension can.
// The server picks the model and holds the prompt; we send the popup's choice and key, if any.

const serverUrl = "http://127.0.0.1:3000/classify";
const defaultModel = "gemini/gemini-flash-lite-latest"; // keep in step with popup.js
const serverTimeout = 15000;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "ns-check-reply") return;
  checkReply(message.question, message.answer).then(sendResponse);
  return true; // sendResponse is called after the async work
});

async function readSettings() {
  try {
    return await chrome.storage.local.get(["selectedModel", "apiKeys"]);
  } catch (error) {
    // Settings are optional: the server falls back to its own model and key.
    return {};
  }
}

// Resolves with { verdict: { isQuestion, answersQuestion } } or { error, offline }.
async function checkReply(question, answer) {
  const { selectedModel, apiKeys } = await readSettings();
  const model = typeof selectedModel === "string" && selectedModel ? selectedModel : defaultModel;
  const apiKey = typeof apiKeys?.[model] === "string" && apiKeys[model].trim() ? apiKeys[model].trim() : undefined;

  let response;
  try {
    response = await fetch(serverUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, answer, model, apiKey }),
      signal: AbortSignal.timeout(serverTimeout)
    });
  } catch (error) {
    return {
      error: error.name === "TimeoutError" ? "The server took too long to answer." : "Could not reach the server. Is it running?",
      offline: true
    };
  }

  let data = {};
  try {
    data = await response.json();
  } catch (error) {
    // Leave data empty; the status code still tells us what happened.
  }

  if (!response.ok) {
    return { error: data.error || `Server error (${response.status}).`, offline: false };
  }
  return {
    verdict: {
      isQuestion: data.isQuestion === true,
      answersQuestion: data.answersQuestion === true
    }
  };
}
