// Plain Node server for hosts that run a long-lived process (Render web
// service). Serves the static site and routes POST /api/chat to the same
// handler Vercel would run as a serverless function. No dependencies.
//
// Render: New -> Web Service, Build Command `npm install`, Start Command
// `npm start`, and set GEMINI_API_KEY under Environment.

const http = require('http');
const fs = require('fs');
const path = require('path');
const chatHandler = require('./api/chat');

const ROOT = __dirname;
const PORT = process.env.PORT || 3000;
const MAX_BODY_BYTES = 32 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

// Server-side files that must never be sent to the browser.
const BLOCKED = new Set(['server.js', 'package.json', 'package-lock.json']);

// Give the Vercel-style handler the res.status(...).json(...) API it expects.
function adaptResponse(res) {
  res.status = code => { res.statusCode = code; return res; };
  res.json = obj => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  return res;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { rel = null; }
  if (rel === null) { res.statusCode = 400; return res.end('Bad request'); }
  if (rel.endsWith('/')) rel += 'index.html';

  const filePath = path.normalize(path.join(ROOT, rel));
  const relToRoot = path.relative(ROOT, filePath);
  const parts = relToRoot.split(path.sep);
  const forbidden =
    relToRoot.startsWith('..') ||
    path.isAbsolute(relToRoot) ||
    parts.some(p => p.startsWith('.') || p === 'node_modules') ||
    parts[0] === 'api' ||
    BLOCKED.has(relToRoot);
  const type = MIME[path.extname(filePath).toLowerCase()];

  if (forbidden || !type) { res.statusCode = 404; return res.end('Not found'); }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', stat.size);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');

  if (pathname === '/api/chat') {
    adaptResponse(res);
    if (req.method === 'POST') {
      try {
        req.body = await readBody(req);
      } catch {
        return res.status(413).json({ error: 'Request too large' });
      }
    }
    try {
      return await chatHandler(req, res);
    } catch (err) {
      console.error('Unhandled chat error:', err);
      if (!res.headersSent) return res.status(500).json({ error: 'Something went wrong' });
      return res.end();
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    return res.end('Method not allowed');
  }
  sendStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`Portfolio server listening on port ${PORT}`);
});
