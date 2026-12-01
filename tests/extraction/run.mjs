// Scores saved extraction outputs. It makes no AI call and needs no key.
// Step 1 (on a machine that can reach the provider, from app/): OPENAI_API_KEY=... npm run assess-extraction -- <inputs dir> <out dir> [model id]
//   That command uses the product's own extraction prompt and client.
// Step 2: node tests/extraction/run.mjs --from <out dir> [--inputs <inputs dir>]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreRunDir, renderReport } from "./report.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(join(here, "config.json"), "utf8"));
const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const from = opt("--from");
if (!from) {
  console.error("Usage: node tests/extraction/run.mjs --from <out dir> [--inputs <inputs dir>]\nCreate the out dir first with: npm run assess-extraction -- <inputs dir> <out dir> [model id]");
  process.exit(2);
}
const inputsDir = opt("--inputs") ?? process.env.KAINOW_TEST_INPUTS ?? join(here, "inputs", "synthetic");

const rows = scoreRunDir(from, inputsDir, join(here, "expected"), config.thresholds);
if (!rows.length) { console.error(`No saved outputs found in ${from}`); process.exit(2); }
for (const r of rows) {
  console.log(
    `${r.failed ? "Failed" : r.pass ? "PASS" : "FAIL"} ${r.input}: supported ${(r.supported.rate * 100).toFixed(0)}%, ` +
      `expected captured ${r.captured.total ? (r.captured.rate * 100).toFixed(0) + "%" : "NOT SCORED"}` +
      (r.captured.missed.length ? `, missed ${r.captured.missed.join(",")}` : "") + (r.error ? `, error: ${r.error}` : ""),
  );
}
writeFileSync(join(from, "report.md"), renderReport(rows, config.thresholds, config.prices ?? {}), "utf8");
// Same shape the earlier runner wrote, so make-review.mjs and make-marking.mjs keep working.
mkdirSync(join(here, "out"), { recursive: true });
writeFileSync(join(here, "out", `run-${Date.now()}.json`), JSON.stringify(rows.map((r) => ({ file: r.input, model: r.model, supported: r.supported, captured: r.captured, pass: r.pass, items: r.items })), null, 2));
console.log(`Report written to ${join(from, "report.md")}`);
process.exit(rows.every((r) => r.pass) ? 0 : 1);
