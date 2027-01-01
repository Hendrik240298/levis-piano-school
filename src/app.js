// Hosted mode: a login gate, a full-screen catalogue home ("Zuletzt gespielt"
// and "Katalog" as tile grids) and a reduced practice view. These screens are
// enabled only by the hosted HTML response. A verified session unlocks the
// catalogue; the standalone file keeps its local behaviour unchanged.
(() => {
  if (document.documentElement.dataset.hosted !== '1') return;
  const $ = id => document.getElementById(id);
  const main = document.querySelector('main.app');
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'text') node.textContent = value;
      else if (key === 'class') node.className = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (value !== false && value != null) node.setAttribute(key, String(value));
    }
    for (const child of children.flat(2)) if (child != null) node.append(child);
    return node;
  };
  const brandSvg = () => {
    const box = document.createElement('span');
    box.innerHTML = '<svg viewBox="0 0 34 34" aria-hidden="true"><rect x=".5" y=".5" width="33" height="33" rx="8" fill="none" stroke="currentColor"/><path d="M10 10v14m7-14v14m7-14v14M13.5 10v8m7-8v8" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.5"/></svg>';
    return box.firstChild;
  };

  async function api(path, { method = 'GET', json, form, signal, keepalive = false } = {}) {
    const options = { method, signal, keepalive, headers: { accept: 'application/json' } };
    if (json !== undefined) {
      options.headers['content-type'] = 'application/json';
      options.body = JSON.stringify(json);
    }
    if (form) options.body = form;
    const res = await fetch(`api/${path}`, options);
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status, code: data?.code });
    return data;
  }

  const formats = bytes => bytes < 1024 ? `${bytes} B`
    : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} kB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  const dateLabel = iso => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timeLabel = iso => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  function sheet(title, children) {
    const dialog = el('dialog', { class: 'sheet', 'aria-label': title },
      el('div', { class: 'sheet-inner' },
        el('h2', { text: title }),
        ...children,
        el('button', { class: 'subtle', type: 'button', onclick: () => dialog.close(), text: 'Schließen' })));
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  function showKeyOnce(label, key, target) {
    const input = el('input', { readonly: true, value: key, class: 'key-input', 'aria-label': label });
    input.addEventListener('focus', () => input.select());
    const copy = el('button', { class: 'subtle', type: 'button', text: 'Kopieren', onclick: async () => {
      try { await navigator.clipboard.writeText(key); copy.textContent = 'Kopiert'; } catch { input.focus(); }
    } });
    target.replaceChildren(el('div', { class: 'key-reveal' },
      el('p', { class: 'sheet-status', text: `${label} — einmal sichtbar, bitte jetzt sichern:` }),
      el('div', { class: 'key-row' }, input, copy)));
  }

  // ---- screens ------------------------------------------------------------

  const gate = $('hosted-gate');
  const gateCard = gate.querySelector('.gate-card');
  const gateBrand = gate.querySelector('.gate-brand');
  const gateVersion = $('hosted-version');
  const renderGate = (...contents) => gateCard.replaceChildren(gateBrand, ...contents, gateVersion);
  gateBrand.prepend(brandSvg());
  const catalogScreen = el('section', { class: 'screen', hidden: true });
  const showCatalog = () => {
    gate.hidden = true;
    catalogScreen.hidden = false;
    main.classList.remove('hosted-practice');
    if (pendingAnnouncement) queueMicrotask(showPendingAnnouncement);
  };
  const showPractice = () => { gate.hidden = true; catalogScreen.hidden = true; main.classList.add('hosted-practice'); };

  let pendingAnnouncement;
  function showPendingAnnouncement() {
    if (!pendingAnnouncement || catalogScreen.hidden || document.querySelector('dialog[open]')) return;
    const { title, text } = pendingAnnouncement;
    pendingAnnouncement = null;
    document.removeEventListener('close', afterDialogClose, true);
    sheet(title, [el('p', { class: 'announcement-text', text })]);
  }
  const afterDialogClose = () => queueMicrotask(showPendingAnnouncement);

  async function loadAnnouncement() {
    try {
      const notice = await api('announcement', { method: 'POST' });
      if (typeof notice?.title !== 'string' || typeof notice.text !== 'string') return;
      pendingAnnouncement = notice;
      document.addEventListener('close', afterDialogClose, true);
      showPendingAnnouncement();
    } catch { /* Optional announcements must not get in the way of practice. */ }
  }

  // ---- login gate ---------------------------------------------------------

  function buildGate(setup) {
    const error = el('p', { class: 'sheet-error', role: 'alert', hidden: true });
    const username = el('input', { id: 'login-user', autocomplete: 'off', required: true, maxlength: '30' });
    const key = el('input', { id: 'login-key', type: 'password', autocomplete: 'off', required: true });
    const submit = el('button', { class: 'primary', type: 'submit' });
    const intro = el('p', { class: 'sheet-intro' });
    const toggle = el('button', { class: 'linklike', type: 'button' });
    const title = el('h2', { text: 'Anmelden' });
    let register = false;

    const paint = () => {
      intro.textContent = setup
        ? 'Ersteinrichtung: Wähle einen Benutzernamen und einen langen Schlüssel für das Admin-Konto. Den Schlüssel sicher aufbewahren.'
        : register
          ? 'Wähle einen Benutzernamen und gib deinen Einladungsschlüssel ein. Der Einladungsschlüssel wird danach dein Zugangsschlüssel.'
          : 'Melde dich mit Benutzername und Schlüssel an.';
      title.textContent = setup ? 'Ersteinrichtung' : 'Anmelden';
      submit.textContent = setup ? 'Admin-Konto anlegen' : register ? 'Konto anlegen' : 'Anmelden';
      key.placeholder = register ? 'Einladungsschlüssel' : 'Schlüssel';
      toggle.textContent = register ? 'Ich habe schon ein Konto' : 'Ich habe eine Einladung';
      toggle.hidden = setup;
    };
    toggle.onclick = () => { register = !register; paint(); };
    const form = el('form', { onsubmit: async event => {
      event.preventDefault();
      error.hidden = true;
      submit.disabled = true;
      try {
        await api(setup ? 'setup' : register ? 'register' : 'login', { method: 'POST', json: { username: username.value, key: key.value } });
        location.reload();
      } catch (cause) {
        error.textContent = cause.message;
        error.hidden = false;
        submit.disabled = false;
      }
    } },
      el('label', { for: 'login-user', text: 'Benutzername' }), username,
      el('label', { for: 'login-key', text: 'Schlüssel' }), key,
      error, submit, toggle);
    renderGate(title, intro, form);
    paint();
    username.focus();
  }

  // ---- catalogue home -----------------------------------------------------

  let status = null;
  let recentGrid = null;
  let tileGrid = null;
  let tilesEmpty = null;
  let recentEmpty = null;
  let catalogHeading = null;
  let returnTile = null;
  let catalogRequest = 0;
  let recentRequest = 0;
  let selection = 0;
  let resumeGrid, journalStatus, resumeRequest = 0;

  function showLibrary(trigger) {
    const input = el('input', { type: 'search', 'aria-label': 'Stücktitel', placeholder: 'z. B. Für Elise', maxlength: 100, required: true });
    const submit = el('button', { type: 'submit', class: 'primary', text: 'Suchen' });
    const message = el('p', { class: 'sheet-status', role: 'status' });
    const items = el('ul', { class: 'catalogue library-items' });
    const results = el('section', { class: 'library-results', 'aria-label': 'Suchtreffer', hidden: true }, message, items);
    const form = el('form', { class: 'library-search', role: 'search', 'aria-label': 'Stücksuche' }, input, submit);
    let active;
    const link = (href, label) => href && el('a', { class: 'library-link', href, target: '_blank', rel: 'noopener noreferrer', text: label });
    function result(item) {
      const title = el('strong', { text: item.title });
      const meta = el('p', { class: 'tile-meta', text: [item.provider, item.composer, item.catalogue, item.edition, item.license].filter(Boolean).join(' · ') });
      if (item.sourceOnly) return el('li', {}, title, meta, link(item.sourceUrl, 'Quelle öffnen'));
      const add = el('button', { class: 'subtle', type: 'button', text: 'Hinzufügen', onclick: async () => {
        add.disabled = true;
        notice.textContent = '';
        try {
          await api('library', { method: 'POST', json: { id: item.id } });
          add.textContent = 'Im Katalog';
          const confirmation = `„${item.title}“ ist im Katalog.`;
          if (!dialog.open) status.textContent = confirmation;
          else if (add.isConnected) message.textContent = confirmation;
          refreshCatalog();
        } catch (error) {
          if (!dialog.open) status.textContent = `„${item.title}“ konnte nicht hinzugefügt werden: ${error.message}`;
          else notice.textContent = error.message;
          add.disabled = false;
        }
      } });
      const notice = el('p', { class: 'sheet-error library-error', role: 'status' });
      return el('li', {}, title, meta,
        el('div', { class: 'library-actions' }, link(item.sheetUrl, 'Notenblatt (PDF)'), link(item.sourceUrl, 'Quelle'), add), notice);
    }
    input.addEventListener('input', () => {
      active?.abort();
      active = null;
      submit.disabled = false;
      results.hidden = true;
      items.replaceChildren();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      active?.abort();
      const request = active = new AbortController();
      results.hidden = false;
      message.textContent = 'Suche nach Klavierfassungen …';
      items.replaceChildren();
      submit.disabled = true;
      const q = encodeURIComponent(input.value.trim());
      try {
        const found = await api(`library?q=${q}`, { signal: request.signal });
        if (active !== request) return;
        message.textContent = found.length ? `${found.length} ${found.length === 1 ? 'Fassung' : 'Fassungen'} gefunden.`
          : 'Keine passende Klavierfassung gefunden.';
        items.replaceChildren(...found.map(result));
      } catch (error) {
        if (active === request) message.textContent = error.message;
      } finally {
        if (active === request) { active = null; submit.disabled = false; }
      }
    });
    const dialog = sheet('MIDI suchen', [form, results]);
    dialog.classList.add('wide', 'library-sheet');
    dialog.addEventListener('close', () => {
      active?.abort();
      active = null;
      trigger.focus({ preventScroll: true });
    });
    input.focus({ preventScroll: true });
  }

  function buildCatalog() {
    const uploadInput = el('input', { type: 'file', multiple: true, hidden: true,
      accept: '.mid,.midi,.mp3,.wav,.ogg,.m4a,.aac,audio/midi' });
    const upload = el('button', { class: 'primary', type: 'button', text: 'Datei hochladen', onclick: () => uploadInput.click() });
    const library = el('button', { class: 'primary', type: 'button', text: 'MIDI suchen', 'aria-haspopup': 'dialog',
      onclick: event => showLibrary(event.currentTarget) });
    const logout = el('button', { class: 'subtle', type: 'button', text: 'Abmelden', onclick: async () => {
      try { await api('logout', { method: 'POST' }); } catch { /* reload anyway */ }
      location.reload();
    } });
    const actions = el('div', { class: 'screen-actions' },
      upload, library,
      el('button', { class: 'subtle', type: 'button', text: 'Übestatistik', onclick: showJournal }),
      el('button', { class: 'subtle', type: 'button', text: 'Feedback', onclick: showFeedback }),
      session.role === 'admin' ? el('button', { class: 'subtle', type: 'button', text: 'Verwaltung', onclick: showAdmin }) : null,
      logout);
    status = el('p', { class: 'screen-status', role: 'status' });
    uploadInput.addEventListener('change', async () => {
      const files = [...uploadInput.files];
      uploadInput.value = '';
      if (!files.length) return;
      upload.disabled = true;
      const problems = [];
      for (const file of files) {
        try {
          const form = new FormData();
          form.append('file', file);
          await api('music', { method: 'POST', form });
        } catch (cause) { problems.push(`${file.name}: ${cause.message}`); }
      }
      upload.disabled = false;
      status.textContent = problems.length ? problems.join(' · ') : `Hochgeladen: ${files.length} ${files.length === 1 ? 'Datei' : 'Dateien'}.`;
      refreshCatalog();
    });
    recentGrid = el('div', { class: 'tile-grid' });
    tileGrid = el('div', { class: 'tile-grid' });
    resumeGrid = el('div', { class: 'practice-resume', hidden: true });
    journalStatus = el('p', { class: 'sheet-error', role: 'status', hidden: true });
    recentEmpty = el('p', { class: 'tiles-empty', text: 'Noch nichts gespielt — tippe im Katalog auf ein Stück.' });
    tilesEmpty = el('p', { class: 'tiles-empty', text: 'Noch keine Dateien — lade die erste hoch, sie ist dann für alle da.' });
    catalogHeading = el('h2', { tabindex: '-1', text: 'Katalog' });
    catalogScreen.append(
      el('header', { class: 'screen-top' },
        el('div', { class: 'brand' }, brandSvg(), el('span', { text: 'Levi’s Piano School' }),
          el('span', { class: 'hosted-version', text: gateVersion.textContent })),
        el('span', { class: 'account', text: `Angemeldet als ${session.username}${session.role === 'admin' ? ' · Admin' : ''}` })),
      el('div', { class: 'screen-head' }, catalogHeading, actions),
      uploadInput, status, journalStatus, resumeGrid,
      el('h3', { text: 'Zuletzt gespielt' }), recentGrid, recentEmpty,
      el('h3', { text: 'Katalog' }), tileGrid, tilesEmpty,
      el('p', { class: 'privacy', text: 'Katalogdateien sind für alle angemeldeten Nutzer sichtbar. MIDI-Übungsdaten bleiben auf diesem Server und sind in der App nur für dein Konto sichtbar.' }));
    document.body.append(catalogScreen);
  }

  function findTileAction(grid, id) {
    return [...grid.children].find(node => node.dataset.id === id)?.querySelector('[data-piece-action]');
  }

  function replaceTiles(grid, items, recent = false) {
    const active = document.activeElement;
    const focusedId = grid.contains(active) ? active.closest('.tile')?.dataset.id : null;
    pauseAudio(grid);
    grid.replaceChildren(...items.map(item => tile(item, recent ? item.at : null)));
    if (focusedId) (findTileAction(grid, focusedId) || catalogHeading).focus();
  }

  async function refreshCatalog() {
    const request = ++catalogRequest;
    const selected = selection;
    try {
      const music = await api('music');
      if (request !== catalogRequest) return;
      replaceTiles(tileGrid, music);
      tilesEmpty.hidden = music.length > 0;
    } catch (cause) {
      if (request === catalogRequest && selected === selection) {
        status.textContent = `Katalog konnte nicht geladen werden: ${cause.message}`;
      }
    }
  }

  async function refreshRecent() {
    const request = ++recentRequest;
    try {
      const recent = await api('recent');
      if (request !== recentRequest) return;
      replaceTiles(recentGrid, recent, true);
      recentEmpty.hidden = recent.length > 0;
    } catch { /* Leave existing history in place if its read fails. */ }
  }

  function pauseAudio(root = catalogScreen, except) {
    for (const player of root.querySelectorAll('audio')) if (player !== except) player.pause();
  }

  function tile(item, at) {
    let audio = null;
    const meta = at
      ? `${item.uploadedBy} · zuletzt gespielt ${timeLabel(at)} · ${formats(item.bytes)}`
      : `${item.uploadedBy} · ${dateLabel(item.uploadedAt)} · ${formats(item.bytes)}`;
    const isMidi = item.kind === 'midi';
    const action = el('button', { class: 'tile-action', type: 'button', 'data-piece-action': '',
      'aria-label': `${item.name} ${isMidi ? 'üben' : 'anhören'}`, 'aria-expanded': isMidi ? null : 'false',
      onclick: () => isMidi ? practice(item, node.parentElement) : toggleAudio() },
      el('span', { class: 'tile-top' },
        el('span', { class: 'tile-name', text: item.name }),
        el('span', { class: 'badge', text: isMidi ? 'MIDI' : 'Audio' })),
      el('span', { class: 'tile-meta', text: meta }));
    // Keep an imported edition traceable after the import: provider and
    // license on the tile, the concrete source page one tap away.
    const source = item.source && el('a', { class: 'tile-source', href: item.source.sourceUrl, target: '_blank',
      rel: 'noopener noreferrer', title: item.source.edition || item.source.provider,
      text: [item.source.provider, item.source.license].filter(Boolean).join(' · ') });
    const node = el('div', { class: 'tile', 'data-id': item.id }, action,
      item.canDelete && !at ? el('button', { class: 'subtle danger tile-delete', type: 'button', text: 'Löschen',
        onclick: async () => {
          if (!confirm(`„${item.name}“ für alle löschen?`)) return;
          try { await api(`music/${item.id}`, { method: 'DELETE' }); refreshCatalog(); refreshRecent(); refreshResume(); }
          catch (cause) { status.textContent = cause.message; }
        } }) : null, source);
    function toggleAudio() {
      const request = ++selection;
      status.textContent = '';
      if (audio) {
        audio.pause();
        audio.remove();
        audio = null;
        action.setAttribute('aria-expanded', 'false');
        return;
      }
      const player = el('audio', { controls: true, preload: 'metadata', src: `api/music/${item.id}/file`,
        'aria-label': item.name, onplay: () => pauseAudio(catalogScreen, player) });
      audio = player;
      node.append(player);
      action.setAttribute('aria-expanded', 'true');
      player.play().catch(() => {
        if (request === selection && player.isConnected && !catalogScreen.hidden) {
          status.textContent = `„${item.name}“ konnte nicht automatisch abgespielt werden.`;
        }
      });
    }
    return node;
  }

  let profilesRequest;
  function loadProfiles() {
    if (profilesRequest) return profilesRequest;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    return profilesRequest = api('profiles', { signal: controller.signal }).then(data => {
      if (data?.accountId !== session.accountId || !data.slots || Array.isArray(data.slots) || typeof data.slots !== 'object') {
        throw new Error('Ungültige Profile.');
      }
      return data;
    }).catch(() => {
      profilesRequest = null;
      return null;
    }).finally(() => clearTimeout(timer));
  }

  async function practice(item, grid, resume) {
    const request = ++selection;
    status.textContent = `„${item.name}“ wird geladen …`;
    // Both catalogue and resume buttons reach this before awaiting the score.
    document.dispatchEvent(new Event('piano:request-midi'));
    try {
      const res = await fetch(`api/music/${item.id}/file`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const [buffer, profileData] = await Promise.all([res.arrayBuffer(), loadProfiles()]);
      const bytes = new Uint8Array(buffer);
      if (request !== selection) return;
      // Dispatch is synchronous. The practice UI must acknowledge a rendered score.
      const detail = { name: item.name, id: item.id, bytes, resume, profileData, accountId: session.accountId, result: null };
      document.dispatchEvent(new CustomEvent('piano:open-score', { detail }));
      if (!detail.result?.ok) throw new Error(`Datei nicht geöffnet: ${detail.result?.error || 'Übepult nicht erreichbar.'}`);
      returnTile = { grid, id: item.id };
      openTake(item.id);
      pauseAudio();
      showPractice();
      $('piece-title').focus();
      status.textContent = '';
      api('plays', { method: 'POST', json: { id: item.id } })
        .then(refreshRecent).catch(() => { /* History failure must not block practice. */ });
    } catch (cause) {
      if (request === selection) status.textContent = `„${item.name}“: ${cause.message}`;
      diagnose('open-error', `${item.name}: ${cause.message}`);
    }
  }

  function backToCatalog() {
    document.dispatchEvent(new Event('piano:save-checkpoint'));
    closeTake().then(refreshResume);
    document.dispatchEvent(new Event('piano:close-score'));
    showCatalog();
    const action = returnTile && findTileAction(returnTile.grid, returnTile.id);
    (action || catalogHeading).focus();
    returnTile = null;
    refreshCatalog();
    refreshRecent();
  }

  async function refreshResume() {
    const request = ++resumeRequest;
    try {
      const { items, generation } = await api('practice/resume', { signal: AbortSignal.timeout(8000) });
      if (request !== resumeRequest) return;
      journalGeneration = generation;
      journalGenerationKnown = true;
      const latest = items[0];
      const focused = resumeGrid.contains(document.activeElement);
      if (!latest) resumeGrid.replaceChildren();
      else {
        const { pieceId: id, title: name, state } = latest;
        const passage = state.loop && state.loop[0] !== state.loop[1] ? `Takte ${state.loop.join('–')}` : `Takt ${state.loop?.[0] ?? state.bar}`;
        const action = el('button', { class: 'primary resume-action', type: 'button', 'data-piece-action': '',
          text: `Weiterüben · ${name} · ${passage}`, onclick: () => practice({ id, name }, resumeGrid, state) });
        resumeGrid.replaceChildren(el('div', { 'data-id': id }, action));
        if (focused && !catalogScreen.hidden) action.focus();
      }
      resumeGrid.hidden = !latest;
      if (focused && !latest && !catalogScreen.hidden) catalogHeading.focus();
    } catch { /* No checkpoint is required to use the catalogue. */ }
  }

  // ---- private MIDI journal ----------------------------------------------

  const pendingTakes = new Set();
  const FLUSH_MS = 5000;
  // Even 120 eight-tuples carrying all 128 MIDI pitches fit keepalive's 64 KiB budget.
  const BATCH_SIZE = 120;
  const MAX_BUFFERED_EVENTS = 16000;
  let activeTake, journalLoss = '', journalBlocked = '', journalGeneration, journalGenerationKnown = false, journalQuota = '', initialResume;

  function takeId() {
    // getRandomValues is also available on the direct LAN HTTP origin.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function openTake(pieceId) {
    const midiInfo = { ports: [], choice: 'all' };
    document.dispatchEvent(new CustomEvent('piano:midi-info', { detail: midiInfo }));
    const context = { version: gateVersion.textContent.trim(), midi: midiInfo.ports.slice(0, 8) };
    activeTake = { id: takeId(), pieceId, accountId: session.accountId, generation: journalGeneration, needsGeneration: !journalGenerationKnown,
      startedAt: Date.now(), context, origin: performance.now(), seq: 0, events: [], pedal: new Map() };
  }

  const elapsedAt = (take, now) => Math.max(take.checkpointMs ?? 0, Math.round(now - take.origin));

  function rollTake(take, continuedFrom, events = []) {
    const offset = events[0]?.[0] ?? take.events[0]?.[0] ?? take.checkpointMs;
    take.events = events.concat(take.events).map(([time, ...event]) => [time - offset, ...event]);
    Object.assign(take, { id: takeId(), startedAt: take.startedAt + offset, origin: take.origin + offset,
      checkpointMs: take.checkpointMs - offset, continuedFrom, seq: 0, packet: null, dirty: true });
  }

  function journalWarning() {
    const retry = [...pendingTakes].find(take => take.error && !take.paused)?.error;
    const paused = [...pendingTakes].find(take => take.paused)?.error;
    const failure = [journalBlocked, journalQuota || paused, retry && `Übungsdaten noch nicht gespeichert. ${retry} Die App versucht es erneut, solange diese Seite offen ist.`, journalLoss].filter(Boolean).join(' ');
    for (const display of [journalStatus, $('practice-save-error')]) if (display) {
      display.hidden = !failure;
      display.textContent = failure;
    }
  }

  function stageTake(take, state, now) {
    if (journalBlocked || take.stopped) return;
    take.state = state;
    take.checkpointMs = elapsedAt(take, now);
    take.dirty = true;
    pendingTakes.add(take);
    if (journalQuota && !take.saving && !take.packet) take.paused = 'practice_account_full';
    if (take.paused) return;
    if (take.events.length >= BATCH_SIZE && !take.error) void flushTake(take);
    else if (!take.timer && !take.saving) take.timer = setTimeout(() => flushTake(take), FLUSH_MS);
  }

  async function flushTake(take) {
    if (!take || !pendingTakes.has(take) || take.paused || journalBlocked) return;
    if (take.saving) return take.saving;
    clearTimeout(take.timer);
    take.timer = 0;
    const recovering = !!take.error;
    take.saving = (async () => {
      try {
        if (take.needsGeneration && initialResume) {
          await initialResume;
          take.generation = journalGeneration;
          take.needsGeneration = false;
        }
        while (!journalBlocked && (take.packet || take.dirty || take.events.length)) {
          if (!take.packet) {
            const { id, pieceId, accountId, generation, startedAt, context, seq, state, checkpointMs, continuedFrom } = take;
            take.packet = { id, pieceId, accountId, generation, startedAt, context, seq, state, checkpointMs, continuedFrom,
              events: take.events.splice(0, BATCH_SIZE) };
            take.dirty = false;
          }
          try {
            await api('practice', { method: 'POST', json: take.packet, keepalive: true, signal: AbortSignal.timeout(8000) });
          } catch (error) {
            if (error.code === 'practice_take_full' && take.seq > 0) {
              rollTake(take, take.id, take.packet.events);
              continue;
            }
            if ([401, 403].includes(error.status) || error.code === 'practice_reload') {
              journalBlocked = 'Übungsdaten können dieser Anmeldung nicht zugeordnet werden. Bitte lade die Seite neu.';
              return;
            }
            if (error.code === 'practice_generation') {
              if (take.generation === journalGeneration) journalBlocked = error.message;
              else journalLoss = 'Nicht gespeicherte Übungsdaten aus dem alten Speicherstand wurden nicht übernommen.';
              take.stopped = true;
              break;
            }
            if (error.status === 507) {
              if (error.code === 'practice_account_full') {
                take.paused = error.code;
                take.error = `${error.message} Unter „Übestatistik“ kannst du deine Daten exportieren und den Speicher leeren.`;
                journalQuota = take.error;
                return;
              }
              take.error = error.message;
              take.timer = setTimeout(() => flushTake(take), FLUSH_MS);
              return;
            }
            if (error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status)) {
              journalLoss = 'Ein Teil der Übungsdaten wurde abgelehnt und fehlt in der Statistik und im Export.';
              take.packet = null;
              if (error.status === 404) {
                take.stopped = true;
                take.events.length = 0;
                break;
              }
              if (error.status === 409) {
                const dirty = take.dirty;
                rollTake(take);
                take.dirty = dirty;
              }
              continue;
            }
            throw error;
          }
          take.seq++;
          take.packet = null;
        }
        pendingTakes.delete(take);
        take.error = '';
        if (recovering && !catalogScreen.hidden) refreshResume();
      } catch (error) {
        take.error = error.message || 'Speichern fehlgeschlagen.';
        take.timer = setTimeout(() => flushTake(take), FLUSH_MS);
      } finally { journalWarning(); }
    })().finally(() => { take.saving = null; });
    return take.saving;
  }

  function closeTake() {
    const take = activeTake;
    activeTake = null;
    return flushTake(take);
  }

  document.addEventListener('piano:checkpoint', ({ detail }) => {
    if (activeTake && JSON.stringify(activeTake.state) !== JSON.stringify(detail)) stageTake(activeTake, detail, performance.now());
  });
  document.addEventListener('piano:midi-practice', ({ detail: { now, logged, state } }) => {
    const take = activeTake;
    if (!take || take.stopped || journalBlocked) return;
    let captured = false;
    for (const { data: [status, a, b], bar, result, position, expected } of logged) {
      const kind = status & 0xf0;
      if (kind === 0xb0 && a === 64) {
        if (take.pedal.get(status) === b) continue;
        take.pedal.set(status, b);
      } else if (kind !== 0x80 && kind !== 0x90 && !(kind === 0xb0 && [120, 123].includes(a))) continue;
      const buffered = [...pendingTakes].reduce((count, item) => count + item.events.length + (item.packet?.events.length ?? 0), 0);
      if (buffered >= MAX_BUFFERED_EVENTS) {
        journalLoss = 'Der Zwischenspeicher ist voll. Weitere MIDI-Ereignisse konnten nicht aufgezeichnet werden.';
        journalWarning();
        break;
      }
      const attack = kind === 0x90 && b > 0;
      take.events.push([elapsedAt(take, now), status, a, b, bar, attack ? result : null, position,
        attack && Array.isArray(expected) && expected.length ? expected.join(',') : null]);
      captured = true;
    }
    if (captured) stageTake(take, state, now);
  });

  function flushJournal() { return Promise.all([...pendingTakes].map(flushTake)); }
  document.addEventListener('visibilitychange', () => { if (document.hidden) void flushJournal(); });
  window.addEventListener('pagehide', flushJournal);

  // ---- best-effort diagnostics -------------------------------------------

  // Match server/diagnostics.mjs; the limit is UTF-8 bytes of the full JSON body.
  const DIAGNOSTIC_JSON_LIMIT = 16 * 1024, DIAGNOSTIC_MAX_BATCH = 32;
  const diagnosticEncoder = new TextEncoder();
  const diagnosticsQueue = [];
  let diagnosticsBusy = false, diagnosticsTimer = 0;
  function diagnose(type, message, detail) {
    const accountId = session?.accountId;
    if (!session?.authed || !/^[a-f0-9]{32}$/.test(accountId ?? '')) return;
    const event = {
      type,
      at: new Date().toISOString(),
      message: message === undefined ? undefined : String(message).slice(0, 300),
      detail: detail === undefined ? undefined : JSON.stringify(detail)?.slice(0, 1000),
    };
    diagnosticsQueue.push({ accountId, event, bytes: diagnosticEncoder.encode(JSON.stringify(event)).length });
    if (diagnosticsQueue.length >= 10) void flushDiagnostics();
    else if (!diagnosticsTimer) diagnosticsTimer = setTimeout(flushDiagnostics, 4000);
  }
  async function flushDiagnostics() {
    clearTimeout(diagnosticsTimer);
    diagnosticsTimer = 0;
    if (diagnosticsBusy || !diagnosticsQueue.length) return;
    diagnosticsBusy = true;
    const { accountId } = diagnosticsQueue[0];
    const events = [];
    let bytes = diagnosticEncoder.encode(JSON.stringify({ accountId, events })).length;
    for (const entry of diagnosticsQueue) {
      const size = entry.bytes + (events.length ? 1 : 0); // Comma between array elements.
      if (entry.accountId !== accountId || bytes + size > DIAGNOSTIC_JSON_LIMIT || events.length === DIAGNOSTIC_MAX_BATCH) break;
      events.push(entry.event);
      bytes += size;
    }
    diagnosticsQueue.splice(0, events.length || 1);
    try {
      if (events.length) await api('diagnostics', { method: 'POST', json: { accountId, events }, keepalive: events.length <= 4, signal: AbortSignal.timeout(8000) });
    }
    catch { /* Diagnostics must never disturb practice. */ }
    finally {
      diagnosticsBusy = false;
      if (diagnosticsQueue.length) void flushDiagnostics();
    }
  }
  window.addEventListener('pagehide', () => void flushDiagnostics());
  window.addEventListener('error', ({ message, filename, lineno, colno }) =>
    diagnose('error', `${message} @ ${(filename || '').split('/').at(-1)}:${lineno}:${colno}`));
  window.addEventListener('unhandledrejection', ({ reason }) =>
    diagnose('rejection', reason instanceof Error ? reason.message : String(reason ?? '').slice(0, 300)));
  document.addEventListener('piano:diagnostic', ({ detail }) => diagnose(detail.type, detail.message, detail.detail));

  const quantity = new Intl.NumberFormat('de-DE');
  function totals({ notes, activeMs }) {
    const seconds = Math.floor(activeMs / 1000);
    const time = seconds < 1 && activeMs > 0 ? '< 1 s' : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
    return `${time} · ${quantity.format(notes)} ${notes === 1 ? 'Anschlag' : 'Anschläge'}`;
  }

  function showJournal() {
    const contents = el('div', { class: 'journal-stats', 'aria-live': 'polite' });
    const recovery = el('div', { class: 'journal-recovery' });
    const download = el('a', { class: 'linklike', href: 'api/practice/export', download: 'uebungsdaten.json', text: 'Übungsdaten exportieren (JSON)' });
    const dialog = sheet('Übestatistik', [contents, download, recovery,
      el('p', { class: 'sheet-intro', text: 'Der Export enthält deine MIDI-Ereignisse. Nichts wird automatisch an einen KI-Dienst gesendet.' })]);
    dialog.classList.add('wide');
    const accountId = session.accountId;
    const recoveryStatus = el('p', { class: 'sheet-status', role: 'status' });
    let revision;
    const backup = el('button', { type: 'button', class: 'subtle', text: 'Sicherung herunterladen', onclick: async () => {
      revision = undefined;
      backup.disabled = clear.disabled = true;
      recoveryStatus.textContent = 'Sicherung wird vorbereitet …';
      try {
        const response = await fetch('api/practice/export', { headers: { 'x-practice-account': accountId }, signal: AbortSignal.timeout(30000) });
        if (!response.ok || !response.headers.get('etag')) throw new Error('Die Sicherung konnte nicht geladen werden.');
        const url = URL.createObjectURL(await response.blob());
        const link = el('a', { hidden: true, href: url, download: 'practice-journal.json' });
        dialog.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        revision = response.headers.get('etag');
        clear.disabled = false;
        recoveryStatus.textContent = 'Prüfe, ob die Sicherungsdatei gespeichert wurde, bevor du den Speicher leerst.';
      } catch (error) { recoveryStatus.textContent = error.message; }
      finally { backup.disabled = false; }
    } });
    const clear = el('button', { type: 'button', class: 'subtle danger', disabled: true, text: 'Gespeicherte Übungsdaten leeren', onclick: async () => {
      if (!revision || !confirm('Hast du die Sicherungsdatei gespeichert? Deine gespeicherten Übungsdaten, Statistik und Fortsetzungspositionen werden gelöscht.')) return;
      backup.disabled = clear.disabled = true;
      try {
        const { generation } = await api('practice/clear', { method: 'POST', json: { accountId, revision } });
        ++resumeRequest;
        journalGeneration = generation;
        journalGenerationKnown = true;
        journalQuota = '';
        for (const take of pendingTakes) {
          if (take.paused !== 'practice_account_full') continue;
          rollTake(take, undefined, take.packet?.events);
          take.generation = generation;
          take.needsGeneration = false;
          take.paused = '';
        }
        recoveryStatus.textContent = 'Der gespeicherte Übungsverlauf wurde geleert.';
        journalWarning();
        await load();
        refreshResume();
      } catch (error) { recoveryStatus.textContent = error.message; }
      finally { revision = undefined; clear.disabled = true; backup.disabled = false; }
    } });
    function showRecovery() {
      const manage = !journalBlocked && el('details', { open: !!journalQuota },
        el('summary', { text: journalQuota ? 'Übungsspeicher voll' : 'Übungsspeicher verwalten' }),
        el('p', { class: 'sheet-intro', text: 'Sichere deine Daten und leere den Speicher nur, wenn du den gespeicherten Verlauf löschen willst.' }), backup, clear);
      recovery.replaceChildren(...[manage, recoveryStatus].filter(Boolean));
    }
    function section(title, rows) {
      return el('section', {}, el('h3', { text: title }),
        rows.length ? el('ul', { class: 'catalogue' }, rows) : el('p', { class: 'sheet-intro', text: 'Noch keine Anschläge aufgezeichnet.' }));
    }
    async function load() {
      contents.replaceChildren(el('p', { class: 'sheet-status', text: 'Statistik wird geladen …' }));
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      try {
        await flushJournal();
        showRecovery();
        const { days, pieces, idleGapMs } = await api(`practice/stats?tz=${encodeURIComponent(zone)}`);
        const entry = (title, row, cue) => el('li', {}, el('strong', { text: title }),
          el('span', { class: 'journal-total', text: totals(row) }), cue ? el('p', { class: 'sheet-intro', text: cue }) : null);
        contents.replaceChildren(...[
          section('Pro Tag', days.map(row => entry(row.day.split('-').reverse().join('.'), row))),
          section('Pro Stück', pieces.map(row => {
            const hotspot = row.wrongBars?.filter(marker => marker.count >= 2).sort((a, b) => b.count - a.count)[0];
            return entry(row.title, row, hotspot ? `Takt ${hotspot.bar}: ${hotspot.count} Hinweise im Wartemodus. Spiele die Stelle einmal langsam ohne Warten.` : null);
          })),
          el('p', { class: 'sheet-intro', text: `Übezeit ist aus Anschlägen geschätzt. Abstände über ${idleGapMs / 1000} Sekunden zählen nicht dazu.` }),
          [...pendingTakes].some(take => take.error) || journalBlocked || journalLoss
            ? el('p', { class: 'sheet-error', text: 'Nicht gespeicherte Übungsdaten fehlen in dieser Statistik und im Export.' }) : null].filter(Boolean));
      } catch (error) {
        contents.replaceChildren(el('p', { class: 'sheet-error', text: error.message }),
          el('button', { class: 'subtle', type: 'button', text: 'Erneut versuchen', onclick: load }));
      }
    }
    load();
  }

  // ---- practice chrome (hosted) -------------------------------------------

  function enterPracticeChrome() {
    $('choose').hidden = true;
    $('demo').hidden = true;
    $('piece-title').tabIndex = -1;
    $('back-slot').append(el('button', { class: 'subtle', type: 'button', text: '← Katalog', onclick: backToCatalog }));
  }

  // ---- dialogs ------------------------------------------------------------

  function showFeedback() {
    const text = el('textarea', { id: 'feedback-text', rows: '5', maxlength: '5000', required: true,
      placeholder: 'Was gefällt dir? Was fehlt? Was stört?' });
    const error = el('p', { class: 'sheet-error', role: 'alert' });
    const state = el('p', { class: 'sheet-status', role: 'status' });
    const submit = el('button', { class: 'primary', type: 'submit', text: 'Abschicken' });
    const form = el('form', { class: 'sheet-form', onsubmit: async event => {
      event.preventDefault();
      error.textContent = '';
      state.textContent = 'Wird abgeschickt …';
      submit.disabled = true;
      try {
        await api('feedback', { method: 'POST', json: { text: text.value } });
        text.value = '';
        state.textContent = 'Danke! Dein Feedback ist angekommen.';
      } catch (cause) { state.textContent = ''; error.textContent = cause.message; }
      submit.disabled = false;
    } },
      el('label', { for: 'feedback-text', text: 'Deine Nachricht' }), text, state, error, submit);
    sheet('Feedback', [el('p', { class: 'sheet-intro', text: 'Was soll besser werden? Deine Nachricht wird für die Weiterentwicklung gesammelt.' }), form]);
    text.focus();
  }

  function showAdmin() {
    const note = el('input', { id: 'invite-note', maxlength: '100', placeholder: 'Notiz, z. B. „für Levi“' });
    const reveal = el('div');
    const error = el('p', { class: 'sheet-error', role: 'alert' });
    const inviteList = el('div', { class: 'admin-rows' });
    const userList = el('div', { class: 'admin-rows' });
    async function runAction(button, label, action) {
      error.textContent = '';
      button.disabled = true;
      try { await action(); }
      catch (cause) { error.textContent = `${label}: ${cause.message}`; }
      finally { button.disabled = false; }
    }
    const create = el('button', { class: 'subtle', type: 'button', text: 'Einladung erstellen',
      onclick: event => runAction(event.currentTarget, 'Einladung konnte nicht erstellt werden', async () => {
        reveal.replaceChildren();
        const { key } = await api('admin/invites', { method: 'POST', json: { note: note.value } });
        showKeyOnce('Einladungsschlüssel', key, reveal);
        await loadAdmin();
      }) });
    async function loadAdmin() {
      try {
        const [invites, users] = await Promise.all([api('admin/invites'), api('admin/users')]);
        inviteList.replaceChildren(...invites.map(invite => el('div', { class: 'admin-row' },
          el('span', { class: 'grow', text: `${invite.note || '(ohne Notiz)'} · ${invite.usedBy ? `aktiviert von ${invite.usedBy}` : 'offen'}` }),
          el('button', { class: 'subtle danger', type: 'button', text: 'Entfernen',
            onclick: event => runAction(event.currentTarget, 'Einladung konnte nicht entfernt werden', async () => {
              await api(`admin/invites/${invite.hash}`, { method: 'DELETE' });
              await loadAdmin();
            }) }))));
        userList.replaceChildren(...users.map(user => el('div', { class: 'admin-row' },
          el('span', { class: 'grow', text: `${user.username}${user.role === 'admin' ? ' · Admin' : ''}` }),
          el('button', { class: 'subtle', type: 'button', text: 'Neuer Schlüssel', onclick: event => {
            if (!confirm(`Neuen Schlüssel für ${user.username} erzeugen? Der alte Schlüssel wird ungültig.`)) return;
            return runAction(event.currentTarget, 'Schlüssel konnte nicht zurückgesetzt werden', async () => {
              reveal.replaceChildren();
              const { key } = await api(`admin/users/${encodeURIComponent(user.username)}/reset-key`, { method: 'POST' });
              showKeyOnce(`Neuer Schlüssel für ${user.username}`, key, reveal);
            });
          } }),
          el('button', { class: 'subtle danger', type: 'button', text: 'Entfernen', onclick: event => {
            if (!confirm(`Nutzer ${user.username} entfernen?`)) return;
            return runAction(event.currentTarget, 'Nutzer konnte nicht entfernt werden', async () => {
              await api(`admin/users/${encodeURIComponent(user.username)}`, { method: 'DELETE' });
              await loadAdmin();
            });
          } }))));
      } catch (cause) { error.textContent = `Verwaltung konnte nicht geladen werden: ${cause.message}`; }
    }
    sheet('Verwaltung', [
      el('div', { class: 'admin-rows' }, el('div', { class: 'key-row' }, note, create)), reveal, error,
      el('p', { class: 'sheet-intro', text: 'Offene Einladungen' }), inviteList,
      el('p', { class: 'sheet-intro', text: 'Nutzer' }), userList,
      el('a', { class: 'linklike', href: 'api/feedback.md', target: '_blank', text: 'Feedback ansehen' })]);
    loadAdmin();
  }

  // ---- boot ---------------------------------------------------------------

  let session = null;
  async function checkSession() {
    renderGate(el('p', { class: 'sheet-intro', role: 'status', text: 'Sitzung wird geprüft …' }));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      session = await api('session', { signal: controller.signal });
      if (session?.mode !== 'hosted' || typeof session.authed !== 'boolean' || typeof session.setup !== 'boolean'
        || (session.authed && (typeof session.username !== 'string' || !session.username || !['admin', 'user'].includes(session.role)
          || typeof session.accountId !== 'string' || !/^[a-f0-9]{32}$/.test(session.accountId)))) {
        throw new Error('Ungültige Sitzungsantwort.');
      }
    } catch {
      const retry = el('button', { id: 'retry-session', class: 'primary', type: 'button', text: 'Erneut versuchen', onclick: checkSession });
      renderGate(el('p', { class: 'sheet-error', role: 'alert' }, 'Sitzung konnte nicht geprüft werden.'), retry);
      retry.focus();
      return;
    } finally { clearTimeout(timeout); }
    if (!session.authed) {
      buildGate(session.setup);
      return;
    }
    buildCatalog();
    enterPracticeChrome();
    showCatalog();
    catalogHeading.focus();
    loadAnnouncement();
    initialResume = refreshResume();
    loadProfiles();
    refreshCatalog();
    refreshRecent();
  }
  checkSession();
})();