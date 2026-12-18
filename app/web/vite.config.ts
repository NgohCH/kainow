import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// In development the API runs on port 3000 and the page is served by Vite.
export default defineConfig({
  plugins: [react()],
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
