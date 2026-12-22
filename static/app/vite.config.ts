import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Forge serves the page from a path of its own and refuses inline scripts and anything from another address.
// So every address is relative, and fonts and pictures stay files next to the page.
/** A style file in the head holds back the first paint, and Jira's white shows through until it is there. At the end, the page has its colour from public/look.js by then. */
const stylesLast: Plugin = { name: 'styles-last', transformIndexHtml: { order: 'post', handler(html) {
  const links = html.match(/ *<link rel="stylesheet"[^>]*>\n/g) ?? [];
  return links.reduce((page, link) => page.replace(link, ''), html).replace('  </body>', `${links.join('')}  </body>`);
} } };

export default defineConfig({
  base: './',
  plugins: [react(), stylesLast],
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  server: { host: '127.0.0.1', port: 4191, strictPort: true, open: false },
});
