// Turns a run output file into a CSV review sheet for the human reviewer.
// Usage: node tests/extraction/make-review.mjs <run-output.json> [inputsDir]
// Writes tests/extraction/out/review-<name>.csv (git-ignored).
// After the model's items, one row per drafted alternative phrase (`draftAlsoKeys` in expected/<id>.json):
// the reviewers confirm it (draft_confirmed) before it is moved by hand to `alsoKeys`, where it counts.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { normalise } from "./score.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [runPath, inputsArg] = process.argv.slice(2);
if (!runPath) {
  console.error("Usage: node make-review.mjs <run-output.json> [inputsDir]");
  process.exit(1);
}
const inputsDir = inputsArg ?? join(here, "inputs", "synthetic");
const rows = JSON.parse(readFileSync(runPath, "utf8"));

const csv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const header = [
  "file", "model", "item_no", "kind", "text", "owner", "due", "source_quote",
  "quote_verbatim", "classification_ok", "owner_ok", "conditional_ok",
  "duplicate_of", "reviewer_notes",
  "expected_id", "draft_also_key", "draft_in_a_quote", "draft_confirmed",
];
const lines = [header.join(",")];

for (const r of rows) {
  const inputPath = join(inputsDir, r.file);
  const input = existsSync(inputPath) ? normalise(readFileSync(inputPath, "utf8")) : null;
  r.items.forEach((it, i) => {
    const verbatim = input === null ? "INPUT MISSING" : input.includes(normalise(it.source_quote ?? "")) ? "yes" : "NO";
    lines.push([
      r.file, r.model, i + 1, it.kind, it.text, it.owner ?? "", it.due ?? "", it.source_quote,
      verbatim, "", "", "", "", "", "", "", "", "",
    ].map(csv).join(","));
  });
  const expectedPath = join(here, "expected", `${r.file.slice(0, 6)}.json`);
  const expected = existsSync(expectedPath) ? JSON.parse(readFileSync(expectedPath, "utf8")).items : [];
  for (const e of expected) {
    for (const phrase of e.draftAlsoKeys ?? []) {
      const quotes = r.items.map((it) => it.source_quote ?? "").filter((q) => normalise(q).includes(normalise(phrase)));
      lines.push([
        r.file, r.model, "", e.kind, `Confirm draft phrase for expected ${e.id} (key: ${e.key})`, e.owner ?? "", e.due ?? "",
        quotes.join(" || "), "", "", "", "", "", "",
        e.id, phrase, quotes.length ? "yes" : "no", "",
      ].map(csv).join(","));
    }
  }
}

mkdirSync(join(here, "out"), { recursive: true });
const outPath = join(here, "out", `review-${basename(runPath).replace(/\.json$/, "")}.csv`);
writeFileSync(outPath, lines.join("\n") + "\n", "utf8");
console.log(`Wrote ${lines.length - 1} rows (model items and draft phrases to confirm) to ${outPath}`);
