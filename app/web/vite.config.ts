import react from '@vitejs/plugin-react';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { type Plugin, defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Writes a brotli (.br) and a gzip (.gz) copy next to each script and style sheet of the build, at the strongest
 * setting, so the server sends a ready copy instead of the full file (app/src/web-assets.ts). Fonts are already
 * compressed and get none. A copy that would not be smaller is not written.
 */
function precompress(): Plugin {
  return {
    name: 'kainow-precompress',
    apply: 'build',
    closeBundle() {
      const dir = join('dist', 'assets');
      for (const name of readdirSync(dir)) {
        if (!/\.(js|css|svg|json)$/.test(name)) continue;
        const file = join(dir, name);
        const raw = readFileSync(file);
        const br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
        const gz = gzipSync(raw, { level: 9 });
        if (br.length < raw.length) writeFileSync(`${file}.br`, br);
        if (gz.length < raw.length) writeFileSync(`${file}.gz`, gz);
      }
    },
  };
}

// In development the API runs on port 3000 and the page is served by Vite.
export default defineConfig({
  plugins: [react(), precompress()],
  // The version shown on "About this test release" (D156).
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    outDir: 'dist',
    sourcemap: false,
    // Several files instead of one 1.5 MB file: React, the fonts and the other libraries change rarely and stay
    // cached across releases. Kainow's own code is in the start file and in the screens loaded the first time they are
    // opened (src/lazyView.tsx). A group for it would pull those screens back into the start (measured: 1,763 KB
    // loaded at start with one, 1,416 KB without), so the start file is one file of about 1.1 MB, above the warning.
    chunkSizeWarningLimit: 1300,
    rolldownOptions: {
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 3 },
            { name: 'fonts', test: /node_modules[\\/]@fontsource/, priority: 3 },
            { name: 'vendor', test: /node_modules[\\/]/, priority: 2 },
          ],
        },
      },
    },
  },
  server: { proxy: { '/api': { target: 'http://localhost:3000', rewrite: (p) => p.replace(/^\/api/, '') } } },
});
