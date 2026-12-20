// App mínima con la misma forma que el shell (roles y nombres accesibles de @konnectere/ui, endpoints de auth-bff) para
// probar el kit con Chromium real sin levantar el ecosistema. Solo para `pnpm test:e2e` del paquete.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 4483);
const page = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const sessions = new Map();

const cookies = (req) =>
  Object.fromEntries(
    (req.headers.cookie ?? '')
      .split(';')
      .map((c) => c.trim().split('='))
      .filter(([k]) => k),
  );

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data ? JSON.parse(data) : {}));
  });
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const jar = cookies(req);
  if (url.pathname === '/api/auth/v1/session' && req.method === 'GET') {
    const session = sessions.get(jar.knx_sid);
    return session
      ? json(res, 200, session)
      : json(res, 401, { type: 'about:blank', title: 'Unauthorized', status: 401 });
  }
  if (url.pathname === '/api/auth/v1/login/local' && req.method === 'POST') {
    if (!jar.knx_csrf || jar.knx_csrf !== req.headers['x-csrf-token'])
      return json(res, 403, { type: 'about:blank', title: 'Forbidden', status: 403 });
    const body = await readBody(req);
    if (body.identifier !== 'demo' || body.password !== 'demo')
      return json(res, 401, { type: 'about:blank', title: 'Unauthorized', status: 401 });
    const sid = randomBytes(16).toString('hex');
    sessions.set(sid, {
      userId: 'u1',
      provider: 'local',
      authMethod: 'local',
      username: 'demo',
      displayName: 'Usuario Demo',
      roles: [],
      permissions: ['crm:contacts.read'],
      expiresAt: Date.now() + 3_600_000,
    });
    return json(
      res,
      200,
      { returnTo: '/' },
      { 'Set-Cookie': `knx_sid=${sid}; Path=/; HttpOnly; SameSite=Lax` },
    );
  }
  if (url.pathname === '/api/auth/v1/logout' && req.method === 'POST') {
    sessions.delete(jar.knx_sid);
    return json(res, 200, {}, { 'Set-Cookie': 'knx_sid=; Path=/; Max-Age=0' });
  }
  if (url.pathname === '/api/boom') return json(res, 500, { status: 500 });
  if (url.pathname.startsWith('/api/')) return json(res, 404, { status: 404 });
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page);
}).listen(PORT, '127.0.0.1');
