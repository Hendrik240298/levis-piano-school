import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, open, opendir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { belongsTo, isAccountId, isDate, isObject, own, validName } from './accounts.mjs';
import { atomicWrite, DurabilityError, fileInfo, JsonStore, serialQueue } from './store.mjs';
import Piano from '../src/core.js';
import { suggestFingers, FINGERING_VERSION, MAX_FINGER_NOTES } from './fingering.mjs';

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const MIDI_LIMIT = 2 * 1024 * 1024;
export const AUDIO_LIMIT = 20 * 1024 * 1024;
const MAX_FINGER_CACHE_BYTES = MAX_FINGER_NOTES + 256;
const MIME = { mid: 'audio/midi', midi: 'audio/midi', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac' };
const mediaKind = ext => own(MIME, ext) ? (ext === 'mid' || ext === 'midi' ? 'midi' : 'audio') : undefined;
const validId = id => typeof id === 'string' && /^(?:[a-f0-9]{12}|[a-f0-9]{24})$/.test(id);
const generatedName = name => {
  const [id, ext, ...rest] = name.split('.');
  return validId(id) && mediaKind(ext) && !rest.length;
};
const fileName = entry => `${entry.id}.${entry.ext}`;
const owned = (user, entry) => user.role === 'admin' || belongsTo(user, entry.ownerId, entry.uploadedBy, entry.uploadedAt);
const missing = () => new RequestError(404, 'Die Datei existiert nicht mehr.');

function validateCatalogue(list) {
  if (!Array.isArray(list)) return false;
  const ids = new Set();
  return list.every(entry => {
    if (!isObject(entry) || !validId(entry.id) || ids.has(entry.id) || typeof entry.ext !== 'string'
      || !mediaKind(entry.ext) || mediaKind(entry.ext) !== entry.kind || typeof entry.name !== 'string'
      || !isDate(entry.uploadedAt) || !validName(entry.uploadedBy)
      || (entry.ownerId !== undefined && !isAccountId(entry.ownerId))
      || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0) return false;
    ids.add(entry.id);
    return true;
  });
}

export const validatePlays = list => Array.isArray(list) && list.every(entry => (
  isObject(entry) && validName(entry.user) && validId(entry.id) && isDate(entry.at)
  && (entry.accountId === undefined || isAccountId(entry.accountId))
));

export function compactPlays(list, catalogue, users) {
  const ids = new Set(catalogue.map(entry => entry.id));
  const seen = new Map();
  const kept = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const entry = list[i];
    const account = own(users, entry.user);
    if (!account || !ids.has(entry.id) || !belongsTo({ ...account, username: entry.user }, entry.accountId, entry.user, entry.at)) continue;
    const pieces = seen.get(account.id) ?? new Set();
    if (pieces.size === 10 || pieces.has(entry.id)) continue;
    pieces.add(entry.id);
    seen.set(account.id, pieces);
    kept.push({ ...entry, accountId: account.id });
  }
  return kept.reverse();
}

function parseRange(range, size) {
  if (!range) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  // Ignore unsupported range units and multiple ranges; a complete response is valid.
  if (!match) return null;
  const [, from, to] = match;
  if (!from) return Number(to) > 0 ? [Math.max(0, size - Number(to)), size - 1] : false;
  const start = Number(from);
  const end = to ? Math.min(Number(to), size - 1) : size - 1;
  return start <= end ? [start, end] : false;
}

