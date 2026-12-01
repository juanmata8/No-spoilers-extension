(function () {
  "use strict";

  // Option A: the held-back reply is hidden by CSS (content.css) and a card takes its place.
  const stateAttribute = "data-ns-state"; // checking | covered | shown | false | unchecked | ok
  const icons = {
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>'
  };

  // Real chatgpt.com, logged in (Nov 2026, from ../tmp/chatgpt-dom.txt): no message ids, no roles on the reply.
  // The only stable hook is the sr-only heading of the user turn; the reply is whatever follows that turn.
  const userHead = 'h4[data-conversation-role="user"]';
  const userBubble = "[data-user-message-bubble]";
  // Fallback: the logged-out site (li[data-message-role]) and the older one ([data-message-author-role]).
  const legacyMessage = "[data-message-author-role], [data-message-role]";
  const busySelector = '[data-response-starting], .result-streaming, [aria-busy="true"]'; // "Thinking" slot and old streaming marks
  const stopSelector = '[data-testid="stop-button"], button[aria-label^="Stop"]'; // unverified on the live site, hence the 8s cap in scan()
  const noise = '[data-ns-ui], [data-response-starting], h4[data-conversation-role], .sr-only, button, [role="status"], [data-markdown-copy="exclude"]';

  function textOf(nodes, preferred) {
    return nodes.map((node) => {
      const copy = (node.querySelector(preferred) || node).cloneNode(true);
      if (copy.matches(noise)) return "";
      copy.querySelectorAll(noise).forEach((element) => element.remove());
      return copy.textContent.trim();
    }).filter(Boolean).join("\n");
  }

  // Elements after a user turn, up to the next user turn: thinking slot, reply, action bar.
  function replyParts(turn) {
    const parts = [];
    for (let node = turn.nextElementSibling; node && !node.matches(`${userHead}, ${userBubble}`) && !node.querySelector(`${userHead}, ${userBubble}`); node = node.nextElementSibling) {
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
      const atTop = (node) => !node.parentElement || node.parentElement.matches("[data-thread-user-message-navigation-content], main, body");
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
      if (question) pairs.push({ key: message.getAttribute("data-message-id") || message.id || String(index), question: textOf([question], "[data-user-message-copy]"), parts: [message] });
    });
    return pairs;
  }

  // debug: temporary, mirrored to the server log through the background script
  const debug = (event, data) => { try { chrome.runtime.sendMessage({ type: "ns-debug", event, data: data === undefined ? null : data }, () => void chrome.runtime.lastError); } catch (error) { /* context invalidated */ } };
  const log = (...args) => { console.log("[No Spoilers]", ...args); debug("log", args.map(String).join(" ")); };
  const verdicts = new Map(); // pair key -> { answer, state, verdict, ... }: the truth; survives React replacing the nodes

  function el(tag, className, ...kids) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    kids.forEach((kid) => kid && element.append(kid));
    return element;
  }

  function icon(name) {
    const span = el("span", "ns-icon");
    span.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
    return span;
  }

  function button(label, iconName, kind, onClick) {
    const element = el("button", `ns-btn ns-${kind}`, icon(iconName), label);
    element.type = "button";
    element.addEventListener("click", onClick);
    return element;
  }

  const composerSelector = '#prompt-textarea, [contenteditable="true"][role="textbox"], form[data-chatgpt-composer] [contenteditable="true"], textarea';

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
    // shortcut: guessed send-button selectors, then Enter; the text stays in the box if neither sends it
    setTimeout(() => {
      const send = document.querySelector('[data-testid="send-button"], button[aria-label*="Send"]');
      if (send) send.click();
      else box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    }, 150);
  }

  function buildUi(rec) {
    const set = (changes) => { Object.assign(rec, changes); scan(); };
    if (rec.state === "checking") return el("div", "ns-checking", icon("shield"), "Checking this reply…");
    if (rec.state === "unchecked") return el("div", "ns-mark", icon("shield"), el("span", "ns-mark-label", "Not checked: No Spoilers server is offline"));
    if (rec.state === "false") return el("div", "ns-mark", icon("flag"), el("span", "ns-mark-label", "Marked not a spoiler"));
    // "Not a spoiler" only appears once the reply is open: nobody can judge a reply they have not seen.
    if (rec.state === "shown") {
      return el("div", "ns-mark", icon("eye"), el("span", "ns-mark-label", "Shown"),
        button("Hide again", "undo", "quiet", () => set({ state: "covered" })),
        button("Not a spoiler", "flag", "quiet", () => {
          console.log("[No Spoilers] Marked not a spoiler:", rec.answer.slice(0, 120));
          set({ state: "false" });
        }));
    }
    if (rec.state !== "covered") return null;
    const card = el("section", "ns-card",
      el("div", "ns-title", icon("shield"), "This reply gives the answer"),
      el("p", "ns-sub", rec.note || (rec.hinted ? "Your hint is on its way below." : "Held back so you can try it yourself first. Open it whenever you like.")),
      el("div", "ns-lines", el("span"), el("span")),
      el("div", "ns-actions",
        rec.hinted ? null : button("Hint instead", "bulb", "primary", () => {
          sendToChat("Can you give me a hint instead of the answer? I want to work it out myself.");
          set({ hinted: true, note: "" });
        }),
        button("Try first", "pencil", rec.hinted ? "primary" : "secondary", () => {
          set({ note: "Take your time. Type your answer in the box below." });
          document.querySelector(composerSelector)?.focus();
        }),
        button("Show", "eye", "quiet", () => set({ state: "shown", note: "" }))));
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", "No Spoilers: reply held back");
    return card;
  }

  // Stamps the state on every part (content.css hides checking/covered) and keeps one card before the first part.
  // The card is a sibling, not a child, so React re-rendering the reply cannot drop or clip it; if it does go, the next scan puts it back.
  function render(parts, rec) {
    const signature = [rec.state, rec.note || "", rec.hinted ? "hinted" : ""].join("|");
    parts.forEach((part) => { if (part.getAttribute(stateAttribute) !== rec.state) part.setAttribute(stateAttribute, rec.state); });
    const before = parts[0].previousElementSibling;
    const current = before?.hasAttribute("data-ns-ui") ? before : null;
    if (current ? current.getAttribute("data-ns-ui") === signature : !["checking", "covered", "shown", "false", "unchecked"].includes(rec.state)) return;
    current?.remove();
    const ui = buildUi(rec);
    if (ui) {
      ui.setAttribute("data-ns-ui", signature);
      parts[0].before(ui);
    }
    if (rec.logged !== signature) log("rendered", rec.state);
    rec.logged = signature;
  }

  function classifyAnswer(question, answer, rec, key) {
    console.log("[Answer classification] Sending question and answer to the local server.");
    log("sent to background, answer length", answer.length);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    // Storage failure must not break classification: send without model/key.
    new Promise((resolve) => {
      try {
        chrome.storage.local.get(["selectedModel", "apiKeys"], (stored) => resolve(chrome.runtime.lastError ? {} : stored || {}));
      } catch (error) {
        resolve({});
      }
    })
      .then((stored) => {
        // Default must match the popup default.
        const model = typeof stored.selectedModel === "string" && stored.selectedModel ? stored.selectedModel : "gemini/gemini-flash-lite-latest";
        const apiKey = stored.apiKeys && typeof stored.apiKeys[model] === "string" && stored.apiKeys[model] ? stored.apiKeys[model] : undefined;
        return new Promise((resolve, reject) => {
          const abort = () => reject(new DOMException("Timed out", "AbortError"));
          if (controller.signal.aborted) return abort();
          controller.signal.addEventListener("abort", abort, { once: true });
          const send = (retry) => chrome.runtime.sendMessage({ type: "ns-classify", payload: { question, answer, model, apiKey } }, (reply) => {
            if (chrome.runtime.lastError && retry) return setTimeout(() => send(false), 300); // sleeping worker
            if (chrome.runtime.lastError || !reply || reply.error) reject(new Error(chrome.runtime.lastError?.message || reply?.error || "No reply"));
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
        if (verdicts.get(key) !== rec) return; // the reply changed while we were checking; the newer check decides
        log("got result: answersQuestion =", data.answersQuestion);
        rec.verdict = data.answersQuestion ? "yes" : "no";
        rec.state = data.answersQuestion ? "covered" : "ok";
        scan();
      })
      .catch((error) => {
        clearTimeout(timeout);
        if (verdicts.get(key) !== rec) return;
        rec.verdict = "unavailable";
        rec.state = "unchecked";
        scan();
        console.warn("[No Spoilers] classification failed, reply left visible:", error.name, error.message);
        debug("error", `${error.name}: ${error.message}`); // debug:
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
      let rec = verdicts.get(key);
      if (!rec || rec.raw !== raw) {
        const answer = textOf(parts, "[data-assistant-markdown], .markdown");
        if (!rec || rec.answer !== answer) {
          if (!rec && !answer && !busy) return; // nothing of a reply yet
          if (!rec) log("matched assistant turn", key.slice(0, 60));
          const decided = rec && ["shown", "false"].includes(rec.state); // the user's own choice outlives a text change
          const checks = rec?.sent ? (rec.checks || 0) + 1 : rec?.checks || 0;
          // shortcut: at most 3 re-checks per reply, so a page that keeps touching the text cannot loop us
          rec = decided || checks > 3 ? Object.assign(rec, { answer }) : { answer, since: Date.now(), state: "checking", checks, hinted: rec?.hinted };
          verdicts.set(key, rec);
        }
        rec.raw = raw;
      }
      parts.forEach((part) => stale.delete(part));
      render(parts, rec);
      const quiet = Date.now() - rec.since;
      if (!rec.sent && rec.answer && quiet >= 1500 && (!(busy || stopping) || quiet >= 8000)) {
        rec.sent = true;
        classifyAnswer(question, rec.answer, rec, key);
      }
    });
    stale.forEach((node) => node.removeAttribute(stateAttribute));
    document.querySelectorAll("[data-ns-ui]").forEach((ui) => { if (!ui.nextElementSibling?.hasAttribute(stateAttribute)) ui.remove(); });
  }

  scan();

  // debug: prove injection and report what the page looks like for the first 60s
  debug("loaded", { url: location.href });
  let debugScans = 0;
  const debugTimer = setInterval(() => {
    debug("scan", {
      userHeads: document.querySelectorAll(userHead).length, stop: !!document.querySelector(stopSelector),
      pairs: findPairs().map(({ key, parts }) => ({ key: key.slice(0, 40), parts: parts.map((part) => part.outerHTML.slice(0, 160)), textLength: textOf(parts, "[data-assistant-markdown], .markdown").length, state: verdicts.get(key)?.state || null }))
    });
    if (++debugScans >= 40) clearInterval(debugTimer);
  }, 3000);

  // debug: dump the real page structure (ancestor chains of the last text nodes) whenever it changes
  let lastDom = "";
  setInterval(() => {
    const main = document.querySelector("main") || document.body;
    const attrs = (el) => [...el.attributes].filter((a) => a.name.startsWith("data-") || ["id", "role", "class"].includes(a.name)).map((a) => `${a.name}="${a.value.slice(0, 80)}"`).join(" ");
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    const texts = [];
    let node;
    while ((node = walker.nextNode())) if (node.textContent.trim().length > 3) texts.push(node);
    const out = texts.slice(-12).map((t) => {
      const chain = [];
      for (let e = t.parentElement; e && e !== main.parentElement; e = e.parentElement) chain.push(`<${e.tagName.toLowerCase()} ${attrs(e)}>`);
      return "TEXT: " + t.textContent.trim().slice(0, 80) + "\n  " + chain.join("\n  ");
    });
    const counts = {};
    main.querySelectorAll("*").forEach((el) => [...el.attributes].forEach((a) => { if (a.name.startsWith("data-")) counts[a.name] = (counts[a.name] || 0) + 1; }));
    out.push("DATA ATTRS: " + JSON.stringify(counts));
    const outline = (el, depth) => depth > 14 ? "" : "  ".repeat(depth) + `<${el.tagName.toLowerCase()} ${attrs(el)}${el.getAttribute("aria-label") ? ` aria-label="${el.getAttribute("aria-label")}"` : ""}${el.shadowRoot ? " SHADOW" : ""}> ${[...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ").slice(0, 40)}\n` + [...el.children].filter((c) => !["svg", "path"].includes(c.tagName.toLowerCase())).map((c) => outline(c, depth + 1)).join("");
    const transcript = document.querySelector("[data-thread-user-message-navigation-content]");
    if (transcript) out.push("TRANSCRIPT OUTLINE:\n" + outline(transcript, 0) + "\nCOMPOSER BUTTONS: " + [...document.querySelectorAll("form button")].map((b) => `[${b.getAttribute("aria-label") || ""}|${b.getAttribute("data-testid") || ""}]`).join(" "));
    const dom = out.join("\n\n");
    if (dom !== lastDom) { lastDom = dom; debug("dom", { url: location.pathname, dom }); }
  }, 4000);

  const observer = new MutationObserver((mutations) => {
    scan();
  });

  setInterval(scan, 500);

  observer.observe(document.documentElement, {
    childList: true,
    characterData: true,
    subtree: true
  });
})();