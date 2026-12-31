import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// Build 1: páginas (popup, side panel, dashboard) + service worker (ES module).
export default defineConfig(({ mode }) => {
  // Sem a URL da API o build sairia apontando para lugar nenhum.
  const url = loadEnv(mode, __dirname, 'VITE_').VITE_API_URL ?? '';
  if (!/^https?:\/\/\S+$/.test(url.trim())) throw new Error('Defina VITE_API_URL no arquivo .env (ex.: VITE_API_URL=https://sua-api.exemplo.com).');
  return {
    plugins: [react()],
    resolve: { alias: { '@': resolve(__dirname, 'src') } },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      sourcemap: false,
      rollupOptions: {
        input: {
          popup: resolve(__dirname, 'popup.html'),
          sidepanel: resolve(__dirname, 'sidepanel.html'),
          dashboard: resolve(__dirname, 'dashboard.html'),
          background: resolve(__dirname, 'src/background/index.ts'),
        },
        output: {
          entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
        },
      },
    },
  };
});
