// Builds the reference-agreement pack for the two reviewers (runbook Task 15, step 1): before any model run, the
// Product Owner and the second reviewer agree what each input's expected items are.
// Usage: node tests/extraction/make-reference-pack.mjs [outDir]
// Writes (git-ignored) <outDir>/reference-pack.html, to read or print, and <outDir>/reference-marking.csv, to mark.
// Default outDir: tests/extraction/out/reference-pack.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2] ?? join(here, "out", "reference-pack");
const inputsDir = join(here, "inputs", "synthetic");

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const csv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const KIND = { decision: "Decision", action: "Action", question: "Question", risk: "Risk" };

/** The matrix row and the "Deliberate non-items" bullet for each input, from SET.md. */
function readSet() {
  const set = readFileSync(join(here, "SET.md"), "utf8");
  const rows = new Map();
  for (const line of set.split("\n")) {
    const m = /^\| (SYN-\d\d) \| [^|]+ \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/.exec(line);
    if (m) rows.set(m[1], { language: m[2].trim(), words: m[3].trim(), items: m[4].trim(), meeting: m[6].trim(), tests: m[7].trim() });
  }
  const nonItems = new Map();
  const part = set.split("## Deliberate non-items")[1] ?? "";
  for (const line of part.split("\n")) {
    const m = /^- (SYN-\d\d): (.*)$/.exec(line);
    if (m) nonItems.set(m[1], m[2]);
  }
  return { rows, nonItems };
}

/** The input text as HTML paragraphs, with each item's key phrase marked and labelled with the item's id. */
function markedInput(text, items) {
  const marks = [];
  for (const it of items) {
    for (const [phrase, tag] of [[it.key, it.id], ...(it.draftAlsoKeys ?? []).map((p) => [p, `${it.id} (repeat?)`]), ...(it.alsoKeys ?? []).map((p) => [p, `${it.id} (repeat)`])]) {
      const at = text.indexOf(phrase);
      if (at >= 0) marks.push({ at, end: at + phrase.length, tag, main: tag === it.id });
    }
  }
  marks.sort((a, b) => a.at - b.at || b.end - a.end);
  let html = "";
  let pos = 0;
  for (const m of marks) {
    if (m.at < pos) continue; // overlapping phrase: the first one wins
    html += esc(text.slice(pos, m.at));
    html += `<mark class="${m.main ? "key" : "also"}">${esc(text.slice(m.at, m.end))}<sup>${esc(m.tag)}</sup></mark>`;
    pos = m.end;
  }
  html += esc(text.slice(pos));
  return html.split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("\n");
}

/** The line of the input that holds the phrase, for the marking sheet. */
function contextLine(text, phrase) {
  const at = text.indexOf(phrase);
  if (at < 0) return "";
  const start = text.lastIndexOf("\n", at) + 1;
  const end = text.indexOf("\n", at);
  return text.slice(start, end < 0 ? undefined : end).trim();
}

const { rows, nonItems } = readSet();
const files = readdirSync(join(here, "expected")).filter((f) => /^SYN-\d\d\.json$/.test(f)).sort();
const header = [
  "input", "item_id", "kind", "key_phrase", "owner", "due", "repeat_phrases_to_confirm", "line_in_notes",
  "PO_agrees", "reviewer_agrees", "change_kind", "change_owner", "change_due", "notes",
];
const lines = [header.join(",")];
const sections = [];
let total = 0;

