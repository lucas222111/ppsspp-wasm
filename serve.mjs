import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(name);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  const prefix = `${name}=`;
  const eq = args.find((a) => a.startsWith(prefix));
  return eq ? eq.slice(prefix.length) : fallback;
}

const HOST = getArg('--bind', process.env.HOST || '127.0.0.1');
const PORT = Number(getArg('--port', process.env.PORT || '8080'));
const WEB_ROOT = path.resolve(__dirname, 'web');
const WASM_FALLBACK_ROOT = path.resolve(__dirname, 'build-wasm');
const SAMPLES_ROOT = path.resolve(__dirname, 'samples');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.pbp': 'application/octet-stream',
  '.iso': 'application/octet-stream',
  '.cso': 'application/octet-stream',
  '.chd': 'application/octet-stream',
  '.elf': 'application/octet-stream',
  '.prx': 'application/octet-stream',
};

function applyIsolationHeaders(res) {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');
}

function safeResolve(rootDir, relPath) {
  const normalized = path.posix.normalize('/' + relPath).replace(/^\/+/, '');
  if (!normalized || normalized.split('/').some((seg) => seg.startsWith('.') || seg === '..')) {
    return null;
  }
  const resolved = path.resolve(rootDir, normalized);
  if (!resolved.startsWith(rootDir + path.sep) && resolved !== rootDir) {
    return null;
  }
  return resolved;
}

async function resolveTarget(urlPath) {
  if (urlPath === '/' || urlPath === '/index.html') {
    return path.join(WEB_ROOT, 'index.html');
  }
  if (urlPath.startsWith('/wasm/')) {
    const sub = urlPath.slice('/wasm/'.length);
    const inWeb = safeResolve(path.join(WEB_ROOT, 'wasm'), sub);
    if (inWeb) {
      try {
        const st = await fs.stat(inWeb);
        if (st.isFile()) return inWeb;
      } catch {}
    }
    const inBuild = safeResolve(WASM_FALLBACK_ROOT, sub);
    if (inBuild) {
      try {
        const st = await fs.stat(inBuild);
        if (st.isFile()) return inBuild;
      } catch {}
    }
    return null;
  }
  if (urlPath.startsWith('/samples/')) {
    const sub = urlPath.slice('/samples/'.length);
    const inSamples = safeResolve(SAMPLES_ROOT, sub);
    if (inSamples) {
      try {
        const st = await fs.stat(inSamples);
        if (st.isFile()) return inSamples;
      } catch {}
    }
    return null;
  }
  const inWeb = safeResolve(WEB_ROOT, urlPath.slice(1));
  if (inWeb) {
    try {
      const st = await fs.stat(inWeb);
      if (st.isFile()) return inWeb;
    } catch {}
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  applyIsolationHeaders(res);
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  const urlPath = decodeURIComponent(reqUrl.pathname);

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  if (urlPath === '/api/samples') {
    try {
      const entries = await fs.readdir(SAMPLES_ROOT, { withFileTypes: true });
      const list = [];
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        if (!/\.(iso|cso|chd|pbp|elf|prx)$/i.test(entry.name)) continue;
        const st = await fs.stat(path.join(SAMPLES_ROOT, entry.name));
        list.push({ name: entry.name, size: st.size, url: `./samples/${encodeURIComponent(entry.name)}` });
      }
      const body = JSON.stringify({ samples: list });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      const body = JSON.stringify({ samples: [] });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    }
    return;
  }

  const filePath = await resolveTarget(urlPath);
  if (!filePath) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': data.length,
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`PPSSPP WASM server running at http://${HOST}:${PORT}/ (COOP/COEP enabled)`);
});
