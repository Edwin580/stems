import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// Cross-origin isolation (SharedArrayBuffer + threaded WASM). In production the
// service worker applies it unless the user turns shared memory off; locally it is
// on unless STEMS_ISOLATE=0. The Spotify lyrics page never gets it: isolation
// blocks Spotify's embedded player, and that page doesn't use the engine.
const isolation: Record<string, string> = process.env.STEMS_ISOLATE !== '0'
  ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }
  : {};

function isolationHeaders(): Plugin {
  const apply = (req: { url?: string }, res: { setHeader(k: string, v: string): void }) => {
    if (/^\/spotify(\.html)?(\?|$)/.test(req.url ?? '')) return;
    for (const [k, v] of Object.entries(isolation)) res.setHeader(k, v);
  };
  return {
    name: 'stems-isolation-headers',
    configureServer(server) { server.middlewares.use((req, res, next) => { apply(req, res); next(); }); },
    configurePreviewServer(server) { server.middlewares.use((req, res, next) => { apply(req, res); next(); }); },
  };
}

export default defineConfig({
  base: './',
  plugins: [isolationHeaders()],
  worker: { format: 'es' },
  build: {
    rollupOptions: {
      input: { main: resolve(__dirname, 'index.html'), spotify: resolve(__dirname, 'spotify.html') },
    },
  },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  test: { environment: 'node', testTimeout: 60000 },
} as any);