for (const f of files) {
  const exp = JSON.parse(readFileSync(join(here, "expected", f), "utf8"));
  const id = f.slice(0, 6);
  const text = readFileSync(join(inputsDir, exp.input), "utf8");
  const row = rows.get(id) ?? {};
  total += exp.items.length;
  for (const it of exp.items) {
    lines.push([
      id, it.id, KIND[it.kind] ?? it.kind, it.key, it.owner ?? "(none stated)", it.due ?? "(none stated)",
      (it.draftAlsoKeys ?? []).join(" | "), contextLine(text, it.key), "", "", "", "", "", "",
    ].map(csv).join(","));
  }
  lines.push([id, "MISSING", "", "", "", "", "", "", "", "", "", "", "", "Items the drafts missed, one per line: kind, wording, owner, due"].map(csv).join(","));
  const tableRows = exp.items.map((it) => `<tr><td>${esc(it.id)}</td><td>${esc(KIND[it.kind] ?? it.kind)}</td><td>${esc(it.key)}</td><td>${esc(it.owner ?? "(none stated)")}</td><td>${esc(it.due ?? "(none stated)")}</td><td>${(it.draftAlsoKeys ?? []).map(esc).join("<br>")}</td></tr>`).join("\n");
  sections.push(`<section>
<h2>${esc(id)}: ${esc(row.meeting ?? exp.input)}</h2>
<p class="meta">${esc(row.language ?? "")} · ${esc(row.words ?? "?")} words · ${exp.items.length} draft items · file <code>${esc(exp.input)}</code> · status: ${esc(exp.status)}</p>
<p><b>What it tests:</b> ${esc(row.tests ?? "")}</p>
${nonItems.has(id) ? `<p><b>Deliberately not items</b> (decide the borderline ones): ${esc(nonItems.get(id))}</p>` : ""}
<table><thead><tr><th>Id</th><th>Kind</th><th>Key phrase (where it is in the notes)</th><th>Owner</th><th>Due</th><th>Repeat phrases to confirm</th></tr></thead><tbody>
${tableRows}
</tbody></table>
<details open><summary>The notes, with each item's phrase marked</summary><div class="notes">
${markedInput(text, exp.items)}
</div></details>
</section>`);
}

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kainow assessment set: reference agreement pack</title>
<style>
body{font:15px/1.55 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1d1d1f}
h1{font-size:1.6rem}h2{font-size:1.25rem;margin-top:2.5rem;border-top:2px solid #ccc;padding-top:1rem}
table{border-collapse:collapse;width:100%;margin:.75rem 0;font-size:.9rem}th,td{border:1px solid #bbb;padding:.3rem .45rem;vertical-align:top;text-align:left}
th{background:#eee}.meta{color:#555}.notes{background:#fafafa;border:1px solid #ddd;padding:.5rem 1rem;font-size:.92rem}
mark.key{background:#ffe58a}mark.also{background:#d7ecff}sup{font-weight:700;margin-left:.15rem}
@media print{details{display:block}section{break-before:page}}
</style></head><body>
<h1>Assessment set: agreeing the expected items</h1>
<p>Kainow is checked against ${files.length} invented meeting notes (${total} draft expected items). Before any AI run is scored, <b>two people agree</b> what a careful person would take from each set of notes: the Product Owner and one reviewer. Nothing here is real: people appear by role or as "Orang A"-style placeholders.</p>
<h2 style="border:0;margin-top:1rem">How to review</h2>
<ol>
<li>Read each set of notes (below each table). The <mark class="key">yellow</mark> phrase marks where each draft item is; a <mark class="also">blue</mark> phrase is the same item stated again (for example in an action table).</li>
<li>For each item, in <code>reference-marking.csv</code> (opens in Excel), put <b>Y</b> or <b>N</b> in your column (<code>PO_agrees</code> or <code>reviewer_agrees</code>). If the kind, owner or due date is wrong, write the right one in the <code>change_</code> column.</li>
<li><b>Kinds:</b> a <i>decision</i> is something the meeting settled; an <i>action</i> is work someone must do; a <i>question</i> is left open for an answer; a <i>risk</i> is something that may go wrong. Conditions and policies are not actions.</li>
<li><b>Owners and dates:</b> only as the notes state them. If the notes name no owner or date, the answer is "(none stated)": an invented owner or date is an error.</li>
<li><b>Not items:</b> hopes and maybes ("we might", "someone should", "it would be nice"), general encouragement, and corrections to earlier minutes are not items. Each input lists the ones written on purpose; decide the borderline ones it names.</li>
<li><b>Repeat phrases:</b> confirm that each blue phrase is really the same item. Only confirmed ones count when scoring.</li>
<li>Anything the drafts missed goes in that input's <code>MISSING</code> row.</li>
</ol>
<p>Where you two disagree, talk it through and record the agreed answer. Claude then updates the expected files and marks each one <i>Agreed &lt;date&gt; by two reviewers</i>.</p>
${sections.join("\n")}
</body></html>
`;

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "reference-pack.html"), html);
writeFileSync(join(outDir, "reference-marking.csv"), "﻿" + lines.join("\r\n") + "\r\n");
console.log(`${files.length} inputs, ${total} items: ${join(outDir, "reference-pack.html")} and reference-marking.csv`);
