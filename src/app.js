// Hosted mode: invite-only accounts, shared catalogue and feedback.
// These features unlock only when the page is served by server/server.mjs,
// detected via GET api/session. The standalone file keeps its local behaviour.
(() => {
  const $ = id => document.getElementById(id);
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

  function sheet(title, children, { closable = true, wide = false } = {}) {
    const dialog = el('dialog', { class: `sheet${wide ? ' wide' : ''}` },
      el('div', { class: 'sheet-inner' },
        el('h2', { text: title }),
        ...children,
        closable ? el('button', { class: 'subtle', type: 'button', onclick: () => dialog.close(), text: 'Schließen' }) : null));
    if (!closable) dialog.addEventListener('cancel', event => event.preventDefault());
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  const field = (id, label, input) => [el('label', { for: id, text: label }), input];

  function showKeyOnce(label, key, target) {
    const input = el('input', { readonly: true, value: key, class: 'key-input' });
    input.addEventListener('focus', () => input.select());
    const copy = el('button', { class: 'subtle', type: 'button', onclick: async () => {
      try { await navigator.clipboard.writeText(key); copy.textContent = 'Kopiert'; } catch { input.focus(); }
    }, text: 'Kopieren' });
    target.replaceChildren(el('div', { class: 'key-reveal' },
      el('p', { class: 'sheet-status', text: `${label} — einmal sichtbar, bitte jetzt sichern:` }),
      el('div', { class: 'key-row' }, input, copy)));
  }

  function showLogin(setup) {
    const intro = el('p', { class: 'sheet-intro' });
    const error = el('p', { class: 'sheet-error', role: 'alert', hidden: true });
    const username = el('input', { id: 'login-user', autocomplete: 'off', required: true, maxlength: '30' });
    const key = el('input', { id: 'login-key', type: 'password', autocomplete: 'off', required: true });
    const submit = el('button', { class: 'primary', type: 'submit' });
    const toggle = el('button', { class: 'linklike', type: 'button' });
    let register = false;
    const paint = () => {
      intro.textContent = setup
        ? 'Ersteinrichtung: Wähle einen Benutzernamen und einen langen Schlüssel für das Admin-Konto. Den Schlüssel sicher aufbewahren.'
        : register
          ? 'Wähle einen Benutzernamen und gib deinen Einladungsschlüssel ein. Der Einladungsschlüssel wird danach dein Zugangsschlüssel.'
          : 'Melde dich mit Benutzername und Schlüssel an.';
      submit.textContent = setup ? 'Admin-Konto anlegen' : register ? 'Konto anlegen' : 'Anmelden';
      key.placeholder = register ? 'Einladungsschlüssel' : 'Schlüssel';
      toggle.textContent = register ? 'Ich habe schon ein Konto' : 'Ich habe eine Einladung';
    };
    toggle.onclick = () => { register = !register; paint(); };
    const form = el('form', { class: 'sheet-form', onsubmit: async event => {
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
      field('login-user', 'Benutzername', username),
      field('login-key', 'Schlüssel', key),
      error, submit, setup ? null : toggle);
    sheet(setup ? 'Ersteinrichtung' : 'Levi’s Piano School', [intro, form], { closable: false });
    paint();
    username.focus();
  }

  const formats = bytes => bytes < 1024 ? `${bytes} B`
    : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} kB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  const dateLabel = iso => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

  function showCatalogue(role) {
    const status = el('p', { class: 'sheet-status', role: 'status' });
    const list = el('ul', { class: 'catalogue' });
    const uploadInput = el('input', { type: 'file', multiple: true, hidden: true,
      accept: '.mid,.midi,.mp3,.wav,.ogg,.m4a,.aac,audio/midi' });
    const upload = el('button', { class: 'subtle', type: 'button', onclick: () => uploadInput.click(), text: 'Hochladen' });
    const dialog = sheet('Katalog', [status, uploadInput, upload, list, adminArea(role)], { wide: true });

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
      refresh();
    });

    async function practice(item) {
      try {
        const res = await fetch(`api/music/${item.id}/file`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        document.dispatchEvent(new CustomEvent('piano:open-score', { detail: { name: item.name, bytes } }));
        dialog.close();
      } catch (cause) { status.textContent = cause.message; }
    }

    function row(item) {
      let audio = null;
      const listen = item.kind === 'midi'
        ? el('button', { class: 'subtle', type: 'button', onclick: () => practice(item), text: 'Üben' })
        : el('button', { class: 'subtle', type: 'button', onclick: () => {
            if (audio) { audio.remove(); audio = null; return; }
            audio = el('audio', { controls: true, preload: 'metadata', src: `api/music/${item.id}/file` });
            li.append(audio);
          }, text: 'Anhören' });
      const remove = item.canDelete
        ? el('button', { class: 'subtle danger', type: 'button', onclick: async () => {
            if (!confirm(`„${item.name}“ für alle löschen?`)) return;
            try { await api(`music/${item.id}`, { method: 'DELETE' }); refresh(); }
            catch (cause) { status.textContent = cause.message; }
          }, text: 'Löschen' }) : null;
      const li = el('li', {},
        el('div', { class: 'catalogue-item' },
          el('div', { class: 'catalogue-name' },
            el('strong', { text: item.name }),
            el('span', { class: 'badge', text: item.kind === 'midi' ? 'MIDI' : 'Audio' })),
          el('div', { class: 'catalogue-actions' }, listen, remove)),
        el('p', { class: 'catalogue-meta', text: `${item.uploadedBy} · ${dateLabel(item.uploadedAt)} · ${formats(item.bytes)}` }));
      return li;
    }

    async function refresh() {
      try {
        const items = await api('music');
        list.replaceChildren(...items.map(item => row(item)));
        if (!items.length) status.textContent = 'Noch keine Dateien — lade die erste hoch, sie ist dann für alle da.';
      } catch (cause) { status.textContent = cause.message; }
    }

    function adminArea(userRole) {
      if (userRole !== 'admin') return null;
      const note = el('input', { id: 'invite-note', maxlength: '100', placeholder: 'Notiz, z. B. „für Levi“' });
      const reveal = el('div');
      const inviteList = el('div', { class: 'admin-rows' });
      const userList = el('div', { class: 'admin-rows' });
      const create = el('button', { class: 'subtle', type: 'button', onclick: async () => {
        try {
          const { key } = await api('admin/invites', { method: 'POST', json: { note: note.value } });
          showKeyOnce('Einladungsschlüssel', key, reveal);
          loadAdmin();
        } catch (cause) { status.textContent = cause.message; }
      }, text: 'Einladung erstellen' });
      const box = el('details', {},
        el('summary', { text: 'Verwaltung (Admin)' }),
        el('div', { class: 'admin-rows' },
          el('div', { class: 'key-row' }, note, create), reveal),
        el('p', { class: 'sheet-intro', text: 'Offene Einladungen' }), inviteList,
        el('p', { class: 'sheet-intro', text: 'Nutzer' }), userList,
        el('a', { class: 'linklike', href: 'api/feedback.md', target: '_blank', text: 'Feedback ansehen' }));

      async function loadAdmin() {
        try {
          const [invites, users] = await Promise.all([api('admin/invites'), api('admin/users')]);
          inviteList.replaceChildren(...invites.map(invite => el('div', { class: 'admin-row' },
            el('span', { class: 'grow', text: `${invite.note || '(ohne Notiz)'} · ${invite.usedBy ? `aktiviert von ${invite.usedBy}` : 'offen'}` }),
            el('button', { class: 'subtle danger', type: 'button', onclick: async () => {
              await api(`admin/invites/${invite.hash}`, { method: 'DELETE' }); loadAdmin();
            }, text: 'Entfernen' }))));
          userList.replaceChildren(...users.map(user => el('div', { class: 'admin-row' },
            el('span', { class: 'grow', text: `${user.username}${user.role === 'admin' ? ' · Admin' : ''}` }),
            el('button', { class: 'subtle', type: 'button', onclick: async () => {
              if (!confirm(`Neuen Schlüssel für ${user.username} erzeugen? Der alte Schlüssel wird ungültig.`)) return;
              const { key } = await api(`admin/users/${encodeURIComponent(user.username)}/reset-key`, { method: 'POST' });
              showKeyOnce(`Neuer Schlüssel für ${user.username}`, key, reveal);
            }, text: 'Neuer Schlüssel' }),
            el('button', { class: 'subtle danger', type: 'button', onclick: async () => {
              if (!confirm(`Nutzer ${user.username} entfernen?`)) return;
              try { await api(`admin/users/${encodeURIComponent(user.username)}`, { method: 'DELETE' }); loadAdmin(); }
              catch (cause) { status.textContent = cause.message; }
            }, text: 'Entfernen' }))));
        } catch (cause) { status.textContent = cause.message; }
      }
      loadAdmin();
      return box;
    }

    refresh();
    return dialog;
  }

  function showFeedback() {
    const text = el('textarea', { rows: '5', maxlength: '5000', placeholder: 'Was gefällt dir? Was fehlt? Was stört?' });
    const status = el('p', { class: 'sheet-status', role: 'status' });
    const submit = el('button', { class: 'primary', type: 'submit', text: 'Abschicken' });
    const form = el('form', { class: 'sheet-form', onsubmit: async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await api('feedback', { method: 'POST', json: { text: text.value } });
        text.value = '';
        status.textContent = 'Danke! Dein Feedback ist angekommen.';
      } catch (cause) { status.textContent = cause.message; }
      submit.disabled = false;
    } },
      text, status, submit);
    sheet('Feedback', [el('p', { class: 'sheet-intro', text: 'Was soll besser werden? Deine Nachricht wird für die Weiterentwicklung gesammelt.' }), form]);
    text.focus();
  }

  function enableHosted(state) {
    if (!state.authed) { showLogin(state.setup); return; }
    $('catalogue').hidden = false;
    $('feedback-btn').hidden = false;
    $('logout').hidden = false;
    $('account').hidden = false;
    $('account').textContent = `Angemeldet als ${state.username}${state.role === 'admin' ? ' · Admin' : ''}`;
    $('privacy').textContent = 'Dateien im Katalog werden auf dem Server gespeichert und sind für alle angemeldeten Nutzer sichtbar.';
    $('catalogue').onclick = () => showCatalogue(state.role);
    $('feedback-btn').onclick = showFeedback;
    $('logout').onclick = async () => {
      try { await api('logout', { method: 'POST' }); } catch { /* reload anyway */ }
      location.reload();
    };
  }

  (async () => {
    try {
      const res = await fetch('api/session', { headers: { accept: 'application/json' } });
      if (!res.ok) return;
      const state = await res.json();
      if (state?.mode !== 'hosted') return;
      enableHosted(state);
    } catch { /* standalone page: hosted features stay hidden */ }
  })();
})();
