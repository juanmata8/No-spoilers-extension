// The page can't call 127.0.0.1 directly, so requests go through here.

const serverUrl = "http://127.0.0.1:3000/classify";
const defaultModel = "gemini/gemini-flash-lite-latest"; // keep in step with popup.js
const serverTimeout = 15000;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "ns-check-reply") return;
  checkReply(message.question, message.answer).then(sendResponse);
  return true;
});

async function readSettings() {
  try {
    return await chrome.storage.local.get(["selectedModel", "apiKeys"]);
  } catch (error) {
    return {};
  }
}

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
  } catch (error) {}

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
