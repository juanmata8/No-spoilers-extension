"use strict";

const ICONS = {
  brand: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M8.5 12h7"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>'
};
// content.js sends the selected id to the server, which runs typesafe/* on Jev and gemini/* on Gemini
const MODELS = [
  { id: "typesafe/jev-latest", name: "Our optimised Jev", provider: "TypeSafe", accuracy: 95.7, ownKey: true },
  { id: "gemini/gemini-flash-lite-latest", name: "Our optimised Gemini", provider: "Google", accuracy: 96.7, ownKey: true, isDefault: true },
  { id: "gemini/gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", provider: "Google", accuracy: 97, ownKey: true },
  { id: "anthropic/claude-haiku-5-5", name: "Claude Haiku 5.5", provider: "Anthropic, baseline", accuracy: 95.3, ownKey: true },
  { id: "proprietary", name: "Our proprietary model", provider: "Premium, $1 per 100 answers", accuracy: 99.6, ownKey: false }
];
const state = { selected: MODELS.find((model) => model.isDefault).id, keys: {} };
const $ = (id) => document.getElementById(id);
const current = () => MODELS.find((model) => model.id === state.selected) || MODELS.find((model) => model.isDefault);
const providerName = (model) => model.provider.split(",")[0];

document.querySelectorAll("[data-icon]").forEach((element) => {
  element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[element.dataset.icon] + "</svg>";
});

function save(values) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(values, () => {
      if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
      else resolve();
    });
  });
}

function showMessage(text, isSuccess) {
  $("msg").textContent = text ? (isSuccess ? "" : "Error: ") + text : "";
  $("msg").hidden = !text;
}

function update() {
  const model = current();
  const hasKey = Boolean(state.keys[model.id]);
  document.querySelectorAll("[data-active]").forEach((element) => { element.textContent = model.name; });
  document.querySelectorAll("[data-acc]").forEach((element) => { element.textContent = model.accuracy + "%"; });
  $("key-section").hidden = !model.ownKey;
  $("key-label").textContent = providerName(model) + " API key";
  $("key").value = "";
  $("key").type = "password";
  $("toggle").textContent = "Show";
  $("toggle").setAttribute("aria-pressed", "false");
  $("status").textContent = hasKey ? "Key saved" : "No key";
  $("status").dataset.on = hasKey ? "1" : "";
  $("remove").disabled = !hasKey;
  if (!model.ownKey) $("keystate").textContent = "Billed at $1 per 100 answers.";
  else if (hasKey) $("keystate").textContent = `Your ${providerName(model)} key is saved.`;
  else $("keystate").textContent = `No ${providerName(model)} key saved here, so the local server uses its own.`;
}

$("list").innerHTML = MODELS.map((model) => {
  const notes = model.provider + (model.ownKey ? ", own key" : "") + (model.isDefault ? ", default" : "");
  return `<label class="row"><input type="radio" name="model" value="${model.id}">` +
    `<span class="t"><b>${model.name}</b><small class="muted">${notes}</small></span>` +
    `<span class="a muted">${model.accuracy}%</span></label>`;
}).join("");

$("list").addEventListener("change", async (event) => {
  state.selected = event.target.value;
  update();
  showMessage("");
  try {
    await save({ selectedModel: state.selected });
  } catch {
    showMessage("Could not save your model choice.");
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
  if (!value) return showMessage("Enter an API key before saving.");
  state.keys[state.selected] = value;
  try {
    await save({ apiKeys: state.keys });
    update();
    showMessage("API key saved in extension storage.", true);
  } catch {
    delete state.keys[state.selected];
    showMessage("Could not save the API key.");
  }
});

$("remove").addEventListener("click", async () => {
  const old = state.keys[state.selected];
  delete state.keys[state.selected];
  try {
    await save({ apiKeys: state.keys });
    update();
    showMessage("API key removed.", true);
  } catch {
    state.keys[state.selected] = old;
    showMessage("Could not remove the API key.");
  }
});

chrome.storage.local.get(["selectedModel", "apiKeys"], (settings) => {
  if (chrome.runtime.lastError) {
    $("banner").hidden = false;
  } else {
    if (MODELS.some((model) => model.id === settings.selectedModel)) state.selected = settings.selectedModel;
    state.keys = settings.apiKeys || {};
  }
  const radio = $("list").querySelector(`input[value="${state.selected}"]`);
  if (radio) radio.checked = true;
  update();
});
