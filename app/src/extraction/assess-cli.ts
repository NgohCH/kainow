import { exitWith, modelFor, probeClient, ProbeUsageError, resolveProbe } from '../ai/probe-args';
import { assessInputs } from './assess';
import { REQUEST_TIMEOUT_MS } from './prompt';

/**
 * Usage: OPENAI_API_KEY=... npm run assess-extraction -- <inputs dir> <out dir> [model id]   (default gpt-6.1-sol)
 *        ANTHROPIC_API_KEY=... npm run assess-extraction -- --provider anthropic <inputs dir> <out dir> <model id>
 * Runs each input through the product's own extraction prompt and client and saves one <input>.json per input.
 * Score them with: node tests/extraction/run.mjs --from <out dir>
 * The key is read from your shell's environment only and is never printed.
 */
async function main(): Promise<void> {
  const { provider, apiKey, args } = resolveProbe(process.argv.slice(2), process.env);
  const [inputsDir, outDir, named] = args;
  if (!inputsDir || !outDir) throw new ProbeUsageError('Usage: npm run assess-extraction -- <inputs dir> <out dir> [model id]');
  const modelId = modelFor(provider, named);
  console.log(`provider ${provider}, model ${modelId}`);
  const { total, failed } = await assessInputs({
    client: probeClient(provider, apiKey, REQUEST_TIMEOUT_MS),
    provider,
    modelId,
    inputsDir,
    outDir,
    onDone: (file, s) => console.log(`${s.error ? 'ERROR' : 'ok   '} ${file} (${s.ms} ms)${s.error ? `: ${s.error}` : `, ${s.items.length} items`}`),
  });
  console.log(`${total - failed} of ${total} saved without error in ${outDir}. Score them: node tests/extraction/run.mjs --from ${outDir}`);
  process.exit(failed ? 1 : 0);
}

main().catch(exitWith);
