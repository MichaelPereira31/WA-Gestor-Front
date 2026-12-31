import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// Build da versão Web (SPA estático, sem service worker nem content script).
// Gera dist-web/ pronto para Vercel, Cloudflare Pages, Netlify ou Caddy/Nginx.
export default defineConfig(({ mode }) => {
  const url = loadEnv(mode, __dirname, 'VITE_').VITE_API_URL ?? '';
  if (!/^https?:\/\/\S+$/.test(url.trim())) {
    throw new Error('Defina VITE_API_URL no arquivo .env (ex.: VITE_API_URL=https://sua-api.exemplo.com).');
  }
  return {
    plugins: [
      react(),
      // Renomeia web.html -> index.html na saída para servir diretamente como SPA.
      {
        name: 'rename-web-index',
        enforce: 'post',
        generateBundle(_, bundle) {
          const item = bundle['web.html'];
          if (item) {
            item.fileName = 'index.html';
          }
        },
      },
    ],
    resolve: { alias: { '@': resolve(__dirname, 'src') } },
    build: {
      outDir: 'dist-web',
      emptyOutDir: true,
      sourcemap: false,
      rollupOptions: {
        input: resolve(__dirname, 'web.html'),
      },
    },
  };
});
