import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/app.js';

async function startServer() {
  const app = await createApp();
  const port = Number(process.env.PORT || 3000);

  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(
        [
          'export class ErrorOverlay extends HTMLElement {}',
          'export function createHotContext() {',
          '  return { accept() {}, dispose() {}, prune() {}, invalidate() {}, on() {}, off() {}, send() {}, data: {} };',
          '}',
          'export function updateStyle(id, css) {',
          '  if (typeof document === "undefined") return;',
          '  let el = document.querySelector(`style[data-vite-dev-id="${id}"]`);',
          '  if (!el) {',
          '    el = document.createElement("style");',
          '    el.setAttribute("data-vite-dev-id", id);',
          '    document.head.appendChild(el);',
          '  }',
          '  el.textContent = css;',
          '}',
          'export function removeStyle(id) {',
          '  if (typeof document === "undefined") return;',
          '  document.querySelector(`style[data-vite-dev-id="${id}"]`)?.remove();',
          '}',
          'export function injectQuery(url) { return url; }',
        ].join('\n')
      );
    });
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        maxAge: '1d',
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`[Ultimate Bot] Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
