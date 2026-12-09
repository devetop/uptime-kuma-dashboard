import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'impeccable-lan',
      apply: 'serve',
      transformIndexHtml: (html) => html.replace(/http:\/\/localhost:8400\/live\.js/g, '/__impeccable/live.js'),
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const path = req.url ?? '';
          if (!/^\/__impeccable\/(live|detect|modern-screenshot)\.js(?:\?|$)/.test(path)) return next();
          try {
            const upstream = await fetch(`http://127.0.0.1:8400${path.slice('/__impeccable'.length)}`, {
              signal: AbortSignal.timeout(10_000),
            });
            const script = (await upstream.text())
              .replace(/'http:\/\/localhost:' \+ PORT/g, "'/__impeccable'")
              .replace(/http:\/\/localhost:\$\{PORT\}/g, '/__impeccable');
            res.writeHead(upstream.status, {
              'Content-Type': upstream.headers.get('content-type') ?? 'application/javascript',
              'Cache-Control': 'no-store',
            });
            res.end(script);
          } catch {
            res.writeHead(502, { 'Content-Type': 'text/plain' });
            res.end('Impeccable Live helper unavailable');
          }
        });
      },
    },
  ],
  resolve: {
    alias: {
      // Single source of truth for API/domain types
      '@shared': fileURLToPath(new URL('../shared', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/__impeccable': {
        target: 'http://127.0.0.1:8400',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/__impeccable/, ''),
      },
      // Forward API calls to the Express backend during development
      '/api': {
        target: 'http://localhost:4242',
        changeOrigin: true,
      },
    },
  },
});
