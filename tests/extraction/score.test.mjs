import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreSupported, scoreCaptured, passes, normalise } from "./score.mjs";
import { scoreRunDir, renderReport, sizeBucket, storedForm } from "./report.mjs";

const input = "Orang B akan menyemak senarai pelajar.\nNo one should announce the new date.";

test("quote must appear verbatim, ignoring whitespace and case", () => {
  const r = scoreSupported(
    [
      { source_quote: "orang  B akan menyemak senarai pelajar." },
      { source_quote: "A made-up sentence." },
    ],
    input,
  );
  assert.equal(r.supported, 1);
  assert.deepEqual(r.unsupported, ["A made-up sentence."]);
});

test("a proposal with no quote is unsupported", () => {
  const r = scoreSupported([{ text: "no quote" }], input);
  assert.equal(r.supported, 0);
});

test("expected item is captured when a quote contains its key phrase", () => {
  const r = scoreCaptured(
    [
      { id: "A1", key: "menyemak" },
      { id: "A2", key: "eight timetable clashes" },
    ],
    [{ source_quote: "Orang B akan menyemak senarai pelajar." }],
  );
  assert.equal(r.captured, 1);
  assert.deepEqual(r.missed, ["A2"]);
});

test("an expected item is also captured by any of its alternative phrases, and not by none of them", () => {
  const expected = [{ id: "A2", key: "Orang C akan menghubungi", alsoKeys: ["Sahkan senarai pelajar"] }];
  const viaAlternative = scoreCaptured(expected, [{ source_quote: "Orang C: Sahkan senarai pelajar yang membayar yuran lewat." }]);
  assert.equal(viaAlternative.captured, 1);
  const viaKey = scoreCaptured(expected, [{ source_quote: "Orang C akan menghubungi bahagian kewangan." }]);
  assert.equal(viaKey.captured, 1);
  const neither = scoreCaptured(expected, [{ source_quote: "Orang B akan menyemak senarai pelajar." }]);
  assert.deepEqual(neither.missed, ["A2"]);
});

test("passes only when both thresholds are met", () => {
  const t = { supportedProposals: 0.95, expectedItemsCaptured: 0.9 };
  assert.equal(passes({ rate: 1 }, { rate: 0.9 }, t), true);
  assert.equal(passes({ rate: 0.94 }, { rate: 1 }, t), false);
  assert.equal(passes({ rate: 1 }, { rate: 0.89 }, t), false);
});

// ---- Scoring saved assessment outputs (run.mjs --from <dir>) ----

const thresholds = { supportedProposals: 0.95, expectedItemsCaptured: 0.9 };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "assess-"));
  const inputs = join(root, "inputs");
  const expected = join(root, "expected");
  const out = join(root, "out");
  for (const d of [inputs, expected, out]) mkdirSync(d);
  writeFileSync(join(inputs, "SYN-01-a.md"), "Orang B akan menyemak senarai pelajar.\nThe pilot is approved.\n");
  writeFileSync(join(inputs, "SYN-02-b.md"), "Sam will send the budget by Friday.\n");
  writeFileSync(join(inputs, "SYN-03-c.md"), "Lee will book the room.\n");
  writeFileSync(join(expected, "SYN-01.json"), JSON.stringify({ input: "SYN-01-a.md", items: [
    { id: "A1", kind: "action", key: "menyemak" }, { id: "D1", kind: "decision", key: "pilot is approved" } ] }));
  writeFileSync(join(expected, "SYN-02.json"), JSON.stringify({ input: "SYN-02-b.md", items: [{ id: "A1", kind: "action", key: "send the budget" }] }));
  writeFileSync(join(expected, "SYN-03.json"), JSON.stringify({ input: "SYN-03-c.md", items: [{ id: "A1", kind: "action", key: "book the room" }] }));
  const base = { provider: "openai", model: "m", settings: { maxOutputTokens: 1, timeoutMs: 1 }, startedAt: "t", ms: 1, usage: {}, meetingDate: null };
  const item = (kind, q) => ({ kind, text: "t", owner: null, due: null, due_event: null, alternatives: [], source_quote: q });
  writeFileSync(join(out, "SYN-01-a.json"), JSON.stringify({ ...base, input: "SYN-01-a.md", items: [
    item("action", "Orang B akan menyemak senarai pelajar."), item("decision", "The pilot is approved.") ] }));
  writeFileSync(join(out, "SYN-02-b.json"), JSON.stringify({ ...base, input: "SYN-02-b.md", items: [
    item("action", "Sam will send the budget by Friday."), item("risk", "A quote the model invented.") ] }));
  writeFileSync(join(out, "SYN-03-c.json"), JSON.stringify({ ...base, input: "SYN-03-c.md", items: [], error: "OpenAI returned 500" }));
  return { inputs, expected, out };
}

