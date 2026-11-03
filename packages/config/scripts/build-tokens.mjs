// Generates tokens.css (CSS variables for the dark and light themes) from tokens/tokens.json.
// `--check` fails when the committed file is stale instead of writing it.
import { readFileSync, writeFileSync } from "node:fs";

const tokens = JSON.parse(readFileSync(new URL("../tokens/tokens.json", import.meta.url), "utf8"));
const out = new URL("../tokens.css", import.meta.url);

const vars = (obj, indent) =>
  Object.entries(obj)
    .filter(([k]) => !k.startsWith("$"))
    .map(([k, v]) => `${indent}--color-${k}: ${v};`)
    .join("\n");

const css = `/* Generated from tokens/tokens.json by scripts/build-tokens.mjs. Do not edit. */
:root,
:root[data-theme="dark"] {
${vars(tokens.color, "  ")}
}

:root[data-theme="light"] {
${vars(tokens.colorLight, "  ")}
}

@media (prefers-color-scheme: light) {
  :root:not([data-theme="dark"]) {
${vars(tokens.colorLight, "    ")}
  }
}
`;

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(out, "utf8");
  } catch {}
  // Git may check the file out with CRLF on Windows; the content is what matters.
  if (current.replace(/\r\n/g, "\n") !== css) {
    console.error("tokens.css is stale; run `pnpm --filter @arena/config build`.");
    process.exit(1);
  }
} else {
  writeFileSync(out, css);
}
