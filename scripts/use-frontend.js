// Copies frontends/<A|B> into extension/, the folder Chrome loads.

const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const variant = (process.argv[2] || "").toUpperCase();
const source = path.join(root, "frontends", variant);
const target = path.join(root, "extension");

if (!variant || !fs.existsSync(path.join(source, "manifest.json"))) {
  const available = fs.readdirSync(path.join(root, "frontends")).join(", ");
  console.error(`Usage: node scripts/use-frontend.js <variant>. Available: ${available}`);
  process.exit(1);
}

fs.rmSync(target, { recursive: true, force: true });
// Chrome rejects files starting with "_".
fs.cpSync(source, target, {
  recursive: true,
  filter: (file) => !/^[_.]/.test(path.basename(file)) || file === source
});

console.log(`Front end ${variant} is now in extension/.`);
console.log("Reload the extension in chrome://extensions, then refresh the ChatGPT tab.");
