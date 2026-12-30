// Best-effort diagnostic log for the practice app: page errors, Web MIDI
// port changes and audio failures, one JSON line per event, private per
// account, capped per account so it can never crowd out practice data.
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { isObject } from './accounts.mjs';
import { RequestError } from './media.mjs';
import { atomicWrite, fileInfo, serialQueue } from './store.mjs';

export const MAX_DIAGNOSTIC_BYTES = 2 * 1024 * 1024;
export const DIAGNOSTIC_JSON_LIMIT = 16 * 1024;
const MAX_BATCH = 32;
const TYPES = new Set(['error', 'rejection', 'midi-state', 'audio', 'open-error']);

export function createDiagnostics(dataDir, capBytes = MAX_DIAGNOSTIC_BYTES) {
  const directory = path.join(dataDir, 'diagnostics');
  const serialize = serialQueue();

  const validEvent = event => isObject(event) && typeof event.type === 'string' && TYPES.has(event.type)
    && (event.message === undefined || (typeof event.message === 'string' && event.message.length <= 300))
    && (event.detail === undefined || (typeof event.detail === 'string' && event.detail.length <= 1000))
    && (event.at === undefined || (typeof event.at === 'string' && event.at.length <= 40));

  function lines(events) {
    const at = new Date().toISOString();
    return events.map(event => JSON.stringify({
      at: event.at ?? at, type: event.type, message: event.message ?? null, detail: event.detail ?? null,
    })).join('\n');
  }

  async function record(accountId, events) {
    if (!Array.isArray(events) || !events.length || events.length > MAX_BATCH || !events.every(validEvent)) {
      throw new RequestError(400, 'Ungültige Diagnosedaten.');
    }
    const file = path.join(directory, `${accountId}.jsonl`);
    const incoming = lines(events);
    await serialize(async () => {
      let existing = '';
      if (await fileInfo(file)) existing = await readFile(file, 'utf8');
      let head = existing;
      if (Buffer.byteLength(head, 'utf8') + Buffer.byteLength(incoming, 'utf8') > capBytes) {
        // Trim whole oldest lines until the account is back under its cap.
        const keep = existing.split('\n').filter(Boolean);
        while (keep.length && Buffer.byteLength(keep.join('\n'), 'utf8') + Buffer.byteLength(incoming, 'utf8') > capBytes) keep.shift();
        head = keep.length ? `${keep.join('\n')}\n` : '';
      }
      await atomicWrite(file, head + incoming + '\n');
    });
  }

  async function read(accountId, limit = 200) {
    const file = path.join(directory, `${accountId}.jsonl`);
    if (!(await fileInfo(file))) return { events: [] };
    const all = (await readFile(file, 'utf8')).split('\n').filter(Boolean);
    const events = [];
    for (const line of all.slice(-limit)) {
      try { events.push(JSON.parse(line)); } catch { /* a torn line is not worth failing a read */ }
    }
    return { events };
  }

  return {
    // Storage problems must never take practice down; initialization is best-effort.
    initialize: () => mkdir(directory, { recursive: true, mode: 0o700 }).catch(() => console.warn('Diagnostics storage unavailable.')),
    record,
    read,
  };
}
