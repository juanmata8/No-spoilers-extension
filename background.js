// The page (chatgpt.com) may not call 127.0.0.1 (CORS / Local Network Access), but the extension may.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // debug: forward content-script diagnostics to the server log
  if (message?.type === "ns-debug") {
    fetch("http://127.0.0.1:3000/debug", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event: message.event, data: message.data }) }).catch(() => {});
    return;
  }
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
