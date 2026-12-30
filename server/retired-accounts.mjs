// One server process owns these files. Account deletion first durably marks
// data/retired-accounts/<id>/, then revokes the account, drains accepted I/O,
// and moves only its practice/ and diagnostics.jsonl there. Nothing serves
// this directory over HTTP. Operators can copy the raw files out while the
// service is stopped; do not restore by moving them into a different ID's
// live store. No automatic expiry; existing snapshots are not modified.
import { lstat, mkdir, open, readdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { isAccountId } from './accounts.mjs';

async function info(file) {
  try { return await lstat(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function directoryExists(directory) {
  const entry = await info(directory);
  if (entry && !entry.isDirectory()) throw new Error('Expected retirement directory.');
  return !!entry;
}

async function makeDirectory(directory) {
  await mkdir(directory, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  if (!(await directoryExists(directory))) throw new Error('Missing retirement directory.');
}

async function syncDirectory(directory) {
  const handle = await open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

async function move(sourceDir, file, targetDir, name, isDirectory) {
  if (!(await directoryExists(sourceDir))) return;
  const source = path.join(sourceDir, file);
  const target = path.join(targetDir, name);
  const [entry, retained] = await Promise.all([info(source), info(target)]);
  if (entry) {
    if (retained) throw new Error(`Retirement target already exists: ${name}`);
    if (!(isDirectory ? entry.isDirectory() : entry.isFile())) throw new Error(`Unexpected retirement entry: ${name}`);
    await rename(source, target);
  }
  if (entry || retained) {
    await syncDirectory(targetDir);
    await syncDirectory(sourceDir);
  }
}

export function createRetiredAccounts(dataDir, { archiveExtra } = {}) {
  const root = path.join(dataDir, 'retired-accounts');
  const active = new Map();
  const directoryFor = id => {
    if (!isAccountId(id)) throw new Error('Invalid internal account ID.');
    return path.join(root, id);
  };

  async function use(id, authorize, operation) {
    const group = active.get(id) ?? new Set();
    active.set(id, group);
    const work = Promise.resolve().then(async () => {
      // Requests parked before admission (e.g. awaiting the body) must fail
      // here once revoked instead of reopening the retired live directory.
      await authorize();
      return operation();
    });
    group.add(work);
    try { return await work; }
    finally {
      group.delete(work);
      if (!group.size) active.delete(id);
    }
  }

  async function mark(id) {
    await makeDirectory(root);
    await makeDirectory(directoryFor(id));
    await syncDirectory(root);
    await syncDirectory(dataDir);
  }

  async function archive(id) {
    // Called only after revocation. A later admission fails authorization;
    // already-authorized reads/writes must finish before either rename.
    await Promise.allSettled(active.get(id) ?? []);
    try {
      const target = directoryFor(id);
      if (!(await directoryExists(root)) || !(await directoryExists(target))) throw new Error('Missing retirement marker.');
      await move(path.join(dataDir, 'practice'), id, target, 'practice', true);
      await move(path.join(dataDir, 'diagnostics'), `${id}.jsonl`, target, 'diagnostics.jsonl', false);
      if (archiveExtra && !(await archiveExtra(id, target))) return false;
      return true;
    } catch (error) {
      console.warn('Account archive pending:', id, error.code ?? error.message);
      return false;
    }
  }

  async function recover(users) {
    try {
      if (!(await directoryExists(root))) return;
      const live = new Set(Object.values(users).map(user => user.id));
      for (const entry of await readdir(root, { withFileTypes: true })) {
        if (entry.isDirectory() && isAccountId(entry.name) && !live.has(entry.name)) await archive(entry.name);
      }
    } catch (error) {
      console.warn('Account archive recovery pending:', error.code ?? error.message);
    }
  }

  return { use, mark, archive, recover };
}
