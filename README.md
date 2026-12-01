# No Spoilers: browser extension

A Chrome or Edge extension for ChatGPT. When ChatGPT's reply gives away the answer to
the student's question, the extension covers it with a card. The student can ask for
a hint, try first, or show the reply anyway.

It has two parts: the extension, and a small local server that asks the model whether
a reply is a spoiler. The server keeps the API key out of the browser.

## 1. Start the server

You need Node.js 20.6 or newer.

```sh
cp .env.example .env
npm start
```

Put a `GEMINI_API_KEY` (for Gemini) or a `TYPESAFE_API_KEY` (for Jev) in `.env`.
You can also paste the key in the extension popup instead. The server runs on
`http://127.0.0.1:3000`.

## 2. Load the extension

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on Developer mode.
3. Click **Load unpacked** and pick this folder.
4. Open or refresh a ChatGPT tab.

Click the extension icon to pick the model.

## How to use it

Ask ChatGPT a maths question. When the reply reveals the answer, you see a card with
**Hint instead**, **Try first** and **Show**. After **Show** you can hide the reply
again or mark it **Not a spoiler**. If the server is not running, the reply stays
visible with a "Not checked" note.

After you change the code, press reload on the extension's card in
`chrome://extensions` and refresh the ChatGPT tab.

## Files

| File | What it does |
|---|---|
| `manifest.json` | extension settings |
| `content.js`, `content.css` | runs on the ChatGPT page, covers spoiler replies |
| `background.js` | sends replies from the page to the local server |
| `popup.html`, `popup.js` | the popup where you pick the model and paste a key |
| `server.js` | the local server that does the check |
