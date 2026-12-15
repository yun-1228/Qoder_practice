import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const HOST = '127.0.0.1';
const portArg = process.argv[2];
const PORT = Number(portArg || process.env.PORT || 8080);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function send(response, status, body, headers = {}) {
  const payload = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': payload ? payload.length : 0,
    ...headers,
  });
  response.end(payload);
}

function resolveSafePath(pathname) {
  const decoded = decodeURIComponent(pathname);
  if (decoded.includes('\0')) return null;

  const relative = decoded.replace(/^\/+/, '');
  const resolved = path.resolve(ROOT, relative);
  const rootWithSeparator = ROOT.endsWith(path.sep) ? ROOT : `${ROOT}${path.sep}`;
  if (resolved !== ROOT && !resolved.startsWith(rootWithSeparator)) return null;
  return resolved;
}

const server = http.createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    send(response, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    return;
  }

  let url;
  try {
    url = new URL(request.url ?? '/', `http://${HOST}:${PORT}`);
  } catch {
    send(response, 400, 'Bad Request');
    return;
  }

  let target;
  try {
    target = resolveSafePath(url.pathname === '/' ? '/index.html' : url.pathname);
  } catch {
    send(response, 400, 'Bad Request');
    return;
  }
  if (!target) {
    send(response, 403, 'Forbidden');
    return;
  }

  let stats;
  try {
    stats = await fs.stat(target);
    if (stats.isDirectory()) {
      target = path.join(target, 'index.html');
      stats = await fs.stat(target);
    }
  } catch {
    send(response, 404, '404 Not Found');
    return;
  }

  if (!stats.isFile()) {
    send(response, 404, '404 Not Found');
    return;
  }

  const extension = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[extension] ?? 'application/octet-stream';

  try {
    const content = await fs.readFile(target);
    response.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method === 'HEAD') response.end();
    else response.end(content);
  } catch {
    send(response, 500, '500 Internal Server Error');
  }
});

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`無效的連接埠：${portArg ?? process.env.PORT}`);
  process.exit(1);
}

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`連接埠 ${PORT} 已被占用，請改用其他連接埠，例如：PORT=8081 npm start`);
  } else {
    console.error('伺服器啟動失敗：', error.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Sudoku Challenge 本機伺服器已啟動：http://${HOST}:${PORT}/`);
  console.log('按 Ctrl+C 可停止伺服器。');
});
