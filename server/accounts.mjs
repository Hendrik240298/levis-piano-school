import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { JsonStore, readJsonFile } from './store.mjs';

export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
export const isAccountId = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
export const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const newAccountId = () => randomBytes(16).toString('hex');
export const own = (map, key) => Object.hasOwn(map, key) ? map[key] : undefined;
export const validName = value => {
  const name = typeof value === 'string' ? value.trim() : '';
  return /^\p{L}[\p{L}\p{N} _-]{1,29}$/u.test(name) ? name : null;
};

const isName = value => typeof value === 'string' && validName(value) === value;
const isOptionalName = value => value === null || isName(value);
const validUsers = (value, versioned) => {
  if (!isObject(value)) return false;
  const ids = new Set();
  return Object.entries(value).every(([name, user]) => {
    if (!isName(name) || !isObject(user) || !isHash(user.keyHash) || typeof user.ver !== 'string'
      || !/^(?:[a-f0-9]{8}|[a-f0-9]{32})$/.test(user.ver) || !['admin', 'user'].includes(user.role)
      || !isDate(user.created) || !isOptionalName(user.createdBy)) return false;
    if (versioned) {
      if (!isAccountId(user.id) || ids.has(user.id) || (user.legacy !== undefined && user.legacy !== true)) return false;
      ids.add(user.id);
    }
    return true;
  });
};
const validInvites = value => isObject(value) && Object.entries(value).every(([hash, invite]) => (
  isHash(hash) && isObject(invite) && typeof invite.note === 'string' && isDate(invite.created)
  && isName(invite.createdBy) && isOptionalName(invite.usedBy)
));
const validAccounts = value => isObject(value) && value.version === 1 && validUsers(value.users, true) && validInvites(value.invites);
const validSite = value => {
  const users = Object.values(value.users);
  return users.length ? users.some(record => record.role === 'admin') : !Object.keys(value.invites).length;
};
const emptyAccounts = { version: 1, users: {}, invites: {} };

// Keep users.json as the single authoritative path. Its legacy flat map is
// upgraded in place, atomically with the imported invitations. invites.json
// is left untouched for backup; it is never read again once versioned.
export function createAccountStore(dataDir) {
  return new JsonStore(path.join(dataDir, 'users.json'), {}, value => (
    value?.version === 1 ? validAccounts(value) && validSite(value) : validUsers(value, false)
  ));
}

export async function inspectAccounts(store, dataDir) {
  const data = await store.load();
  if (data.version === 1) return { data, migrate: false };
  const invites = await readJsonFile(path.join(dataDir, 'invites.json'), {});
  if (!validInvites(invites)) throw new Error('Invalid legacy invitations.');
  const upgrade = structuredClone(emptyAccounts);
  upgrade.users = Object.fromEntries(Object.entries(data).map(([name, user]) => [name, { ...user, id: newAccountId(), legacy: true }]));
  upgrade.invites = invites;
  if (!validSite(upgrade)) throw new Error('Invalid account state.');
  // Reconcile legacy registrations that created a user before the separate
  // invite write could mark it used. Authenticated access is not changed.
  for (const [name, record] of Object.entries(upgrade.users)) {
    const invite = own(invites, record.keyHash);
    if (invite?.usedBy === null && record.role === 'user') invite.usedBy = name;
  }
  return { data: upgrade, migrate: store.exists };
}

export async function changeAccounts(store, mutate) {
  return store.update(draft => {
    if (draft.version !== 1) Object.assign(draft, structuredClone(emptyAccounts));
    return mutate(draft);
  });
}

// Alpha history stores only a username. Never associate pre-account entries
// with a later owner of the same name. New writes always use immutable IDs.
export function belongsTo(user, id, name, at) {
  return id === undefined ? user.legacy && user.username === name && Date.parse(at) > Date.parse(user.created) : user.id === id;
}
