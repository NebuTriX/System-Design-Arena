import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests run in plain Node, so they need the same "@/" alias the app's tsconfig defines.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
});
