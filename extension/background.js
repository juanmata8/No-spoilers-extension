// chatgpt.com is not allowed to call 127.0.0.1 itself (CORS, Local Network Access), but the extension is.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "ns-classify") return;
  fetch("http://127.0.0.1:3000/classify", {
    body: JSON.stringify(message.payload),
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal: AbortSignal.timeout(15000)
  })
    .then((response) => response.json().then((data) => sendResponse({ ok: response.ok, status: response.status, data })))
    .catch((error) => sendResponse({ error: String(error) }));
  return true;
});