test("saved outputs are scored per input: pass, invented quote, and a saved error is Failed not skipped", () => {
  const f = fixture();
  const rows = scoreRunDir(f.out, f.inputs, f.expected, thresholds);
  const by = Object.fromEntries(rows.map((r) => [r.input, r]));
  assert.equal(rows.length, 3);
  assert.equal(by["SYN-01-a.md"].pass, true);
  assert.equal(by["SYN-02-b.md"].pass, false);
  assert.equal(by["SYN-02-b.md"].supported.rate, 0.5);
  assert.equal(by["SYN-03-c.md"].pass, false);
  assert.equal(by["SYN-03-c.md"].failed, true);
  assert.equal(by["SYN-03-c.md"].error, "OpenAI returned 500");
});

test("the report names item types, size buckets, the verdicts and the error", () => {
  const f = fixture();
  const rows = scoreRunDir(f.out, f.inputs, f.expected, thresholds);
  const md = renderReport(rows, thresholds);
  assert.match(md, /SYN-01-a\.md[^\n]*PASS/);
  assert.match(md, /SYN-02-b\.md[^\n]*FAIL/);
  assert.match(md, /SYN-03-c\.md[^\n]*Failed/);
  assert.match(md, /OpenAI returned 500/);
  assert.match(md, /decision/);
  assert.match(md, /action/);
  assert.match(md, /risk/);
  assert.match(md, /under 5 items/);
  assert.match(md, /95%/);
  assert.match(md, /90%/);
});

test("size buckets: under 5, 5 to 20, 21 to 40 expected items, with a flag for 5,000 to 8,000 words", () => {
  assert.equal(sizeBucket(4, 100).bucket, "short (under 5 items)");
  assert.equal(sizeBucket(5, 100).bucket, "5-20 items");
  assert.equal(sizeBucket(20, 100).bucket, "5-20 items");
  assert.equal(sizeBucket(21, 100).bucket, "21-40 items");
  assert.equal(sizeBucket(40, 100).bucket, "21-40 items");
  assert.equal(sizeBucket(10, 4999).longInput, false);
  assert.equal(sizeBucket(10, 5000).longInput, true);
  assert.equal(sizeBucket(10, 8000).longInput, true);
  assert.equal(sizeBucket(10, 8001).longInput, false);
});

test("the report names provider, settings, time and tokens, and says cost is not computed when there is no price", () => {
  const f = fixture();
  const rows = scoreRunDir(f.out, f.inputs, f.expected, thresholds);
  const md = renderReport(rows, thresholds);
  assert.match(md, /Provider: openai\. Model: m\. Settings: max output tokens 1, timeout 1 ms/);
  assert.match(md, /Totals: time 3 ms/);
  assert.match(md, /Cost: not computed \(no price for m in tests\/extraction\/config\.json\)/);
});

