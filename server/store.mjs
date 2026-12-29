import { randomBytes } from 'node:crypto';
import { access, lstat, open, readFile, rename, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';

export async function fileInfo(file) {
  let info;
  try { info = await lstat(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (info && !info.isFile()) throw new Error('Expected a regular persistent file.');
  return info;
}

export async function readJsonFile(file, fallback) {
  if (!(await fileInfo(file))) return structuredClone(fallback);
  return JSON.parse(await readFile(file, 'utf8'));
}

export const sameFile = (a, b) => a && b
  ? a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs
  : a === b;

export class DurabilityError extends Error {}

// Files belong to one server process. Sync data before publishing a name,
// then sync the containing directory so publication survives a restart.
export async function atomicWrite(file, bytes) {
  const dir = path.dirname(file);
  const tmp = path.join(dir, `.${path.basename(file)}.${randomBytes(8).toString('hex')}.tmp`);
  const directory = await open(dir, 'r');
  let temporary = false;
  try {
    const handle = await open(tmp, 'wx', 0o600);
    temporary = true;
    let info;
    try {
      await handle.writeFile(bytes);
      await handle.sync();
      info = await handle.stat();
    } finally { await handle.close(); }
    await rename(tmp, file);
    temporary = false;
    try { await directory.sync(); }
    catch (cause) { throw new DurabilityError('Could not confirm persistent commit.', { cause }); }
    return info;
  } finally {
    if (temporary) await unlink(tmp).catch(() => {});
    await directory.close().catch(() => {});
  }
}

export function serialQueue() {
  let tail = Promise.resolve();
  return run => {
    const next = tail.then(run);
    tail = next.catch(() => {});
    return next;
  };
}

function freeze(data) {
  if (data && typeof data === 'object') {
    Object.values(data).forEach(freeze);
    Object.freeze(data);
  }
  return data;
}

// A reader sees the last committed snapshot, never a mutator's draft.
export class JsonStore {
  constructor(file, fallback, validate = () => true) {
    this.file = file;
    this.fallback = fallback;
    this.validate = validate;
    this.serialize = serialQueue();
  }

  async read() {
    this.info = await fileInfo(this.file);
    const data = this.exists ? JSON.parse(await readFile(this.file, 'utf8')) : structuredClone(this.fallback);
    if (!sameFile(this.info, await fileInfo(this.file))) throw new Error('Persistent file changed while loading.');
    if (!this.validate(data)) throw new Error('Invalid persistent state.');
    return freeze(data);
  }

  async load() {
    if (this.failed) throw this.failed;
    return this.pending ??= this.read();
  }

  get exists() { return !!this.info; }

  async checkFile() {
    await this.load();
    if (!sameFile(this.info, await fileInfo(this.file))) throw new Error('Persistent file changed outside the server.');
    if (this.exists) await access(this.file, constants.R_OK);
  }

  assertAvailable() { return this.serialize(() => this.checkFile()); }

  update(mutate) {
    return this.serialize(async () => {
      await this.checkFile();
      const draft = structuredClone(await this.load());
      const result = await mutate(draft);
      if (!this.validate(draft)) throw new Error('Invalid persistent update.');
      try { this.info = await atomicWrite(this.file, `${JSON.stringify(draft, null, 2)}\n`); }
      catch (error) {
        // If rename succeeded but the directory sync failed, do not continue
        // from stale state or pretend the transaction can safely be retried.
        if (error instanceof DurabilityError) this.failed = error;
        throw error;
      }
      this.pending = Promise.resolve(freeze(draft));
      return result;
    });
  }
}
