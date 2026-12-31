import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Build 2: content script precisa ser um único arquivo IIFE (sem imports ES).
export default defineConfig({
  resolve: { alias: { '@': resolve(__dirname, 'src') } },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    lib: { entry: resolve(__dirname, 'src/content/whatsapp.ts'), formats: ['iife'], name: 'WaCrmContent', fileName: () => 'content-whatsapp.js' },
  },
});
