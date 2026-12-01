(function () {
  "use strict";

  // A held-back reply is hidden by CSS (content.css) and a card takes its place.
  // Values: checking | covered | shown | false | unchecked | ok
  const stateAttribute = "data-ns-state";
  // States that show something next to the reply (a card or a small mark)
  const statesWithUi = ["checking", "covered", "shown", "false", "unchecked"];
  const icons = {
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>'
  };

  // ChatGPT gives replies no id or role, so we find the hidden heading of each user turn
  // and treat everything after it as the reply.
  const userHead = 'h4[data-conversation-role="user"]';
  const userBubble = "[data-user-message-bubble]";
  // Fallback: the logged-out site (li[data-message-role]) and the older one ([data-message-author-role]).
  const legacyMessage = "[data-message-author-role], [data-message-role]";
  // The "Thinking" slot and older streaming marks
  const busySelector = '[data-response-starting], .result-streaming, [aria-busy="true"]';
  // Not verified on the live site, hence the 8s cap in scan()
  const stopSelector = '[data-testid="stop-button"], button[aria-label^="Stop"]';
  // Left out when reading a turn's text
  const noise = [
    "[data-ns-ui]", "[data-response-starting]", "h4[data-conversation-role]", ".sr-only", "button",
    '[role="status"]', '[data-markdown-copy="exclude"]'
  ].join(", ");

  function textOf(nodes, preferred) {
    return nodes.map((node) => {
      const copy = (node.querySelector(preferred) || node).cloneNode(true);
      if (copy.matches(noise)) return "";
      copy.querySelectorAll(noise).forEach((element) => element.remove());
      return copy.textContent.trim();
    }).filter(Boolean).join("\n");
  }

  function isUserTurn(node) {
    const user = `${userHead}, ${userBubble}`;
    return node.matches(user) || node.querySelector(user) !== null;
  }

  // Elements after a user turn, up to the next user turn: thinking slot, reply, action bar.
  function replyParts(turn) {
    const parts = [];
    for (let node = turn.nextElementSibling; node && !isUserTurn(node); node = node.nextElementSibling) {
      if (!node.hasAttribute("data-ns-ui")) parts.push(node);
    }
    return parts;
  }

  // -> [{ key, question, parts }], one per question that has something after it.
  function findPairs() {
    const pairs = [];
    const seen = {};
    document.querySelectorAll(userHead).forEach((head) => {
      // The turn is the heading's wrapper, or the first ancestor that has the reply as a sibling.
      let turn = head.parentElement;
      const atTop = (node) => !node.parentElement ||
        node.parentElement.matches("[data-thread-user-message-navigation-content], main, body");
      while (!atTop(turn) && !replyParts(turn).length) turn = turn.parentElement;
      const question = textOf([turn], userBubble);
      seen[question] = (seen[question] || 0) + 1;
      const parts = replyParts(turn);
      if (parts.length) pairs.push({ key: `${question}#${seen[question]}`, question, parts });
    });
    if (pairs.length || document.querySelector(userHead)) return pairs;

    const roleOf = (node) => node.getAttribute("data-message-author-role") || node.getAttribute("data-message-role");
    const turns = Array.from(document.querySelectorAll(legacyMessage));
    turns.forEach((message, index) => {
      if (roleOf(message) !== "assistant") return;
      const question = turns.slice(0, index).reverse().find((turn) => roleOf(turn) === "user");
      if (!question) return;
      pairs.push({
        key: message.getAttribute("data-message-id") || message.id || String(index),
        question: textOf([question], "[data-user-message-copy]"),
        parts: [message]
      });
    });
    return pairs;
  }

  const log = (...args) => console.log("[No Spoilers]", ...args);
  // What we know about each reply, kept here because React keeps replacing the DOM nodes.
  const verdicts = new Map();

  function el(tag, className, ...kids) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    kids.forEach((kid) => kid && element.append(kid));
    return element;
  }

  function icon(name) {
    const span = el("span", "ns-icon");
    const attributes = 'viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
    span.innerHTML = `<svg ${attributes}>${icons[name]}</svg>`;
    return span;
  }

  function button(label, iconName, kind, onClick) {
    const element = el("button", `ns-btn ns-${kind}`, icon(iconName), label);
    element.type = "button";
    element.addEventListener("click", onClick);
    return element;
  }

  const composerSelector = [
    "#prompt-textarea", '[contenteditable="true"][role="textbox"]',
    'form[data-chatgpt-composer] [contenteditable="true"]', "textarea"
  ].join(", ");

  // Types into the host's own composer and sends, so the hint request is a normal chat message.
  function sendToChat(text) {
    const box = document.querySelector(composerSelector);
    if (!box) return;
    box.focus();
    if (box.tagName === "TEXTAREA") {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, text);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      document.execCommand("insertText", false, text);
    }
    // Click send, or press Enter if we can't find the button.
    setTimeout(() => {
      const send = document.querySelector('[data-testid="send-button"], button[aria-label*="Send"]');
      if (send) {
        send.click();
      } else {
        const enter = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
        box.dispatchEvent(new KeyboardEvent("keydown", enter));
      }
    }, 150);
  }

  function mark(iconName, label, ...buttons) {
    return el("div", "ns-mark", icon(iconName), el("span", "ns-mark-label", label), ...buttons);
  }

  function buildUi(record) {
    const set = (changes) => {
      Object.assign(record, changes);
      scan();
    };
    if (record.state === "checking") return el("div", "ns-checking", icon("shield"), "Checking this reply…");
    if (record.state === "unchecked") return mark("shield", "Not checked: No Spoilers server is offline");
    if (record.state === "false") return mark("flag", "Marked not a spoiler");
    // "Not a spoiler" only appears once the reply is open: nobody can judge a reply they have not seen.
    if (record.state === "shown") {
      return mark("eye", "Shown",
        button("Hide again", "undo", "quiet", () => set({ state: "covered" })),
        button("Not a spoiler", "flag", "quiet", () => {
          log("Marked not a spoiler:", record.answer.slice(0, 120));
          set({ state: "false" });
        }));
    }
    if (record.state !== "covered") return null;
    const subtitle = record.note || (record.hinted
      ? "Your hint is on its way below."
      : "Held back so you can try it yourself first. Open it whenever you like.");
    const card = el("section", "ns-card",
      el("div", "ns-title", icon("shield"), "This reply gives the answer"),
      el("p", "ns-sub", subtitle),
      el("div", "ns-lines", el("span"), el("span")),
      el("div", "ns-actions",
        record.hinted ? null : button("Hint instead", "bulb", "primary", () => {
          sendToChat("Can you give me a hint instead of the answer? I want to work it out myself.");
          set({ hinted: true, note: "" });
        }),
        button("Try first", "pencil", record.hinted ? "primary" : "secondary", () => {
          set({ note: "Take your time. Type your answer in the box below." });
          document.querySelector(composerSelector)?.focus();
        }),
        button("Show", "eye", "quiet", () => set({ state: "shown", note: "" }))));
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", "No Spoilers: reply held back");
    return card;
  }

  // Stamps the state on every part (content.css hides checking/covered) and keeps one card before the first part.
  // The card is a sibling, not a child, so React re-rendering the reply cannot drop or clip it.
  // If it does go, the next scan puts it back.
  function render(parts, record) {
    const signature = [record.state, record.note || "", record.hinted ? "hinted" : ""].join("|");
    parts.forEach((part) => {
      if (part.getAttribute(stateAttribute) !== record.state) part.setAttribute(stateAttribute, record.state);
    });
    const before = parts[0].previousElementSibling;
    const current = before?.hasAttribute("data-ns-ui") ? before : null;
    if (current && current.getAttribute("data-ns-ui") === signature) return;
    if (!current && !statesWithUi.includes(record.state)) return;
    current?.remove();
    const ui = buildUi(record);
    if (ui) {
      ui.setAttribute("data-ns-ui", signature);
      parts[0].before(ui);
    }
    if (record.logged !== signature) log("rendered", record.state);
    record.logged = signature;
  }

  function classifyAnswer(question, answer, record, key) {
    log("checking reply, length", answer.length);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    // Storage failure must not break classification: send without model/key.
    new Promise((resolve) => {
      try {
        chrome.storage.local.get(["selectedModel", "apiKeys"], (stored) => {
          resolve(chrome.runtime.lastError ? {} : stored || {});
        });
      } catch (error) {
        resolve({});
      }
    })
      .then((stored) => {
        const isSet = (value) => typeof value === "string" && value !== "";
        // Default must match the popup default.
        const model = isSet(stored.selectedModel) ? stored.selectedModel : "gemini/gemini-flash-lite-latest";
        const apiKey = isSet(stored.apiKeys?.[model]) ? stored.apiKeys[model] : undefined;
        return new Promise((resolve, reject) => {
          const abort = () => reject(new DOMException("Timed out", "AbortError"));
          if (controller.signal.aborted) return abort();
          controller.signal.addEventListener("abort", abort, { once: true });
          const message = { type: "ns-classify", payload: { question, answer, model, apiKey } };
          const send = (retry) => chrome.runtime.sendMessage(message, (reply) => {
            const error = chrome.runtime.lastError;
            // the background worker may be asleep, so the first failure gets one retry
            if (error && retry) return setTimeout(() => send(false), 300);
            if (error || !reply || reply.error) reject(new Error(error?.message || reply?.error || "No reply"));
            else resolve(reply);
          });
          send(true);
        });
      })
      .then((reply) => {
        if (!reply.ok) throw new Error(reply.data?.error || `Classification request failed (${reply.status})`);
        return reply.data;
      })
      .then((data) => {
        clearTimeout(timeout);
        if (verdicts.get(key) !== record) return; // the reply changed while we were checking; the newer check decides
        log("got result: answersQuestion =", data.answersQuestion);
        record.verdict = data.answersQuestion ? "yes" : "no";
        record.state = data.answersQuestion ? "covered" : "ok";
        scan();
      })
      .catch((error) => {
        clearTimeout(timeout);
        if (verdicts.get(key) !== record) return;
        record.verdict = "unavailable";
        record.state = "unchecked";
        scan();
        console.warn("[No Spoilers] Classification failed, reply left visible:", error.name, error.message);
      });
  }

  // Every reply is hidden as soon as it appears ("checking"), so streamed tokens never show the answer.
  // It is classified once its text has been unchanged for 1.5s and nothing says it is still streaming
  // (after 8s unchanged we stop trusting those marks). If the text changes later, it is checked again.
  function scan() {
    const stale = new Set(document.querySelectorAll(`[${stateAttribute}]`));
    const stopping = !!document.querySelector(stopSelector);
    findPairs().forEach(({ key, question, parts }) => {
      const busy = parts.some((part) => part.matches(busySelector) || part.querySelector(busySelector));
      const raw = parts.map((part) => part.textContent.length).join();
      let record = verdicts.get(key);
      if (!record || record.raw !== raw) {
        const answer = textOf(parts, "[data-assistant-markdown], .markdown");
        if (!record || record.answer !== answer) {
          if (!record && !answer && !busy) return; // nothing of a reply yet
          if (!record) log("matched assistant turn", key.slice(0, 60));
          // The user's own choice outlives a text change.
          const decided = record && ["shown", "false"].includes(record.state);
          const checks = record?.sent ? (record.checks || 0) + 1 : record?.checks || 0;
          // Re-check a reply at most 3 times, in case the page keeps changing its text.
          if (decided || checks > 3) {
            record.answer = answer;
          } else {
            record = { answer, since: Date.now(), state: "checking", checks, hinted: record?.hinted };
          }
          verdicts.set(key, record);
        }
        record.raw = raw;
      }
      parts.forEach((part) => stale.delete(part));
      render(parts, record);
      const quiet = Date.now() - record.since;
      if (!record.sent && record.answer && quiet >= 1500 && (!(busy || stopping) || quiet >= 8000)) {
        record.sent = true;
        classifyAnswer(question, record.answer, record, key);
      }
    });
    stale.forEach((node) => node.removeAttribute(stateAttribute));
    document.querySelectorAll("[data-ns-ui]").forEach((ui) => {
      if (!ui.nextElementSibling?.hasAttribute(stateAttribute)) ui.remove();
    });
  }

  scan();
  setInterval(scan, 500);
  new MutationObserver(scan).observe(document.documentElement, { childList: true, characterData: true, subtree: true });
})();