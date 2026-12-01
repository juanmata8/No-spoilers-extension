(function () {
  "use strict";

  // Page structure

  // User turns: the current ChatGPT bubble, plus the older / logged-out role attributes.
  const userSelector = '[data-user-message-bubble], [data-message-author-role="user"], [data-message-role="user"]';
  // Reply bodies: the markdown block where it exists, otherwise the whole assistant message.
  const replySelector = '[data-assistant-markdown], [data-message-author-role="assistant"], [data-message-role="assistant"]';
  // Anything that says a reply is still being written. The stop button is the most reliable sign,
  // but ChatGPT renames things often, so readyToCheck() also has a time limit.
  const streamingSelector = '[data-testid="stop-button"], button[aria-label^="Stop"], .result-streaming';
  // Text inside a turn that is not part of what was said.
  const ignoredSelector = "[data-ns-ui], .sr-only, button, [data-markdown-copy=\"exclude\"]";

  // ---------------------------------------------------------------------------
  // Timing
  // ---------------------------------------------------------------------------

  const quietPeriod = 1500;      // text must be unchanged this long before it is checked
  const streamingLimit = 10000;  // after this long unchanged, ignore streaming markers
  const maxChecks = 4;           // a reply whose text keeps changing is checked at most this often
  const requestLimit = 20000;    // give up on the background worker after this long

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------

  // ChatGPT (React) replaces reply elements while it renders, so what we know about each reply
  // lives here, keyed by conversation and position, and the overlay is redrawn from it.
  //   state: checking | covered | clear | offline | revealed | dismissed (marked not a spoiler)
  const records = new Map();
  let nextRequestId = 1;

  function injectStyles() {
  if (document.getElementById("ns-styles")) return;
  const style = document.createElement("style");
  style.id = "ns-styles";
  style.textContent = `
    @property --ns-angle { syntax: "<angle>"; inherits: false; initial-value: 0deg; }

    /* Palette: calm blue-violet for focus while checking, warm amber to draw attention
       when an answer is held back. Text and glass are mixed from the page's own text
       colour (currentColor), so the card follows ChatGPT's light and dark themes. */

    /* ---- the held-back reply: its content is removed, our card takes its place in the flow ---- */
    [data-ns-hide] { font-size: 0 !important; line-height: 0 !important; }
    [data-ns-hide] > :not([data-ns-ui]) { display: none !important; }

    /* ---- card: light frosted glass with a thin moving edge ---- */
    .ns-card {
      position: relative; isolation: isolate;
      display: flex; flex-direction: column; align-items: center; gap: 14px;
      margin: 4px 0 10px; padding: 18px 22px; border-radius: 18px;
      font: 400 14px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
      color: inherit; text-align: center;
      background:
        linear-gradient(135deg, rgba(111, 149, 255, .10), rgba(143, 107, 255, .06) 55%, rgba(255, 179, 71, .06)),
        color-mix(in srgb, currentColor 3%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 10%, transparent);
      backdrop-filter: blur(10px) saturate(140%);
    }
    .ns-card::before {
      content: ""; position: absolute; inset: -1px; z-index: -1; border-radius: inherit;
      padding: 1.5px;                                  /* ring thickness */
      background: conic-gradient(from var(--ns-angle),
        transparent 0deg, var(--ns-ring-a) 40deg, var(--ns-ring-b) 90deg, transparent 140deg, transparent 360deg);
      -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      -webkit-mask-composite: xor;
      mask-composite: exclude;                         /* keep only the ring */
      opacity: .8;
      animation: ns-spin 4s linear infinite;
      pointer-events: none;
    }
    .ns-checking { --ns-ring-a: #6f95ff; --ns-ring-b: #8f6bff; gap: 12px; padding: 14px 22px; }
    .ns-prompt   { --ns-ring-a: #ffd36b; --ns-ring-b: #ff9f43; }
    @keyframes ns-spin { to { --ns-angle: 360deg; } }

    /* ---- header at the top ---- */
    .ns-header   { display: flex; flex-direction: column; align-items: center; gap: 4px; }
    .ns-title    { font: 650 16px/1.3 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    .ns-subtitle { font: 400 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; opacity: .72; }
    .ns-status   { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; opacity: .85; }

    /* ---- blurred "text lines" standing in for the hidden reply ---- */
    .ns-lines { display: flex; flex-direction: column; align-items: center; gap: 8px; width: 100%; }
    .ns-lines span {
      display: block; height: 9px; border-radius: 6px;
      background: linear-gradient(90deg, rgba(111, 149, 255, .30), rgba(143, 107, 255, .20), rgba(111, 149, 255, .30));
      background-size: 200% 100%;
      filter: blur(1.5px);
      animation: ns-shimmer 2.6s linear infinite;
    }
    .ns-lines span:nth-child(1) { width: 92%; }
    .ns-lines span:nth-child(2) { width: 78%; animation-delay: .2s; }
    .ns-lines span:nth-child(3) { width: 60%; animation-delay: .4s; }
    .ns-prompt .ns-lines span {
      background-image: linear-gradient(90deg, rgba(255, 179, 71, .26), rgba(143, 107, 255, .18), rgba(255, 179, 71, .26));
    }
    @keyframes ns-shimmer { to { background-position: -200% 0; } }

    /* ---- loading dots ---- */
    .ns-dot { display: inline-block; animation: ns-bounce 1.2s infinite ease-in-out; }
    .ns-dot:nth-child(3) { animation-delay: .15s; }
    .ns-dot:nth-child(4) { animation-delay: .3s; }
    @keyframes ns-bounce {
      0%, 80%, 100% { opacity: .25; transform: translateY(0); }
      40%           { opacity: 1;   transform: translateY(-4px); }
    }

    /* ---- buttons at the bottom ---- */
    .ns-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 10px; }
    .ns-btn {
      display: inline-flex; align-items: center; gap: 6px;
      min-height: 34px; padding: 0 16px; border-radius: 999px; cursor: pointer;
      font: 600 13px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: inherit;
      background: color-mix(in srgb, currentColor 6%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
      backdrop-filter: blur(6px);
      transition: background .15s, border-color .15s;
    }
    .ns-btn:hover { background: color-mix(in srgb, currentColor 11%, transparent); }
    .ns-btn.ns-primary { background: rgba(111, 149, 255, .16); border-color: rgba(111, 149, 255, .38); }
    .ns-btn.ns-primary:hover { background: rgba(111, 149, 255, .26); }
    /* "Show" is a real button, styled as plain text so it is the least inviting choice */
    .ns-link {
      display: inline-flex; align-items: center; gap: 5px;
      min-height: 34px; padding: 0 8px; border: 0; background: none; cursor: pointer;
      font: 500 13px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: inherit;
      opacity: .65; text-decoration: underline transparent; text-underline-offset: 3px;
      transition: opacity .15s, text-decoration-color .15s;
    }
    .ns-link:hover { opacity: 1; text-decoration-color: currentColor; }
    .ns-btn:focus-visible, .ns-link:focus-visible { outline: 2px solid rgba(111, 149, 255, .85); outline-offset: 2px; }
    .ns-icon {
      width: 16px; height: 16px; flex: none;
      fill: none; stroke: currentColor; stroke-width: 2;
      stroke-linecap: round; stroke-linejoin: round;
    }

    /* ---- "not checked" notice: sits in the reply, does not cover it ---- */
    .ns-notice {
      display: inline-flex; align-items: center; gap: 6px;
      margin: 0 0 10px; padding: 4px 12px; border-radius: 999px;
      font: 600 12px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: inherit;
      background: color-mix(in srgb, currentColor 5%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
    }
    .ns-notice .ns-icon { width: 14px; height: 14px; opacity: .8; }

    /* ---- after "Show": a small bar above the reply with Hide again / Not a spoiler ---- */
    .ns-bar {
      display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px;
      margin: 0 0 10px;
      font: 500 12.5px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: inherit;
    }
    .ns-bar-label {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 3px 10px 3px 8px; margin-right: 2px; border-radius: 999px; font-weight: 600;
      background: linear-gradient(135deg, rgba(111, 149, 255, .14), rgba(143, 107, 255, .10));
      border: 1px solid rgba(111, 149, 255, .28);
    }
    .ns-bar .ns-icon { width: 14px; height: 14px; }
    .ns-bar .ns-link { min-height: 28px; font-size: 12.5px; padding: 0 6px; }

    /* ---- reduced motion ---- */
    @media (prefers-reduced-motion: reduce) {
      .ns-card::before, .ns-lines span, .ns-dot { animation: none; }
    }
    `;
  document.head.append(style);
}

  // ---------------------------------------------------------------------------
  // Reading the page
  // ---------------------------------------------------------------------------

  function cleanText(element) {
    const copy = element.cloneNode(true);
    copy.querySelectorAll(ignoredSelector).forEach((node) => node.remove());
    return copy.textContent.trim();
  }

  function questionText(userElement) {
    if (!userElement) return "";
    return cleanText(userElement.querySelector("[data-user-message-copy]") || userElement);
  }

  // Walks the page once, in document order, pairing each reply with the user turn before it.
  // A reply element that contains another reply match (an assistant message wrapping its markdown)
  // is skipped, so the innermost one is used.
  function findReplies() {
    const replies = [];
    let lastUser = null;
    document.querySelectorAll(`${userSelector}, ${replySelector}`).forEach((element) => {
      if (element.matches(userSelector)) {
        lastUser = element;
      } else if (!element.querySelector(replySelector)) {
        replies.push({ element, user: lastUser });
      }
    });
    return replies;
  }

  function isStreaming() {
    return Boolean(document.querySelector(streamingSelector));
  }

  // ---------------------------------------------------------------------------
  // Overlays
  // ---------------------------------------------------------------------------

  const icons = {
    eye: '<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
    bulb: '<path d="M9 18h6"/><path d="M10 22h4"/>' +
      '<path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16h.01"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>'
  };

  // The chat box, so "Try first" can put the cursor there.
  const composerSelector = '#prompt-textarea, [contenteditable="true"][role="textbox"], textarea';

  function iconSvg(name) {
    return `<svg class="ns-icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
  }

  // kind: "primary" | "secondary" (glass pills) or "link" (a button that reads as plain text)
  function makeButton(iconName, label, kind, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = kind === "link" ? "ns-link" : kind === "primary" ? "ns-btn ns-primary" : "ns-btn";
    button.innerHTML = iconName ? iconSvg(iconName) : "";
    const text = document.createElement("span");
    text.textContent = label;
    button.append(text);
    button.addEventListener("click", onClick);
    return button;
  }

  function el(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  // Three blurred bars where the reply would be.
  function blurredLines() {
    const lines = el("div", "ns-lines");
    lines.setAttribute("aria-hidden", "true");
    lines.append(el("span"), el("span"), el("span"));
    return lines;
  }

  function buildLoading() {
    const card = el("div", "ns-card ns-checking");
    card.setAttribute("role", "status");
    const status = el("span", "ns-status");
    status.innerHTML = `${iconSvg("shield")}<span>Analyzing response</span>` +
      '<span class="ns-dot">.</span><span class="ns-dot">.</span><span class="ns-dot">.</span>';
    card.append(status, blurredLines());
    return card;
  }

  function buildPrompt(record) {
    const card = el("section", "ns-card ns-prompt");
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", "No Spoilers: this reply may give the answer");

    const title = record.hinted
      ? "Prompt in a new way and continue learning."
      : "This reply may give the answer";
    const subtitle = record.trying
      ? "Take your time. Write your attempt in the chat box below."
      : "Take some time to try and solve it yourself.";
    const header = el("div", "ns-header");
    header.append(el("span", "ns-title", title), el("span", "ns-subtitle", subtitle));

    const actions = el("div", "ns-actions");
    if (!record.hinted) {
      actions.append(makeButton("bulb", "Re-prompt for hint", "primary", () => update(record, { hinted: true, trying: false })));
    }
    actions.append(
      makeButton("pencil", "Try first", record.hinted ? "primary" : "secondary", () => {
        update(record, { trying: true });
        document.querySelector(composerSelector)?.focus();
      }),
      makeButton(null, "Show", "link", () => update(record, { state: "revealed" }))
    );

    card.append(header, blurredLines(), actions);
    return card;
  }

  function buildNotice(record) {
    const notice = document.createElement("div");
    notice.className = "ns-notice";
    notice.setAttribute("role", "note");
    notice.innerHTML = iconSvg("alert");
    const label = document.createElement("span");
    label.textContent = record.offline
      ? "Not checked: the No Spoilers server could not be reached"
      : "Not checked: the No Spoilers server had a problem with this reply";
    notice.append(label);
    return notice;
  }

  // Shown above a reply the student chose to see. "Not a spoiler" is only offered here,
  // because nobody can judge a reply they have not read.
  function buildRevealedBar(record) {
    const bar = el("div", "ns-bar");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "No Spoilers");
    const label = el("span", "ns-bar-label");
    label.innerHTML = iconSvg("eye");
    label.append(el("span", null, "Shown"));
    bar.append(
      label,
      makeButton("undo", "Hide again", "link", () => update(record, { state: "covered", trying: false })),
      makeButton("flag", "Not a spoiler", "link", () => {
        console.info("[No Spoilers] Marked not a spoiler:", record.text.slice(0, 120));
        update(record, { state: "dismissed" });
      })
    );
    return bar;
  }

  function buildDismissedBar() {
    const bar = el("div", "ns-bar");
    bar.setAttribute("role", "note");
    const label = el("span", "ns-bar-label");
    label.innerHTML = iconSvg("flag");
    label.append(el("span", null, "Marked not a spoiler"));
    bar.append(label);
    return bar;
  }

  // What should be drawn on a reply in a given state. `hides` cards replace the reply's content.
  function overlayFor(record) {
    switch (record.state) {
      case "checking": return { id: "checking", hides: true, build: buildLoading };
      case "covered": return {
        id: `covered${record.hinted ? "-hinted" : ""}${record.trying ? "-trying" : ""}`,
        hides: true,
        build: () => buildPrompt(record)
      };
      case "offline": return { id: record.offline ? "offline" : "error", hides: false, build: () => buildNotice(record) };
      case "revealed": return { id: "revealed", hides: false, build: () => buildRevealedBar(record) };
      case "dismissed": return { id: "dismissed", hides: false, build: buildDismissedBar };
      default: return null;
    }
  }

  // Makes the reply element show exactly what its record says, touching the DOM only when it differs.
  // A hidden reply keeps its element (ChatGPT still streams into it) but its children are not displayed,
  // so the card sits in the conversation like a normal part of the page.
  function draw(element, record) {
    const wanted = overlayFor(record);
    if (wanted?.hides) {
      if (!element.hasAttribute("data-ns-hide")) element.setAttribute("data-ns-hide", "");
    } else if (element.hasAttribute("data-ns-hide")) {
      element.removeAttribute("data-ns-hide");
    }

    const existing = element.querySelector(":scope > [data-ns-ui]");
    if (existing && wanted && existing.getAttribute("data-ns-ui") === wanted.id) return;

    existing?.remove();
    if (!wanted) return;
    const ui = wanted.build();
    ui.setAttribute("data-ns-ui", wanted.id);
    element.prepend(ui);
  }

  function update(record, changes) {
    Object.assign(record, changes);
    scan();
  }

  // ---------------------------------------------------------------------------
  // Talking to the backend (through background.js)
  // ---------------------------------------------------------------------------

  // Resolves with { verdict } or { error, offline }. Never rejects.
  function requestVerdict(question, answer) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => finish({ error: "The extension did not answer in time.", offline: true }), requestLimit);

      // The first message can fail if the background worker was asleep or just reloaded; try once more.
      const send = (attempt) => {
        try {
          chrome.runtime.sendMessage({ type: "ns-check-reply", question, answer }, (reply) => {
            const failure = chrome.runtime.lastError;
            if (failure && attempt === 1) {
              setTimeout(() => send(2), 400);
              return;
            }
            finish(failure ? { error: failure.message, offline: true } : reply || { error: "Empty reply.", offline: true });
          });
        } catch (error) {
          // "Extension context invalidated" after the extension is reloaded: the page needs a refresh.
          finish({ error: error.message, offline: true });
        }
      };
      send(1);
    });
  }

  function checkReply(record, question) {
    const id = nextRequestId++;
    const sentText = record.text;
    record.pendingId = id;
    record.checks += 1;
    console.info("[No Spoilers] Checking reply", `(check ${record.checks}, ${sentText.length} characters)`);

    requestVerdict(question, sentText).then((result) => {
      // A newer check, or a change to the text, makes this answer out of date.
      if (record.pendingId !== id) return;
      record.pendingId = null;
      if (record.text !== sentText || record.state !== "checking") return;

      if (result.verdict) {
        console.info("[No Spoilers] Verdict:", result.verdict);
        record.state = result.verdict.answersQuestion ? "covered" : "clear";
      } else {
        console.warn("[No Spoilers] Reply left visible, not checked:", result.error);
        record.state = "offline";
        record.offline = result.offline !== false;
      }
      scan();
    });
  }

  function readyToCheck(record) {
    if (record.state !== "checking" || record.pendingId || !record.text) return false;
    const quietFor = Date.now() - record.changedAt;
    if (quietFor < quietPeriod) return false;
    return !isStreaming() || quietFor >= streamingLimit;
  }

  // ---------------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------------

  function scan() {
    const current = new Set();

    findReplies().forEach(({ element, user }, index) => {
      current.add(element);
      const key = `${location.pathname}#${index}`;
      const raw = element.textContent;
      let record = records.get(key);

      if (!record) {
        // Every new reply starts hidden, so streamed text never shows before it is checked.
        record = { raw, text: cleanText(element), changedAt: Date.now(), state: "checking", checks: 0, hinted: false, trying: false, pendingId: null };
        records.set(key, record);
      } else if (record.raw !== raw) {
        record.raw = raw;
        const text = cleanText(element);
        if (text !== record.text) {
          record.text = text;
          record.changedAt = Date.now();
          // New text needs a new verdict, unless the student already chose to see it
          // or the page keeps changing it and we have checked enough times.
          if (!["revealed", "dismissed"].includes(record.state) && record.checks < maxChecks) {
            record.state = "checking";
            record.pendingId = null;
          }
        }
      }

      draw(element, record);
      if (readyToCheck(record)) checkReply(record, questionText(user));
    });

    // Remove overlays left on elements that are no longer replies (e.g. a wrapper that now has markdown inside).
    document.querySelectorAll("[data-ns-ui]").forEach((ui) => {
      if (ui.parentElement && !current.has(ui.parentElement)) ui.remove();
    });
    document.querySelectorAll("[data-ns-hide]").forEach((host) => {
      if (!current.has(host)) host.removeAttribute("data-ns-hide");
    });
  }

  // Page changes arrive in bursts while ChatGPT streams; group them into one scan.
  let scanQueued = false;
  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(() => {
      scanQueued = false;
      scan();
    }, 100);
  }

  injectStyles();
  scan();
  new MutationObserver(queueScan).observe(document.documentElement, {
    childList: true,
    characterData: true,
    subtree: true
  });
  // Also scan on a timer, so a reply that has gone quiet gets checked without needing another page change.
  setInterval(scan, 500);
})();
