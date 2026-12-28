import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Automatically generates dist/precache-manifest.json listing core app shell assets
 * for fast Offline Mode, while excluding heavy on-demand binaries/chunks
 * (which public/sw.js caches automatically on first use).
 */
const ON_DEMAND_PATTERNS = [
  /\.wasm$/i,
  /^ffmpeg\//i,
  /(^|\/)(heic2any|pdf\.worker|pdf-|jspdf|pptxgenjs|docx|html2canvas|purify|onnxruntime|ort-)/i,
  /^kiritopull\.js$/i,
];

function offlinePrecachePlugin(): Plugin {
  return {
    name: 'offline-precache-manifest',
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      if (!fs.existsSync(distDir)) return;

      const files: string[] = ['./'];
      const walk = (dir: string, rel = '') => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            walk(full, nextRel);
          } else if (
            entry.name !== 'sw.js' &&
            entry.name !== 'precache-manifest.json' &&
            !ON_DEMAND_PATTERNS.some((re) => re.test(nextRel))
          ) {
            files.push(`./${nextRel}`);
          }
        }
      };
      walk(distDir);

      const payload = {
        version: `v10-${Date.now().toString(36)}`,
        files,
      };
      fs.writeFileSync(
        path.join(distDir, 'precache-manifest.json'),
        JSON.stringify(payload, null, 2),
        'utf-8'
      );
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), offlinePrecachePlugin()],
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util', 'onnxruntime-web'],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'lucide-react'],
          archive: ['jszip', 'file-saver'],
        },
      },
    },
  },
});
