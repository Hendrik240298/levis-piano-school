// Levi's Piano School — dependency-free host mode. The standalone page
// remains unchanged; only the served copy has the hosted gate marker.
import { createServer as createHttpServer } from 'node:http';
import { constants } from 'node:fs';
import { access, readFile, appendFile, mkdir, stat } from 'node:fs/promises';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWrite, fileInfo, JsonStore, sameFile, serialQueue } from './store.mjs';
import { changeAccounts, createAccountStore, inspectAccounts, isAccountId, isHash, isObject, newAccountId, own, validName } from './accounts.mjs';
import { AUDIO_LIMIT, compactPlays, createMedia, RequestError, validatePlays } from './media.mjs';
import { createMutopia } from './mutopia.mjs';
import { parseMultipart } from './multipart.mjs';
import { createPractice, PRACTICE_JSON_LIMIT } from './practice.mjs';
import { createDiagnostics, DIAGNOSTIC_JSON_LIMIT } from './diagnostics.mjs';
import { createRetiredAccounts } from './retired-accounts.mjs';
import PracticeProfiles from '../src/profiles.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SESSION_MS = 30 * 24 * 3600 * 1000;
const LOGIN_FAILS = 5;
const LOGIN_LOCK_MS = 10 * 60 * 1000;
const JSON_LIMIT = 16 * 1024;
const MAX_UPLOADS = 3;
const MAX_PRACTICE_REQUESTS = 8;
const FEEDBACK_TITLE = '# Feedback — Levi\'s Piano School\n';

const sha256 = value => createHash('sha256').update(value, 'utf8').digest('hex');
const newKey = () => randomBytes(32).toString('base64url');
const constantTime = (a, b) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const validKey = value => typeof value === 'string' && value.length >= 20 && value.length <= 200 && !/[^\x20-\x7e]/.test(value);
const cleanText = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const announcementId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value);
const validateAnnouncementReceipts = store => isObject(store) && Object.entries(store).every(([id, receipts]) =>
  isAccountId(id) && Array.isArray(receipts) && receipts.every(announcementId));

async function readAnnouncement(file) {
  try {
    const info = await fileInfo(file);
    if (!info || info.size > 16 * 1024) return null;
    const config = JSON.parse(await readFile(file, 'utf8'));
    if (!isObject(config) || !announcementId(config.id)) return null;
    const title = cleanText(config.title, 100), text = cleanText(config.text, 4000);
    return title && text ? { id: config.id, title, text } : null;
  } catch { return null; } // An optional operator notice must never block the app.
}
const profileSlots = ['1', '2', '3'];
const validateProfiles = store => isObject(store) && Object.entries(store).every(([id, slots]) => isAccountId(id)
  && isObject(slots) && Object.entries(slots).every(([slot, profile]) => profileSlots.includes(slot) && PracticeProfiles.read(profile)));
function validateFingers(store) {
  if (!isObject(store)) return false;
  let total = 0;
  for (const pieces of Object.values(store)) {
    if (!isObject(pieces)) return false;
    for (const overrides of Object.values(pieces)) {
      if (!isObject(overrides)) return false;
      for (const [index, finger] of Object.entries(overrides)) {
        if (!/^\d{1,5}$/.test(index) || !Number.isInteger(finger) || finger < 1 || finger > 5) return false;
        if (++total > 100000) return false;
      }
    }
  }
  return true;
}
const newUser = (keyHash, role, createdBy) => ({
  id: newAccountId(), keyHash, ver: newAccountId(), role, created: new Date().toISOString(), createdBy,
});
const noUser = () => new RequestError(401, 'Nicht angemeldet.');
const noTargetUser = () => new RequestError(404, 'Dieser Nutzer existiert nicht.');
const noSetup = () => new RequestError(409, 'Das Admin-Konto existiert bereits.');

function routeName(segment) {
  try {
    const decoded = decodeURIComponent(segment);
    if (validName(decoded) === decoded) return decoded;
  } catch { /* malformed URL segment */ }
  throw new RequestError(400, 'Ungültiger Benutzername.');
}

