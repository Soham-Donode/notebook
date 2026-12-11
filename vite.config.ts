import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// pptx-preview 1.0.7 passes slide text directly into an HTML sink. Decode XML
// entities in an inert template and copy only the text into the live document.
function renderPptxTextSafely(): Plugin {
  return {
    name: 'notebook-pptx-text',
    enforce: 'pre',
    transform(code, id) {
      if (!id.split('?')[0].endsWith('/pptx-preview/dist/pptx-preview.es.js')) return;
      const original = 's.innerHTML="string"==typeof c?c:""';
      if (!code.includes(original)) this.error('Review the PowerPoint text renderer after updating pptx-preview.');
      return code.replace(original, 'var textTemplate=document.createElement("template");textTemplate.innerHTML=typeof c==="string"?c:"";s.textContent=textTemplate.content.textContent');
    },
  };
}

function restrictDevRequests(): Plugin {
  return {
    name: 'notebook-dev-requests',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? '').split('?')[0];
        const origin = request.headers.origin;
        const localOrigin = !origin || origin === 'http://localhost:1420' || origin === 'http://127.0.0.1:1420';
        if (request.headers['sec-fetch-site'] !== 'cross-site' && localOrigin && path !== '/__open-in-editor') {
          next();
          return;
        }
        response.statusCode = 403;
        response.end();
      });
    },
  };
}

export default defineConfig(async () => ({
  plugins: [restrictDevRequests(), renderPptxTextSafely(), react(), tailwindcss()],

  // [HARD] pdfjs-dist is ESM-first and uses top-level await.
  // Vite 8's Rolldown optimizer handles TLA natively, so it only needs to be
  // explicitly pre-bundled. (The old esbuildOptions override is deprecated.)
  optimizeDeps: {
    // Keep the PowerPoint text transform active while adapting its CommonJS dependencies.
    include: ['pdfjs-dist', 'pptx-preview > jszip', 'pptx-preview > lodash'],
    exclude: ['pptx-preview'],
  },
  build: {
    // Desktop webviews are modern; skipping downlevelling keeps builds fast.
    target: 'esnext',
    // Production bundles are loaded from disk, not over a network, so the
    // 500 kB chunk warning is noise here.
    chunkSizeWarningLimit: 2500,
    // The gzip size pass costs time and nothing consumes its output.
    reportCompressedSize: false,
  },

  // Tauri expects a fixed port and wants Vite's own errors visible
  clearScreen: false,
  server: {
    host: 'localhost',
    cors: false,
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
}));
