import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Provider } from '../ai/keys';
import { readUpload } from '../notes/readers';
import { ModelBadResponse, type ModelClient, type RawItem } from './model';
import { EXTRACTION_SYSTEM_PROMPT, MAX_OUTPUT_TOKENS, REQUEST_TIMEOUT_MS } from './prompt';

export interface AssessOptions {
  client: ModelClient;
  provider: Provider;
  modelId: string;
  inputsDir: string;
  outDir: string;
  /** Called after each input, for progress lines. */
  onDone?: (file: string, saved: SavedOutput) => void;
}

/** One saved output: the file `tests/extraction/run.mjs --from` scores. */
export interface SavedOutput {
  input: string;
  provider: string;
  model: string;
  settings: { maxOutputTokens: number; timeoutMs: number };
  startedAt: string;
  ms: number;
  usage: unknown;
  /** The exact text sent to the model (the stored form of the note). Scoring checks quotes against this. */
  sentText?: string;
  items: RawItem[];
  meetingDate: string | null;
  error?: string;
}

/**
 * Sends each .md/.txt input to the model exactly as the product sends a note: the product's own system prompt, token
 * limit and timeout, and the text as the product stores it after upload (readUpload: byte order mark dropped, line
 * endings made LF, NFC). A failed call is saved with `error` and the run goes on.
 */
export async function assessInputs(o: AssessOptions): Promise<{ total: number; failed: number }> {
  mkdirSync(o.outDir, { recursive: true });
  const files = readdirSync(o.inputsDir).filter((f) => /\.(md|txt)$/i.test(f)).sort();
  let failed = 0;
  for (const file of files) {
    const startedAt = new Date();
    const saved: SavedOutput = {
      input: file,
      provider: o.provider,
      model: o.modelId,
      settings: { maxOutputTokens: MAX_OUTPUT_TOKENS, timeoutMs: REQUEST_TIMEOUT_MS },
      startedAt: startedAt.toISOString(),
      ms: 0,
      usage: null,
      items: [],
      meetingDate: null,
    };
    try {
      const { text } = await readUpload(file, readFileSync(join(o.inputsDir, file)));
      saved.sentText = text;
      const result = await o.client.extract({
        modelId: o.modelId,
        system: EXTRACTION_SYSTEM_PROMPT,
        user: text,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });
      saved.items = result.items;
      saved.meetingDate = result.meetingDate;
      saved.usage = result.usage;
    } catch (err) {
      failed++;
      saved.error = err instanceof Error ? err.message : String(err);
      if (err instanceof ModelBadResponse) saved.usage = err.usage;
    }
    saved.ms = Date.now() - startedAt.getTime();
    writeFileSync(join(o.outDir, `${basename(file)}.json`), JSON.stringify(saved, null, 2) + '\n', 'utf8');
    o.onDone?.(file, saved);
  }
  return { total: files.length, failed };
}
