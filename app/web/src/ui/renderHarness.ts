import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

/**
 * node:test cannot import .tsx, so the named files in src/ui are compiled with TypeScript into
 * node_modules/.cache/<cacheName>/ (where react resolves) and imported from there. Imports between the named
 * files are pointed at the compiled .js.
 */
export async function loadUi(cacheName: string, names: string[]): Promise<Record<string, Record<string, unknown>>> {
  const here = new URL('.', import.meta.url);
  const out = new URL(`../../node_modules/.cache/${cacheName}/`, here);
  mkdirSync(out, { recursive: true });
  for (const name of names) {
    const src = readFileSync(new URL(name, here), 'utf8');
    const js = ts
      .transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } })
      .outputText.replace(/from '(\.\/[^']+)\.tsx?'/g, "from '$1.js'");
    writeFileSync(new URL(name.replace(/\.tsx?$/, '.js'), out), js);
  }
  writeFileSync(new URL('package.json', out), '{"type":"module"}');
  const mods: Record<string, Record<string, unknown>> = {};
  for (const name of names) {
    mods[name] = (await import(pathToFileURL(fileURLToPath(new URL(name.replace(/\.tsx?$/, '.js'), out))).href)) as Record<string, unknown>;
  }
  return mods;
}
