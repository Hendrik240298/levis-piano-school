// Hosted mode: a login gate, a full-screen catalogue home ("Zuletzt gespielt"
// and "Katalog" as tile grids) and a reduced practice view. These screens are
// built dynamically and unlock only when the page is served by
// server/server.mjs, detected via GET api/session; the standalone file keeps
// its local behaviour unchanged.
(() => {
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

  async function api(path, { method = 'GET', json, form } = {}) {
    const options = { method, headers: { accept: 'application/json' } };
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
    const dialog = el('dialog', { class: 'sheet' },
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
    const input = el('input', { readonly: true, value: key, class: 'key-input' });
    input.addEventListener('focus', () => input.select());
    const copy = el('button', { class: 'subtle', type: 'button', text: 'Kopieren', onclick: async () => {
      try { await navigator.clipboard.writeText(key); copy.textContent = 'Kopiert'; } catch { input.focus(); }
    } });
    target.replaceChildren(el('div', { class: 'key-reveal' },
      el('p', { class: 'sheet-status', text: `${label} — einmal sichtbar, bitte jetzt sichern:` }),
      el('div', { class: 'key-row' }, input, copy)));
  }

  // ---- screens ------------------------------------------------------------

  const gate = el('section', { class: 'gate', hidden: true });
  const catalogScreen = el('section', { class: 'screen', hidden: true });
  const showGate = () => { gate.hidden = false; catalogScreen.hidden = true; main.hidden = true; };
  const showCatalog = () => { gate.hidden = true; catalogScreen.hidden = false; main.hidden = true; };
  const showPractice = () => { gate.hidden = true; catalogScreen.hidden = true; main.hidden = false; };

  // ---- login gate ---------------------------------------------------------

  function buildGate() {
    const error = el('p', { class: 'sheet-error', role: 'alert', hidden: true });
    const username = el('input', { id: 'login-user', autocomplete: 'off', required: true, maxlength: '30' });
    const key = el('input', { id: 'login-key', type: 'password', autocomplete: 'off', required: true });
    const submit = el('button', { class: 'primary', type: 'submit' });
    const intro = el('p', { class: 'sheet-intro' });
    const toggle = el('button', { class: 'linklike', type: 'button' });
    const title = el('h2', { text: 'Anmelden' });
    let register = false;
    let setup = false;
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
    gate.append(el('form', { class: 'gate-card' },
      el('div', { class: 'gate-brand' }, brandSvg(), el('span', { text: 'Levi’s Piano School' })),
      title, intro, form));
    document.body.append(gate);
    return { setSetup: value => { setup = value; paint(); }, focus: () => username.focus() };
  }

  // ---- catalogue home -----------------------------------------------------

  let status = null;
  let recentGrid = null;
  let tileGrid = null;
  let tilesEmpty = null;
  let recentEmpty = null;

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
    catalogScreen.append(
      el('header', { class: 'screen-top' },
        el('div', { class: 'brand' }, brandSvg(), el('span', { text: 'Levi’s Piano School' })),
        el('span', { class: 'account', text: `Angemeldet als ${session.username}${session.role === 'admin' ? ' · Admin' : ''}` })),
      el('div', { class: 'screen-head' }, el('h2', { text: 'Katalog' }), actions),
      uploadInput, status,
      el('h3', { text: 'Zuletzt gespielt' }), recentGrid, recentEmpty,
      el('h3', { text: 'Katalog' }), tileGrid, tilesEmpty,
      el('p', { class: 'privacy', text: 'Dateien im Katalog werden auf dem Server gespeichert und sind für alle angemeldeten Nutzer sichtbar.' }));
    document.body.append(catalogScreen);
  }

  async function refreshCatalog() {
    try {
      const [music, recent] = await Promise.all([api('music'), api('recent')]);
      tileGrid.replaceChildren(...music.map(item => tile(item, null)));
      recentGrid.replaceChildren(...recent.map(item => tile(item, item.at)));
      tilesEmpty.hidden = music.length > 0;
      recentEmpty.hidden = recent.length > 0;
    } catch (cause) { status.textContent = cause.message; }
  }

  function tile(item, at) {
    let audio = null;
    const meta = at
      ? `${item.uploadedBy} · zuletzt gespielt ${timeLabel(at)} · ${formats(item.bytes)}`
      : `${item.uploadedBy} · ${dateLabel(item.uploadedAt)} · ${formats(item.bytes)}`;
    const open = () => item.kind === 'midi' ? practice(item) : toggleAudio();
    const node = el('div', { class: 'tile', role: 'button', tabindex: '0',
      'aria-label': `${item.name} ${item.kind === 'midi' ? 'üben' : 'anhören'}`,
      onclick: e => { if (e.target.closest('button')) return; open(); },
      onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } } },
      el('div', { class: 'tile-top' },
        el('div', { class: 'tile-name', text: item.name }),
        el('span', { class: 'badge', text: item.kind === 'midi' ? 'MIDI' : 'Audio' }),
        item.canDelete && !at ? el('button', { class: 'subtle danger tile-delete', type: 'button', text: 'Löschen',
          onclick: async e => {
            e.stopPropagation();
            if (!confirm(`„${item.name}“ für alle löschen?`)) return;
            try { await api(`music/${item.id}`, { method: 'DELETE' }); refreshCatalog(); }
            catch (cause) { status.textContent = cause.message; }
          } }) : null),
      el('p', { class: 'tile-meta', text: meta }));
    function toggleAudio() {
      if (audio) { audio.remove(); audio = null; return; }
      audio = el('audio', { controls: true, preload: 'metadata', src: `api/music/${item.id}/file` });
      node.append(audio);
    }
    return node;
  }

  async function practice(item) {
    try {
      const res = await fetch(`api/music/${item.id}/file`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      await api('plays', { method: 'POST', json: { id: item.id } });
      document.dispatchEvent(new CustomEvent('piano:open-score', { detail: { name: item.name, bytes } }));
      showPractice();
    } catch (cause) { status.textContent = cause.message; }
  }

  function backToCatalog() {
    showCatalog();
    refreshCatalog();
  }

  // ---- practice chrome (hosted) -------------------------------------------

  function enterPracticeChrome() {
    $('choose').hidden = true;
    $('demo').hidden = true;
    $('demo').before(el('button', { class: 'subtle', type: 'button', text: '← Katalog', onclick: backToCatalog }));
  }

  // ---- dialogs ------------------------------------------------------------

  function showFeedback() {
    const text = el('textarea', { rows: '5', maxlength: '5000', placeholder: 'Was gefällt dir? Was fehlt? Was stört?' });
    const state = el('p', { class: 'sheet-status', role: 'status' });
    const submit = el('button', { class: 'primary', type: 'submit', text: 'Abschicken' });
    const form = el('form', { class: 'sheet-form', onsubmit: async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await api('feedback', { method: 'POST', json: { text: text.value } });
        text.value = '';
        state.textContent = 'Danke! Dein Feedback ist angekommen.';
      } catch (cause) { state.textContent = cause.message; }
      submit.disabled = false;
    } },
      el('label', { for: 'feedback-text', text: 'Deine Nachricht' }), text, state, submit);
    sheet('Feedback', [el('p', { class: 'sheet-intro', text: 'Was soll besser werden? Deine Nachricht wird für die Weiterentwicklung gesammelt.' }), form]);
    text.focus();
  }

  function showAdmin() {
    const note = el('input', { id: 'invite-note', maxlength: '100', placeholder: 'Notiz, z. B. „für Levi“' });
    const reveal = el('div');
    const inviteList = el('div', { class: 'admin-rows' });
    const userList = el('div', { class: 'admin-rows' });
    const create = el('button', { class: 'subtle', type: 'button', text: 'Einladung erstellen', onclick: async () => {
      try {
        const { key } = await api('admin/invites', { method: 'POST', json: { note: note.value } });
        showKeyOnce('Einladungsschlüssel', key, reveal);
        loadAdmin();
      } catch (cause) { status.textContent = cause.message; }
    } });
    async function loadAdmin() {
      try {
        const [invites, users] = await Promise.all([api('admin/invites'), api('admin/users')]);
        inviteList.replaceChildren(...invites.map(invite => el('div', { class: 'admin-row' },
          el('span', { class: 'grow', text: `${invite.note || '(ohne Notiz)'} · ${invite.usedBy ? `aktiviert von ${invite.usedBy}` : 'offen'}` }),
          el('button', { class: 'subtle danger', type: 'button', text: 'Entfernen', onclick: async () => {
            await api(`admin/invites/${invite.hash}`, { method: 'DELETE' }); loadAdmin();
          } }))));
        userList.replaceChildren(...users.map(user => el('div', { class: 'admin-row' },
          el('span', { class: 'grow', text: `${user.username}${user.role === 'admin' ? ' · Admin' : ''}` }),
          el('button', { class: 'subtle', type: 'button', text: 'Neuer Schlüssel', onclick: async () => {
            if (!confirm(`Neuen Schlüssel für ${user.username} erzeugen? Der alte Schlüssel wird ungültig.`)) return;
            const { key } = await api(`admin/users/${encodeURIComponent(user.username)}/reset-key`, { method: 'POST' });
            showKeyOnce(`Neuer Schlüssel für ${user.username}`, key, reveal);
          } }),
          el('button', { class: 'subtle danger', type: 'button', text: 'Entfernen', onclick: async () => {
            if (!confirm(`Nutzer ${user.username} entfernen?`)) return;
            try { await api(`admin/users/${encodeURIComponent(user.username)}`, { method: 'DELETE' }); loadAdmin(); }
            catch (cause) { status.textContent = cause.message; }
          } }))));
      } catch (cause) { status.textContent = cause.message; }
    }
    sheet('Verwaltung', [
      el('div', { class: 'admin-rows' }, el('div', { class: 'key-row' }, note, create)), reveal,
      el('p', { class: 'sheet-intro', text: 'Offene Einladungen' }), inviteList,
      el('p', { class: 'sheet-intro', text: 'Nutzer' }), userList,
      el('a', { class: 'linklike', href: 'api/feedback.md', target: '_blank', text: 'Feedback ansehen' })]);
    loadAdmin();
  }

  // ---- boot ---------------------------------------------------------------

  let session = null;
  (async () => {
    try {
      const res = await fetch('api/session', { headers: { accept: 'application/json' } });
      if (!res.ok) return;
      session = await res.json();
    } catch { return; }
    if (session?.mode !== 'hosted') return;
    if (!session.authed) {
      const login = buildGate();
      showGate();
      login.setSetup(session.setup);
      login.focus();
      return;
    }
    document.documentElement.dataset.hosted = '1';
    buildCatalog();
    enterPracticeChrome();
    showCatalog();
    refreshCatalog();
  })();
})();