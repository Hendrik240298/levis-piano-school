import { access, lstat, mkdir, open, opendir, statfs, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { isAccountId, isObject } from './accounts.mjs';
import { RequestError } from './media.mjs';
import { atomicWrite, DurabilityError, fileInfo, sameFile } from './store.mjs';

export const PRACTICE_JSON_LIMIT = 128 * 1024;
const MAX_BATCH_EVENTS = 2048;
const MAX_BAR = 1500; // Same bound as the browser MIDI parser.
const MAX_DURATION_MS = 7 * 86400_000;
const MAX_FUTURE_MS = 86400_000;
const MAX_TAKE_BYTES = 1024 * 1024;
const MAX_ACCOUNT_BYTES = 16 * 1024 * 1024;
const MAX_ACCOUNT_TAKES = 2048;
const RESERVED_DISK_BYTES = 32 * 1024 * 1024;
const IDLE_GAP_MS = 30_000;
const EVENT_FIELDS = ['elapsedMs', 'status', 'data1', 'data2', 'bar', 'result', 'scoreMs', 'expected'];
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_PATTERN = new RegExp(`^${UUID}$`, 'i');
const TAKE_FILE = new RegExp(`^(${UUID})\\.json$`);
const TEMP_FILE = new RegExp(`^\\.${UUID}\\.json\\.[a-f0-9]{16}\\.tmp$`);
const TAKE_FIELDS = ['id', 'pieceId', 'startedAt', 'seq', 'state', 'events'];
const STATE_FIELDS = ['bar', 'positionMs', 'loop', 'hand', 'mode', 'pace', 'rate'];
const invalid = () => new RequestError(400, 'Ungültige Übungsdaten.');
const conflict = () => new RequestError(409, 'Die Übungsdaten passen nicht zum gespeicherten Stand.');
const full = () => new RequestError(507, 'Der Übungsspeicher ist voll.');

const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const duration = value => Number.isFinite(value) && value >= 0 && value <= MAX_DURATION_MS;
const barNumber = value => integer(value, 1, MAX_BAR);
const fieldsMatch = (record, fields) => isObject(record) && Object.keys(record).length === fields.length
  && fields.every(field => Object.hasOwn(record, field));
const validTakeId = id => typeof id === 'string' && id.length === 36 && UUID_PATTERN.test(id);
const validPieceId = id => typeof id === 'string' && (id.length === 12 || id.length === 24) && /^[a-f0-9]+$/.test(id);
const validState = state => fieldsMatch(state, STATE_FIELDS) && barNumber(state.bar) && duration(state.positionMs)
  && (state.loop === null || (Array.isArray(state.loop) && state.loop.length === 2
    && state.loop.every(barNumber) && state.loop[0] <= state.loop[1]))
  && ['both', 'left', 'right'].includes(state.hand) && ['wait', 'tempo'].includes(state.mode)
  && ['free', 'timed'].includes(state.pace) && [0.25, 0.5, 0.75, 1].includes(state.rate);

function validEvents(events) {
  if (!Array.isArray(events)) return false;
  let previous = 0;
  return events.every(event => {
    if (!Array.isArray(event) || (event.length !== 7 && event.length !== EVENT_FIELDS.length)) return false;
    const [elapsedMs, status, data1, data2, bar, result, scoreMs] = event;
    const expected = event[7];
    if (!duration(elapsedMs) || elapsedMs < previous || !integer(status, 0x80, 0xbf)
      || !integer(data1, 0, 127) || !integer(data2, 0, 127) || !barNumber(bar)
      || ![null, 'wrong', 'early', 'advance', 'done', 'waiting'].includes(result)
      || !(scoreMs === null || duration(scoreMs))
      || !(expected === undefined || expected === null || (typeof expected === 'string'
        && expected.length <= 64 && /^\d{1,3}(,\d{1,3}){0,15}$/.test(expected)))) return false;
    const command = status & 0xf0;
    if (command !== 0x80 && command !== 0x90 && !(command === 0xb0 && [64, 120, 123].includes(data1))) return false;
    previous = elapsedMs;
    return true;
  });
}

function validIdentity(take) {
  return validTakeId(take.id) && validPieceId(take.pieceId) && integer(take.startedAt, 0, 253402214399999)
    && integer(take.seq, 0, 0xffffffff) && validState(take.state);
}

// App version and MIDI device names at take start; purely informational context
// so later analysis can correlate anomalies with a release or a device.
function normalizeContext(context) {
  if (context === undefined) return undefined;
  if (!isObject(context) || Object.keys(context).length > 2) throw invalid();
  if (context.version !== undefined && (typeof context.version !== 'string'
    || context.version.length > 16 || !/^[\x20-\x7e]+$/.test(context.version))) throw invalid();
  if (context.midi !== undefined && (!Array.isArray(context.midi) || context.midi.length > 8
    || !context.midi.every(name => typeof name === 'string' && name.length <= 64))) throw invalid();
  return { version: context.version ?? '', midi: context.midi ?? [] };
}

function validateBatch(input) {
  const context = normalizeContext(input?.context);
  const core = input && isObject(input) ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'context')) : input;
  if (!fieldsMatch(core, TAKE_FIELDS) || !validIdentity(core) || core.startedAt > Date.now() + MAX_FUTURE_MS
    || !Array.isArray(core.events) || core.events.length > MAX_BATCH_EVENTS || !validEvents(core.events)) throw invalid();
  // Use one field order so exact retries are also insensitive to JSON key order.
  const batch = { ...core, state: Object.fromEntries(STATE_FIELDS.map(field => [field, core.state[field]])) };
  return context === undefined ? batch : { ...batch, context };
}

