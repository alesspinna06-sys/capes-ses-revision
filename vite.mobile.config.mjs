import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'fs';

// Application Android (Capacitor) : sortie dans dist-mobile, copiée dans le projet Android par « npx cap sync ».
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));

// Les connexions vers le PC (http://IP:47821) et vers Gemini passent par le module HTTP natif de Capacitor.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "worker-src 'self' blob:",
  "media-src 'self' blob: data: http: https:",
  "connect-src 'self' http: https:",
  "font-src 'self' data:",
].join('; ');

export default defineConfig({
  root: 'mobile',
  base: './',
  plugins: [react(), {
    name: 'inject-csp', apply: 'build',
    transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  }],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { target: 'chrome100', outDir: '../dist-mobile', emptyOutDir: true, chunkSizeWarningLimit: 2500 },
});
