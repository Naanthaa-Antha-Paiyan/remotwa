import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

// the release version lives in ../VERSION (see scripts/version.mjs)
const version = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: { host: 'localhost', port: 5173 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