async function directoryInfo(directory) {
  let info;
  try { info = await lstat(directory); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (info && !info.isDirectory()) throw new Error('Expected persistent practice directory.');
  return info;
}
const sameDirectory = (a, b) => !!a && !!b && a.ino === b.ino && a.dev === b.dev;

async function syncDirectory(directory) {
  const handle = await open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

const newestFirst = (a, b) => (b.startedAt - a.startedAt) || (b.firstSaved - a.firstSaved) || a.id.localeCompare(b.id);

function localDayFor(timezones) {
  const timeZone = timezones[0] ?? 'UTC';
  const badTimezone = () => new RequestError(400, 'Ungültige Zeitzone.');
  if (timezones.length > 1 || timeZone.length > 100 || !/^[a-zA-Z][a-zA-Z0-9_+/-]*$/.test(timeZone)) throw badTimezone();
  let format;
  try { format = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); }
  catch { throw badTimezone(); }
  return ms => {
    const { year, month, day } = Object.fromEntries(format.formatToParts(ms).map(({ type, value }) => [type, value]));
    return `${year}-${month}-${day}`;
  };
}

// Intl handles the zone's UTC offset, including DST and date-line changes.
// The gap is at most 30 seconds; find its one date boundary without assuming
// that a local day is 24 hours long or that midnight has a fixed UTC offset.
function firstNewDayMs(from, until, originalDay, dayAt) {
  let low = Math.floor(from), high = Math.floor(until);
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    if (dayAt(mid) === originalDay) low = mid;
    else high = mid;
  }
  return high;
}

