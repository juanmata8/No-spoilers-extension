# No Spoilers: a ChatGPT extension

No Spoilers holds back ChatGPT replies that give away the answer, so you can try the problem yourself first.

## Run the backend

Node.js 20.6 or newer is required. The classifier lives in the sibling repo `advanced-project-in-digital-media-02830` and is started for you with `uv`.

Add an API key either to `.env` or in the extension's popup.

In the hand-in zips the classifier folder is `no-spoilers-detector`, so set `CLASSIFIER_REPO=../no-spoilers-detector` in `.env` (copy `.env.example` first).

```sh
npm start
```

The server listens on `http://127.0.0.1:3000` and forwards each check to the classifier bridge on `http://127.0.0.1:8010`.

## Load the extension

1. Open `chrome://extensions` or `edge://extensions`.
2. Turn on Developer mode.
3. Choose **Load unpacked** and select the `extension` folder.
4. Open ChatGPT (logged in) in a new tab.
5. Ask a question and wait for the response to finish.

The extension sends each finished question and reply to the local server. The selected model decides whether the reply gives away the answer. If it does, the reply is held back behind a card with **Hint instead**, **Try first** and **Show**.

After changing the extension's files, reload it in `chrome://extensions` and open a new ChatGPT tab.

## Earlier variants

`frontends/A` and `frontends/B` are the two versions we A/B tested. The final extension in `extension/` grew out of B. They are kept for reference and are not loaded by default. To try one, stop the final extension, then **Load unpacked** on `frontends/A` or `frontends/B`. Both use the same server.
