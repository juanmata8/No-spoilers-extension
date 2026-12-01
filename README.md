# ChatGPT conversation analysis: A/B Testing

## Run the backend

Node.js 18 or newer is required.

Make sure to add an API key in either the .env var's or in the extension itself.

To start the server, run either:

```powershell
npm startA
```
or: 

```powershell
npm startB
```

The backend listens on `http://127.0.0.1:8010` and keeps the API key on the server.

## Load the extension

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable Developer mode.
3. Choose **Load unpacked** and select this folder.
4. Refresh the ChatGPT tab.
5. Ask a question in ChatGPT and wait for the response to finish.

The extension automatically sends each completed user question and following assistant answer to the backend at advanced-project-in-digital-media-02830. The selected model decides whether the answer addresses the question. When it does, the answer is covered until **Show** is pressed.