async function loadSecret(file, initialized, allowSetup) {
  const info = await fileInfo(file);
  if (!info) {
    if (initialized) throw new Error('Persistent session key is missing.');
    if (!allowSetup) return { secret: null, info: undefined };
    const secret = randomBytes(32);
    return { secret, info: await atomicWrite(file, `${secret.toString('base64url')}\n`) };
  }
  if (info.size !== 43 && info.size !== 44 && info.size !== 45) throw new Error('Invalid persistent session key.');
  const contents = (await readFile(file, 'utf8')).replace(/\r?\n$/, '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(contents)) throw new Error('Invalid persistent session key.');
  const secret = Buffer.from(contents, 'base64url');
  if (secret.length !== 32 || secret.toString('base64url') !== contents) throw new Error('Invalid persistent session key.');
  if (!sameFile(info, await fileInfo(file))) throw new Error('Persistent session key changed while loading.');
  return { secret, info };
}

function explicitOrigin(input) {
  if (input === undefined || input === '') return null;
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || ![url.origin, `${url.origin}/`].includes(input)) {
    throw new Error('PUBLIC_ORIGIN must be an HTTP(S) origin.');
  }
  return url.origin;
}

function quota(value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (!/^[1-9][0-9]*$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw new Error('Invalid media quota.');
  return Number(value);
}

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', ...headers });
  res.end(body);
};
const sendJson = (res, status, value, headers = {}) =>
  send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });

async function readBody(req, limit) {
  const overflow = () => new RequestError(413, 'Die Datei ist zu groß.');
  if (Number(req.headers['content-length']) > limit) throw overflow();
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw overflow();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function readJson(req, limit = JSON_LIMIT) {
  const body = await readBody(req, limit);
  if (!body.length) return {};
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) throw new RequestError(415, 'JSON erwartet.');
  try {
    const value = JSON.parse(body.toString('utf8'));
    if (!isObject(value)) throw new Error('Expected object.');
    return value;
  } catch { throw new RequestError(400, 'Ungültige Anfrage.'); }
}

