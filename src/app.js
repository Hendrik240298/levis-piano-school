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

  async function api(path, { method = 'GET', json, form, signal } = {}) {
    const options = { method, signal, headers: { accept: 'application/json' } };
    if (json !== undefined) {
      options.headers['content-type'] = 'application/json';
      options.body = JSON.stringify(json);
    }
    if (form) options.body = form;
    const res = await fetch(`api/${path}`, options);
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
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
  const showCatalog = () => { gate.hidden = true; catalogScreen.hidden = false; main.classList.remove('hosted-practice'); };
  const showPractice = () => { gate.hidden = true; catalogScreen.hidden = true; main.classList.add('hosted-practice'); };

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

  function buildCatalog() {
    const uploadInput = el('input', { type: 'file', multiple: true, hidden: true,
      accept: '.mid,.midi,.mp3,.wav,.ogg,.m4a,.aac,audio/midi' });
    const upload = el('button', { class: 'primary', type: 'button', text: 'Hochladen', onclick: () => uploadInput.click() });
    const logout = el('button', { class: 'subtle', type: 'button', text: 'Abmelden', onclick: async () => {
      try { await api('logout', { method: 'POST' }); } catch { /* reload anyway */ }
      location.reload();
    } });
    const actions = el('div', { class: 'screen-actions' },
      upload,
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
    recentEmpty = el('p', { class: 'tiles-empty', text: 'Noch nichts gespielt — tippe im Katalog auf ein Stück.' });
    tilesEmpty = el('p', { class: 'tiles-empty', text: 'Noch keine Dateien — lade die erste hoch, sie ist dann für alle da.' });
    catalogHeading = el('h2', { tabindex: '-1', text: 'Katalog' });
    catalogScreen.append(
      el('header', { class: 'screen-top' },
        el('div', { class: 'brand' }, brandSvg(), el('span', { text: 'Levi’s Piano School' }),
          el('span', { class: 'hosted-version', text: gateVersion.textContent })),
        el('span', { class: 'account', text: `Angemeldet als ${session.username}${session.role === 'admin' ? ' · Admin' : ''}` })),
      el('div', { class: 'screen-head' }, catalogHeading, actions),
      uploadInput, status,
      el('h3', { text: 'Zuletzt gespielt' }), recentGrid, recentEmpty,
      el('h3', { text: 'Katalog' }), tileGrid, tilesEmpty,
      el('p', { class: 'privacy', text: 'Dateien im Katalog werden auf dem Server gespeichert und sind für alle angemeldeten Nutzer sichtbar.' }));
    document.body.append(catalogScreen);
  }

  function findTileAction(grid, id) {
    return [...grid.children].find(node => node.dataset.id === id)?.querySelector('.tile-action');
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
    const action = el('button', { class: 'tile-action', type: 'button',
      'aria-label': `${item.name} ${isMidi ? 'üben' : 'anhören'}`, 'aria-expanded': isMidi ? null : 'false',
      onclick: () => isMidi ? practice(item, node.parentElement) : toggleAudio() },
      el('span', { class: 'tile-top' },
        el('span', { class: 'tile-name', text: item.name }),
        el('span', { class: 'badge', text: isMidi ? 'MIDI' : 'Audio' })),
      el('span', { class: 'tile-meta', text: meta }));
    const node = el('div', { class: 'tile', 'data-id': item.id }, action,
      item.canDelete && !at ? el('button', { class: 'subtle danger tile-delete', type: 'button', text: 'Löschen',
        onclick: async () => {
          if (!confirm(`„${item.name}“ für alle löschen?`)) return;
          try { await api(`music/${item.id}`, { method: 'DELETE' }); refreshCatalog(); refreshRecent(); }
          catch (cause) { status.textContent = cause.message; }
        } }) : null);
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

  async function practice(item, grid) {
    const request = ++selection;
    status.textContent = `„${item.name}“ wird geladen …`;
    try {
      const res = await fetch(`api/music/${item.id}/file`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (request !== selection) return;
      // Dispatch is synchronous. The practice UI must acknowledge a rendered score.
      const detail = { name: item.name, bytes, result: null };
      document.dispatchEvent(new CustomEvent('piano:open-score', { detail }));
      if (!detail.result?.ok) throw new Error(`Datei nicht geöffnet: ${detail.result?.error || 'Übepult nicht erreichbar.'}`);
      returnTile = { grid, id: item.id };
      pauseAudio();
      showPractice();
      $('piece-title').focus();
      status.textContent = '';
      api('plays', { method: 'POST', json: { id: item.id } })
        .then(refreshRecent).catch(() => { /* History failure must not block practice. */ });
    } catch (cause) {
      if (request === selection) status.textContent = `„${item.name}“: ${cause.message}`;
    }
  }

  function backToCatalog() {
    document.dispatchEvent(new Event('piano:close-score'));
    showCatalog();
    const action = returnTile && findTileAction(returnTile.grid, returnTile.id);
    (action || catalogHeading).focus();
    returnTile = null;
    refreshCatalog();
    refreshRecent();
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
        || (session.authed && (typeof session.username !== 'string' || !session.username || !['admin', 'user'].includes(session.role)))) {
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
    refreshCatalog();
    refreshRecent();
  }
  checkSession();
})();