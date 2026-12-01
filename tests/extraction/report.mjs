// Scores saved assessment outputs (written by `npm run assess-extraction`). No network access.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { scoreSupported, scoreCaptured, passes } from "./score.mjs";

export function sizeBucket(expectedCount, words) {
  const bucket = expectedCount < 5 ? "short (under 5 items)" : expectedCount <= 20 ? "5-20 items" : expectedCount <= 40 ? "21-40 items" : "over 40 items";
  return { bucket, longInput: words >= 5000 && words <= 8000 };
}

// The note text as the product stores it: the same steps as normaliseText in app/src/notes/text.ts (BOM, CRLF/CR to LF, NFC).
export const storedForm = (raw) => (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).replace(/\r\n?/g, "\n").normalize("NFC");

// Cost uses the product's own formula (costMicroMyr in app/src/spend/cost.ts) from the compiled app/dist.
// Prices are in config.json under "prices", in the product's units: micro-USD per million tokens, micro-MYR per USD.
const DEFAULT_COST_MODULE = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "app", "dist", "spend", "cost.js");
const COST_JS = "app/dist/spend/cost.js";
// Returns { fn } (the product's costMicroMyr) or { note } saying why cost cannot be computed.
function productCost(path) {
  try {
    return { fn: createRequire(import.meta.url)(path).costMicroMyr };
  } catch (e) {
    const first = String(e?.message ?? e).split("\n")[0];
    // Only the cost module itself being absent means "not built"; a missing dependency of it is a different fault.
    if (e?.code === "MODULE_NOT_FOUND" && first.includes(path)) {
      return { note: `Cost: not computed (${COST_JS} not found: build the app with \`cd app && npx tsc -p tsconfig.json\`)` };
    }
    return { note: `Cost: not computed (could not load ${COST_JS}: ${first})` };
  }
}
// The product's price shape from a config entry; null when a value is not a whole number.
function parsePrice(price) {
  try {
    const big = (v) => BigInt(v ?? 0);
    return {
      inputMicroUsdPerMillion: big(price.inputMicroUsdPerMillion),
      cachedInputMicroUsdPerMillion: big(price.cachedInputMicroUsdPerMillion ?? price.inputMicroUsdPerMillion),
      cacheWriteMicroUsdPerMillion: big(price.cacheWriteMicroUsdPerMillion),
      outputMicroUsdPerMillion: big(price.outputMicroUsdPerMillion),
      myrPerUsdMicro: big(price.myrPerUsdMicro),
    };
  } catch {
    return null;
  }
}
// null: nothing to price. "invalid": usage the product formula refuses. Otherwise micro-MYR.
function costOf(usage, prices, costFn) {
  if (!prices || !usage) return null;
  try {
    return costFn({ inputTokens: usage.inputTokens ?? 0, cachedInputTokens: usage.cachedInputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 }, prices);
  } catch (e) {
    if (e instanceof RangeError || e instanceof TypeError || e instanceof SyntaxError) return "invalid";
    throw e;
  }
}
const myr = (micro) => `MYR ${(Number(micro) / 1e6).toFixed(4)}`;

const wordCount = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
const pct = (r) => `${(r * 100).toFixed(0)}%`;

