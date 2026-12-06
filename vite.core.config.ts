import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/**
 * Bygger den motoroberoende, DOM-fria domänkärnan `@stls/core` för Unreal Engine 5 (Puerts V8):
 *   dist-core/stls-core.js  (ES-modul för Node/V8-röktest & moderna verktyg)
 *   dist-core/stls-core.cjs (CommonJS-modul som Puerts laddar direkt med require('stls-core'))
 */
export default defineConfig({
  build: {
    outDir: 'dist-core',
    emptyOutDir: true,
    sourcemap: false,
    minify: false,
    lib: {
      entry: resolve(import.meta.dirname, 'src/engine/index.ts'),
      name: 'StlsCore',
      formats: ['es', 'cjs'],
      fileName: (format) => (format === 'cjs' ? 'stls-core.cjs' : 'stls-core.js'),
    },
    rolldownOptions: {
      external: [],
    },
  },
});
