// Levi's Piano School — host mode server. Zero npm dependencies.
//
// Serves the built practice page and adds invite-only accounts (username +
// long key), a shared MIDI/audio catalogue, and a feedback endpoint that
// appends to data/feedback.md for later review. The standalone dist page
// works without this server; hosted features unlock via GET /api/session.
import { createServer as createHttpServer } from 'node:http';
import { readFile, writeFile, appendFile, mkdir, unlink, stat } from 'node:fs/promises';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonStore } from './store.mjs';
import { parseMultipart } from './multipart.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SESSION_MS = 30 * 24 * 3600 * 1000;
const LOGIN_FAILS = 5;
const LOGIN_LOCK_MS = 10 * 60 * 1000;
const JSON_LIMIT = 16 * 1024;
const MIDI_LIMIT = 2 * 1024 * 1024;
const AUDIO_LIMIT = 20 * 1024 * 1024;
const EXTENSIONS = { mid: 'midi', midi: 'midi', mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', aac: 'audio' };
const MIME = { mid: 'audio/midi', midi: 'audio/midi', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac' };

const sha256 = value => createHash('sha256').update(value, 'utf8').digest('hex');
const newKey = () => randomBytes(32).toString('base64url');
const constantTime = (a, b) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const validName = value => {
  const name = typeof value === 'string' ? value.trim() : '';
  return /^\p{L}[\p{L}\p{N} _-]{1,29}$/u.test(name) ? name : null;
};
const validKey = value => typeof value === 'string' && value.length >= 20 && value.length <= 200 && !/[^\x20-\x7e]/.test(value);
const cleanText = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const cleanFileName = value => {
  const base = (value ?? '').split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  return base.slice(0, 80);
};

export function createServer(options = {}) {
  const dataDir = options.dataDir ?? process.env.DATA_DIR ?? path.join(ROOT, 'data');
  const pageFile = options.pageFile ?? path.join(ROOT, 'dist', 'index.html');
  const musicDir = path.join(dataDir, 'music');
  const users = new JsonStore(path.join(dataDir, 'users.json'), {});
  const invites = new JsonStore(path.join(dataDir, 'invites.json'), {});
  const music = new JsonStore(path.join(dataDir, 'music.json'), []);
  const plays = new JsonStore(path.join(dataDir, 'plays.json'), []);
  const feedbackFile = path.join(dataDir, 'feedback.md');
  const secretFile = path.join(dataDir, 'session.key');
  const cookieSecure = (options.cookieSecure ?? process.env.COOKIE_SECURE) === 'true';
  const loginFails = new Map();
  let pageCache = { bytes: null, time: 0 };

  const ready = (async () => {
    await mkdir(dataDir, { recursive: true });
    await mkdir(musicDir, { recursive: true });
    await users.load();
    await invites.load();
    await music.load();
    try {
      return Buffer.from(await readFile(secretFile, 'utf8'), 'base64url');
    } catch {
      const secret = randomBytes(32);
      await writeFile(secretFile, `${secret.toString('base64url')}\n`, 'utf8');
      return secret;
    }
  })();

  async function signSession(username, ver) {
    const payload = Buffer.from(JSON.stringify({ u: username, v: ver, exp: Date.now() + SESSION_MS }), 'utf8');
    const signature = createHmac('sha256', await ready).update(payload).digest('base64url');
    return `${payload.toString('base64url')}.${signature}`;
  }

  async function currentUser(req) {
    const found = /(?:^|;\s*)s=([^;\s]+)/.exec(req.headers.cookie ?? '');
    if (!found) return null;
    const [encoded, signature] = found[1].split('.');
    if (!encoded || !signature) return null;
    const expected = createHmac('sha256', await ready).update(Buffer.from(encoded, 'base64url')).digest('base64url');
    if (!constantTime(signature, expected)) return null;
    try {
      const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      const list = await users.load();
      if (typeof payload.u !== 'string' || typeof payload.exp !== 'number'
        || payload.exp < Date.now() || !list[payload.u]) return null;
      // Sessions die when the key is reset (ver changes).
      if (payload.v !== list[payload.u].ver) return null;
      return { username: payload.u, role: list[payload.u].role };
    } catch {
      return null;
    }
  }

  function sessionCookie(token, days) {
    const parts = [`s=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.round(days * 86400)}`];
    if (cookieSecure) parts.push('Secure');
    return parts.join('; ');
  }

  function blocked(ip, username) {
    const entry = loginFails.get(`${ip}|${username}`);
    return !!entry && entry.until > Date.now();
  }

  function recordFail(ip, username) {
    const key = `${ip}|${username}`;
    const entry = loginFails.get(key) ?? { count: 0, until: 0 };
    entry.count += 1;
    if (entry.count >= LOGIN_FAILS) { entry.until = Date.now() + LOGIN_LOCK_MS; entry.count = 0; }
    loginFails.set(key, entry);
    if (loginFails.size > 1000) for (const [k, v] of loginFails) if (v.until < Date.now()) loginFails.delete(k);
  }

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', ...headers });
    res.end(body);
  };
  const sendJson = (res, status, value, headers = {}) =>
    send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  const sendText = (res, status, text, headers = {}) =>
    send(res, status, text, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });

  async function readBody(req, limit) {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) throw new RequestError(413, 'Die Datei ist zu groß.');
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new RequestError(413, 'Die Datei ist zu groß.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function readJson(req) {
    const body = await readBody(req, JSON_LIMIT);
    if (!body.length) return {};
    try {
      return JSON.parse(body.toString('utf8'));
    } catch {
      throw new RequestError(400, 'Ungültige Anfrage.');
    }
  }

  async function sendPage(res) {
    const fresh = !pageCache.bytes || pageCache.time < (await stat(pageFile)).mtimeMs;
    if (fresh) pageCache = { bytes: await readFile(pageFile), time: Date.now() };
    send(res, 200, pageCache.bytes, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  }

  async function findEntry(id) {
    const list = await music.load();
    return /^[a-f0-9]{12}$/.test(id ?? '') ? list.find(entry => entry.id === id) : undefined;
  }

  async function sendMusicFile(req, res, entry) {
    const file = path.join(musicDir, `${entry.id}.${entry.ext}`);
    const bytes = await readFile(file);
    const headers = {
      'Content-Type': MIME[entry.ext] ?? 'application/octet-stream',
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(entry.name)}.${entry.ext}`,
      'Cache-Control': 'private, max-age=86400',
      'Accept-Ranges': 'bytes',
    };
    const range = /bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range) {
      let start = range[1] ? Number(range[1]) : 0;
      let end = range[2] ? Number(range[2]) : bytes.length - 1;
      if (start >= bytes.length || start > end) {
        return send(res, 416, '', { 'Content-Range': `bytes */${bytes.length}` });
      }
      end = Math.min(end, bytes.length - 1);
      return send(res, 206, bytes.subarray(start, end + 1), { ...headers, 'Content-Range': `bytes ${start}-${end}/${bytes.length}` });
    }
    send(res, 200, bytes, headers);
  }

  async function createInvite(note, creator) {
    const key = newKey();
    await invites.update(list => { list[sha256(key)] = { note, created: new Date().toISOString(), createdBy: creator, usedBy: null }; });
    return key;
  }

  async function handleUpload(req, user) {
    const body = await readBody(req, AUDIO_LIMIT + 64 * 1024);
    const part = parseMultipart(body, req.headers['content-type']).find(part => part.name === 'file');
    if (!part || !part.filename) throw new RequestError(400, 'Keine Datei übertragen.');
    const ext = (/\.[^.]*$/.exec(part.filename) ?? [''])[0].slice(1).toLowerCase();
    const kind = EXTENSIONS[ext];
    if (!kind) throw new RequestError(415, 'Erlaubt sind nur MIDI- und Audio-Dateien (mid, midi, mp3, wav, ogg, m4a, aac).');
    const limit = kind === 'midi' ? MIDI_LIMIT : AUDIO_LIMIT;
    if (!part.data.length) throw new RequestError(400, 'Die Datei ist leer.');
    if (part.data.length > limit) throw new RequestError(413, kind === 'midi' ? 'MIDI-Dateien sind auf 2 MB begrenzt.' : 'Audio-Dateien sind auf 20 MB begrenzt.');
    const name = cleanFileName(part.filename.replace(/\.[^.]*$/, '')) || 'Unbenannt';
    const id = randomBytes(6).toString('hex');
    await writeFile(path.join(musicDir, `${id}.${ext}`), part.data);
    const entry = { id, name, ext, kind, uploadedBy: user.username, uploadedAt: new Date().toISOString(), bytes: part.data.length };
    await music.update(list => { list.push(entry); });
    return entry;
  }

  async function appendFeedback(text, username) {
    const entry = `\n## ${new Date().toISOString()} · ${username}\n\n${text}\n`;
    let head = '';
    try {
      await stat(feedbackFile);
    } catch {
      head = '# Feedback — Levi\'s Piano School\n';
    }
    await appendFile(feedbackFile, head + entry, 'utf8');
  }

  async function api(req, res, url) {
    const route = url.pathname.split('/').filter(Boolean); // ['api', ...]
    const step = route[1];
    const method = req.method;
    const ip = req.socket.remoteAddress ?? '?';

    if (method === 'GET' && step === 'session' && route.length === 2) {
      const list = await users.load();
      const user = await currentUser(req);
      return sendJson(res, 200, { mode: 'hosted', setup: Object.keys(list).length === 0, authed: !!user, username: user?.username ?? null, role: user?.role ?? null });
    }

    if (method === 'POST' && step === 'setup' && route.length === 2) {
      const list = await users.load();
      if (Object.keys(list).length) throw new RequestError(409, 'Das Admin-Konto existiert bereits.');
      const { username, key } = await readJson(req);
      const name = validName(username);
      if (!name) throw new RequestError(400, 'Benutzername: 2–30 Zeichen, beginnt mit einem Buchstaben.');
      if (!validKey(key)) throw new RequestError(400, 'Der Schlüssel ist ungültig.');
      await users.update(data => { data[name] = { keyHash: sha256(key), ver: randomBytes(4).toString('hex'), role: 'admin', created: new Date().toISOString(), createdBy: null }; });
      const token = await signSession(name, (await users.load())[name].ver);
      return sendJson(res, 200, { username: name, role: 'admin' }, { 'Set-Cookie': sessionCookie(token, 30) });
    }

    if (method === 'POST' && step === 'login' && route.length === 2) {
      const { username, key } = await readJson(req);
      const name = validName(username);
      if (!name || blocked(ip, name)) throw new RequestError(401, 'Anmeldung fehlgeschlagen.');
      const list = await users.load();
      const record = list[name];
      if (!validKey(key) || !record || !constantTime(sha256(key), record.keyHash)) {
        recordFail(ip, name);
        throw new RequestError(401, 'Anmeldung fehlgeschlagen.');
      }
      const token = await signSession(name, record.ver);
      return sendJson(res, 200, { username: name, role: record.role }, { 'Set-Cookie': sessionCookie(token, 30) });
    }

    if (method === 'POST' && step === 'logout' && route.length === 2) {
      return sendJson(res, 200, {}, { 'Set-Cookie': 's=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
    }

    if (method === 'POST' && step === 'register' && route.length === 2) {
      const { username, key } = await readJson(req);
      const name = validName(username);
      if (!name) throw new RequestError(400, 'Benutzername: 2–30 Zeichen, beginnt mit einem Buchstaben.');
      if (!validKey(key)) throw new RequestError(400, 'Der Einladungsschlüssel ist ungültig.');
      const userList = await users.load();
      if (userList[name]) throw new RequestError(409, 'Dieser Benutzername ist bereits vergeben.');
      const inviteList = await invites.load();
      const record = inviteList[sha256(key)];
      if (!record) throw new RequestError(403, 'Der Einladungsschlüssel ist unbekannt.');
      if (record.usedBy !== null) throw new RequestError(403, 'Dieser Einladungsschlüssel wurde bereits verwendet.');
      await users.update(data => { data[name] = { keyHash: sha256(key), ver: randomBytes(4).toString('hex'), role: 'user', created: new Date().toISOString(), createdBy: record.createdBy }; });
      await invites.update(data => { data[sha256(key)].usedBy = name; });
      const token = await signSession(name, (await users.load())[name].ver);
      return sendJson(res, 200, { username: name, role: 'user' }, { 'Set-Cookie': sessionCookie(token, 30) });
    }

    const user = await currentUser(req);
    if (!user) throw new RequestError(401, 'Nicht angemeldet.');

    if (step === 'music' && route.length === 2) {
      if (method === 'GET') {
        const list = await music.load();
        return sendJson(res, 200, list.map(entry => ({ ...entry, canDelete: user.role === 'admin' || entry.uploadedBy === user.username })));
      }
      if (method === 'POST') {
        const entry = await handleUpload(req, user);
        return sendJson(res, 200, { ...entry, canDelete: true });
      }
    }

    if (step === 'music' && route.length === 4 && route[3] === 'file' && method === 'GET') {
      const entry = await findEntry(route[2]);
      if (!entry) throw new RequestError(404, 'Die Datei existiert nicht mehr.');
      return sendMusicFile(req, res, entry);
    }

    if (step === 'music' && route.length === 3 && method === 'DELETE') {
      const entry = await findEntry(route[2]);
      if (!entry) throw new RequestError(404, 'Die Datei existiert nicht mehr.');
      if (user.role !== 'admin' && entry.uploadedBy !== user.username) throw new RequestError(403, 'Nur Admins oder die Person, die hochgeladen hat, dürfen löschen.');
      await unlink(path.join(musicDir, `${entry.id}.${entry.ext}`)).catch(() => {});
      await music.update(list => { const at = list.findIndex(item => item.id === entry.id); if (at >= 0) list.splice(at, 1); });
      return sendJson(res, 200, {});
    }

    if (step === 'plays' && route.length === 2 && method === 'POST') {
      const { id } = await readJson(req);
      const entry = await findEntry(id);
      if (!entry) throw new RequestError(404, 'Die Datei existiert nicht mehr.');
      await plays.update(list => {
        list.push({ user: user.username, id, at: new Date().toISOString() });
        if (list.length > 500) list.splice(0, list.length - 500);
      });
      return sendJson(res, 200, {});
    }

    if (step === 'recent' && route.length === 2 && method === 'GET') {
      const list = await plays.load();
      const mine = list.filter(entry => entry.user === user.username);
      const seen = new Set();
      const recent = [];
      for (const entry of mine.slice().reverse()) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        const piece = await findEntry(entry.id);
        if (piece) recent.push({ ...piece, at: entry.at });
        if (recent.length >= 10) break;
      }
      return sendJson(res, 200, recent);
    }

    if (step === 'feedback' && route.length === 2 && method === 'POST') {
      const { text } = await readJson(req);
      const clean = cleanText(text, 5000);
      if (!clean) throw new RequestError(400, 'Bitte schreib ein paar Worte.');
      await appendFeedback(clean, user.username);
      return sendJson(res, 200, {});
    }

    if (step === 'feedback.md' && route.length === 2 && method === 'GET') {
      if (user.role !== 'admin') throw new RequestError(403, 'Nur Admins dürfen das Feedback lesen.');
      try {
        return sendText(res, 200, await readFile(feedbackFile, 'utf8'), { 'Content-Type': 'text/markdown; charset=utf-8' });
      } catch {
        return sendText(res, 200, '# Feedback — Levi\'s Piano School\n\nNoch kein Feedback.\n');
      }
    }

    if (step === 'admin') {
      if (user.role !== 'admin') throw new RequestError(403, 'Nur Admins.');
      const action = route[2];

      if (action === 'invites' && route.length === 3) {
        if (method === 'GET') {
          const list = await invites.load();
          return sendJson(res, 200, Object.entries(list).map(([hash, record]) => ({ hash, ...record })));
        }
        if (method === 'POST') {
          const { note } = await readJson(req);
          const key = await createInvite(cleanText(note, 100), user.username);
          return sendJson(res, 200, { key, note: cleanText(note, 100) });
        }
      }

      if (action === 'invites' && route.length === 4 && method === 'DELETE') {
        await invites.update(list => { delete list[route[3]]; });
        return sendJson(res, 200, {});
      }

      if (action === 'users' && route.length === 3 && method === 'GET') {
        const list = await users.load();
        return sendJson(res, 200, Object.entries(list).map(([name, record]) => ({ username: name, role: record.role, created: record.created, createdBy: record.createdBy })));
      }

      if (action === 'users' && route.length === 5 && route[4] === 'reset-key' && method === 'POST') {
        const name = route[3];
        const list = await users.load();
        if (!list[name]) throw new RequestError(404, 'Dieser Nutzer existiert nicht.');
        const key = newKey();
        await users.update(data => { data[name].keyHash = sha256(key); data[name].ver = randomBytes(4).toString('hex'); });
        return sendJson(res, 200, { username: name, key });
      }

      if (action === 'users' && route.length === 4 && method === 'DELETE') {
        const name = route[3];
        const list = await users.load();
        if (!list[name]) throw new RequestError(404, 'Dieser Nutzer existiert nicht.');
        const admins = Object.entries(list).filter(([, record]) => record.role === 'admin');
        if (list[name].role === 'admin' && admins.length < 2) throw new RequestError(409, 'Der letzte Admin kann nicht gelöscht werden.');
        await users.update(data => { delete data[name]; });
        return sendJson(res, 200, {});
      }
    }

    throw new RequestError(404, 'Unbekannte Adresse.');
  }

  return createHttpServer(async (req, res) => {
    try {
      await ready;
      const url = new URL(req.url, 'http://localhost');
      const route = url.pathname.split('/').filter(Boolean);
      if (!route.length) return await sendPage(res);
      if (route[0] === 'index.html' && route.length === 1) return await sendPage(res);
      if (route[0] !== 'api') throw new RequestError(404, 'Unbekannte Adresse.');
      return await api(req, res, url);
    } catch (error) {
      const status = error instanceof RequestError ? error.status : 500;
      const message = error instanceof RequestError ? error.message : 'Unerwarteter Fehler.';
      if (status === 500) console.error(error);
      if (!res.headersSent) sendJson(res, status, { error: message });
      else res.end();
    }
  });
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function listen(server, port = Number(process.env.PORT) || 8086, host = process.env.HOST || '0.0.0.0') {
  return new Promise(resolve => server.listen(port, host, () => resolve(server.address())));
}

// Direct start: `node server/server.mjs`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createServer();
  listen(server).then(address => console.log(`Levi's Piano School server on http://${address.address}:${address.port}`));
}