test("with a price the report shows the cost the product formula gives, per input and in total", () => {
  const f = fixture();
  const file = join(f.out, "SYN-01-a.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  saved.usage = { inputTokens: 1000000, cachedInputTokens: 0, outputTokens: 500000 };
  writeFileSync(file, JSON.stringify(saved));
  const rows = scoreRunDir(f.out, f.inputs, f.expected, thresholds);
  // 1M in at 2,000,000 micro-USD + 0.5M out at 8,000,000 micro-USD = USD 6; at 4.5 MYR per USD = MYR 27
  const prices = { m: { inputMicroUsdPerMillion: 2000000, outputMicroUsdPerMillion: 8000000, myrPerUsdMicro: 4500000 } };
  // A stand-in with the product formula's arithmetic for this case, so the test needs no built app.
  const costFn = (u, p) => (BigInt(u.inputTokens) * p.inputMicroUsdPerMillion + BigInt(u.outputTokens) * p.outputMicroUsdPerMillion) * p.myrPerUsdMicro / 1000000000000n;
  const md = renderReport(rows, thresholds, prices, { costFn });
  assert.match(md, /SYN-01-a\.md[^\n]*MYR 27\.0000/);
  assert.match(md, /Total cost: MYR 27\.0000/);
  assert.doesNotMatch(md, /not computed/);
});

test("quotes are scored against the text the model saw: a BOM and CRLF in the file do not matter", () => {
  const f = fixture();
  writeFileSync(join(f.inputs, "SYN-02-b.md"), "\ufeffSam will send\r\nthe budget by Friday.\r\n");
  const file = join(f.out, "SYN-02-b.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  saved.items = [{ ...saved.items[0], source_quote: "Sam will send\nthe budget by Friday." }];
  writeFileSync(file, JSON.stringify(saved));
  const row = scoreRunDir(f.out, f.inputs, f.expected, thresholds).find((r) => r.input === "SYN-02-b.md");
  assert.equal(row.supported.rate, 1);
  // with sentText saved, that text is used even if the file has since changed
  saved.sentText = "Different text holding Sam will send\nthe budget by Friday. only";
  writeFileSync(file, JSON.stringify(saved));
  writeFileSync(join(f.inputs, "SYN-02-b.md"), "unrelated");
  const row2 = scoreRunDir(f.out, f.inputs, f.expected, thresholds).find((r) => r.input === "SYN-02-b.md");
  assert.equal(row2.supported.rate, 1);
});

test("an unbuilt app does not stop the report: it says cost is not computed and why", () => {
  const f = fixture();
  const file = join(f.out, "SYN-01-a.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  saved.usage = { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 };
  writeFileSync(file, JSON.stringify(saved));
  const rows = scoreRunDir(f.out, f.inputs, f.expected, thresholds);
  const prices = { m: { inputMicroUsdPerMillion: 1, outputMicroUsdPerMillion: 1, myrPerUsdMicro: 1 } };
  const md = renderReport(rows, thresholds, prices, { costModulePath: join(f.out, "missing", "cost.js") });
  assert.match(md, /Cost: not computed \(app\/dist\/spend\/cost\.js not found: build the app with `cd app && npx tsc -p tsconfig\.json`\)/);
  assert.match(md, /SYN-01-a\.md/);
  assert.match(md, /## By item type/);
});

function pricedFixture() {
  const f = fixture();
  const file = join(f.out, "SYN-01-a.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  saved.usage = { inputTokens: 10, cachedInputTokens: 20, outputTokens: 5 };
  writeFileSync(file, JSON.stringify(saved));
  return { f, rows: scoreRunDir(f.out, f.inputs, f.expected, thresholds) };
}
const goodPrice = { m: { inputMicroUsdPerMillion: 1, outputMicroUsdPerMillion: 1, myrPerUsdMicro: 1 } };

test("usage the cost formula refuses shows invalid usage for that row and the report still renders", () => {
  const { rows } = pricedFixture();
  const costFn = () => { throw new RangeError("cachedInputTokens cannot be more than inputTokens"); };
  const md = renderReport(rows, thresholds, goodPrice, { costFn });
  assert.match(md, /SYN-01-a\.md[^\n]*cost: invalid usage/);
  assert.match(md, /## By size/);
});

test("a SyntaxError from the formula is also invalid usage", () => {
  const { rows } = pricedFixture();
  const md = renderReport(rows, thresholds, goodPrice, { costFn: () => { throw new SyntaxError("x"); } });
  assert.match(md, /cost: invalid usage/);
});

test("a bad price value says the price is invalid and the report still renders", () => {
  const { rows } = pricedFixture();
  const bad = { m: { inputMicroUsdPerMillion: "abc", outputMicroUsdPerMillion: 1, myrPerUsdMicro: 1 } };
  const md = renderReport(rows, thresholds, bad, { costFn: () => 1n });
  assert.match(md, /Cost: not computed \(invalid price for m in tests\/extraction\/config\.json\)/);
  assert.match(md, /## By size/);
});

test("a cost.js that exists but fails to load is not reported as not found", () => {
  const { f, rows } = pricedFixture();
  const broken = join(f.out, "cost.js");
  writeFileSync(broken, 'require("no-such-package-for-this-test");');
  const md = renderReport(rows, thresholds, goodPrice, { costModulePath: broken });
  assert.match(md, /Cost: not computed \(could not load app\/dist\/spend\/cost\.js: Cannot find module 'no-such-package-for-this-test'/);
  assert.doesNotMatch(md, /build the app/);
});

// ---- The assessment set (SET.md): draft references match their inputs ----

const setDir = dirname(fileURLToPath(import.meta.url));
const setInputs = join(setDir, "inputs", "synthetic");
const setExpected = join(setDir, "expected");
const setWords = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);

function readMatrix() {
  const rows = new Map();
  for (const line of readFileSync(join(setDir, "SET.md"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\| (SYN-\d\d) \| ([^|]+?) \| ([^|]+?) \| (\d+) \| (\d+) \|/);
    if (m) rows.set(m[1], { file: m[2], language: m[3], words: Number(m[4]), items: Number(m[5]), line });
  }
  return rows;
}

test("assessment set: every key is found exactly once in its input, every alsoKeys and draftAlsoKeys phrase at least once", () => {
  const files = readdirSync(setExpected).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 12, `at least 12 expected files, found ${files.length}`);
  for (const f of files) {
    const exp = JSON.parse(readFileSync(join(setExpected, f), "utf8"));
    assert.equal(exp.status, "DRAFT, not adjudicated", `${f}: status`);
    assert.equal(exp.input.slice(0, 6), f.slice(0, 6), `${f}: input file belongs to this id`);
    const text = normalise(storedForm(readFileSync(join(setInputs, exp.input), "utf8")));
    const ids = new Set();
    for (const item of exp.items) {
      assert.ok(!ids.has(item.id), `${f}: duplicate id ${item.id}`);
      ids.add(item.id);
      assert.ok(["decision", "action", "question", "risk"].includes(item.kind), `${f} ${item.id}: kind ${item.kind}`);
      for (const k of [item.key, ...(item.alsoKeys ?? []), ...(item.draftAlsoKeys ?? [])]) {
        assert.ok(typeof k === "string" && k.trim(), `${f} ${item.id}: empty key`);
        assert.ok(text.includes(normalise(k)), `${f} ${item.id}: "${k}" is not in ${exp.input}`);
      }
      const times = text.split(normalise(item.key)).length - 1;
      assert.equal(times, 1, `${f} ${item.id}: key "${item.key}" appears ${times} times; a key must be distinctive`);
    }
  }
});

test("assessment set: SET.md lists every input with its word count (within 5%) and item count", () => {
  const matrix = readMatrix();
  const files = readdirSync(setExpected).filter((f) => f.endsWith(".json"));
  assert.deepEqual([...matrix.keys()].sort(), files.map((f) => f.slice(0, 6)).sort(), "SET.md rows match the expected files");
  for (const f of files) {
    const exp = JSON.parse(readFileSync(join(setExpected, f), "utf8"));
    const row = matrix.get(f.slice(0, 6));
    assert.equal(row.file, exp.input, `${f}: SET.md file name`);
    const words = setWords(storedForm(readFileSync(join(setInputs, exp.input), "utf8")));
    assert.ok(Math.abs(words - row.words) <= row.words * 0.05, `${f}: ${words} words, SET.md says ${row.words}`);
    assert.equal(exp.items.length, row.items, `${f}: item count`);
  }
});

test("assessment set: coverage rules hold (languages, long inputs, size buckets, non-commitments)", () => {
  const rows = [...readMatrix().values()].map((r) => ({ ...r, ...sizeBucket(r.items, r.words) }));
  for (const lang of ["English", "Bahasa Melayu", "Mixed"]) {
    assert.ok(rows.filter((r) => r.language === lang).length >= 3, `${lang} at least 3 times`);
  }
  assert.ok(rows.filter((r) => r.longInput).length >= 3, "at least 3 inputs of 5,000-8,000 words");
  assert.ok(rows.filter((r) => r.items < 5).length >= 2, "at least 2 short meetings under 5 items");
  assert.ok(rows.filter((r) => r.bucket === "21-40 items").length >= 1, "at least one input with 21-40 items");
  // A row that claims non-commitments quotes them: "non-commitments ("phrase", "phrase")". Each phrase must be in that input.
  const withNonCommitments = rows.filter((r) => /non-commitments \(/i.test(r.line));
  assert.ok(withNonCommitments.length >= 2, "at least 2 inputs with non-commitments");
  for (const r of withNonCommitments) {
    const list = r.line.match(/non-commitments \(([^)]*)\)/i)[1];
    const phrases = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    assert.ok(phrases.length >= 1, `${r.file}: no non-commitment phrase quoted in SET.md`);
    const text = normalise(storedForm(readFileSync(join(setInputs, r.file), "utf8")));
    for (const p of phrases) assert.ok(text.includes(normalise(p)), `${r.file}: non-commitment "${p}" is not in the input`);
  }
});

