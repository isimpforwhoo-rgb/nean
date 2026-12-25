#!/usr/bin/env node
/*
 * Tiny zero-dependency static server for Nean 🦋 (development / self-hosting).
 *   npm start            → http://localhost:5173
 *   PORT=8080 npm start  → custom port
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 5173;
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8'
};

/** Newest mtime across app files — changes whenever any source file is saved. */
function computeBuild() {
  let newest = 0;
  const add = (p) => {
    try {
      const s = fs.statSync(p);
      if (s.mtimeMs > newest) newest = s.mtimeMs;
    } catch { /* ignore */ }
  };
  add(path.join(ROOT, 'index.html'));
  add(path.join(ROOT, 'config.js'));
  for (const dir of ['js', 'css']) {
    try {
      for (const f of fs.readdirSync(path.join(ROOT, dir))) add(path.join(ROOT, dir, f));
    } catch { /* ignore */ }
  }
  return String(Math.floor(newest));
}

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const filePath = path.normalize(path.join(ROOT, pathname));
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    // sw.js carries a build stamp so browsers pick up a fresh worker whenever files change.
    if (pathname === '/sw.js') {
      const src = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').replace('__NEAN_BUILD__', computeBuild());
      res.writeHead(200, {
        'Content-Type': MIME['.js'],
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      res.end(src);
      return;
    }
    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        // Unknown non-asset path → serve the app shell (hash routing handles the rest).
        if (!path.extname(pathname)) {
          const shell = path.join(ROOT, 'index.html');
          res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
          fs.createReadStream(shell).pipe(res);
          return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const isAsset = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico'].includes(ext);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': isAsset ? 'public, max-age=3600' : 'no-cache',
        'X-Content-Type-Options': 'nosniff'
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    });
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Server error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Nean 🦋 running at http://localhost:${PORT}`);
  console.log('Press Ctrl+C to stop.');
});
