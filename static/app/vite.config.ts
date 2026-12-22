import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Forge serves the page from a path of its own and refuses inline scripts and anything from another address.
// So every address is relative, and fonts and pictures stay files next to the page.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  server: { host: '127.0.0.1', port: 4191, strictPort: true, open: false },
});
