# Extraction quality check

Checks AI extraction against meeting notes. Two thresholds from the handover (O16 / R19):

- **Supported proposals: 95%.** Every item's `source_quote` must appear verbatim in the input.
- **Expected items captured: 90%.** Each expected item's key phrase must appear in some quote the model returns.

## Running

Two steps. The first calls the provider, so run it on a machine that can reach it. The Kainow sandbox cannot.

```
cd app
export OPENAI_API_KEY=...             # your key, never committed, never printed
npm run build
npm run assess-extraction -- ../tests/extraction/inputs/synthetic /path/to/out [model id]   # default gpt-6.1-sol
cd ..
node tests/extraction/run.mjs --from /path/to/out      # scores the saved outputs, writes /path/to/out/report.md
```

`assess-extraction` sends each input through the product's own extraction prompt, token limit, timeout and client (`app/src/extraction/`), so the assessment cannot drift from the product. The text is read the way the product stores an uploaded note. One `<input>.json` is saved per input; a failed call is saved with `error` and the run goes on. Scoring reports it as Failed, never skipped.

`run.mjs --from` makes no AI call and needs no key. Use `--inputs <dir>` (or `KAINOW_TEST_INPUTS`) when the inputs are not the synthetic ones. `report.md` gives per-input and per-item-type results, the size bucket (under 5 items, 5-20, 21-40, plus a flag for inputs of 5,000-8,000 words) and pass or fail against 95% and 90%.

## Threshold policy

Per dataset: each input must meet 95% supported proposals and 90% expected items captured on its own. Pooling across datasets is not allowed (`config.json`: `thresholdScope`).

## Prompt

Quotes must include the whole clause that gives an item its meaning, including approval conditions and exceptions. This was added after gpt-6-luna quoted only part of a policy rule.

The prompt also requires one contiguous passage per quote. Quotes built from separate sections are not allowed; the scorer marks them unsupported.

## Human marking

Before any run, the two reviewers agree the expected items themselves. `make-reference-pack.mjs` writes `out/reference-pack/reference-pack.html` (each input's notes with every item's phrase marked, its draft items, and the deliberate non-items to decide) and `reference-marking.csv` (one row per item, a column for each reviewer, and one row per input for items the drafts missed). It needs no model run and no key.

`make-marking.mjs` creates a CSV for each run (the `out/run-*.json` file `run.mjs` writes). A reviewer marks every expected item as captured, partly captured or missed, by meaning, with a reason. The key-phrase matcher is only a rough proxy.

## What the score means

- An expected item may list `alsoKeys`: other phrases that count as capturing it, for an item the notes state in more than one place (in the discussion and again in the action list). Add one only after a person has confirmed the model's output captured the item by meaning.
- A drafted alternative phrase goes in `draftAlsoKeys`, which the scorer ignores. `make-review.mjs` lists each one on the review sheet, with whether a model quote contains it. When both reviewers confirm that quote captured the item by meaning, move the phrase by hand from `draftAlsoKeys` to `alsoKeys`; remove the ones they reject.
- Each `key` must appear exactly once in its input, so a match points at one passage. `score.test.mjs` checks this, and that every `alsoKeys` and `draftAlsoKeys` phrase is in the input.
- The key-phrase match is an automated proxy. It doesn't judge meaning. A human reviewer must still adjudicate the expected items (R19) before a pass counts.
- `expected/*.json` files are DRAFTS and are not adjudicated. `SET.md` lists the inputs (language, words, items, what each tests) and the passages written as deliberate non-items.
- Real meeting notes must stay outside the repo. Point `KAINOW_TEST_INPUTS` at a folder on your computer. `out/` is git-ignored.

## Model

`config.json` names `gpt-6.1-sol`, which the Product Owner confirmed on 7 November 2026 is on the provider list (`modelVerified` is `true`). The runner has called it from the Product Owner's computer on 7 November 2026 (see `docs/MVP-EXTRACTION-REVIEW-2026-11-07.md`). `gpt-6-luna` was dropped.

## Tests for the scoring code

```
node --test tests/extraction/score.test.mjs
```

## Cost in the report

The report header names provider, model, settings and run date; each input shows time, tokens and cost, with totals. Cost uses the product formula (`costMicroMyr`, read from `app/dist`, so build the app first). Prices are not in the repo. To get a cost, add to `config.json`: `"prices": { "<model id>": { "inputMicroUsdPerMillion": N, "outputMicroUsdPerMillion": N, "myrPerUsdMicro": N } }` (the product units: micro-USD per million tokens, micro-MYR per USD). Without a price the report says "Cost: not computed".
