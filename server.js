import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'mc-registrations.json');

const PORT = Number(process.env.PORT || 3010);
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_PIN = '9129';
const ADMIN_TOKEN = 'mc_registry_admin_9129_v1';

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 64 * 1024) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function readRegistrations() {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeRegistrations(list) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(DATA_FILE, JSON.stringify(list, null, 2), 'utf8');
}

function isAdminSession(req) {
  const cookieHeader = String(req.headers.cookie || '');
  const match = cookieHeader.match(/(?:^|;\s*)mc_admin=([^;]+)/);
  return Boolean(match && decodeURIComponent(match[1]) === ADMIN_TOKEN);
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;

  if (req.method === 'GET' && pathname === '/api/mc-register/list') {
    const players = await readRegistrations();
    sendJson(res, 200, { ok: true, isAdmin: isAdminSession(req), players });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/mc-register/add') {
    try {
      const body = await readJsonBody(req);
      const ign = String(body.ign || '').trim();
      if (!/^[a-zA-Z0-9_]{3,16}$/.test(ign)) {
        sendJson(res, 400, { ok: false, error: 'Enter a valid Minecraft IGN (3-16 characters: letters, numbers, _).' });
        return;
      }
      const list = await readRegistrations();
      if (list.some((p) => String(p.ign || '').toLowerCase() === ign.toLowerCase())) {
        sendJson(res, 409, { ok: false, error: `${ign} is already registered.` });
        return;
      }
      const entry = {
        ign,
        registeredAt: new Date().toISOString(),
        addedBy: isAdminSession(req) ? 'admin' : 'player',
      };
      list.unshift(entry);
      await writeRegistrations(list);
      sendJson(res, 200, { ok: true, isAdmin: isAdminSession(req), players: list, added: entry });
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid request body.' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/mc-register/admin/login') {
    try {
      const body = await readJsonBody(req);
      const pin = String(body.pin || '').trim();
      if (pin !== ADMIN_PIN) {
        sendJson(res, 401, { ok: false, error: 'Invalid admin PIN.' });
        return;
      }
      sendJson(
        res,
        200,
        { ok: true, isAdmin: true },
        { 'Set-Cookie': `mc_admin=${encodeURIComponent(ADMIN_TOKEN)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400` }
      );
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid request body.' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/mc-register/admin/logout') {
    sendJson(
      res,
      200,
      { ok: true, isAdmin: false },
      { 'Set-Cookie': 'mc_admin=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' }
    );
    return;
  }

  if (req.method === 'POST' && pathname === '/api/mc-register/admin/remove') {
    if (!isAdminSession(req)) {
      sendJson(res, 403, { ok: false, error: 'Admin login required.' });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const ign = String(body.ign || '').trim().toLowerCase();
      if (!ign) {
        sendJson(res, 400, { ok: false, error: 'IGN is required.' });
        return;
      }
      const list = await readRegistrations();
      const next = list.filter((p) => String(p.ign || '').toLowerCase() !== ign);
      await writeRegistrations(next);
      sendJson(res, 200, { ok: true, isAdmin: true, players: next });
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid request body.' });
    }
    return;
  }

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    try {
      const html = await fs.readFile(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(html);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`Minecraft Registry running at http://localhost:${PORT}`);
});