export function createPractice(dataDir) {
  const root = path.join(dataDir, 'practice');
  const tails = new Map();
  const directories = new Map();
  const uncertain = new Set();
  let rootInfo;

  function withAccount(accountId, operation) {
    if (!isAccountId(accountId)) throw new Error('Invalid internal account ID.');
    const next = (tails.get(accountId) ?? Promise.resolve()).then(async () => {
      if (uncertain.has(accountId)) throw new Error('Practice durability could not be confirmed; restart required.');
      await assertAvailable();
      return operation(path.join(root, accountId));
    });
    const tail = next.catch(() => {});
    tails.set(accountId, tail);
    return next.finally(() => { if (tails.get(accountId) === tail) tails.delete(accountId); });
  }

  async function initialize(initialized) {
    await mkdir(root, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    rootInfo = await directoryInfo(root);
    if (!initialized) {
      for await (const item of await opendir(root)) {
        if (isAccountId(item.name)) throw new Error('Account state is missing for existing practice journal.');
      }
    }
    await syncDirectory(dataDir);
  }

  async function assertAvailable() {
    if (!sameDirectory(rootInfo, await directoryInfo(root))) throw new Error('Practice storage is unavailable.');
    await access(root, constants.R_OK | constants.W_OK | constants.X_OK);
  }

  async function accountDirectory(directory) {
    const info = await directoryInfo(directory);
    const existing = directories.get(directory);
    if (existing && !sameDirectory(existing.info, info)) throw new Error('Account practice directory changed outside the server.');
    if (!info || existing) return existing;
    // Make sure this directory entry is durable before accepting a take.
    await syncDirectory(root);
    const state = { info, files: new Map() };
    directories.set(directory, state);
    return state;
  }

  async function inventory(directory, cleanTemporary = false) {
    const files = [];
    let bytes = 0;
    const account = await accountDirectory(directory);
    if (account) {
      const observed = new Map();
      for await (const item of await opendir(directory)) {
        if (item.isFile() && cleanTemporary && TEMP_FILE.test(item.name)) {
          await unlink(path.join(directory, item.name));
          continue;
        }
        if (!TAKE_FILE.test(item.name)) continue;
        const info = await fileInfo(path.join(directory, item.name));
        if (!info || info.size > MAX_TAKE_BYTES) throw new Error('Practice file is missing or oversized.');
        observed.set(item.name, info);
        files.push({ name: item.name, info });
        bytes += info.size;
        if (bytes > MAX_ACCOUNT_BYTES || files.length > MAX_ACCOUNT_TAKES) throw new Error('Stored practice account exceeds limits.');
      }
      for (const [file, previous] of account.files) {
        if (!sameFile(previous, observed.get(file))) throw new Error('Committed practice file changed outside the server.');
      }
      account.files = observed;
    }
    return { files, bytes };
  }

  async function readTake(directory, entry) {
    const file = path.join(directory, entry.name);
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let raw;
    try {
      const info = await handle.stat();
      if (!info.isFile() || !sameFile(entry.info, info)) throw new Error('Practice file changed before reading.');
      raw = await handle.readFile();
    } finally { await handle.close(); }
    if (raw.length !== entry.info.size || !sameFile(entry.info, await fileInfo(file))) throw new Error('Practice file changed while reading.');
    const take = JSON.parse(raw);
    if (!isObject(take) || !validIdentity(take) || `${take.id.toLowerCase()}.json` !== entry.name
      || typeof take.title !== 'string' || take.title.length > 80 || !Number.isFinite(take.firstSaved)
      || !Number.isFinite(take.lastSaved) || !validEvents(take.events)
      || !integer(take.lastBatchStart, 0, take.events.length)
      || (take.context !== undefined && !(isObject(take.context) && typeof take.context.version === 'string'
        && take.context.version.length <= 16 && Array.isArray(take.context.midi) && take.context.midi.length <= 8
        && take.context.midi.every(name => typeof name === 'string' && name.length <= 64)))) throw new Error('Invalid stored practice take.');
    return take;
  }

  function save(accountId, input, catalogue, authorize) {
    const batch = validateBatch(input);
    const name = `${batch.id.toLowerCase()}.json`;
    return withAccount(accountId, async directory => {
      await authorize();
      const { files, bytes } = await inventory(directory, true);
      const entry = files.find(item => item.name === name);
      const stored = entry ? await readTake(directory, entry) : null;
      if (stored) {
        if (batch.id !== stored.id || batch.pieceId !== stored.pieceId || batch.startedAt !== stored.startedAt) throw conflict();
        if (batch.seq < stored.seq) return;
        if (batch.seq === stored.seq) {
          if (JSON.stringify(batch.state) !== JSON.stringify(stored.state)
            || JSON.stringify(batch.events) !== JSON.stringify(stored.events.slice(stored.lastBatchStart))) throw conflict();
          return;
        }
        if (batch.events.length && batch.events[0][0] < (stored.events.at(-1)?.[0] ?? 0)) throw invalid();
      }
      if (batch.seq !== (stored ? stored.seq + 1 : 0)) throw conflict();
      const piece = (await catalogue()).find(item => item.id === batch.pieceId);
      if (piece?.kind !== 'midi') throw new RequestError(404, 'Das MIDI-Stück existiert nicht mehr.');
      const now = performance.timeOrigin + performance.now();
      const take = {
        ...batch, title: piece.name.slice(0, 80).toWellFormed(), firstSaved: stored?.firstSaved ?? now, lastSaved: now,
        lastBatchStart: stored?.events.length ?? 0, events: stored ? stored.events.concat(batch.events) : batch.events,
      };
      const encoded = Buffer.from(JSON.stringify(take));
      if (encoded.length > MAX_TAKE_BYTES || bytes - (entry?.info.size ?? 0) + encoded.length > MAX_ACCOUNT_BYTES
        || (!entry && files.length === MAX_ACCOUNT_TAKES)) throw full();
      const disk = await statfs(root);
      if (disk.bavail * disk.bsize < RESERVED_DISK_BYTES + encoded.length) throw full();
      // Account deletion or key reset may have occurred while reading the body or disk.
      await authorize();
      try {
        if (!(await accountDirectory(directory))) await mkdir(directory, { mode: 0o700 });
        const account = await accountDirectory(directory);
        const file = path.join(directory, name);
        if (!sameFile(entry?.info, await fileInfo(file))) throw new Error('Practice file changed before saving.');
        account.files.set(name, await atomicWrite(file, encoded));
      } catch (error) {
        if (error instanceof DurabilityError) uncertain.add(accountId);
        if (['ENOSPC', 'EDQUOT'].includes(error.code)) throw full();
        throw error;
      }
    });
  }

  function resume(accountId, catalogue) {
    return withAccount(accountId, async directory => {
      const titles = new Map((await catalogue()).filter(piece => piece.kind === 'midi').map(piece => [piece.id, piece.name]));
      const latest = new Map();
      for (const entry of (await inventory(directory)).files) {
        const { id, pieceId, state, firstSaved, lastSaved, startedAt } = await readTake(directory, entry);
        if (!titles.has(pieceId)) continue;
        const candidate = { id, pieceId, state, firstSaved, lastSaved, startedAt };
        const previous = latest.get(pieceId);
        if (!previous || newestFirst(candidate, previous) < 0) latest.set(pieceId, candidate);
      }
      const items = [...latest.values()].sort((a, b) => (b.lastSaved - a.lastSaved) || newestFirst(a, b))
        .map(({ pieceId, state, lastSaved }) => ({ pieceId, title: titles.get(pieceId), updatedAt: Math.trunc(lastSaved), state }));
      return { items };
    });
  }

  function stats(accountId, timezones) {
    const dayAt = localDayFor(timezones);
    return withAccount(accountId, async directory => {
      const byDay = new Map(), byPiece = new Map();
      function dayRecord(day) {
        if (!byDay.has(day)) byDay.set(day, { day, notes: 0, activeMs: 0 });
        return byDay.get(day);
      }
      for (const entry of (await inventory(directory)).files) {
        const { pieceId, title, startedAt, events } = await readTake(directory, entry);
        let piece = byPiece.get(pieceId), previousMs, previousDay;
        for (const [elapsedMs, status, , velocity, bar, result] of events) {
          if ((status & 0xf0) !== 0x90 || velocity === 0) continue;
          const attackAt = startedAt + elapsedMs;
          const day = dayAt(attackAt);
          if (!piece) {
            piece = { pieceId, title, lastAttackAt: attackAt, notes: 0, activeMs: 0, wrong: new Map() };
            byPiece.set(pieceId, piece);
          }
          if (attackAt > piece.lastAttackAt) Object.assign(piece, { lastAttackAt: attackAt, title });
          piece.notes++;
          const daily = dayRecord(day);
          daily.notes++;
          // A 'wrong' note-on explicitly denotes Wait Mode pitch evidence;
          // a take's final checkpoint may have switched to Tempo since then.
          if (result === 'wrong') piece.wrong.set(bar, (piece.wrong.get(bar) ?? 0) + 1);
          const gap = elapsedMs - previousMs;
          if (gap > 0 && gap <= IDLE_GAP_MS) {
            piece.activeMs += gap;
            if (previousDay === day) daily.activeMs += gap;
            else {
              const from = startedAt + previousMs;
              const olderMs = Math.max(0, Math.min(gap, firstNewDayMs(from, attackAt, previousDay, dayAt) - from));
              dayRecord(previousDay).activeMs += olderMs;
              daily.activeMs += gap - olderMs;
            }
          }
          previousMs = elapsedMs;
          previousDay = day;
        }
      }
      const days = [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day));
      const pieces = [...byPiece.values()].sort((a, b) => b.lastAttackAt - a.lastAttackAt || a.pieceId.localeCompare(b.pieceId))
        .map(({ pieceId, title, notes, activeMs, wrong }) => ({
          pieceId, title, notes, activeMs,
          wrongBars: [...wrong].sort(([a], [b]) => a - b).map(([bar, count]) => ({ bar, count })),
        }));
      return { days, pieces, idleGapMs: IDLE_GAP_MS };
    });
  }

  function exportJson(accountId) {
    return withAccount(accountId, async directory => {
      const takes = [];
      // Encode one take at a time; don't retain the full account as arrays of
      // tuples or begin an attachment before all reads have succeeded.
      for (const entry of (await inventory(directory)).files) {
        const { id, pieceId, title, startedAt, state, events, firstSaved, context } = await readTake(directory, entry);
        takes.push({ id, startedAt, firstSaved, json: JSON.stringify({ id, pieceId, title, startedAt, state, events, context }) });
      }
      const metadata = JSON.stringify({ version: 2, eventFields: EVENT_FIELDS, idleGapMs: IDLE_GAP_MS });
      return `${metadata.slice(0, -1)},"takes":[${takes.sort(newestFirst).map(take => take.json).join(',')}]}`;
    });
  }

  return { initialize, assertAvailable, save, resume, stats, exportJson };
}
