// Generates firmware/desk_controller/display_assets.h from the TypeScript default scene and icons.
import { writeFileSync } from 'node:fs';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { firmwareAssets } = await server.ssrLoadModule('/src/display/firmwareAssets.ts');
  const out = new URL('../../firmware/desk_controller/display_assets.h', import.meta.url);
  writeFileSync(out, firmwareAssets());
  console.log('wrote', out.pathname);
} finally { await server.close(); }