export function createServer(options = {}) {
  const dataDir = options.dataDir ?? process.env.DATA_DIR ?? path.join(ROOT, 'data');
  const pageFile = options.pageFile ?? path.join(ROOT, 'dist', 'index.html');
  const musicDir = path.join(dataDir, 'music');
  const accounts = createAccountStore(dataDir);
  const media = createMedia(dataDir, musicDir,
    quota(options.maxMediaBytes ?? process.env.MAX_MEDIA_BYTES, 512 * 1024 * 1024),
    quota(options.maxMediaFiles ?? process.env.MAX_MEDIA_FILES, 1000));
  const library = createMutopia(options.libraryFetch);
  const announcementFile = path.join(dataDir, 'announcement.json');
  const receipts = new JsonStore(path.join(dataDir, 'announcement-receipts.json'), {}, validateAnnouncementReceipts);
  const plays = new JsonStore(path.join(dataDir, 'plays.json'), [], validatePlays);
  const fingers = new JsonStore(path.join(dataDir, 'fingers.json'), {}, validateFingers);
  const profileFile = path.join(dataDir, 'profiles.json');
  const profiles = new JsonStore(profileFile, {}, validateProfiles);
  const practice = createPractice(dataDir);
  const diagnostics = createDiagnostics(dataDir, options.diagnosticsCapBytes);
  const retired = createRetiredAccounts(dataDir, {
    archiveExtra: async (id, target) => {
      let ok = true;
      for (const [file, store] of [['fingers.json', fingers], ['profiles.json', profiles], ['announcement-receipts.json', receipts]]) {
        try {
          await store.assertAvailable();
          const current = await store.load();
          if (!own(current, id)) continue;
          await atomicWrite(path.join(target, file), JSON.stringify({ [id]: current[id] }));
          await store.update(draft => { delete draft[id]; });
        } catch {
          console.warn(`Personal data could not be archived: ${file}`);
          ok = false;
        }
      }
      return ok;
    },
  });
  const feedbackFile = path.join(dataDir, 'feedback.md');
  const secretFile = path.join(dataDir, 'session.key');
  const publicOrigin = explicitOrigin(options.publicOrigin ?? process.env.PUBLIC_ORIGIN);
  const cookieSecure = options.cookieSecure === true || (options.cookieSecure ?? process.env.COOKIE_SECURE) === 'true';
  // Secure cookies per request: an HTTPS origin (reverse proxy) gets Secure,
  // the direct HTTP origin stays usable without it. COOKIE_SECURE forces both.
  const secureCookie = req => cookieSecure || (req.headers.origin ?? '').startsWith('https:');
  const allowSetup = options.allowSetup === true || (options.allowSetup ?? process.env.ALLOW_SETUP) === 'true';
  const loginFails = new Map();
  const feedbackQueue = serialQueue();
  let pageCache;
  let uploads = 0;
  let practiceRequests = 0;

  // Finger overrides are optional and must never be replaced with an empty
  // store on error. Keep failures local to the routes that use them.
  async function withFingers(run) {
    try { return await run(); }
    catch { throw new RequestError(503, 'Persönlicher Fingersatz ist nicht verfügbar.'); }
  }

  const ready = (async () => {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const [upgrade, catalogue, history] = await Promise.all([inspectAccounts(accounts, dataDir), media.load(), plays.load()]);
    const initialized = Object.keys(upgrade.data.users).length > 0;
    if (!initialized && (catalogue.length || history.length || await fileInfo(feedbackFile) || await fileInfo(profileFile))) {
      throw new Error('Account state is missing for existing site data.');
    }
    await mkdir(musicDir, { recursive: true, mode: 0o700 });
    if ((await media.recover()).files && !initialized) throw new Error('Account state is missing for existing media.');
    await practice.initialize(initialized);
    await diagnostics.initialize();
    const signingKey = await loadSecret(secretFile, initialized, allowSetup);
    if (upgrade.migrate) await accounts.update(draft => {
      for (const name of Object.keys(draft)) delete draft[name];
      Object.assign(draft, upgrade.data);
    });
    if (initialized) await retired.recover(upgrade.data.users);
    return signingKey;
  })().catch(() => {
    console.error('Persistent state could not be initialized.');
    return null;
  });

  const readAccounts = async () => {
    const data = await accounts.load();
    return data.version === 1 ? data : { users: {}, invites: {} };
  };

  async function signingKeyAvailable(boot) {
    try {
      if (!sameFile(boot.info, await fileInfo(secretFile))) return false;
      if (boot.info) await access(secretFile, constants.R_OK);
      return true;
    } catch { return false; }
  }

  async function checkReadiness() {
    try {
      const boot = await ready;
      if (!boot || (!allowSetup && !Object.keys((await readAccounts()).users).length)) return false;
      for (const dir of [dataDir, musicDir]) {
        if (!(await stat(dir)).isDirectory()) return false;
        await access(dir, constants.R_OK | constants.W_OK | constants.X_OK);
      }
      if (!(await signingKeyAvailable(boot)) || !(await fileInfo(pageFile))) return false;
      await access(pageFile, constants.R_OK);
      await Promise.all([accounts.assertAvailable(), media.assertAvailable(), plays.assertAvailable(), practice.assertAvailable()]);
      if (await fileInfo(feedbackFile)) await access(feedbackFile, constants.R_OK | constants.W_OK);
      return true;
    } catch { return false; }
  }

  async function signSession(username, ver) {
    const payload = Buffer.from(JSON.stringify({ u: username, v: ver, exp: Date.now() + SESSION_MS }), 'utf8');
    const signature = createHmac('sha256', (await ready).secret).update(payload).digest('base64url');
    return `${payload.toString('base64url')}.${signature}`;
  }

  async function currentUser(req) {
    const found = /(?:^|;\s*)s=([\w-]{1,512}\.[\w-]{43})(?:;|$)/.exec(req.headers.cookie ?? '');
    const secret = (await ready).secret;
    if (!found || !secret) return null;
    const [encoded, signature] = found[1].split('.');
    const expected = createHmac('sha256', secret).update(Buffer.from(encoded, 'base64url')).digest('base64url');
    if (!constantTime(signature, expected)) return null;
    let payload;
    try { payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')); }
    catch { return null; }
    if (!isObject(payload) || typeof payload.u !== 'string' || !Number.isFinite(payload.exp) || payload.exp < Date.now()) return null;
    const record = own((await readAccounts()).users, payload.u);
    if (!record || payload.v !== record.ver) return null;
    const { id, role, ver, created, legacy } = record;
    return { username: payload.u, id, role, ver, created, legacy };
  }

  function assertCurrent(users, user) {
    const record = own(users, user.username);
    if (!record || record.id !== user.id || record.ver !== user.ver || record.role !== user.role) throw noUser();
  }

  function sessionCookie(token, days, secure) {
    const parts = [`s=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${days * 86400}`];
    if (secure) parts.push('Secure');
    return parts.join('; ');
  }

  async function signedIn(res, username, record, secure) {
    const token = await signSession(username, record.ver);
    return sendJson(res, 200, { username, role: record.role }, { 'Set-Cookie': sessionCookie(token, 30, secure) });
  }

  function recordFail(key) {
    const now = Date.now();
    const previous = loginFails.get(key);
    const count = previous?.expires > now ? previous.count + 1 : 1;
    loginFails.delete(key);
    if (loginFails.size >= 1000) loginFails.delete(loginFails.keys().next().value);
    loginFails.set(key, { count, expires: now + LOGIN_LOCK_MS });
  }

  function checkOrigin(req) {
    if (req.method === 'GET' || req.method === 'HEAD') return;
    const origin = req.headers.origin;
    // Accepted: the direct HTTP origin and, behind a reverse proxy, one
    // explicitly configured public origin. Never infer a public origin or
    // client identity from forwarding headers.
    const direct = `http://${req.headers.host}`;
    const allowed = origin === direct || origin === publicOrigin;
    if (req.headers['sec-fetch-site'] === 'cross-site' || (origin !== undefined && !allowed)) {
      throw new RequestError(403, 'Diese Anfrage stammt nicht von dieser Seite.');
    }
  }

  async function sendPage(res) {
    const { mtimeMs } = await stat(pageFile);
    if (!pageCache || pageCache.time !== mtimeMs) {
      const html = await readFile(pageFile, 'utf8');
      const marked = html.replace('<html lang="de">', '<html lang="de" data-hosted="1">');
      if (html === marked) throw new Error('Expected hosted HTML marker location.');
      pageCache = { bytes: marked, time: mtimeMs };
    }
    send(res, 200, pageCache.bytes, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  }

  async function handleUpload(req, user, authorize) {
    if (uploads >= MAX_UPLOADS) throw new RequestError(503, 'Zu viele gleichzeitige Uploads.');
    uploads++;
    try {
      const type = req.headers['content-type'];
      if (!/^multipart\/form-data\s*;/i.test(type ?? '')) throw new RequestError(415, 'Datei-Upload erwartet.');
      const body = await readBody(req, AUDIO_LIMIT + 64 * 1024);
      let part;
      try { part = parseMultipart(body, type).find(part => part.name === 'file'); }
      catch { throw new RequestError(400, 'Ungültiger Datei-Upload.'); }
      if (!part?.filename) throw new RequestError(400, 'Keine Datei übertragen.');
      return await media.upload(part, user, authorize);
    } finally { uploads--; }
  }

  function appendFeedback(text, username) {
    return feedbackQueue(async () => {
      const head = await fileInfo(feedbackFile) ? '' : FEEDBACK_TITLE;
      await appendFile(feedbackFile, `${head}\n## ${new Date().toISOString()} · ${username}\n\n${text}\n`, { mode: 0o600 });
    });
  }

  async function adminApi(req, res, route, user) {
    if (user.role !== 'admin') throw new RequestError(403, 'Nur Admins.');
    const { method } = req;
    const action = route[2];
    const change = mutate => changeAccounts(accounts, draft => {
      assertCurrent(draft.users, user);
      return mutate(draft);
    });
    if (action === 'invites' && route.length === 3) {
      if (method === 'GET') {
        return sendJson(res, 200, Object.entries((await readAccounts()).invites).map(([hash, record]) => ({ hash, ...record })));
      }
      if (method === 'POST') {
        const note = cleanText((await readJson(req)).note, 100);
        const key = await change(({ invites }) => {
          let key, hash;
          do { key = newKey(); hash = sha256(key); } while (Object.hasOwn(invites, hash));
          invites[hash] = { note, created: new Date().toISOString(), createdBy: user.username, usedBy: null };
          return key;
        });
        return sendJson(res, 200, { key, note });
      }
    }
    if (action === 'invites' && route.length === 4 && method === 'DELETE') {
      if (!isHash(route[3])) throw new RequestError(400, 'Ungültige Einladung.');
      await change(({ invites }) => { delete invites[route[3]]; });
      return sendJson(res, 200, {});
    }
    if (action === 'users' && route.length === 3 && method === 'GET') {
      const list = (await readAccounts()).users;
      return sendJson(res, 200, Object.entries(list).map(([username, { role, created, createdBy }]) => ({ username, role, created, createdBy })));
    }
    if (action === 'users' && route.length === 5 && route[4] === 'reset-key' && method === 'POST') {
      const name = routeName(route[3]);
      const key = newKey();
      await change(({ users }) => {
        const record = own(users, name);
        if (!record) throw noTargetUser();
        record.keyHash = sha256(key);
        record.ver = newAccountId();
      });
      return sendJson(res, 200, { username: name, key });
    }
    if (action === 'users' && route.length === 4 && method === 'DELETE') {
      const name = routeName(route[3]);
      const id = await change(async ({ users }) => {
        const record = own(users, name);
        if (!record) throw noTargetUser();
        if (record.role === 'admin' && !Object.entries(users).some(([other, account]) => other !== name && account.role === 'admin')) {
          throw new RequestError(409, 'Der letzte Admin kann nicht gelöscht werden.');
        }
        // A restart can finish the move if the process stops after revocation.
        await retired.mark(record.id);
        delete users[name];
        return record.id;
      });
      return await retired.archive(id) ? sendJson(res, 200, {}) : sendJson(res, 202, { archivePending: true });
    }
    throw new RequestError(404, 'Unbekannte Adresse.');
  }

  async function api(req, res, route, query) {
    const step = route[1];
    const { method } = req;

    if (route.length === 2) {
      if (step === 'session' && method === 'GET') {
        await accounts.assertAvailable();
        const user = await currentUser(req);
        const setup = allowSetup && !Object.keys((await readAccounts()).users).length;
        return sendJson(res, 200, { mode: 'hosted', setup, authed: !!user, username: user?.username ?? null, role: user?.role ?? null,
          ...(user && { accountId: user.id }) });
      }
      if (step === 'setup' && method === 'POST') {
        if (Object.keys((await readAccounts()).users).length) throw noSetup();
        if (!allowSetup) throw new RequestError(403, 'Die Ersteinrichtung ist deaktiviert.');
        const { username, key } = await readJson(req);
        const name = validName(username);
        if (!name) throw new RequestError(400, 'Benutzername: 2–30 Zeichen, beginnt mit einem Buchstaben.');
        if (!validKey(key)) throw new RequestError(400, 'Der Schlüssel ist ungültig.');
        const record = await changeAccounts(accounts, ({ users }) => {
          if (Object.keys(users).length) throw noSetup();
          return users[name] = newUser(sha256(key), 'admin', null);
        });
        return signedIn(res, name, record, secureCookie(req));
      }
      if (step === 'login' && method === 'POST') {
        const { username, key } = await readJson(req);
        const name = validName(username);
        const attemptKey = `${req.socket.remoteAddress ?? '?'}|${name}`;
        const attempt = loginFails.get(attemptKey);
        const failed = () => new RequestError(401, 'Anmeldung fehlgeschlagen.');
        if (!name || (attempt?.count >= LOGIN_FAILS && attempt.expires > Date.now())) throw failed();
        await accounts.assertAvailable();
        const record = own((await readAccounts()).users, name);
        if (!validKey(key) || !record || !constantTime(sha256(key), record.keyHash)) {
          recordFail(attemptKey);
          throw failed();
        }
        loginFails.delete(attemptKey);
        return signedIn(res, name, record, secureCookie(req));
      }
      if (step === 'logout' && method === 'POST') return sendJson(res, 200, {}, { 'Set-Cookie': sessionCookie('', 0, secureCookie(req)) });
      if (step === 'register' && method === 'POST') {
        const { username, key } = await readJson(req);
        const name = validName(username);
        if (!name) throw new RequestError(400, 'Benutzername: 2–30 Zeichen, beginnt mit einem Buchstaben.');
        if (!validKey(key)) throw new RequestError(400, 'Der Einladungsschlüssel ist ungültig.');
        const hash = sha256(key);
        const record = await changeAccounts(accounts, ({ users, invites }) => {
          if (Object.hasOwn(users, name)) throw new RequestError(409, 'Dieser Benutzername ist bereits vergeben.');
          const invite = own(invites, hash);
          if (!invite) throw new RequestError(403, 'Der Einladungsschlüssel ist unbekannt.');
          if (invite.usedBy !== null) throw new RequestError(403, 'Dieser Einladungsschlüssel wurde bereits verwendet.');
          invite.usedBy = name;
          return users[name] = newUser(hash, 'user', invite.createdBy);
        });
        return signedIn(res, name, record, secureCookie(req));
      }
    }

    const user = await currentUser(req);
    if (!user) throw noUser();
    const authorize = async () => {
      await accounts.assertAvailable();
      assertCurrent((await readAccounts()).users, user);
    };
    await authorize();
    const personal = operation => retired.use(user.id, authorize, operation);

    if (step === 'profiles' && route.length === 2) {
      const withProfiles = operation => personal(async () => {
        try { return await operation(); }
        catch { throw new RequestError(503, 'Profile sind nicht verfügbar.'); }
      });
      if (method === 'GET') {
        const slots = await withProfiles(async () => {
          await profiles.assertAvailable();
          return (await profiles.load())[user.id] ?? {};
        });
        return sendJson(res, 200, { accountId: user.id, slots });
      }
      if (method === 'POST') {
        const { accountId, slot, profile } = await readJson(req, 2048);
        if (accountId !== user.id) throw noUser();
        const value = PracticeProfiles.read(profile);
        if (!Number.isInteger(slot) || !profileSlots.includes(String(slot)) || !value) throw new RequestError(400, 'Ungültiges Profil.');
        await withProfiles(() => profiles.update(draft => { (draft[user.id] ??= {})[slot] = value; }));
        return sendJson(res, 200, { slot, profile: value });
      }
    }

    if (step === 'announcement' && route.length === 2 && method === 'POST') {
      const notice = await readAnnouncement(announcementFile);
      if (!notice) return sendJson(res, 200, null);
      const claimed = await personal(async () => {
        if ((await receipts.load())[user.id]?.includes(notice.id)) return null;
        return receipts.update(draft => {
          const seen = draft[user.id] ??= [];
          if (seen.includes(notice.id)) return null;
          seen.push(notice.id);
          return notice;
        });
      });
      return sendJson(res, 200, claimed);
    }

    if (step === 'library' && route.length === 2) {
      if (method === 'GET') return sendJson(res, 200, await library.search(query.get('q')));
      if (method === 'POST') {
        const { id } = await readJson(req, 1024);
        return sendJson(res, 200, await media.upload(await library.download(id), user, authorize));
      }
    }

    if (step === 'music') {
      if (route.length === 2 && method === 'GET') return sendJson(res, 200, (await media.load()).map(entry => media.view(entry, user)));
      if (route.length === 2 && method === 'POST') return sendJson(res, 200, await handleUpload(req, user, authorize));
      if (route.length === 4 && route[3] === 'file' && (method === 'GET' || method === 'HEAD')) return media.send(req, res, route[2]);
      if (route.length === 4 && route[3] === 'fingering' && method === 'GET') {
        const value = await media.fingering(route[2]);
        await authorize();
        const overrides = await personal(() => withFingers(async () => {
          await fingers.assertAvailable();
          return (await fingers.load())[user.id]?.[route[2]] ?? {};
        }));
        return sendJson(res, 200, { ...value, overrides, account: user.id });
      }
      if (route.length === 4 && route[3] === 'fingering' && method === 'POST') {
        const { index, finger, account } = await readJson(req);
        // A queued choice belongs to the account that fetched the digits,
        // even if another tab changes the signed-in cookie before it is sent.
        if (account !== undefined && account !== user.id) throw noUser();
        if (!Number.isInteger(index) || index < 0
          || (finger !== null && !(Number.isInteger(finger) && finger >= 1 && finger <= 5))) {
          throw new RequestError(400, 'Fingersatz-Angaben sind ungültig.');
        }
        const value = await media.fingering(route[2]);
        if (typeof value.digits !== 'string' || index >= value.digits.length) {
          throw new RequestError(400, 'An dieser Stelle gibt es keinen Fingersatz.');
        }
        await authorize();
        await personal(() => withFingers(() => fingers.update(draft => {
          const mine = draft[user.id] ??= {};
          const piece = mine[route[2]] ??= {};
          if (finger === null) delete piece[index];
          else piece[index] = finger;
          if (!Object.keys(piece).length) delete mine[route[2]];
        })));
        return sendJson(res, 200, {});
      }
      if (route.length === 3 && method === 'DELETE') {
        await media.remove(route[2], user, authorize);
        // Personal finger overrides die with their piece.
        try {
          if (Object.values(await fingers.load()).some(mine => own(mine, route[2]))) {
            await personal(() => fingers.update(draft => { for (const mine of Object.values(draft)) delete mine[route[2]]; }));
          }
        } catch { console.warn('Personal fingering could not be cleaned up after deleting a piece.'); }
        return sendJson(res, 200, {});
      }
    }

    if (step === 'plays' && route.length === 2 && method === 'POST') {
      const { id } = await readJson(req);
      await plays.update(async list => {
        const users = (await readAccounts()).users;
        assertCurrent(users, user);
        const catalogue = await media.load();
        if (!catalogue.some(piece => piece.id === id)) throw new RequestError(404, 'Die Datei existiert nicht mehr.');
        list.push({ user: user.username, accountId: user.id, id, at: new Date().toISOString() });
        const compact = compactPlays(list, catalogue, users);
        list.length = 0;
        for (const entry of compact) list.push(entry);
      });
      return sendJson(res, 200, {});
    }

    if (step === 'practice') {
      if (practiceRequests >= MAX_PRACTICE_REQUESTS) throw new RequestError(503, 'Zu viele gleichzeitige Übungsanfragen.');
      practiceRequests++;
      try {
        const bindAccount = accountId => {
          if (accountId !== user.id) throw Object.assign(new RequestError(409,
            'Übungsdaten gehören nicht zur aktuellen Anmeldung. Bitte lade die Seite neu.'), { reason: 'practice_reload' });
        };
        if (route.length === 2 && method === 'POST') {
          const { accountId, generation, ...batch } = await readJson(req, PRACTICE_JSON_LIMIT);
          // A previous tab may retry after a different account has signed in,
          // including a replacement account with the same username.
          bindAccount(accountId);
          await personal(() => practice.save(user.id, batch, generation, media.load, authorize));
          return sendJson(res, 200, {});
        }
        if (route.length === 3 && route[2] === 'clear' && method === 'POST') {
          const { accountId, revision } = await readJson(req);
          bindAccount(accountId);
          return sendJson(res, 200, await personal(() => practice.clear(user.id, revision, authorize)));
        }
        if (route.length === 3 && method === 'GET') {
          if (route[2] === 'resume' || route[2] === 'stats') {
            const value = await personal(() => route[2] === 'resume' ? practice.resume(user.id, media.load) : practice.stats(user.id, query.getAll('tz')));
            await authorize();
            return sendJson(res, 200, value);
          }
          if (route[2] === 'export') {
            if (req.headers['x-practice-account'] !== undefined) bindAccount(req.headers['x-practice-account']);
            const { json, revision } = await personal(() => practice.exportJson(user.id));
            await authorize();
            return send(res, 200, json, {
              'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store',
              'Content-Disposition': 'attachment; filename="practice-journal.json"', ETag: revision,
            });
          }
        }
      } finally {
        // Keep the slot while a queued read/write is processing and while
        // an export is buffered for a slow or disconnected client.
        if (res.closed) practiceRequests--;
        else res.once('close', () => { practiceRequests--; });
      }
    }

    if (step === 'diagnostics' && route.length === 2) {
      if (method === 'POST') {
        const { accountId, events } = await readJson(req, DIAGNOSTIC_JSON_LIMIT);
        if (!isAccountId(accountId)) throw new RequestError(400, 'Ungültige Diagnosedaten.');
        if (accountId !== user.id) throw noUser();
        await personal(() => diagnostics.record(user.id, events, authorize));
        return sendJson(res, 200, {});
      }
      if (method === 'GET') {
        const value = await personal(() => diagnostics.read(user.id));
        await authorize();
        return sendJson(res, 200, value);
      }
    }

    if (step === 'recent' && route.length === 2 && method === 'GET') {
      await plays.assertAvailable();
      const catalogue = await media.load();
      const pieces = new Map(catalogue.map(entry => [entry.id, entry]));
      const recent = compactPlays(await plays.load(), catalogue, (await readAccounts()).users);
      return sendJson(res, 200, recent.filter(entry => entry.accountId === user.id).reverse().map(entry => ({
        ...media.view(pieces.get(entry.id), user), at: entry.at,
      })));
    }

    if (step === 'feedback' && route.length === 2 && method === 'POST') {
      const clean = cleanText((await readJson(req)).text, 5000);
      if (!clean) throw new RequestError(400, 'Bitte schreib ein paar Worte.');
      await authorize();
      await appendFeedback(clean, user.username);
      return sendJson(res, 200, {});
    }

    if (step === 'feedback.md' && route.length === 2 && method === 'GET') {
      if (user.role !== 'admin') throw new RequestError(403, 'Nur Admins dürfen das Feedback lesen.');
      const markdown = await fileInfo(feedbackFile) ? await readFile(feedbackFile, 'utf8') : `${FEEDBACK_TITLE}\nNoch kein Feedback.\n`;
      return send(res, 200, markdown, { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' });
    }
    if (step === 'admin') return adminApi(req, res, route, user);
    throw new RequestError(404, 'Unbekannte Adresse.');
  }

  return createHttpServer({ requestTimeout: 60_000, headersTimeout: 15_000 }, async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if ((req.method === 'GET' || req.method === 'HEAD') && (url.pathname === '/' || url.pathname === '/index.html')) return await sendPage(res);
      const route = url.pathname.split('/').filter(Boolean);
      if (route[0] !== 'api') throw new RequestError(404, 'Unbekannte Adresse.');
      if (url.pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) {
        const ok = await checkReadiness();
        return sendJson(res, ok ? 200 : 503, { ok });
      }
      checkOrigin(req);
      const boot = await ready;
      if (!boot || !(await signingKeyAvailable(boot))) throw new RequestError(503, 'Der Server ist nicht bereit.');
      return await api(req, res, route, url.searchParams);
    } catch (error) {
      if (res.destroyed) return;
      const status = error instanceof RequestError ? error.status : 500;
      const message = error instanceof RequestError ? error.message : 'Unerwarteter Fehler.';
      if (status === 500) console.error('Request failed.', error.code ?? 'internal');
      const body = { error: message, ...(error instanceof RequestError && error.reason && { code: error.reason }) };
      if (!res.headersSent) sendJson(res, status, body, req.complete ? {} : { Connection: 'close' });
      else res.destroy();
    }
  });
}

export function listen(server, port = Number(process.env.PORT) || 8086, host = process.env.HOST || '0.0.0.0') {
  return new Promise(resolve => server.listen(port, host, () => resolve(server.address())));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createServer();
  listen(server).then(address => console.log(`Levi's Piano School server on http://${address.address}:${address.port}`));
}
