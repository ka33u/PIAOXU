import { defineConfig } from 'vite';
import { cpSync } from 'node:fs';

export default defineConfig({
  css: { postcss: { plugins: [] } },
  server: { fs: { allow: [process.cwd()] } },
  plugins: [{
    name: 'bundle-local-pdf-resources',
    closeBundle() {
      for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
        cpSync('node_modules/pdfjs-dist/' + folder, 'dist/pdf-resources/' + folder, { recursive: true });
      }
    },
  }],
});