export function scoreRunDir(outDir, inputsDir, expectedDir, thresholds) {
  const rows = [];
  for (const f of readdirSync(outDir).filter((n) => n.endsWith(".json")).sort()) {
    const saved = JSON.parse(readFileSync(join(outDir, f), "utf8"));
    if (typeof saved.input !== "string") continue;
    const id = saved.input.slice(0, 6);
    const inputPath = join(inputsDir, saved.input);
    const text = typeof saved.sentText === "string" ? saved.sentText : existsSync(inputPath) ? storedForm(readFileSync(inputPath, "utf8")) : null;
    const expPath = join(expectedDir, `${id}.json`);
    const expected = existsSync(expPath) ? JSON.parse(readFileSync(expPath, "utf8")).items : null;
    const items = saved.items ?? [];
    const row = { input: saved.input, model: saved.model, provider: saved.provider, settings: saved.settings, startedAt: saved.startedAt, ms: saved.ms ?? null, usage: saved.usage ?? null, items, error: saved.error ?? null, failed: false, notes: [] };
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

export function renderReport(rows, thresholds, prices = {}, opts = {}) {
  const L = [];
  const loaded = opts.costFn ? { fn: opts.costFn } : productCost(opts.costModulePath ?? DEFAULT_COST_MODULE);
  const costFn = loaded.fn;
  const parsed = {};
  const badPrice = [];
  for (const [m, price] of Object.entries(prices)) { parsed[m] = parsePrice(price); if (!parsed[m]) badPrice.push(m); }
  const verdict = (r) => (r.failed ? "Failed" : r.pass ? "PASS" : "FAIL");
  L.push("# Extraction assessment report", "");
  L.push(`Each input must reach ${pct(thresholds.supportedProposals)} supported proposals and ${pct(thresholds.expectedItemsCaptured)} expected items captured on its own.`, "");
  const first = rows.find((r) => r.model) ?? {};
  const settings = first.settings ? `max output tokens ${first.settings.maxOutputTokens}, timeout ${first.settings.timeoutMs} ms` : "not recorded";
  const dates = rows.map((r) => r.startedAt).filter(Boolean).sort();
  L.push(`Provider: ${first.provider ?? "not recorded"}. Model: ${first.model ?? "not recorded"}. Settings: ${settings}. Run: ${dates[0] ?? "not recorded"}.`, "");
  L.push(`Result: ${rows.filter((r) => r.pass).length} of ${rows.length} inputs pass.`, "");
  L.push("## Per input", "", "| Input | Model | Size | Words | Supported | Captured | Time | Tokens in/out | Cost | Verdict |", "|---|---|---|---|---|---|---|---|---|---|");
  let totalMs = 0, totalIn = 0, totalOut = 0, totalCost = 0n, priced = true;
  for (const r of rows) {
    const cap = r.captured.total ? `${pct(r.captured.rate)} (${r.captured.captured}/${r.captured.total})` : "NOT SCORED";
    const sup = r.error ? "n/a" : `${pct(r.supported.rate)} (${r.supported.supported}/${r.supported.total})`;
    const cost = costFn ? costOf(r.usage, parsed[r.model], costFn) : null;
    totalMs += r.ms ?? 0;
    if (r.usage) { totalIn += r.usage.inputTokens ?? 0; totalOut += r.usage.outputTokens ?? 0; }
    if (cost === null) priced = priced && !r.usage;
    else if (cost === "invalid") priced = false;
    else totalCost += cost;
    L.push(`| ${r.input} | ${r.model ?? ""} | ${r.bucket}${r.longInput ? " + long input (5,000-8,000 words)" : ""} | ${r.words} | ${sup} | ${cap} | ${r.ms ?? "n/a"} ms | ${r.usage ? `${r.usage.inputTokens}/${r.usage.outputTokens}` : "n/a"} | ${cost === null ? "n/a" : cost === "invalid" ? "cost: invalid usage" : myr(cost)} | ${verdict(r)} |`);
  }
  L.push("", `Totals: time ${totalMs} ms, tokens ${totalIn} in / ${totalOut} out.`);
  const models = [...new Set(rows.map((r) => r.model).filter(Boolean))];
  const unpriced = models.filter((m) => !prices[m]);
  const badUsed = badPrice.filter((m) => models.includes(m));
  if (!costFn && models.some((m) => prices[m])) L.push("", loaded.note);
  else if (badUsed.length) L.push("", ...badUsed.map((m) => `Cost: not computed (invalid price for ${m} in tests/extraction/config.json).`));
  else if (unpriced.length) L.push("", ...unpriced.map((m) => `Cost: not computed (no price for ${m} in tests/extraction/config.json).`));
  else L.push("", `Total cost: ${myr(totalCost)}${priced ? "" : " (some inputs had no usage recorded)"}.`);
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
