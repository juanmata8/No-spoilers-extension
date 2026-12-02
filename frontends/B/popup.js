"use strict";

const ICONS = {
  brand: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M8.5 12h7"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>'
};
// content.js sends the selected id to the server, which runs typesafe/* on Jev and gemini/* on Gemini
const MODELS = [
  { id: "typesafe/jev-latest", name: "Our optimised Jev", provider: "TypeSafe", acc: 95.7, own: true },
  { id: "gemini/gemini-flash-lite-latest", name: "Our optimised Gemini", provider: "Google", acc: 96.7, own: true, def: true },
  { id: "gemini/gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", provider: "Google", acc: 97, own: true },
  { id: "anthropic/claude-haiku-5-5", name: "Claude Haiku 5.5", provider: "Anthropic, baseline", acc: 95.3, own: true },
  { id: "proprietary", name: "Our proprietary model", provider: "Premium, $1 per 100 answers", acc: 99.6, own: false }
];
const state = { sel: MODELS.find(m => m.def).id, keys: {} };
const $ = id => document.getElementById(id);
const current = () => MODELS.find(m => m.id === state.sel) || MODELS.find(m => m.def);
const keyOf = m => m.provider.split(",")[0];

document.querySelectorAll("[data-icon]").forEach(e => {
  e.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[e.dataset.icon] + "</svg>";
});

function save(values) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(values, () => chrome.runtime.lastError ? reject(chrome.runtime.lastError) : resolve());
  });
}

function msg(text, ok) {
  $("msg").textContent = text ? (ok ? "" : "Error: ") + text : "";
  $("msg").hidden = !text;
}

function update() {
  const m = current();
  const hasKey = Boolean(state.keys[m.id]);
  document.querySelectorAll("[data-active]").forEach(e => e.textContent = m.name);
  document.querySelectorAll("[data-acc]").forEach(e => e.textContent = m.acc + "%");
  $("key-section").hidden = !m.own;
  $("key-label").textContent = keyOf(m) + " API key";
  $("key").value = "";
  $("key").type = "password";
  $("toggle").textContent = "Show";
  $("toggle").setAttribute("aria-pressed", "false");
  $("status").textContent = hasKey ? "Key saved" : "No key";
  $("status").dataset.on = hasKey ? "1" : "";
  $("remove").disabled = !hasKey;
  $("keystate").textContent = !m.own ? "Billed at $1 per 100 answers."
    : hasKey ? `Your ${keyOf(m)} key is saved.`
    : `No ${keyOf(m)} key saved here, so the local server uses its own.`;
}

$("list").innerHTML = MODELS.map(m => `<label class="row"><input type="radio" name="model" value="${m.id}"><span class="t"><b>${m.name}</b><small class="muted">${m.provider}${m.own ? ", own key" : ""}${m.def ? ", default" : ""}</small></span><span class="a muted">${m.acc}%</span></label>`).join("");

$("list").addEventListener("change", async e => {
  state.sel = e.target.value;
  update();
  msg("");
  try {
    await save({ selectedModel: state.sel });
  } catch {
    msg("Could not save your model choice.");
  }
});

$("toggle").addEventListener("click", () => {
  const show = $("key").type === "password";
  $("key").type = show ? "text" : "password";
  $("toggle").textContent = show ? "Hide" : "Show";
  $("toggle").setAttribute("aria-pressed", String(show));
});

$("save").addEventListener("click", async () => {
  const value = $("key").value.trim();
  if (!value) return msg("Enter an API key before saving.");
  state.keys[state.sel] = value;
  try {
    await save({ apiKeys: state.keys });
    update();
    msg("API key saved in extension storage.", true);
  } catch {
    delete state.keys[state.sel];
    msg("Could not save the API key.");
  }
});

$("remove").addEventListener("click", async () => {
  const old = state.keys[state.sel];
  delete state.keys[state.sel];
  try {
    await save({ apiKeys: state.keys });
    update();
    msg("API key removed.", true);
  } catch {
    state.keys[state.sel] = old;
    msg("Could not remove the API key.");
  }
});

chrome.storage.local.get(["selectedModel", "apiKeys"], settings => {
  if (chrome.runtime.lastError) {
    $("banner").hidden = false;
  } else {
    if (MODELS.some(m => m.id === settings.selectedModel)) state.sel = settings.selectedModel;
    state.keys = settings.apiKeys || {};
  }
  const radio = $("list").querySelector(`input[value="${state.sel}"]`);
  if (radio) radio.checked = true;
  update();
});
