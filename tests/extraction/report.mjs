// Scores saved assessment outputs (written by `npm run assess-extraction`). No network access.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { scoreSupported, scoreCaptured, passes } from "./score.mjs";

export function sizeBucket(expectedCount, words) {
  const bucket = expectedCount < 5 ? "short (under 5 items)" : expectedCount <= 20 ? "5-20 items" : expectedCount <= 40 ? "21-40 items" : "over 40 items";
  return { bucket, longInput: words >= 5000 && words <= 8000 };
}

const wordCount = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
const pct = (r) => `${(r * 100).toFixed(0)}%`;

export function scoreRunDir(outDir, inputsDir, expectedDir, thresholds) {
  const rows = [];
  for (const f of readdirSync(outDir).filter((n) => n.endsWith(".json")).sort()) {
    const saved = JSON.parse(readFileSync(join(outDir, f), "utf8"));
    if (typeof saved.input !== "string") continue;
    const id = saved.input.slice(0, 6);
    const inputPath = join(inputsDir, saved.input);
    const text = existsSync(inputPath) ? readFileSync(inputPath, "utf8") : null;
    const expPath = join(expectedDir, `${id}.json`);
    const expected = existsSync(expPath) ? JSON.parse(readFileSync(expPath, "utf8")).items : null;
    const items = saved.items ?? [];
    const row = { input: saved.input, model: saved.model, items, error: saved.error ?? null, failed: false, notes: [] };
    row.words = text === null ? 0 : wordCount(text);
    Object.assign(row, sizeBucket(expected ? expected.length : 0, row.words));
    row.supported = text === null ? { total: items.length, supported: 0, rate: 0, unsupported: [] } : scoreSupported(items, text);
    row.captured = expected ? scoreCaptured(expected, items) : { total: 0, captured: 0, rate: 0, missed: [] };
    row.byKind = {};
    for (const it of items) {
      const k = (row.byKind[it.kind] ??= { proposed: 0, supported: 0 });
      k.proposed++;
      if (scoreSupported([it], text ?? "").supported) k.supported++;
    }
    row.expectedByKind = {};
    for (const e of expected ?? []) {
      const k = (row.expectedByKind[e.kind] ??= { total: 0, captured: 0 });
      k.total++;
      if (!row.captured.missed.includes(e.id)) k.captured++;
    }
    if (saved.error) { row.failed = true; row.notes.push(`call failed: ${saved.error}`); }
    if (text === null) { row.failed = true; row.notes.push("input file not found"); }
    if (!expected) { row.failed = true; row.notes.push("no expected file: NOT SCORED"); }
    row.pass = !row.failed && row.captured.total > 0 && passes(row.supported, row.captured, thresholds);
    rows.push(row);
  }
  return rows;
}

export function renderReport(rows, thresholds) {
  const L = [];
  const verdict = (r) => (r.failed ? "Failed" : r.pass ? "PASS" : "FAIL");
  L.push("# Extraction assessment report", "");
  L.push(`Each input must reach ${pct(thresholds.supportedProposals)} supported proposals and ${pct(thresholds.expectedItemsCaptured)} expected items captured on its own.`, "");
  L.push(`Result: ${rows.filter((r) => r.pass).length} of ${rows.length} inputs pass.`, "");
  L.push("## Per input", "", "| Input | Model | Size | Words | Supported | Captured | Verdict |", "|---|---|---|---|---|---|---|");
  for (const r of rows) {
    const cap = r.captured.total ? `${pct(r.captured.rate)} (${r.captured.captured}/${r.captured.total})` : "NOT SCORED";
    const sup = r.error ? "n/a" : `${pct(r.supported.rate)} (${r.supported.supported}/${r.supported.total})`;
    L.push(`| ${r.input} | ${r.model ?? ""} | ${r.bucket}${r.longInput ? " + long input (5,000-8,000 words)" : ""} | ${r.words} | ${sup} | ${cap} | ${verdict(r)} |`);
  }
  L.push("");
  for (const r of rows) {
    const bits = [...r.notes];
    if (r.supported.unsupported.length) bits.push(`unsupported quotes: ${r.supported.unsupported.map((q) => JSON.stringify(q)).join("; ")}`);
    if (r.captured.missed.length) bits.push(`missed: ${r.captured.missed.join(", ")}`);
    if (bits.length) L.push(`- ${r.input}: ${bits.join(" | ")}`);
  }
  L.push("", "## By item type", "", "| Item type | Proposed | Supported | Expected | Captured |", "|---|---|---|---|---|");
  const kinds = new Set(rows.flatMap((r) => [...Object.keys(r.byKind), ...Object.keys(r.expectedByKind)]));
  for (const k of [...kinds].sort()) {
    const sum = (f, g) => rows.reduce((n, r) => n + (r[f][k]?.[g] ?? 0), 0);
    L.push(`| ${k} | ${sum("byKind", "proposed")} | ${sum("byKind", "supported")} | ${sum("expectedByKind", "total")} | ${sum("expectedByKind", "captured")} |`);
  }
  L.push("", "## By size", "", "| Size | Inputs | Passing |", "|---|---|---|");
  const buckets = new Map();
  for (const r of rows) { const b = buckets.get(r.bucket) ?? { n: 0, ok: 0 }; b.n++; if (r.pass) b.ok++; buckets.set(r.bucket, b); }
  for (const [b, v] of buckets) L.push(`| ${b} | ${v.n} | ${v.ok} |`);
  const long = rows.filter((r) => r.longInput);
  L.push("", `Inputs of 5,000-8,000 words: ${long.length ? long.map((r) => `${r.input} (${verdict(r)})`).join(", ") : "none in this run"}`, "");
  L.push("The captured score is an automated key-phrase proxy; a person still adjudicates the expected items (R19).", "");
  return L.join("\n");
}
