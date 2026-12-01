import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// In development the API runs on port 3000 and the page is served by Vite.
export default defineConfig({
  plugins: [react()],
  // The version shown on "About this test release" (D155).
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { outDir: 'dist', sourcemap: false },
  server: {
    // The known issues are read from docs/release at the repository root.
    fs: { allow: ['../..'] },
    proxy: { '/api': { target: 'http://localhost:3000', rewrite: (p) => p.replace(/^\/api/, '') } },
  },
});
