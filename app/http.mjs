import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { AppError, safePath } from '../lib/files.mjs';

const publicDirectory = path.join(import.meta.dirname, 'public');
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/ui.js', ['ui.js', 'text/javascript']],
  ['/archives.js', ['archives.js', 'text/javascript']],
  ['/challenges.js', ['challenges.js', 'text/javascript']],
  ['/import-dialog.js', ['import-dialog.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);

export function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ];
  res.setHeader('Content-Security-Policy', policy.join('; '));
}

export function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

export async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) throw new AppError('Request too large.', 413);
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks).toString('utf8');
  try {
    const body = JSON.parse(data || '{}');
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // All invalid JSON requests use the same response.
  }
  throw new AppError('Invalid JSON object.');
}

export function checkPost(req, type) {
  const { origin, host } = req.headers;
  if (origin && origin !== `http://${host}` && origin !== `https://${host}`) {
    throw new AppError('Origin not allowed.', 403);
  }
  if (
    req.headers['x-ctf-request'] !== '1' ||
    !req.headers['content-type']?.startsWith(type)
  ) {
    throw new AppError('Invalid request headers.', 403);
  }
}

export async function serveAsset(req, res, route) {
  if (req.method !== 'GET') throw new AppError('Method not allowed.', 405);
  const asset = assets.get(route);
  if (!asset) throw new AppError('Page not found.', 404);
  const [file, type] = asset;
  const content = await fs.readFile(path.join(publicDirectory, file));
  res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
  res.end(content);
}

export async function download(workspace, res, relative) {
  if (!relative || !/^\d{4}-\d{2}-\d{2}(?:_|\/)/.test(relative)) {
    throw new AppError('Invalid path.');
  }
  await safePath(workspace.root, 'Challenges');
  const target = await safePath(workspace.output, relative);
  const handle = await fs.open(target, 'r');
  try {
    if (!(await handle.stat()).isFile()) throw new AppError('Select a file.');
    const filename = encodeURIComponent(path.basename(target)).replaceAll("'", '%27');
    res.writeHead(200, {
      'Content-Type': target.endsWith('.tar')
        ? 'application/x-tar'
        : 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${filename}`,
    });
    await pipeline(handle.createReadStream({ autoClose: false }), res);
  } finally {
    await handle.close();
  }
}