export function createMedia(dataDir, directory, byteLimit, fileLimit) {
  const index = new JsonStore(path.join(dataDir, 'music.json'), [], validateCatalogue);
  const serial = serialQueue();
  const pathname = name => path.join(directory, name);
  const syncDir = async () => {
    const handle = await open(directory, 'r');
    try { await handle.sync(); } finally { await handle.close(); }
  };

  // The committed index is authoritative. Tombstones allow recovery of both
  // sides of a deletion interrupted by a restart, even for alpha filenames.
  // Only remove unindexed uploads identifiable as created by this version;
  // account for unindexed alpha bytes without deleting them.
  async function reconcile(list) {
    const indexed = new Map(list.map(entry => [fileName(entry), entry]));
    let bytes = 0;
    let files = 0;
    let changed = false;
    for await (const item of await opendir(directory)) {
      const name = item.name;
      const temp = /^\.([a-f0-9]{24}\.[a-z0-9]+)\.[a-f0-9]{16}\.tmp$/.exec(name);
      if (item.isFile() && temp && generatedName(temp[1])) {
        await unlink(pathname(name));
        changed = true;
        continue;
      }
      const deleted = /^\.((?:[a-f0-9]{12}|[a-f0-9]{24})\.[a-z0-9]+)\.delete$/.exec(name);
      if (item.isFile() && deleted && generatedName(deleted[1])) {
        const original = deleted[1];
        if (indexed.has(original) && !(await fileInfo(pathname(original)))) await rename(pathname(name), pathname(original));
        else await unlink(pathname(name));
        changed = true;
        continue;
      }
      if (item.isFile() && name.indexOf('.') === 24 && generatedName(name) && !indexed.has(name)) {
        await unlink(pathname(name));
        changed = true;
        continue;
      }
      // Account for other regular files as well; do not erase operator files.
      if (!indexed.has(name) && item.isFile()) {
        const info = await fileInfo(pathname(name));
        if (info) { bytes += info.size; files++; }
      }
    }
    if (changed) await syncDir();
    await checkFiles(list);
    return { bytes: bytes + list.reduce((sum, entry) => sum + entry.bytes, 0), files: files + list.length };
  }

  async function checkFiles(list) {
    for (const entry of list) {
      const file = pathname(fileName(entry));
      if ((await fileInfo(file))?.size !== entry.bytes) throw new Error('Persistent media does not match the catalogue.');
      await access(file, constants.R_OK);
    }
  }

  function view(entry, user) {
    const { ownerId, ...publicEntry } = entry;
    return { ...publicEntry, canDelete: owned(user, entry) };
  }

  function upload(part, user, authorize) {
    const ext = (/\.[^.]*$/.exec(part.filename) ?? [''])[0].slice(1).toLowerCase();
    const kind = mediaKind(ext);
    if (!kind) throw new RequestError(415, 'Erlaubt sind nur MIDI- und Audio-Dateien (mid, midi, mp3, wav, ogg, m4a, aac).');
    if (!part.data.length) throw new RequestError(400, 'Die Datei ist leer.');
    if (part.data.length > (kind === 'midi' ? MIDI_LIMIT : AUDIO_LIMIT)) {
      throw new RequestError(413, kind === 'midi' ? 'MIDI-Dateien sind auf 2 MB begrenzt.' : 'Audio-Dateien sind auf 20 MB begrenzt.');
    }
    const name = part.filename.replace(/\.[^.]*$/, '').split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80).toWellFormed() || 'Unbenannt';
    return serial(async () => {
      await authorize();
      await index.assertAvailable();
      const list = await index.load();
      const source = part.source;
      const existing = source && list.find(entry => entry.source?.provider === source.provider && entry.source.id === source.id);
      if (existing) {
        try { await checkFiles([existing]); }
        catch { throw new RequestError(503, 'Der Katalogeintrag ist vorhanden, aber seine MIDI-Datei ist nicht lesbar.'); }
        return view(existing, user);
      }
      const used = await reconcile(list);
      if (used.bytes + part.data.length > byteLimit || used.files >= fileLimit) throw new RequestError(413, 'Der Katalogspeicher ist voll.');
      let entry, file;
      do {
        const id = randomBytes(12).toString('hex');
        entry = { id, name, ext, kind, uploadedBy: user.username, ownerId: user.id, uploadedAt: new Date().toISOString(), bytes: part.data.length };
        if (source) entry.source = source;
        file = pathname(fileName(entry));
      } while (list.some(item => item.id === entry.id) || await fileInfo(file));
      await atomicWrite(file, part.data);
      try { await index.update(draft => { draft.push(entry); }); }
      catch (error) {
        if (!(error instanceof DurabilityError)) await unlink(file).catch(() => {});
        throw error;
      }
      return view(entry, user);
    });
  }

  function remove(id, user, authorize) {
    return serial(async () => {
      await authorize();
      await index.assertAvailable();
      const entry = validId(id) && (await index.load()).find(item => item.id === id);
      if (!entry) throw missing();
      if (!owned(user, entry)) throw new RequestError(403, 'Nur Admins oder die Person, die hochgeladen hat, dürfen löschen.');
      const file = pathname(fileName(entry));
      const tombstone = pathname(`.${fileName(entry)}.delete`);
      try {
        if (await fileInfo(file)) await rename(file, tombstone);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        // Retry an interrupted deletion, or let the admin remove a stale index entry.
      }
      try {
        await syncDir();
        await index.update(list => { list.splice(list.findIndex(item => item.id === id), 1); });
      } catch (error) {
        if (!(error instanceof DurabilityError)) {
          await rename(tombstone, file).catch(cause => { if (cause.code !== 'ENOENT') throw cause; });
          await syncDir();
        }
        throw error;
      }
      // If cleanup fails, the committed deletion stays deleted and the
      // tombstone is retried at startup or before the next upload.
      await unlink(tombstone).catch(error => { if (error.code !== 'ENOENT') console.error('Media deletion cleanup pending.'); });
      await unlink(path.join(dataDir, 'fingering', `${id}.json`)).catch(error => {
        if (error.code !== 'ENOENT') console.error('Fingering cache cleanup pending.');
      });
    });
  }

  function fingering(id) {
    return serial(async () => {
      await index.assertAvailable();
      const entry = validId(id) && (await index.load()).find(item => item.id === id && item.kind === 'midi');
      if (!entry) throw missing();
      const dir = path.join(dataDir, 'fingering'), cache = path.join(dir, `${id}.json`);
      const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
      try {
        const handle = await open(cache, flags);
        try {
          const stat = await handle.stat();
          if (stat.isFile() && stat.size <= MAX_FINGER_CACHE_BYTES) {
            const value = JSON.parse(await handle.readFile('utf8'));
            if (value?.version === FINGERING_VERSION && (typeof value.digits === 'string'
              ? /^[0-5]+$/.test(value.digits) && value.reason === null
              : value.digits === null && ['hands', 'size'].includes(value.reason))) return value;
          }
        } finally { await handle.close(); }
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      }
      const handle = await open(pathname(fileName(entry)), flags);
      let bytes;
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.size !== entry.bytes || info.size > MIDI_LIMIT) throw new Error('Persistent MIDI is unavailable.');
        bytes = await handle.readFile();
      } finally { await handle.close(); }
      let score;
      try { score = Piano.makeScore(Piano.readMidi(bytes)); }
      catch { throw new RequestError(422, 'Die MIDI-Datei kann nicht für Fingersatz gelesen werden.'); }
      const digits = suggestFingers(score);
      const editable = score.explicitFingeringHands && score.timed.length <= MAX_FINGER_NOTES;
      const value = { version: FINGERING_VERSION, digits: digits ?? (editable ? '0'.repeat(score.timed.length) : null),
        reason: !score.explicitFingeringHands ? 'hands' : editable ? null : 'size' };
      // Derived data is disposable: a storage problem should not prevent practice.
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await atomicWrite(cache, JSON.stringify(value));
      } catch { console.warn('Fingering cache not saved.'); }
      return value;
    });
  }

  async function send(req, res, id) {
    const { entry, handle } = await serial(async () => {
      await index.assertAvailable();
      const entry = validId(id) && (await index.load()).find(item => item.id === id);
      if (!entry) throw missing();
      try { return { entry, handle: await open(pathname(fileName(entry)), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK) }; }
      catch (error) { if (error.code === 'ENOENT') throw missing(); throw error; }
    });
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size !== entry.bytes) throw new Error('Persistent media is unavailable.');
      const size = info.size;
      const headers = {
        'Content-Type': MIME[entry.ext],
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(entry.name.toWellFormed()).replace(/['()*]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}.${entry.ext}`,
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes',
      };
      const range = req.method === 'GET' ? parseRange(req.headers.range, size) : null;
      if (range === false) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}`, 'Content-Length': 0 });
        res.end();
        return;
      }
      const [start, end] = range ?? [0, size - 1];
      if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      headers['Content-Length'] = end - start + 1;
      res.writeHead(range ? 206 : 200, headers);
      if (req.method === 'HEAD') res.end();
      else await pipeline(handle.createReadStream({ start, end, autoClose: false }), res);
    } finally { await handle.close(); }
  }

  return {
    load: async () => {
      await index.assertAvailable();
      return index.load();
    },
    assertAvailable: () => serial(async () => {
      await index.assertAvailable();
      await checkFiles(await index.load());
    }),
    recover: () => serial(async () => reconcile(await index.load())),
    view, send, upload, remove, fingering,
  };
}
