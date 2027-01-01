import Piano from '../src/core.js';
import { MIDI_LIMIT, RequestError } from './media.mjs';

const ORIGIN = 'https://www.mutopiaproject.org';
const INDEX = `${ORIGIN}/piece-list.html`;
const INDEX_LIMIT = 1024 * 1024;
const DETAIL_LIMIT = 96 * 1024;
const INDEX_TTL = 60 * 60 * 1000;
const SOURCE_LIMIT = 12;
const RESULT_LIMIT = 8;
const idPattern = /^[1-9][0-9]{0,7}$/;
const sourceUrl = id => `${ORIGIN}/cgibin/piece-info.cgi?id=${id}`;
const unavailable = () => new RequestError(502, 'Mutopia ist gerade nicht verfügbar. Der normale Upload bleibt verfügbar.');

const entities = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', Eacute: 'É', egrave: 'è', agrave: 'à', ccedil: 'ç', ocirc: 'ô', icirc: 'î' };
function text(markup) {
  return markup.replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] !== '#') return Object.hasOwn(entities, entity) ? entities[entity] : whole;
    const value = Number(/^#x/i.test(entity) ? `0x${entity.slice(2)}` : entity.slice(1));
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : whole;
  }).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim();
}
const fold = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const keyboardSolo = instrument => /^(?:Piano|Harpsichord, Piano|Piano, Harpsichord)$/.test(instrument);
const cells = row => [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(match => match[1]);
const links = markup => [...markup.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];

function parseIndex(markup) {
  const pieces = new Map();
  for (const [, row] of markup.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const [composer, work, catalogue, instrument, ...extra] = cells(row);
    if (instrument === undefined || extra.length || !keyboardSolo(text(instrument))) continue;
    const [link] = links(work);
    const id = /^(?:\.\/)?cgibin\/piece-info\.cgi\?id=([1-9][0-9]{0,7})$/.exec(link?.[1] ?? '')?.[1];
    const title = text(link?.[2] ?? '').slice(0, 180);
    if (!id || !title) continue;
    const piece = { id, title, composer: text(composer).slice(0, 100), catalogue: text(catalogue).slice(0, 100) };
    pieces.set(id, { ...piece, term: fold(title), searchable: fold(`${title} ${piece.composer} ${piece.catalogue}`) });
  }
  if (!pieces.size) throw unavailable();
  return pieces;
}

function assetUrl(href, base) {
  try {
    const url = new URL(href, base);
    if (url.origin === ORIGIN && !url.username && !url.password && !url.hash && !url.search
      && /^\/ftp\/(?:[A-Za-z0-9_.~()+,-]+\/)*[A-Za-z0-9_.~()+,-]+$/.test(url.pathname)) return url.href;
  } catch { /* an unparseable upstream link is not a candidate */ }
  return null;
}

function parseDetail(markup, id) {
  const fields = new Map();
  for (const cell of cells(markup)) {
    const match = /^<b\b[^>]*>([^<]+)<\/b>\s*([\s\S]*)$/i.exec(cell.trim());
    if (match) fields.set(text(match[1]).toLowerCase(), text(match[2]));
  }
  if (!keyboardSolo(fields.get('instrument(s):') ?? '')) return null;
  // Mutopia distributes every piece as a free download under the license the
  // entry names, so the import does not filter by license, edition age or
  // arranger. The license travels with the imported piece as its source record.
  const edition = fields.get('source:') ?? '';
  const license = fields.get('copyright:') ?? '';
  const base = sourceUrl(id);
  const entries = links(markup).map(([, href, label]) => [assetUrl(href, base), text(label)]).filter(([url]) => url);
  const assets = [...new Set(entries.map(([url]) => url))];
  const midis = assets.filter(url => /\.midi?$/i.test(url));
  const hasMidiArchive = entries.some(([url, label]) => /\.zip$/i.test(url) && /^MIDI files? \(zipped\)$/i.test(label));
  if (!midis.length && !hasMidiArchive) return null;
  const result = { provider: 'Mutopia', edition: edition.slice(0, 200), license: license.slice(0, 120), sourceUrl: base };
  // Without exactly one direct MIDI there is no unambiguous file to import:
  // archive-only entries stay source-page results, with no asset URLs.
  if (midis.length !== 1) {
    return { ...result, sourceOnly: true, sheetUrl: null };
  }
  const [midiUrl] = midis;
  const stem = midiUrl.replace(/\.midi?$/i, '');
  const sheetUrl = [`${stem}-a4.pdf`, `${stem}.pdf`, `${stem}-let.pdf`].find(url => assets.includes(url)) ?? null;
  return { ...result, sheetUrl, midiUrl };
}

export function createMutopia(fetchRemote = fetch) {
  let cached, pending;
  let searches = 0;
  let imports = 0;

  async function get(url, limit, missingOk = false) {
    try {
      const response = await fetchRemote(url, { signal: AbortSignal.timeout(6000), redirect: 'error' });
      if (missingOk && response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
        await response.body?.cancel();
        throw unavailable();
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > limit) throw unavailable();
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, size);
    } catch (error) {
      if (error instanceof RequestError) throw error;
      throw unavailable();
    }
  }

  function index() {
    if (cached?.expires > Date.now()) return Promise.resolve(cached.pieces);
    return pending ??= get(INDEX, INDEX_LIMIT).then(bytes => {
      const pieces = parseIndex(bytes.toString('utf8'));
      cached = { pieces, expires: Date.now() + INDEX_TTL };
      return pieces;
    }).finally(() => { pending = null; });
  }

  async function describe(id) {
    const bytes = await get(sourceUrl(id), DETAIL_LIMIT, true);
    return bytes && parseDetail(bytes.toString('utf8'), id);
  }

  async function search(query) {
    if (typeof query !== 'string' || query.length > 100) throw new RequestError(400, 'Bitte gib einen Titel ein (maximal 100 Zeichen).');
    const term = fold(query);
    if (term.length < 2) throw new RequestError(400, 'Bitte gib mindestens zwei Zeichen ein.');
    if (searches >= 2) throw new RequestError(503, 'Zu viele gleichzeitige Suchen. Bitte versuche es noch einmal.');
    searches++;
    try {
      const words = term.split(' ');
      const rank = entry => entry.term === term ? 0 : entry.term.startsWith(term) ? 1 : entry.term.includes(term) ? 2 : 3;
      const matches = [...(await index()).values()].filter(entry => words.every(word =>
        /^\d+$/.test(word) ? entry.searchable.split(' ').includes(word) : entry.searchable.includes(word)))
        .sort((a, b) => rank(a) - rank(b)).slice(0, SOURCE_LIMIT);
      const found = [];
      for (let at = 0; at < matches.length && found.length < RESULT_LIMIT; at += 4) {
        // Keep this search slot until all upstream requests have stopped.
        const batch = await Promise.allSettled(matches.slice(at, at + 4).map(async ({ id, title, composer, catalogue }) => {
          const detail = await describe(id);
          if (!detail) return null;
          const { midiUrl, ...visible } = detail;
          return { id, title, composer, catalogue, ...visible };
        }));
        for (const result of batch) {
          if (result.status === 'rejected') throw result.reason;
          if (result.value) found.push(result.value);
        }
      }
      return found.slice(0, RESULT_LIMIT);
    } finally { searches--; }
  }

  async function download(id) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw new RequestError(400, 'Ungültiger Mutopia-Eintrag.');
    if (imports >= 2) throw new RequestError(503, 'Zu viele gleichzeitige Mutopia-Importe. Bitte versuche es noch einmal.');
    imports++;
    try {
      const piece = (await index()).get(id);
      const detail = piece && await describe(id);
      if (!detail?.midiUrl) throw new RequestError(404, 'Für diese Fassung ist kein Direktimport verfügbar.');
      const data = await get(detail.midiUrl, MIDI_LIMIT);
      try { Piano.makeScore(Piano.readMidi(data)); }
      catch { throw new RequestError(422, 'Diese MIDI-Datei kann im Übepult nicht geöffnet werden.'); }
      const { provider, edition, license, sourceUrl } = detail;
      const filename = `${piece.title.replace(/[/\\]/g, ' ')}.mid`;
      return { data, filename, source: { provider, id, edition, license, sourceUrl } };
    } finally { imports--; }
  }

  return { search, download };
}
