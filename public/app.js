/* AB LIVE Patchbay — app core: storage/sync, routing, the builder grid, live modules, inspector. */
(() => {
  'use strict';
  const E = window.Engine, CFG = window.CB_CONFIG || {};
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const str = E.str;

  // ------------------------------------------------------------------ tiny DOM helper
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'selected' || k === 'disabled') el[k] = !!v;
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }
  const opt = (value, label, sel) => h('option', { value, selected: sel }, label == null ? value : label);
  function toast(msg, undo) {
    const t = $('#toast'); t.textContent = msg;
    if (undo) t.append(h('button', { class: 'toast-undo', onclick: () => { undo(); t.classList.remove('show'); } }, 'Undo'));
    t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), undo ? 6000 : 2200);
  }
  function modal(title, body, { wide } = {}) {
    $('#modal-title').textContent = title;
    const b = $('#modal-body'); b.innerHTML = ''; b.append(body);
    $('#modal .modal-box').classList.toggle('wide', !!wide);
    $('#modal').hidden = false;
    return () => { $('#modal').hidden = true; };
  }
  $('#modal-x').onclick = () => { $('#modal').hidden = true; };
  $('#modal').addEventListener('pointerdown', (e) => { if (e.target.id === 'modal') $('#modal').hidden = true; });
  async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { const t = h('textarea', { value: text }); document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); toast('Copied'); } }
  function download(name, text, type = 'application/json') { const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name }); document.body.append(a); a.click(); a.remove(); }
  const keyed = new Map();   // key → { t: timer, fn }
  function later(key, fn, ms) {
    const old = keyed.get(key); if (old) clearTimeout(old.t);
    keyed.set(key, { fn, t: setTimeout(() => { keyed.delete(key); fn(); }, ms) });
  }
  // run every waiting save now (page hidden, closed or reloaded) so nothing typed is lost
  function flushAll() { for (const [k, x] of [...keyed]) { clearTimeout(x.t); keyed.delete(k); try { x.fn(); } catch { /* */ } } }
  window.addEventListener('pagehide', flushAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(); });
  const typing = () => { const a = document.activeElement; return a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable); };

  // ================================================================== STORAGE / SYNC
  // hosted: Firebase Realtime Database (REST + EventSource)  ·  local: node server.js  ·  browser: localStorage
  function firebaseStore() {
    const DB = CFG.databaseURL.replace(/\/+$/, ''), ROOT = CFG.root || 'patchbay';
    const url = (id, sub) => `${DB}/${ROOT}/${id}${sub ? '/' + sub : ''}.json`;
    const parse = (s) => { try { return typeof s === 'string' ? JSON.parse(s) : s; } catch { return null; } };
    const ok = async (r) => { if (!r.ok) throw new Error((await r.text().catch(() => '')) || r.statusText); return r; };
    return {
      kind: 'hosted', label: 'Online',
      async probe() { const r = await fetch(`${DB}/${ROOT}.json?shallow=true`); if (!r.ok) throw new Error(r.status === 401 ? 'Permission denied — publish database.rules.json' : r.statusText); },
      async list() {
        const keys = Object.keys((await (await ok(await fetch(`${DB}/${ROOT}.json?shallow=true`))).json()) || {});
        return Promise.all(keys.map(async (id) => ({ id, ...((await (await fetch(url(id, 'meta'))).json()) || {}) })));
      },
      async load(id) {
        const [p, v] = await Promise.all([fetch(url(id, 'project')).then((r) => r.json()), fetch(url(id, 'values')).then((r) => r.json())]);
        if (!p) return null;
        const values = {}; for (const [k, s] of Object.entries(v || {})) values[k] = parse(s);
        return { project: parse(p), values };
      },
      async create(project, values) {
        const vals = {}; for (const [k, s] of Object.entries(values || {})) vals[k] = JSON.stringify(s);
        await ok(await fetch(url(project.id), { method: 'PUT', body: JSON.stringify({ project: JSON.stringify(project), values: vals, meta: meta(project) }) }));
      },
      async saveProject(p) { await ok(await fetch(url(p.id), { method: 'PATCH', keepalive: true, body: JSON.stringify({ project: JSON.stringify(p), meta: meta(p) }) })); },
      async saveValues(id, patch) { const b = {}; for (const [k, v] of Object.entries(patch)) b[k] = v === undefined ? null : JSON.stringify(v); await ok(await fetch(url(id, 'values'), { method: 'PATCH', keepalive: true, body: JSON.stringify(b) })); },
      async pushFeed(p, values) {
        if (A.stale || A.binned) return;   // a newer Patchbay is writing this feed, or it's in the bin
        const cols = E.buildColumns(p, values);
        await fetch(url(p.id), { method: 'PATCH', body: JSON.stringify({ engine: E.VERSION, table: JSON.stringify(E.buildTable(p, values, Date.now(), cols)), data: JSON.stringify(E.buildData(p, values, Date.now(), cols)), output: E.buildOutput(p, values, Date.now(), cols) }) });
      },
      // Delete = move to the bin (kept 30 days). Forever = really gone.
      async remove(id) { await ok(await fetch(url(id, 'meta'), { method: 'PATCH', body: JSON.stringify({ deleted: Date.now() }) })); },
      async restore(id) { await ok(await fetch(url(id, 'meta'), { method: 'PATCH', body: JSON.stringify({ deleted: null, updated: Date.now() }) })); },
      async purge(id) { await fetch(url(id), { method: 'DELETE' }); },
      subscribe(id, onProject, onValues, onState) {
        const es1 = new EventSource(url(id, 'project')), es2 = new EventSource(url(id, 'values')), es3 = new EventSource(url(id, 'engine'));
        es3.addEventListener('put', (e) => { const d = JSON.parse(e.data); if (d.path === '/' && Number(d.data) > E.VERSION) outdated(); });
        es1.addEventListener('put', (e) => { const d = JSON.parse(e.data); if (d.path === '/') onProject(d.data ? parse(d.data) : null); });
        const val = (e, merge) => {
          const d = JSON.parse(e.data);
          if (d.path === '/') { const o = {}; for (const [k, s] of Object.entries(d.data || {})) o[k] = parse(s); onValues(o, merge || false); }
          else onValues({ [d.path.slice(1).split('/')[0]]: parse(d.data) }, true);
        };
        es2.addEventListener('put', (e) => val(e, false)); es2.addEventListener('patch', (e) => val(e, true));
        for (const es of [es1, es2]) { es.onerror = () => onState(false); es.onopen = () => onState(true); }
        return () => { es1.close(); es2.close(); es3.close(); };
      },
      feedURL(id, name = 'output') { return CFG.feedURL ? `${CFG.feedURL.replace(/\/+$/, '')}/c/${id}/${name}.json` : `${DB}/${ROOT}/${id}/output.json`; },
    };
  }
  function serverStore() {
    const j = async (r) => { if (!r.ok) throw new Error(await r.text()); return r.json(); };
    const send = (u, method, body) => fetch(u, { method, keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(j);
    return {
      kind: 'local', label: 'Local server',
      async probe() { const i = await j(await fetch('api/info')); this.info = i; },
      list: async () => j(await fetch('api/list')),
      load: async (id) => { const r = await fetch('api/c/' + id); return r.ok ? r.json() : null; },
      create: (p, values) => send('api/c/' + p.id, 'PUT', { project: p, values }),
      saveProject: (p) => send('api/c/' + p.id + '/project', 'PUT', { project: p }),
      saveValues: (id, patch) => send('api/c/' + id + '/values', 'PATCH', { values: patch }),
      pushFeed: async () => {},
      remove: (id) => fetch('api/c/' + id, { method: 'DELETE' }),
      restore: (id) => fetch('api/c/' + id + '?restore=1', { method: 'POST' }),
      purge: (id) => fetch('api/c/' + id + '?forever=1', { method: 'DELETE' }),
      subscribe(id, onProject, onValues, onState) {
        const es = new EventSource('api/c/' + id + '/events');
        es.onmessage = (e) => { const d = JSON.parse(e.data); if (d.project) onProject(d.project); if (d.values) onValues(d.values, !!d.merge); };
        es.onerror = () => onState(false); es.onopen = () => onState(true);
        return () => es.close();
      },
      feedURL(id, name = 'output') { return new URL(`c/${id}/${name}.json`, location.href).href; },
    };
  }
  function browserStore() {
    const K = 'abcb.c.', bc = 'BroadcastChannel' in window ? new BroadcastChannel('abcb') : null;
    const get = (id) => { try { return JSON.parse(localStorage.getItem(K + id)); } catch { return null; } };
    const put = (id, o) => { try { localStorage.setItem(K + id, JSON.stringify(o)); } catch { /* storage full / blocked */ } };
    const mem = {};
    return {
      kind: 'browser', label: 'This browser',
      async probe() {},
      async list() {
        const out = [];
        try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(K)) { const o = get(k.slice(K.length)); if (o && o.project) out.push({ id: o.project.id, ...meta(o.project) }); } } } catch { /* no storage */ }
        for (const o of Object.values(mem)) if (!out.some((x) => x.id === o.project.id)) out.push({ id: o.project.id, ...meta(o.project) });
        return out;
      },
      async load(id) { return get(id) || mem[id] || null; },
      async create(p, values) { mem[p.id] = { project: p, values }; put(p.id, mem[p.id]); },
      async saveProject(p) { const o = get(p.id) || mem[p.id] || { values: {} }; o.project = p; mem[p.id] = o; put(p.id, o); bc && bc.postMessage({ id: p.id, project: p }); },
      async saveValues(id, patch) { const o = get(id) || mem[id] || {}; o.values = { ...(o.values || {}), ...patch }; mem[id] = o; put(id, o); bc && bc.postMessage({ id, values: patch }); },
      async pushFeed() {},
      async remove(id) { delete mem[id]; try { localStorage.removeItem(K + id); } catch { /* */ } },
      subscribe(id, onProject, onValues, onState) {
        onState(true);
        if (!bc) return () => {};
        const fn = (e) => { if (e.data.id !== id) return; if (e.data.project) onProject(e.data.project); if (e.data.values) onValues(e.data.values, true); };
        bc.addEventListener('message', fn);
        return () => bc.removeEventListener('message', fn);
      },
      feedURL() { return ''; },
    };
  }
  function meta(p) { return { name: p.name, updated: Date.now(), modules: p.pages.reduce((a, pg) => a + pg.modules.length, 0), pages: p.pages.length }; }

  async function pickStore() {
    const notes = [];
    if (CFG.databaseURL) { const s = firebaseStore(); try { await s.probe(); return { s }; } catch (e) { notes.push('Online database unavailable: ' + e.message); } }
    if (location.protocol.startsWith('http')) { const s = serverStore(); try { await s.probe(); return { s, notes }; } catch { /* not the local server */ } }
    return { s: browserStore(), notes };
  }

  // ================================================================== STATE
  const A = {
    store: null, id: null, project: null, values: {}, mode: 'live', tab: 'control', page: null, sel: null,
    cols: [], hist: [], fut: [], localProjectAt: 0, localValAt: {}, unsub: null, online: false,
  };
  const panels = {};   // filled by panels.js

  function rebuildCols() { A.cols = E.buildColumns(A.project, A.values, Date.now()); }
  function feedSoon() { later('feed', () => { if (A.project) A.store.pushFeed(A.project, A.values).catch(() => {}); }, 120); }

  // project (config) change
  function commit(mutate, { render = 'all', history = true } = {}) {
    if (history) { A.hist.push(JSON.stringify(A.project)); if (A.hist.length > 60) A.hist.shift(); A.fut = []; }
    if (mutate) mutate(A.project);
    A.localProjectAt = Date.now();
    later('saveProject', () => A.store.saveProject(A.project).then(() => setSync(true)).catch((e) => setSync(false, e.message)), 250);
    rebuildCols(); feedSoon(); applyTheme();
    if (render === 'all') renderTab();
    else if (render === 'canvas') { renderCanvas(); }
    $('#ctl-name').textContent = A.project.name;
  }
  function undo(redo) {
    const from = redo ? A.fut : A.hist, to = redo ? A.hist : A.fut;
    if (!from.length) return toast(redo ? 'Nothing to redo' : 'Nothing to undo');
    to.push(JSON.stringify(A.project));
    A.project = E.sanitizeProject(JSON.parse(from.pop()));
    commit(null, { history: false });
    toast(redo ? 'Redone' : 'Undone');
  }

  // live value change
  function setValue(id, val, { quiet = false } = {}) {
    A.values[id] = val;
    A.localValAt[id] = Date.now();
    later('val:' + id, () => A.store.saveValues(A.id, { [id]: A.values[id] }).then(() => setSync(true)).catch((e) => setSync(false, e.message)), quiet ? 150 : 40);
    rebuildCols(); feedSoon();
    refreshModules(quiet ? id : null);
  }
  const val = (m) => E.valueOf(m, A.values);

  function setSync(ok, msg) {
    const c = $('#st-sync');
    c.className = 'chip ' + (ok ? 'ok' : 'warn');
    c.textContent = ok ? A.store.label : 'Not saved';
    c.title = msg || (ok ? 'Changes are saved' + (A.store.kind === 'browser' ? ' in this browser only' : ' and shared with everyone on this link') : '');
  }

  // ================================================================== ROUTING
  const params = () => new URLSearchParams(location.search);
  async function boot() {
    const { s, notes } = await pickStore();
    A.store = s;
    if (notes && notes.length && s.kind === 'browser') banner(notes.join(' · ') + ' — working in this browser only.');
    const id = params().get('c');
    if (id) return openController(id);
    showHome();
  }
  // this tab is running older code than another tab on the same controller
  function outdated() {
    if (A.stale) return;
    A.stale = true;
    const b = $('#banner'); b.hidden = false; b.innerHTML = '';
    b.append('Patchbay has been updated. This tab is paused so it doesn’t overwrite the new vMix feed. ', h('button', { class: 'btn sm primary', onclick: () => location.reload() }, 'Reload now'));
  }
  function banner(text) { const b = $('#banner'); b.textContent = text; b.hidden = !text; }

  async function openController(id) {
    let d = null;
    try { d = await A.store.load(id); } catch (e) { toast(e.message); }
    if (!d || !d.project) { toast('That controller was not found'); history.replaceState(null, '', location.pathname); return showHome(); }
    A.binned = false;
    A.id = id; A.project = E.sanitizeProject(d.project); A.values = d.values || {}; A.hist = []; A.fut = [];
    A.page = A.project.pages[0].id; A.sel = null;
    document.body.classList.remove('home');
    $('#ctl-name').textContent = A.project.name;
    document.title = `${A.project.name} — AB LIVE Patchbay`;
    rebuildCols(); applyTheme(); setSync(true);
    if (A.unsub) A.unsub();
    A.unsub = A.store.subscribe(id, onRemoteProject, onRemoteValues, (ok) => { A.online = ok; if (!ok) setSync(false, 'Reconnecting…'); else setSync(true); });
    setTab(params().get('tab') || 'control');
    feedSoon();
    if (A.store.restore) A.store.list().then((l) => { const me = l.find((c) => c.id === id); if (me && me.deleted) { const b = $('#banner'); b.hidden = false; b.innerHTML = ''; b.append('This controller is in the bin, so it isn’t updating its vMix feed. ', h('button', { class: 'btn sm primary', onclick: async () => { await A.store.restore(id); A.binned = false; b.hidden = true; feedSoon(); toast('Restored'); } }, 'Restore')); A.binned = true; } }).catch(() => {});
  }
  function onRemoteProject(p) {
    if (p === null && A.id) {   // deleted somewhere else: stop, so this tab doesn't bring parts of it back
      const gone = A.project ? A.project.name : 'This controller';
      if (A.unsub) { A.unsub(); A.unsub = null; }
      A.project = null; history.replaceState(null, '', location.pathname); showHome(); toast(`${gone} was deleted`);
      return;
    }
    if (!p || Date.now() - A.localProjectAt < 1500) return;
    const s = JSON.stringify(E.sanitizeProject(p));
    if (s === JSON.stringify(A.project)) return;
    A.project = JSON.parse(s);
    if (!A.project.pages.some((pg) => pg.id === A.page)) A.page = A.project.pages[0].id;
    rebuildCols(); applyTheme(); $('#ctl-name').textContent = A.project.name;
    if (A.tab === 'control') renderCanvas(); else if (!typing()) renderTab();
  }
  function onRemoteValues(vals, merge) {
    let changed = false;
    if (!merge) { for (const k of Object.keys(A.values)) if (!(k in vals) && !(Date.now() - (A.localValAt[k] || 0) < 1500)) { delete A.values[k]; changed = true; } }
    for (const [k, v] of Object.entries(vals || {})) {
      if (Date.now() - (A.localValAt[k] || 0) < 1500) continue;
      if (JSON.stringify(A.values[k]) === JSON.stringify(v)) continue;
      if (v == null) delete A.values[k]; else A.values[k] = v;
      changed = true;
    }
    if (changed) { rebuildCols(); refreshModules(); if (A.tab === 'link' && panels.linkRefresh) panels.linkRefresh(); }
  }

  // ================================================================== HOME (all controllers)
  async function showHome() {
    if (A.unsub) { A.unsub(); A.unsub = null; }
    A.id = null; A.project = null;
    document.body.classList.add('home');
    document.title = 'Patchbay — AB LIVE';
    $('#ctl-name').textContent = '';
    applyTheme();
    const main = $('#main'); main.innerHTML = '';
    const listEl = h('div', { class: 'home-list' }, h('div', { class: 'dim' }, 'Loading…'));
    main.append(h('div', { class: 'home' },
      h('div', { class: 'home-hero' },
        h('h1', null, 'Patchbay'),
        h('p', null, 'Build a controller from modules, run the show from any browser, and feed vMix a live JSON Data Source that ', h('b', null, 'AutoLink'), ' links by itself.'),
        h('div', { class: 'chip ' + (A.store.kind === 'browser' ? 'warn' : 'ok') }, A.store.kind === 'hosted' ? 'Online — shared with anyone who has the link' : A.store.kind === 'local' ? 'Local server — shared on your network' : 'Saved in this browser only')),
      h('h2', { class: 'home-h' }, 'Your controllers'), listEl,
      h('h2', { class: 'home-h' }, 'Start a new controller'),
      h('div', { class: 'tpl-grid' }, Object.entries(E.TEMPLATES).map(([k, t]) => h('button', { class: 'tpl', onclick: () => createFrom(k) },
        h('span', { class: 'tpl-name' }, t.name), h('span', { class: 'tpl-desc' }, t.desc)))),
      h('div', { class: 'home-foot' }, h('button', { class: 'btn ghost sm', onclick: importBackup }, 'Import a backup (.json)…'))));
    let list = [];
    try { list = await A.store.list(); } catch (e) { listEl.innerHTML = ''; listEl.append(h('div', { class: 'dim' }, 'Could not load the list: ' + e.message)); return; }
    listEl.innerHTML = '';
    const DAY = 86400000, soft = !!A.store.restore;
    // the bin: anything deleted over 30 days ago goes for good
    for (const c of list) if (c.deleted && Date.now() - c.deleted > 30 * DAY) { A.store.purge(c.id).catch(() => {}); c.gone = true; }
    const live = list.filter((c) => !c.deleted && c.name), bin = list.filter((c) => c.deleted && !c.gone && c.name);
    if (!live.length) listEl.append(h('div', { class: 'empty' }, 'No controllers yet — pick a starting point below.'));
    live.sort((a, b) => (b.updated || 0) - (a.updated || 0)).forEach((c) => listEl.append(h('div', { class: 'ctl-card' },
      h('a', { class: 'ctl-open', href: '?c=' + c.id }, h('span', { class: 'ctl-title' }, c.name || c.id), h('span', { class: 'dim' }, `${c.pages || 1} page${c.pages === 1 ? '' : 's'} · ${c.modules || 0} modules${c.updated ? ' · ' + new Date(c.updated).toLocaleString() : ''}`)),
      h('div', { class: 'ctl-actions' },
        h('button', { class: 'btn sm ghost', onclick: () => duplicate(c.id) }, 'Duplicate'),
        h('button', { class: 'btn sm ghost danger', onclick: async () => {
          if (!confirm(soft ? `Move "${c.name}" to the bin? You can restore it for 30 days.` : `Delete "${c.name}"? Everyone using its link loses it.`)) return;
          await A.store.remove(c.id); showHome();
          if (soft) toast(`"${c.name}" moved to the bin`, async () => { await A.store.restore(c.id); showHome(); });
        } }, 'Delete')))));
    if (bin.length) {
      listEl.append(h('h3', { class: 'bin-h' }, 'Bin', h('span', { class: 'dim small' }, ' · restorable for 30 days')));
      bin.sort((a, b) => b.deleted - a.deleted).forEach((c) => listEl.append(h('div', { class: 'ctl-card binned' },
        h('div', { class: 'ctl-open' }, h('span', { class: 'ctl-title' }, c.name), h('span', { class: 'dim' }, `Deleted ${new Date(c.deleted).toLocaleString()} · ${Math.max(0, 30 - Math.floor((Date.now() - c.deleted) / DAY))} days left`)),
        h('div', { class: 'ctl-actions' },
          h('button', { class: 'btn sm', onclick: async () => { await A.store.restore(c.id); toast(`"${c.name}" restored`); showHome(); } }, 'Restore'),
          h('button', { class: 'btn sm ghost danger', onclick: async () => { if (confirm(`Delete "${c.name}" forever? This can't be undone.`)) { await A.store.purge(c.id); showHome(); } } }, 'Delete forever')))));
    }
  }
  async function createFrom(key, data) {
    const d = data || E.TEMPLATES[key].make();
    d.project = E.sanitizeProject(d.project);
    if (!data) d.project.id = E.uid('c');
    try { await A.store.create(d.project, d.values || {}); } catch (e) { return toast('Could not create: ' + e.message); }
    location.search = '?c=' + d.project.id;
  }
  async function duplicate(id) {
    const d = await A.store.load(id);
    if (!d) return;
    d.project.id = E.uid('c'); d.project.name += ' (copy)';
    createFrom(null, d);
  }
  function importBackup() {
    const inp = h('input', { type: 'file', accept: '.json,application/json' });
    inp.onchange = async () => {
      try {
        const d = JSON.parse(await inp.files[0].text());
        if (!d.project) throw new Error('Not a controller backup');
        d.project.id = E.uid('c');
        createFrom(null, d);
      } catch (e) { toast(e.message); }
    };
    inp.click();
  }

  // ================================================================== TABS / MODE
  function setTab(t) {
    if (!A.project) return;
    A.tab = panels[t] || t === 'control' ? t : 'control';
    $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === A.tab));
    document.body.dataset.tab = A.tab;
    renderTab();
  }
  function renderTab() {
    if (!A.project) return;
    if (A.tab === 'control') return renderControl();
    const main = $('#main'); main.innerHTML = '';
    main.append(panels[A.tab]());
  }
  $('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); };
  function setMode(m) {
    A.mode = m;
    document.body.classList.toggle('mode-edit', m === 'edit'); document.body.classList.toggle('mode-live', m !== 'edit');
    $$('#modeswitch button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    if (m !== 'edit') A.sel = null;
    if (A.tab !== 'control') setTab('control'); else renderControl();
  }
  $('#modeswitch').onclick = (e) => { const b = e.target.closest('button'); if (b && A.project) setMode(b.dataset.mode); };
  document.addEventListener('keydown', (e) => {
    if (!A.project) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && A.mode === 'edit' && !typing()) { e.preventDefault(); undo(e.shiftKey); return; }
    if (typing() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'e' || e.key === 'E') setMode(A.mode === 'edit' ? 'live' : 'edit');
    if ((e.key === 'Delete' || e.key === 'Backspace') && A.mode === 'edit' && A.sel) { removeModule(A.sel); }
    if (e.key === 'Escape' && A.sel) { A.sel = null; renderControl(); }
  });

  // ================================================================== THEME
  const THEMES = {
    ablive: { name: 'AB LIVE', accent: '#E3141F', bg: '#06080C', panel: '#0E1117', text: '#F2F2F2', glow: '#2E62B4' },
    blkmkt: { name: 'BLK MKT', accent: '#F2F2F2', bg: '#000000', panel: '#0D0D0D', text: '#F2F2F2', glow: '' , accentInk: '#000000' },
    neon: { name: 'Neon', accent: '#B44CFF', bg: '#0A0612', panel: '#140D22', text: '#F4EEFF', glow: '#7B2CFF' },
    ocean: { name: 'Ocean', accent: '#1EC8E6', bg: '#04121A', panel: '#0A1D28', text: '#EAF7FB', glow: '#0F6C8C', accentInk: '#02161D' },
    ember: { name: 'Ember', accent: '#FF7A1A', bg: '#0F0A07', panel: '#1A120C', text: '#FFF4EA', glow: '#8C3A0F' },
    pitch: { name: 'Pitch', accent: '#2BB673', bg: '#06100B', panel: '#0C1A13', text: '#EFFBF4', glow: '#14603A' },
    light: { name: 'Daylight', accent: '#E3141F', bg: '#EEF0F3', panel: '#FFFFFF', text: '#14161A', glow: '', light: true },
  };
  function mix(a, b, t) {
    const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    try { const x = p(a), y = p(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); } catch { return a; }
  }
  function applyTheme() {
    const r = document.documentElement.style;
    const t = (A.project && A.project.theme) || { preset: 'ablive' };
    const base = THEMES[t.preset] || THEMES.ablive;
    const T = { ...base, ...Object.fromEntries(Object.entries(t).filter(([k, v]) => v !== '' && v != null && k !== 'preset')) };
    const light = !!T.light;
    const set = (k, v) => r.setProperty(k, v);
    set('--accent', T.accent); set('--accent-ink', T.accentInk || (light ? '#fff' : (parseInt(T.accent.slice(1, 3), 16) * 0.3 + parseInt(T.accent.slice(3, 5), 16) * 0.59 + parseInt(T.accent.slice(5, 7), 16) * 0.11 > 170 ? '#000' : '#fff')));
    set('--accent-soft', T.accent + '29');
    set('--bg', T.bg); set('--panel', T.panel);
    set('--panel2', mix(T.panel, T.text, light ? 0.03 : 0.04)); set('--raise', mix(T.panel, T.text, light ? 0.06 : 0.08)); set('--field', light ? '#F7F8FA' : mix(T.bg, '#000000', 0.2));
    set('--line', mix(T.panel, T.text, light ? 0.12 : 0.07)); set('--line2', mix(T.panel, T.text, light ? 0.2 : 0.12)); set('--line3', mix(T.panel, T.text, light ? 0.3 : 0.2));
    set('--text', T.text); set('--text2', mix(T.text, T.panel, 0.1)); set('--muted', mix(T.text, T.panel, 0.32)); set('--dim', mix(T.text, T.panel, 0.45));
    set('--glow', T.glow ? T.glow + '47' : 'transparent');
    set('--r', (t.radius != null && t.radius !== '' ? t.radius : 6) + 'px');
    set('--row', ({ compact: 36, normal: 44, touch: 56 })[t.density || 'normal'] + 'px');
    set('--scale', (t.scale || 100) / 100);
    const fonts = { barlow: ["'Barlow Condensed', 'Arial Narrow', sans-serif", "'Barlow', 'Segoe UI', system-ui, sans-serif"], inter: ["'Inter', system-ui, sans-serif", "'Inter', system-ui, sans-serif"], system: ['system-ui, sans-serif', 'system-ui, sans-serif'], mono: ["'JetBrains Mono', monospace", "'JetBrains Mono', monospace"] };
    const f = fonts[t.font || 'barlow'] || fonts.barlow;
    set('--display', f[0]); set('--body', f[1]);
    document.body.classList.toggle('light', light);
    document.body.dataset.heads = t.heads || 'bar';
    $('meta[name=theme-color]') || document.head.append(h('meta', { name: 'theme-color', content: T.bg }));
  }

  // ================================================================== CONTROL TAB (pages + grid)
  const curPage = () => A.project.pages.find((p) => p.id === A.page) || A.project.pages[0];

  function renderControl() {
    const main = $('#main'); main.innerHTML = '';
    const pg = curPage(); A.page = pg.id;
    const edit = A.mode === 'edit';
    const pagebar = h('div', { class: 'pagebar' },
      h('div', { class: 'pages' }, A.project.pages.map((p, i) => h('div', { class: 'page-tab' + (p.id === pg.id ? ' on' : ''), onclick: () => { A.page = p.id; A.sel = null; renderControl(); }, ondblclick: () => edit && renamePage(p) },
        h('span', null, p.name),
        edit && p.id === pg.id ? [
          i > 0 ? h('button', { class: 'pt-btn', title: 'Move left', onclick: (e) => { e.stopPropagation(); movePage(p, -1); } }, '‹') : null,
          i < A.project.pages.length - 1 ? h('button', { class: 'pt-btn', title: 'Move right', onclick: (e) => { e.stopPropagation(); movePage(p, 1); } }, '›') : null,
          h('button', { class: 'pt-btn', title: 'Rename', onclick: (e) => { e.stopPropagation(); renamePage(p); } }, '✎'),
          A.project.pages.length > 1 ? h('button', { class: 'pt-btn', title: 'Delete page', onclick: (e) => { e.stopPropagation(); if (confirm(`Delete page "${p.name}" and its ${p.modules.length} modules?`)) commit((P) => { P.pages = P.pages.filter((x) => x.id !== p.id); }); } }, '×') : null,
        ] : null)),
        edit ? h('button', { class: 'page-add', onclick: addPage }, '+ Page') : null),
      h('div', { class: 'pagebar-right' },
        A.project.profiles.length ? h('label', { class: 'profile-pick', title: 'Switches {ROOT} in every folder path — handy when the show moves between machines' }, h('span', null, 'Machine'),
          h('select', { onchange: (e) => commit((P) => { P.settings.profile = e.target.value; }, { render: 'canvas' }) },
            A.project.profiles.map((r) => opt(r.id, r.name, r.id === A.project.settings.profile || (!A.project.settings.profile && r === A.project.profiles[0]))))) : null,
        edit ? h('span', { class: 'dim small' }, 'Drag a header to move · corner to resize · E for live mode') : null));
    const wrap = h('div', { class: 'builder' + (edit ? ' editing' : '') });
    if (edit) wrap.append(renderPalette());
    const canvasWrap = h('div', { class: 'canvas-wrap' }, h('div', { class: 'canvas', id: 'canvas' }));
    wrap.append(canvasWrap);
    if (edit) wrap.append(h('aside', { class: 'inspector', id: 'inspector' }));
    main.append(pagebar, wrap);
    renderCanvas();
    if (edit) renderInspector();
  }
  function renamePage(p) { const n = prompt('Page name', p.name); if (n && n.trim()) commit((P) => { P.pages.find((x) => x.id === p.id).name = n.trim(); }); }
  function movePage(p, d) { commit((P) => { const i = P.pages.findIndex((x) => x.id === p.id); const [x] = P.pages.splice(i, 1); P.pages.splice(i + d, 0, x); }); }
  function addPage() { const id = E.uid('p'); commit((P) => { P.pages.push({ id, name: 'Page ' + (P.pages.length + 1), modules: [] }); }, { render: 'none' }); A.page = id; renderControl(); }

  function renderPalette() {
    const pal = h('aside', { class: 'palette' }, h('div', { class: 'pal-title' }, 'Add a module'));
    for (const cat of E.CATEGORIES) {
      pal.append(h('div', { class: 'pal-cat' }, cat));
      for (const [type, T] of Object.entries(E.TYPES)) if (T.cat === cat) pal.append(h('button', { class: 'pal-item', title: T.desc, onclick: () => addModule(type) }, h('span', { class: 'pal-ic' }, T.icon), h('span', null, h('b', null, T.name), h('small', null, T.desc))));
    }
    return pal;
  }
  function addModule(type, at) {
    const d = E.defaultsFor(type), pg = curPage();
    const y = at ? at.y : pg.modules.reduce((a, m) => Math.max(a, m.y + m.h), 0);
    const used = new Set(A.cols.map((c) => c.name));
    let key = d.cfg.key;
    if (key) { let n = 2; while ([...used].some((c) => c === key || c.startsWith(key + '_'))) key = `${d.cfg.key}_${n++}`; }
    const m = { id: E.uid(), type, x: at ? at.x : 0, y, w: d.w, h: d.h, color: '', cfg: { ...d.cfg, key: key || d.cfg.key } };
    commit((P) => { P.pages.find((p) => p.id === pg.id).modules.push(m); settle(P.pages.find((p) => p.id === pg.id).modules, m.id); }, { render: 'none' });
    A.sel = m.id; renderControl();
    setTimeout(() => { const el = document.querySelector(`[data-mod="${m.id}"]`); el && el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 30);
  }
  function removeModule(id) {
    commit((P) => { for (const pg of P.pages) pg.modules = pg.modules.filter((m) => m.id !== id); }, { render: 'none' });
    A.sel = null; renderControl(); toast('Module removed — Ctrl+Z to undo');
  }
  function duplicateModule(id) {
    const m = E.findModule(A.project, id); if (!m) return;
    const copyM = E.clone(m); copyM.id = E.uid(); copyM.y = m.y + m.h; copyM.cfg.key = (m.cfg.key || 'COPY') + '_2';
    if (copyM.cfg.rename) copyM.cfg.rename = {};
    commit((P) => { const pg = P.pages.find((p) => p.modules.some((x) => x.id === id)); pg.modules.push(copyM); settle(pg.modules, copyM.id); }, { render: 'none' });
    if (A.values[id] !== undefined) setValue(copyM.id, E.clone(A.values[id]));
    A.sel = copyM.id; renderControl();
  }
  // push overlapping modules down so nothing sits on top of anything else
  function settle(mods, fixedId) {
    const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const fixed = mods.find((m) => m.id === fixedId);
    const others = mods.filter((m) => m !== fixed).sort((a, b) => a.y - b.y || a.x - b.x);
    const placed = fixed ? [fixed] : [];
    for (const m of others) { m.x = Math.max(0, Math.min(12 - m.w, m.x)); while (placed.some((p) => hit(p, m))) m.y++; placed.push(m); }
  }

  function renderCanvas() {
    const cv = $('#canvas'); if (!cv) return;
    const pg = curPage();
    cv.innerHTML = '';
    const ctx = E.makeCtx(A.project, A.values, Date.now());
    const mods = [...pg.modules].sort((a, b) => a.y - b.y || a.x - b.x);
    const rows = mods.reduce((a, m) => Math.max(a, m.y + m.h), 0);
    cv.style.setProperty('--rows', Math.max(rows + (A.mode === 'edit' ? 4 : 0), 1));
    if (!mods.length) cv.append(h('div', { class: 'canvas-empty' }, A.mode === 'edit' ? 'This page is empty. Pick a module on the left to add it.' : h('span', null, 'This page is empty. Switch to ', h('button', { class: 'linkish', onclick: () => setMode('edit') }, 'Edit'), ' to add modules.')));
    for (const m of mods) cv.append(moduleCard(m, ctx));
  }
  function place(el, m) { el.style.gridColumn = `${m.x + 1} / span ${m.w}`; el.style.gridRow = `${m.y + 1} / span ${m.h}`; el.style.order = m.y * 100 + m.x; }

  function moduleCard(m, ctx) {
    const T = E.TYPES[m.type], edit = A.mode === 'edit';
    const card = h('section', { class: `mod t-${m.type}` + (A.sel === m.id ? ' sel' : '') + (m.type === 'heading' ? ' bare' : ''), 'data-mod': m.id });
    place(card, m);
    if (m.color) card.style.setProperty('--mod-accent', m.color);
    const label = m.type === 'heading' ? '' : m.cfg.label || T.name;
    if (m.type !== 'heading' || edit) {
      const keys = m.type === 'heading' ? '' : A.cols.filter((c) => c.module === m.id).length;
      card.append(h('header', { class: 'mod-head', onpointerdown: edit ? (e) => startDrag(e, m, 'move') : null },
        h('span', { class: 'mod-label' }, edit && m.type === 'heading' ? 'Heading' : label),
        m.type !== 'heading' && m.cfg.key ? h('span', { class: 'mod-key', title: `${keys} output column${keys === 1 ? '' : 's'}` }, m.cfg.key) : null,
        edit ? h('span', { class: 'mod-tools' },
          h('button', { title: 'Settings', onpointerdown: (e) => e.stopPropagation(), onclick: () => { A.sel = m.id; renderControl(); } }, '⚙'),
          h('button', { title: 'Duplicate', onpointerdown: (e) => e.stopPropagation(), onclick: () => duplicateModule(m.id) }, '⧉'),
          h('button', { title: 'Delete', onpointerdown: (e) => e.stopPropagation(), onclick: () => removeModule(m.id) }, '×')) : null));
    }
    const body = h('div', { class: 'mod-body' });
    try { body.append(RENDER[m.type](m, val(m), ctx)); } catch (e) { body.append(h('div', { class: 'err' }, 'Module error: ' + e.message)); }
    card.append(body);
    if (edit) {
      card.addEventListener('pointerdown', (e) => { if (A.sel !== m.id && !e.target.closest('input,select,textarea,button')) { A.sel = m.id; $$('.mod.sel').forEach((x) => x.classList.remove('sel')); card.classList.add('sel'); renderInspector(); } });
      card.append(h('div', { class: 'mod-resize', title: 'Resize', onpointerdown: (e) => startDrag(e, m, 'size') }));
    }
    return card;
  }

  // re-render module bodies after a value change (skips the module being typed in)
  let refreshQueued = false, refreshSkip = null;
  function refreshModules(skipId) {
    refreshSkip = skipId || null;
    if (refreshQueued) return;
    refreshQueued = true;
    requestAnimationFrame(() => {
      refreshQueued = false;
      if (A.tab !== 'control') return;
      const ctx = E.makeCtx(A.project, A.values, Date.now());
      for (const card of $$('#canvas .mod')) {
        const id = card.dataset.mod;
        if (id === refreshSkip || card.contains(document.activeElement) && typing()) continue;
        const m = E.findModule(A.project, id); if (!m) continue;
        const body = card.querySelector('.mod-body');
        const sc = body.scrollTop;
        body.innerHTML = '';
        try { body.append(RENDER[m.type](m, val(m), ctx)); } catch (e) { body.append(h('div', { class: 'err' }, e.message)); }
        body.scrollTop = sc;
      }
      if (A.mode === 'edit') renderOutputsPreview();
    });
  }

  // ------------------------------------------------------------------ drag / resize
  function startDrag(e, m, kind) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const cv = $('#canvas'), card = e.target.closest('.mod');
    const rect = cv.getBoundingClientRect(), cs = getComputedStyle(cv);
    const gap = parseFloat(cs.columnGap) || 12, rowH = parseFloat(cs.getPropertyValue('--row')) || 44;
    const colW = (rect.width + gap) / 12;
    // real row tracks (rows grow to fit their content), so map pixels → rows with the actual sizes
    const tracks = cs.gridTemplateRows.split(' ').map(parseFloat).filter((x) => !isNaN(x));
    const starts = []; { let y = rect.top + parseFloat(cs.paddingTop || 0); for (const t of tracks) { starts.push(y); y += t + gap; } starts.push(y); }
    const rowAt = (py) => {
      for (let i = 0; i < tracks.length; i++) if (py < starts[i] + tracks[i] + gap / 2) return i;
      return tracks.length + Math.max(0, Math.floor((py - starts[tracks.length]) / (rowH + gap)));
    };
    const cr = card.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, mx: m.x, my: m.y, mw: m.w, mh: m.h, top: cr.top + 4, bottom: cr.bottom - 4 };
    const live = { ...m };
    A.sel = m.id; $$('.mod.sel').forEach((x) => x.classList.remove('sel')); card.classList.add('sel', 'dragging');
    const move = (ev) => {
      const dx = Math.round((ev.clientX - start.x) / colW), dy = ev.clientY - start.y;
      if (kind === 'move') { live.x = Math.max(0, Math.min(12 - m.w, start.mx + dx)); live.y = Math.max(0, rowAt(start.top + dy)); }
      else { live.w = Math.max(1, Math.min(12 - m.x, start.mw + dx)); live.h = Math.max(1, rowAt(start.bottom + dy) - m.y + 1); }
      place(card, live);
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      card.classList.remove('dragging');
      if (live.x === m.x && live.y === m.y && live.w === m.w && live.h === m.h) { renderInspector(); return; }
      commit((P) => { const pg = P.pages.find((p) => p.modules.some((x) => x.id === m.id)); const t = pg.modules.find((x) => x.id === m.id); Object.assign(t, { x: live.x, y: live.y, w: live.w, h: live.h }); settle(pg.modules, m.id); }, { render: 'none' });
      renderCanvas(); renderInspector();
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }

  // ================================================================== LIVE MODULE RENDERERS
  const optionsOf = (m, ctx) => ctx.options(m);
  function selectEl(m, ctx, value, onchange, { blank = '—', exclude } = {}) {
    const opts = optionsOf(m, ctx);
    const s = h('select', { class: 'inp', onchange: (e) => onchange(e.target.value) }, opt('', blank, !value));
    let found = false;
    for (const o of opts) { const used = exclude && exclude.has(o.value) && o.value !== value; s.append(opt(o.value, o.value + (used ? '  (used)' : ''), o.value === value)); if (o.value === value) found = true; }
    if (value && !found) s.append(opt(value, value + '  (not in list)', true));
    return s;
  }
  function extrasLine(m, ctx, value) {
    if (!value) return null;
    const row = ctx.rowFor(m, value), bits = [];
    for (const x of ctx.extras(m, [row])) if (x.rows[0]) bits.push(x.rows[0]);
    const img = ctx.imgFor(m, value, row);
    return bits.length || (m.cfg.imgPath && img) ? h('div', { class: 'extras' }, bits.map((b) => h('span', { class: 'xchip' }, b)), m.cfg.imgPath && img ? h('span', { class: 'path', title: img }, '🖼 ' + img.split(/[\\/]/).pop()) : null) : null;
  }
  // `get` returns the value now (not when the card was drawn), so quick clicks never undo each other
  const stepper = (get, onset, { min = -Infinity, max = Infinity, step = 1 } = {}) => {
    const clamp = (n) => Math.max(min, Math.min(max, n));
    return h('div', { class: 'stepper' },
      h('button', { class: 'st-btn', onclick: () => onset(clamp(E.num(get()) - step)) }, '−'),
      h('input', { class: 'inp st-val', type: 'number', value: String(get()), onchange: (e) => onset(clamp(E.num(e.target.value))) }),
      h('button', { class: 'st-btn', onclick: () => onset(clamp(E.num(get()) + step)) }, '+'));
  };

  // ---- Matches ⇄ Match panel: the match on air in a Matches module mirrors into a Match (A vs B) panel
  function linkedVersus(m) {
    const t = m.cfg.pushTo;
    if (t === 'none') return null;
    if (t) { const x = E.findModule(A.project, t); return x && x.type === 'versus' ? x : null; }
    return E.allModules(A.project).find((x) => x.type === 'versus') || null;
  }
  function pushToVersus(m, row) {
    const vs = linkedVersus(m); if (!vs || !row) return;
    const cur = val(vs), next = { ...cur, a: str(row.a), b: str(row.b), sa: E.num(row.sa), sb: E.num(row.sb) };
    if (JSON.stringify(cur) !== JSON.stringify(next)) setValue(vs.id, next);
  }
  // scores or teams changed on the Match panel → update the on-air match in any Matches module that feeds it
  function pullFromVersus(vs, vv) {
    for (const m of E.allModules(A.project)) {
      if (m.type !== 'matches' || !linkedVersus(m) || linkedVersus(m).id !== vs.id) continue;
      const mv = val(m), i = E.num(mv.live);
      const rows = (mv.rows || []).map((r) => ({ ...r }));
      while (rows.length <= i) rows.push({});
      const r = rows[i];
      if (r.a === vv.a && r.b === vv.b && E.num(r.sa) === E.num(vv.sa) && E.num(r.sb) === E.num(vv.sb)) continue;
      rows[i] = { ...r, a: vv.a, b: vv.b, sa: E.num(vv.sa), sb: E.num(vv.sb) };
      setValue(m.id, { ...mv, rows });
    }
  }

  const RENDER = {
    heading(m) {
      return h('div', { class: 'heading s-' + (m.cfg.style || 'title') }, h('div', { class: 'h-text' }, m.cfg.text), m.cfg.sub ? h('div', { class: 'h-sub' }, m.cfg.sub) : null);
    },
    text(m, v) {
      const c = m.cfg;
      const inp = c.multiline ? h('textarea', { class: 'inp grow', placeholder: c.placeholder, value: v }) : h('input', { class: 'inp big', placeholder: c.placeholder || 'Type here…', value: v });
      inp.addEventListener('input', () => setValue(m.id, inp.value, { quiet: true }));
      const pre = E.lines(c.presets);
      return h('div', { class: 'col' + (c.multiline ? ' fill' : '') },
        h('div', { class: 'row' }, inp, v ? h('button', { class: 'icon-x sm', title: 'Clear', onclick: () => setValue(m.id, '') }, '×') : null),
        pre.length ? h('div', { class: 'presets' }, pre.map((p) => h('button', { class: 'pill-btn' + (p === v ? ' on' : ''), onclick: () => setValue(m.id, p) }, p))) : null);
    },
    number(m, v) {
      const c = m.cfg;
      return h('div', { class: 'center' }, stepper(() => val(m), (n) => setValue(m.id, n), { min: c.min === '' ? -Infinity : E.num(c.min, -Infinity), max: c.max === '' || c.max == null ? Infinity : E.num(c.max, Infinity), step: E.num(c.step, 1) || 1 }));
    },
    toggle(m, v) {
      return h('button', { class: 'toggle-big' + (v ? ' on' : ''), onclick: () => setValue(m.id, !val(m)) }, h('span', { class: 'tg-dot' }), h('span', null, v ? m.cfg.onLabel || 'On' : m.cfg.offLabel || 'Off'));
    },
    color(m, v) {
      const sw = E.lines(m.cfg.swatches);
      return h('div', { class: 'col' },
        h('div', { class: 'swatches' }, sw.map((c) => h('button', { class: 'swatch' + (c.toLowerCase() === str(v).toLowerCase() ? ' on' : ''), style: { background: c }, title: c, onclick: () => setValue(m.id, c) }))),
        h('div', { class: 'row' }, h('input', { type: 'color', class: 'colorpick', value: /^#[0-9a-f]{6}$/i.test(v) ? v : '#000000', oninput: (e) => setValue(m.id, e.target.value.toUpperCase(), { quiet: true }) }),
          h('input', { class: 'inp mono', value: v, onchange: (e) => setValue(m.id, e.target.value.trim()) })));
    },
    select(m, v, ctx) {
      if (m.cfg.style === 'buttons') {
        const opts = optionsOf(m, ctx);
        return h('div', { class: 'col' }, h('div', { class: 'btn-grid' }, opts.map((o) => h('button', { class: 'choice' + (o.value === v ? ' on' : ''), onclick: () => setValue(m.id, o.value === val(m) ? '' : o.value) }, o.value)),
          !opts.length ? h('span', { class: 'dim small' }, 'No options — set a list in Edit mode') : null), extrasLine(m, ctx, v));
      }
      return h('div', { class: 'col' }, selectEl(m, ctx, v, (x) => setValue(m.id, x)), extrasLine(m, ctx, v));
    },
    slots(m, v, ctx) {
      const labels = E.lines(m.cfg.labels);
      const n = Math.max(1, labels.length), vals = Array.from({ length: n }, (_, i) => str(v[i]));
      const now = () => { const cv = val(m); return Array.from({ length: n }, (_, i) => str(cv[i])); };
      const set = (i, x) => { const nv = now(); nv[i] = x; setValue(m.id, nv); };
      return h('div', { class: 'slots' }, vals.map((x, i) => h('div', { class: 'slot' },
        h('span', { class: 'slot-label' }, labels[i] || `Slot ${i + 1}`),
        h('div', { class: 'col' }, selectEl(m, ctx, x, (y) => set(i, y)), extrasLine(m, ctx, x)),
        i > 0 ? h('button', { class: 'icon-x sm', title: 'Move up', onclick: () => { const nv = now(); [nv[i - 1], nv[i]] = [nv[i], nv[i - 1]]; setValue(m.id, nv); } }, '↑') : h('span'))));
    },
    versus(m, v, ctx) {
      const c = m.cfg, set = (patch) => { const nv = { ...val(m), ...patch }; setValue(m.id, nv); pullFromVersus(m, nv); };
      const side = (k, sk, label) => h('div', { class: 'vs-side vs-' + k },
        h('div', { class: 'vs-label' }, label),
        selectEl(m, ctx, v[k], (x) => set({ [k]: x }), { exclude: new Set([v[k === 'a' ? 'b' : 'a']]) }),
        c.scores ? stepper(() => val(m)[sk], (n) => set({ [sk]: Math.max(0, n) }), { min: 0 }) : null,
        extrasLine(m, ctx, v[k]));
      const bo = parseInt(str(c.format).replace(/\D/g, ''), 10) || 0, need = bo ? Math.ceil(bo / 2) : 0;
      const win = need && E.num(v.sa) >= need ? v.a : need && E.num(v.sb) >= need ? v.b : '';
      return h('div', { class: 'vs' }, side('a', 'sa', c.nameA || 'Team A'),
        h('div', { class: 'vs-mid' }, h('div', { class: 'vs-vs' }, 'VS'), c.format ? h('span', { class: 'chip' }, c.format) : null,
          h('button', { class: 'btn sm', title: 'Swap teams and scores', onclick: () => { const cv = val(m); set({ a: cv.b, b: cv.a, sa: cv.sb, sb: cv.sa }); } }, '⇄ Swap'),
          c.scores ? h('button', { class: 'btn sm ghost', onclick: () => set({ sa: 0, sb: 0 }) }, 'Reset scores') : null,
          win ? h('span', { class: 'tally on' }, win + ' wins') : null),
        side('b', 'sb', c.nameB || 'Team B'));
    },
    matches(m, v, ctx) {
      const c = m.cfg, M = ctx.matchRows(m, v), names = E.lines(c.labels);
      const rows = M.map((_, i) => ({ ...((v.rows || [])[i] || {}) }));
      // everything below works from the value as it is at click time
      const fresh = () => {
        const cv = val(m), n = (cv.rows || []).length || Math.max(E.num(c.count, 0), 1);
        return { cv, rows: Array.from({ length: n }, (_, i) => ({ ...((cv.rows || [])[i] || {}) })) };
      };
      const save = (nr, patch = {}, quiet) => setValue(m.id, { ...val(m), rows: nr, ...patch }, { quiet });
      const target = linkedVersus(m);
      const set = (i, patch, quiet) => {
        const { cv, rows: nr } = fresh(); nr[i] = { ...nr[i], ...patch };
        if (patch.status === 'Live') { save(nr, { live: i }); pushToVersus(m, nr[i]); return; }   // Live = put it on air
        save(nr, {}, quiet);
        if (i === E.num(cv.live) && ('a' in patch || 'b' in patch || 'sa' in patch || 'sb' in patch)) pushToVersus(m, nr[i]);
      };
      const onAir = (i) => {
        const { rows: nr } = fresh();
        if (c.status && !nr[i].status) nr[i].status = 'Live';
        save(nr, { live: i }); pushToVersus(m, nr[i]);
      };
      const mini = (i, key) => h('div', { class: 'mini-step' },
        h('button', { onclick: () => set(i, { [key]: Math.max(0, E.num(fresh().rows[i][key]) - 1) }) }, '−'),
        h('span', { class: 'ms-val' }, E.num(rows[i][key])),
        h('button', { onclick: () => set(i, { [key]: E.num(fresh().rows[i][key]) + 1 }) }, '+'));
      const team = (i, k, r, side) => h('div', { class: 'mt-team mt-' + side },
        selectEl(m, ctx, r[k] || '', (x) => set(i, { [k]: x }), { exclude: new Set([r[k === 'a' ? 'b' : 'a']]) }),
        extrasLine(m, ctx, r[k]));
      const list = h('div', { class: 'mt-list' }, M.map((mr, i) => {
        const r = rows[i], live = i === v.live;
        return h('div', { class: 'mt-row' + (live ? ' live' : '') + (mr.final ? ' final' : '') },
          h('div', { class: 'mt-meta' },
            h('span', { class: 'mt-label' }, names[i] || `Match ${i + 1}`),
            c.times ? h('input', { class: 'inp sm mono mt-time', placeholder: 'time', value: r.time || '', oninput: (e) => set(i, { time: e.target.value }, true) }) : null),
          team(i, 'a', r, 'a'),
          c.scores ? mini(i, 'sa') : null,
          h('span', { class: 'mt-vs' }, mr.winner ? '✓' : 'vs'),
          c.scores ? mini(i, 'sb') : null,
          team(i, 'b', r, 'b'),
          h('div', { class: 'mt-ctl' },
            c.status ? h('div', { class: 'seg sm' }, ['Upcoming', 'Live', 'Final'].map((st) => h('button', { class: mr.status === st ? 'on' : '', onclick: () => set(i, { status: st }) }, st))) : null,
            h('button', { class: 'btn xs ' + (live ? 'primary' : 'ghost'), title: 'Make this the match on air (the LIVE_ columns)', onclick: () => onAir(i) }, live ? '● On air' : 'Put on air'),
            h('button', { class: 'icon-x sm', title: 'Swap teams', onclick: () => { const x = fresh().rows[i]; set(i, { a: x.b || '', b: x.a || '', sa: x.sb || 0, sb: x.sa || 0 }); } }, '⇄'),
            M.length > 1 ? h('button', { class: 'icon-x sm', title: 'Delete match', onclick: () => {
              const { cv, rows: nr } = fresh(), before = E.clone(cv), L = E.num(cv.live);
              save(nr.filter((_, k) => k !== i), { live: Math.max(0, Math.min(L > i ? L - 1 : L, nr.length - 2)) });
              toast(`${names[i] || 'Match ' + (i + 1)} deleted`, () => setValue(m.id, before));
            } }, '×') : null));
      }));
      let table = null;
      if (c.standings) {
        const T = ctx.standings(m, M);
        table = h('div', { class: 'table-scroll' }, h('table', { class: 'grid-table mt-table' },
          h('thead', null, h('tr', null, ['Pos', 'Team', 'P', 'W', 'D', 'L', '+/−', 'Pts'].map((x) => h('th', null, x)))),
          h('tbody', null, T.length ? T.map((t) => h('tr', null, h('td', { class: 'num' }, E.ordinal(t.pos)), h('td', null, t.team), h('td', null, t.p), h('td', null, t.w), h('td', null, t.d), h('td', null, t.l), h('td', null, (t.diff > 0 ? '+' : '') + t.diff), h('td', null, h('b', null, t.pts))))
            : h('tr', null, h('td', { colspan: 8, class: 'dim' }, 'Pick teams to start the table')))));
      }
      return h('div', { class: 'col' }, list,
        h('div', { class: 'row wrap' },
          h('button', { class: 'btn sm', onclick: () => save([...fresh().rows, {}]) }, '+ Match'),
          target ? h('span', { class: 'chip on', title: 'Put on air or Live copies the teams and scores to this panel, and score changes go both ways' }, '⇄ On air → ' + (target.cfg.label || 'Match')) : null,
          h('button', { class: 'btn sm ghost', onclick: () => { if (confirm('Clear every score and status?')) save(fresh().rows.map((r) => ({ a: r.a, b: r.b, time: r.time }))); } }, 'Reset scores'),
          c.standings ? h('span', { class: 'dim small' }, `Table counts ${c.status ? 'matches marked Final' : 'finished series'} · win ${E.num(c.winPts, 3)} / draw ${E.num(c.drawPts, 1)} / loss ${E.num(c.lossPts, 0)}`) : null),
        table);
    },
    veto(m, v, ctx) {
      const c = m.cfg, seq = ctx.vetoSeq(m), teams = ctx.vetoTeams(m);
      const rows = seq.map((_, i) => ({ ...((v.rows || [])[i] || {}) }));
      const set = (i, patch) => { const cv = val(m); const nr = seq.map((_, k) => ({ ...((cv.rows || [])[k] || {}) })); nr[i] = { ...nr[i], ...patch }; setValue(m.id, { ...cv, rows: nr }); };
      const used = new Set(rows.map((r) => r.map).filter(Boolean));
      const sides = E.lines(c.sideOptions);
      return h('div', { class: 'col' },
        h('div', { class: 'table-scroll' }, h('table', { class: 'grid-table veto' },
          h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Action'), h('th', null, 'Team'), h('th', null, 'Map'), c.sides ? h('th', null, 'Side') : null, c.results ? h('th', null, 'Winner') : null, c.results ? h('th', null, 'Score') : null)),
          h('tbody', null, seq.map((action, i) => {
            const r = rows[i], team = r.team || (action === 'DECIDER' ? '' : i % 2 ? 'B' : 'A');
            const played = action !== 'BAN';
            return h('tr', { class: 'a-' + action.toLowerCase() },
              h('td', { class: 'num' }, i + 1), h('td', null, h('span', { class: 'act act-' + action.toLowerCase() }, action)),
              h('td', null, h('select', { class: 'inp sm', onchange: (e) => set(i, { team: e.target.value || (action === 'DECIDER' ? '' : '-') }) }, opt('A', teams.A, team === 'A'), opt('B', teams.B, team === 'B'), opt('', '—', !team || team === '-'))),
              h('td', null, selectEl(m, ctx, r.map || '', (x) => set(i, { map: x }), { exclude: used })),
              c.sides ? h('td', null, played ? h('select', { class: 'inp sm', onchange: (e) => set(i, { side: e.target.value }) }, opt('', '—', !r.side), sides.map((s) => opt(s, s, s === r.side))) : null) : null,
              c.results ? h('td', null, played ? h('select', { class: 'inp sm', onchange: (e) => set(i, { winner: e.target.value }) }, opt('', '—', !r.winner), opt('A', teams.A, r.winner === 'A'), opt('B', teams.B, r.winner === 'B')) : null) : null,
              c.results ? h('td', null, played ? h('input', { class: 'inp sm mono', style: { width: '72px' }, placeholder: '13-9', value: r.score || '', onchange: (e) => set(i, { score: e.target.value }) }) : null) : null);
          })))),
        h('div', { class: 'row' }, h('button', { class: 'btn sm ghost', onclick: () => { if (confirm('Clear the whole veto?')) setValue(m.id, { rows: [] }); } }, 'Reset veto'),
          h('span', { class: 'dim small' }, `${teams.A} vs ${teams.B} · ${seq.length} steps`)));
    },
    table(m, v, ctx) {
      const cols = m.cfg.columns || [];
      const n = (v.rows || []).length || E.num(m.cfg.rows, 0);
      const rows = Array.from({ length: n }, (_, i) => cols.map((_, j) => ((v.rows || [])[i] || [])[j] ?? ''));
      const fresh = () => { const cv = val(m), k = (cv.rows || []).length || E.num(m.cfg.rows, 0); return Array.from({ length: k }, (_, i) => cols.map((_, j) => ((cv.rows || [])[i] || [])[j] ?? '')); };
      const save = (nr, quiet) => setValue(m.id, { ...val(m), rows: nr }, { quiet });
      const cell = (i, j) => {
        const c = cols[j], x = rows[i][j];
        const upd = (nv, quiet) => { const nr = fresh(); nr[i][j] = nv; save(nr, quiet); };
        if (c.type === 'toggle') return h('input', { type: 'checkbox', checked: x === true || x === 'TRUE' || x === 'true', onchange: (e) => upd(e.target.checked) });
        if (c.type === 'list') {
          const L = ctx.list(c.list), ci = L ? Math.max(0, L.columns.indexOf(c.col)) : 0;
          return h('select', { class: 'inp sm', onchange: (e) => upd(e.target.value) }, opt('', '—', !x), (L ? L.rows : []).map((r) => str(r[ci])).filter(Boolean).map((o) => opt(o, o, o === str(x))), x && !(L && L.rows.some((r) => str(r[ci]) === str(x))) ? opt(x, x, true) : null);
        }
        const inp = h('input', { class: 'inp sm' + (c.type === 'number' ? ' mono num-in' : ''), type: c.type === 'number' ? 'number' : 'text', value: str(x) });
        inp.addEventListener('input', () => upd(c.type === 'number' && inp.value !== '' ? E.num(inp.value) : inp.value, true));
        if (c.type === 'number') inp.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') setTimeout(() => inp.dispatchEvent(new Event('input')), 0); });
        return inp;
      };
      return h('div', { class: 'col' },
        h('div', { class: 'table-scroll' }, h('table', { class: 'grid-table' },
          h('thead', null, h('tr', null, h('th', null, '#'), cols.map((c) => h('th', null, c.name)), h('th'))),
          h('tbody', null, rows.map((r, i) => h('tr', null, h('td', { class: 'num' }, i + 1), cols.map((_, j) => h('td', null, cell(i, j))),
            h('td', null, h('button', { class: 'icon-x sm', title: 'Delete row', onclick: () => { const before = E.clone(val(m)); save(fresh().filter((_, k) => k !== i)); toast(`Row ${i + 1} deleted`, () => setValue(m.id, before)); } }, '×'))))))),
        h('div', { class: 'row' },
          h('button', { class: 'btn sm', onclick: () => save([...fresh(), cols.map(() => '')]) }, '+ Row'),
          h('button', { class: 'btn sm ghost', onclick: () => pasteRows(cols.length, (data) => save(data.map((r) => cols.map((c, j) => (c.type === 'number' && r[j] !== '' && r[j] != null ? E.num(r[j]) : str(r[j])))))) }, 'Paste from sheet'),
          h('button', { class: 'btn sm ghost', onclick: () => { if (confirm('Clear every cell?')) save([]); } }, 'Clear'),
          m.cfg.sortBy ? h('span', { class: 'dim small' }, `vMix gets it sorted by ${m.cfg.sortBy}`) : null));
    },
    ticker(m, v) {
      const items = (v.items || []).map((x) => ({ ...x }));
      const fresh = () => (val(m).items || []).map((x) => ({ ...x }));
      const save = (it, quiet) => setValue(m.id, { ...val(m), items: it }, { quiet });
      const edit = (fn, quiet) => { const it = fresh(); fn(it); save(it, quiet); };
      const joined = items.filter((x) => x.on && str(x.t).trim()).map((x) => x.t.trim()).join(str(m.cfg.sep));
      return h('div', { class: 'col' },
        h('div', { class: 'ticker-items' }, items.map((it, i) => h('div', { class: 'tk-item' + (it.on ? '' : ' off') },
          h('input', { type: 'checkbox', checked: it.on, title: 'Show this item', onchange: (e) => edit((x) => { x[i].on = e.target.checked; }) }),
          h('input', { class: 'inp sm', value: it.t, oninput: (e) => edit((x) => { x[i].t = e.target.value; }, true) }),
          i > 0 ? h('button', { class: 'icon-x sm', title: 'Move up', onclick: () => edit((x) => { [x[i - 1], x[i]] = [x[i], x[i - 1]]; }) }, '↑') : h('span'),
          h('button', { class: 'icon-x sm', title: 'Delete', onclick: () => edit((x) => { x.splice(i, 1); }) }, '×')))),
        h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => edit((x) => { x.push({ t: '', on: true }); }) }, '+ Item')),
        h('div', { class: 'ticker-preview', title: joined }, joined || h('span', { class: 'dim' }, 'Nothing on the ticker')));
    },
    rotator(m, v, ctx) {
      const all = optionsOf(m, ctx), off = new Set((v.off || []).map(String));
      const items = ctx.rotItems(m, v), cur = ctx.rotIndex(m, v), now = Date.now();
      const at = () => { const cv = val(m), cx = E.makeCtx(A.project, A.values, Date.now()); return { cv, cur: cx.rotIndex(m, cv) }; };
      const go = (idx, running) => { const { cv } = at(); if (running === undefined) running = cv.running; setValue(m.id, { ...cv, index: idx, running, startedAt: running ? Date.now() : 0 }); };
      return h('div', { class: 'col' },
        h('div', { class: 'rot-now' }, h('span', { class: 'rot-cur', 'data-tick': m.id, 'data-kind': 'rot' }, items[cur] ? items[cur].value : '—'),
          h('div', { class: 'rot-bar' }, h('span', { class: 'rot-fill', 'data-tick': m.id, 'data-kind': 'rotbar' }))),
        h('div', { class: 'row' },
          h('button', { class: 'btn sm', onclick: () => go(at().cur - 1) }, '◀'),
          h('button', { class: 'btn sm ' + (v.running ? '' : 'primary'), onclick: () => { const x = at(); go(x.cur, !x.cv.running); } }, v.running ? '❚❚ Pause' : '▶ Auto'),
          h('button', { class: 'btn sm', onclick: () => go(at().cur + 1) }, '▶'),
          h('span', { class: 'dim small' }, `every ${E.num(m.cfg.interval, 10)}s · ${items.length}/${all.length} on`)),
        h('div', { class: 'rot-list' }, all.map((o) => {
          const on = !off.has(o.value), idx = items.findIndex((x) => x.value === o.value);
          return h('div', { class: 'rot-item' + (idx === cur && on ? ' cur' : '') + (on ? '' : ' off') },
            h('input', { type: 'checkbox', checked: on, onchange: (e) => { const cv = val(m), s = new Set((cv.off || []).map(String)); e.target.checked ? s.delete(o.value) : s.add(o.value); setValue(m.id, { ...cv, off: [...s], index: 0, startedAt: cv.running ? Date.now() : 0 }); } }),
            h('button', { class: 'linkish', disabled: !on, onclick: () => go(idx) }, o.value));
        })));
    },
    timer(m, v, ctx) {
      const c = m.cfg;
      const disp = h('div', { class: 'timer-disp', 'data-tick': m.id, 'data-kind': 'timer' }, ctx.timerText(m, v));
      // every button works out the time at the moment it's pressed
      const at = () => { const now = Date.now(); return { now, cv: val(m), cx: E.makeCtx(A.project, A.values, now) }; };
      // a typed time: Enter or the Set button
      const setBox = (placeholder, title, apply) => {
        const inp = h('input', { class: 'inp sm mono timer-in', placeholder, title });
        const go = () => { const t = inp.value; inp.blur(); if (apply(t)) inp.value = ''; else { inp.focus(); inp.classList.add('bad'); toast('Couldn’t read “' + inp.value + '”'); setTimeout(() => inp.classList.remove('bad'), 1200); } };
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        return h('div', { class: 'row timer-set' }, inp, h('button', { class: 'btn sm', onclick: go }, 'Set'));
      };

      if (c.mode === 'clock') {
        return h('div', { class: 'center col' }, disp,
          h('span', { class: 'dim small' }, [c.tz, v.offset ? 'set by hand' : ''].filter(Boolean).join(' · ')),
          setBox('14:30 or 2:30pm', 'Make the clock show this time', (t) => {
            const sec = E.parseClock(t); if (sec == null) return false;
            const { now, cv } = at();
            let d = sec - E.secOfDay(now, c.tz); if (d > 43200) d -= 86400; if (d < -43200) d += 86400;
            setValue(m.id, { ...cv, offset: Math.round(d * 1000) }); return true;
          }),
          v.offset ? h('button', { class: 'pill-btn', onclick: () => setValue(m.id, { ...val(m), offset: 0 }) }, '↺ Back to real time') : null);
      }

      const down = c.mode === 'countdown';
      const adj = (ms) => {
        const { cv } = at();
        if (down && cv.target) return setValue(m.id, { ...cv, target: E.num(cv.target) + ms });
        setValue(m.id, { ...cv, acc: Math.max(0, E.num(cv.acc) + (down ? -ms : ms)) });
      };
      const startStop = () => {
        const { now, cv, cx } = at();
        if (cv.target) return setValue(m.id, { ...cv, target: 0, dur: Math.max(0, cx.timerLeft(m, cv)), acc: 0, startedAt: 0, running: false });
        if (cv.running) return setValue(m.id, { ...cv, running: false, startedAt: 0, acc: cx.timerElapsed(cv) });
        setValue(m.id, { ...cv, running: true, startedAt: now, acc: E.num(cv.acc) });
      };
      const reset = () => { const { now, cv } = at(); setValue(m.id, { ...cv, target: 0, dur: null, running: cv.target ? false : cv.running, startedAt: cv.running && !cv.target ? now : 0, acc: 0 }); };
      const runningNow = v.running || (down && v.target);
      return h('div', { class: 'col center' }, disp,
        down && v.target ? h('span', { class: 'chip on' }, 'Counting down to ' + E.clockText(E.num(v.target), 'hh:mm', c.tz)) : null,
        h('div', { class: 'row wrap center' },
          h('button', { class: 'btn ' + (runningNow ? '' : 'primary'), onclick: startStop }, runningNow ? '❚❚ Pause' : '▶ Start'),
          h('button', { class: 'btn', title: down ? `Back to ${E.fmtDur(ctx.timerDur(m, { ...v, dur: null }), 'auto')}` : 'Back to zero', onclick: reset }, '↺ Reset')),
        h('div', { class: 'row wrap center' }, [['−1m', -60000], ['−10s', -10000], ['+10s', 10000], ['+1m', 60000]].map(([l, ms]) => h('button', { class: 'pill-btn', onclick: () => adj(ms) }, l))),
        h('div', { class: 'row wrap center' },
          setBox(down ? 'Length: 5:00, 90s, 1h' : 'Time: 12:30', down ? 'Set how long the countdown runs (it keeps running if it is running)' : 'Set the stopwatch to this time',
            (t) => {
              const ms = E.parseDur(t); if (ms == null) return false;
              const { now, cv } = at();
              if (down) setValue(m.id, { ...cv, target: 0, dur: ms, acc: 0, startedAt: cv.running ? now : 0 });
              else setValue(m.id, { ...cv, acc: ms, startedAt: cv.running ? now : 0 });
              return true;
            }),
          down ? setBox('Until: 14:30', 'Count down to this time of day — starts straight away', (t) => {
            const sec = E.parseClock(t); if (sec == null) return false;
            const { now, cv } = at();
            let d = sec - E.secOfDay(now, c.tz); if (d <= 0) d += 86400;
            setValue(m.id, { ...cv, target: now + Math.round(d * 1000), running: false, startedAt: 0, acc: 0 }); return true;
          }) : null));
    },
    template(m, v, ctx) {
      const col = A.cols.find((c) => c.module === m.id);
      const rows = col ? col.rows : [];
      return h('div', { class: 'tpl-out' }, rows.map((r, i) => h('div', { class: 'tpl-row' }, h('span', { class: 'num' }, i + 1), h('span', null, r || h('span', { class: 'dim' }, '(empty)')))),
        A.mode === 'edit' ? null : null);
    },
  };

  function pasteRows(ncols, done) {
    const ta = h('textarea', { class: 'inp mono', rows: 10, placeholder: 'Copy cells in Google Sheets or Excel and paste them here' });
    const close = modal('Paste from a spreadsheet', h('div', { class: 'col' }, ta,
      h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => { done(parseGrid(ta.value).map((r) => r.slice(0, ncols))); close(); } }, 'Replace rows'))));
    setTimeout(() => ta.focus(), 30);
  }
  function parseGrid(text) {
    text = str(text).replace(/\r/g, '');
    const tab = text.includes('\t');
    if (tab) return text.split('\n').filter((l) => l.length).map((l) => l.split('\t'));
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  // live ticking (timers, rotators) + feed push while something is running
  setInterval(() => {
    if (!A.project) return;
    const now = Date.now();
    if (A.tab === 'control') {
      const ctx = E.makeCtx(A.project, A.values, now);
      for (const el of $$('[data-tick]')) {
        const m = E.findModule(A.project, el.dataset.tick); if (!m) continue;
        const v = val(m);
        if (el.dataset.kind === 'timer') el.textContent = ctx.timerText(m, v);
        else if (el.dataset.kind === 'rot') { const it = ctx.rotItems(m, v)[ctx.rotIndex(m, v)]; const t = it ? it.value : '—'; if (el.textContent !== t) { el.textContent = t; refreshModules(); } }
        else if (el.dataset.kind === 'rotbar') { const per = Math.max(1, E.num(m.cfg.interval, 10)) * 1000; el.style.width = v.running && v.startedAt ? (((now - v.startedAt) % per) / per) * 100 + '%' : '0%'; }
      }
    }
  }, 250);
  setInterval(() => { if (A.project && E.needsTick(A.project, A.values)) { rebuildCols(); A.store.pushFeed(A.project, A.values).catch(() => {}); } }, 1000);

  // ================================================================== INSPECTOR
  function renderInspector() {
    const box = $('#inspector'); if (!box) return;
    box.innerHTML = '';
    const m = A.sel && E.findModule(A.project, A.sel);
    if (!m) {
      box.append(h('div', { class: 'insp-empty' }, h('h3', null, 'Nothing selected'), h('p', { class: 'dim' }, 'Click a module to change its settings, or add one from the left.'),
        h('h4', null, 'This page outputs'), h('div', { id: 'outs-preview' })));
      renderOutputsPreview();
      return;
    }
    const T = E.TYPES[m.type];
    const upd = (fn, rerender = true) => { commit((P) => fn(E.findModule(P, m.id)), { render: 'none' }); renderCanvas(); if (rerender) renderInspector(); else renderOutputsPreview(); };
    box.append(h('div', { class: 'insp-head' }, h('span', { class: 'pal-ic' }, T.icon), h('div', null, h('b', null, T.name), h('div', { class: 'dim small' }, T.desc)),
      h('button', { class: 'icon-x', title: 'Close', onclick: () => { A.sel = null; renderControl(); } }, '×')));
    const form = h('div', { class: 'insp-form' });
    let lastGroup = '';
    for (const f of T.fields) {
      if (f.when && !f.when(m.cfg)) continue;
      if (f.group && f.group !== lastGroup) { form.append(h('div', { class: 'insp-group' }, f.group)); lastGroup = f.group; }
      form.append(field(m, f, upd));
    }
    form.append(h('div', { class: 'insp-group' }, 'Layout'),
      h('div', { class: 'row wrap insp-layout' },
        h('label', { class: 'fld sm' }, h('span', null, 'Width'), h('input', { class: 'inp', type: 'number', min: 1, max: 12, value: m.w, onchange: (e) => upd((x) => { x.w = Math.max(1, Math.min(12, E.num(e.target.value, x.w))); x.x = Math.min(x.x, 12 - x.w); }) })),
        h('label', { class: 'fld sm' }, h('span', null, 'Height'), h('input', { class: 'inp', type: 'number', min: 1, value: m.h, onchange: (e) => upd((x) => { x.h = Math.max(1, E.num(e.target.value, x.h)); }) })),
        h('label', { class: 'fld sm' }, h('span', null, 'Accent'), h('div', { class: 'row' }, h('input', { type: 'color', class: 'colorpick', value: m.color || '#E3141F', oninput: (e) => later('mc', () => upd((x) => { x.color = e.target.value; }, false), 120) }),
          m.color ? h('button', { class: 'icon-x sm', title: 'Use theme accent', onclick: () => upd((x) => { x.color = ''; }) }, '×') : null))),
      A.project.pages.length > 1 ? h('label', { class: 'fld' }, h('span', null, 'Move to page'), h('select', { class: 'inp', onchange: (e) => { const to = e.target.value; commit((P) => { const from = P.pages.find((p) => p.modules.some((x) => x.id === m.id)); const mm = from.modules.find((x) => x.id === m.id); from.modules = from.modules.filter((x) => x.id !== m.id); const dest = P.pages.find((p) => p.id === to); mm.y = dest.modules.reduce((a, x) => Math.max(a, x.y + x.h), 0); dest.modules.push(mm); }, { render: 'none' }); A.page = to; renderControl(); } },
        A.project.pages.map((p) => opt(p.id, p.name, p.modules.some((x) => x.id === m.id)))) ) : null);
    if (m.type !== 'heading') form.append(h('div', { class: 'insp-group' }, 'Output columns → vMix'), h('p', { class: 'dim small' }, 'Rename a column to match your GT field names. Leave blank to use the automatic name.'), h('div', { id: 'outs-preview', 'data-mod': m.id }));
    form.append(h('div', { class: 'row insp-actions' }, h('button', { class: 'btn sm', onclick: () => duplicateModule(m.id) }, '⧉ Duplicate'), h('button', { class: 'btn sm ghost danger', onclick: () => removeModule(m.id) }, 'Delete')));
    box.append(form);
    renderOutputsPreview();
  }

  function renderOutputsPreview() {
    const box = $('#outs-preview'); if (!box) return;
    const modId = box.dataset.mod;
    const cols = modId ? A.cols.filter((c) => c.module === modId) : A.cols.filter((c) => curPage().modules.some((m) => m.id === c.module));
    if (box.contains(document.activeElement)) return;
    box.innerHTML = '';
    if (!cols.length) { box.append(h('div', { class: 'dim small' }, 'No output yet.')); return; }
    for (const c of cols) {
      const m = E.findModule(A.project, c.module);
      const auto = (() => { const k = str(m.cfg.key).trim(); return [k, c.f].filter(Boolean).join('_') || E.keyify(m.cfg.label) || 'FIELD'; })();
      const renamed = m.cfg.rename && m.cfg.rename[c.f || '_'];
      box.append(h('div', { class: 'out-row' + (c.dup ? ' dup' : '') },
        modId ? h('input', { class: 'inp sm mono', value: renamed || '', placeholder: auto, title: 'Column name in the vMix feed', onchange: (e) => commit((P) => { const mm = E.findModule(P, m.id); mm.cfg.rename = { ...(mm.cfg.rename || {}), [c.f || '_']: e.target.value.trim() }; if (!e.target.value.trim()) delete mm.cfg.rename[c.f || '_']; E.renameRefs(P, c.name, e.target.value.trim() || auto); }, { render: 'canvas' }) })
          : h('span', { class: 'mono out-name' }, c.name),
        h('span', { class: 'kind k-' + c.kind }, c.kind === 'image' ? 'img' : c.kind),
        h('span', { class: 'out-val', title: c.rows.join('\n') }, c.rows.length > 1 ? `${c.rows.length} rows · ` : '', c.rows[0] || h('i', { class: 'dim' }, 'empty')),
        c.dup ? h('span', { class: 'warn-t', title: 'Another module already uses this name' }, 'duplicate') : null));
    }
  }

  function field(m, f, upd) {
    const c = m.cfg, v = c[f.k];
    const wrap = (inner, cls = '') => h('label', { class: 'fld ' + cls }, h('span', null, f.label), inner);
    const listOf = () => A.project.lists.find((l) => l.id === c[f.of || 'list']);
    switch (f.t) {
      case 'text': {
        const i = h('input', { class: 'inp' + (f.mono ? ' mono' : ''), value: str(v), placeholder: f.placeholder || '' });
        i.addEventListener('input', () => { const x = f.upper ? i.value.toUpperCase().replace(/[^A-Z0-9_ ]/g, '') : i.value; if (f.upper && x !== i.value) { const p = i.selectionStart; i.value = x; i.setSelectionRange(p, p); } later('fld:' + m.id + ':' + f.k, () => upd((mm) => { mm.cfg[f.k] = x; }, false), 200); });
        return wrap(i);
      }
      case 'textarea': {
        const i = h('textarea', { class: 'inp' + (f.mono ? ' mono' : ''), rows: 4, value: str(v) });
        i.addEventListener('input', () => later('fld:' + m.id + ':' + f.k, () => upd((mm) => { mm.cfg[f.k] = i.value; }, false), 250));
        return wrap(i);
      }
      case 'number': return wrap(h('input', { class: 'inp', type: 'number', value: v === '' || v == null ? '' : v, onchange: (e) => upd((mm) => { mm.cfg[f.k] = e.target.value === '' ? '' : E.num(e.target.value); }) }));
      case 'bool': return h('label', { class: 'fld check' }, h('input', { type: 'checkbox', checked: !!v, onchange: (e) => upd((mm) => { mm.cfg[f.k] = e.target.checked; }) }), h('span', null, f.label));
      case 'select': return wrap(h('select', { class: 'inp', onchange: (e) => upd((mm) => { mm.cfg[f.k] = e.target.value; }) }, f.options.map(([k, l]) => opt(k, l, k === v))));
      case 'list': return wrap(h('div', { class: 'row' }, h('select', { class: 'inp', onchange: (e) => upd((mm) => { mm.cfg[f.k] = e.target.value; const L = A.project.lists.find((l) => l.id === e.target.value); mm.cfg.col = L ? L.columns[0] : ''; mm.cfg.extra = []; mm.cfg.imgCol = ''; mm.cfg.filterCol = ''; }) },
        opt('', A.project.lists.length ? '— choose a list —' : '— no lists yet —', !v), A.project.lists.map((l) => opt(l.id, `${l.name} (${l.rows.length})`, l.id === v))),
        h('button', { class: 'btn sm ghost', type: 'button', onclick: (e) => { e.preventDefault(); setTab('lists'); } }, 'Edit lists')));
      case 'listcol': { const L = listOf(); return wrap(h('select', { class: 'inp', onchange: (e) => upd((mm) => { mm.cfg[f.k] = e.target.value; }) }, f.blank ? opt('', f.blank, !v) : null, (L ? L.columns : []).map((col) => opt(col, col, col === v)))); }
      case 'listcols': {
        const L = listOf(); if (!L) return h('span');
        const cur = new Set(v || []);
        return wrap(h('div', { class: 'checks' }, L.columns.filter((x) => x !== c.col).map((col) => h('label', { class: 'check-pill' + (cur.has(col) ? ' on' : '') }, h('input', { type: 'checkbox', checked: cur.has(col), onchange: (e) => upd((mm) => { const s = new Set(mm.cfg[f.k] || []); e.target.checked ? s.add(col) : s.delete(col); mm.cfg[f.k] = L.columns.filter((x) => s.has(x)); }) }), col)),
          L.columns.length < 2 ? h('span', { class: 'dim small' }, 'The list has no other columns') : null));
      }
      case 'path': return wrap(h('div', { class: 'row' }, h('select', { class: 'inp', onchange: (e) => upd((mm) => { mm.cfg[f.k] = e.target.value; }) }, opt('', f.blank || '—', !v), A.project.paths.map((p) => opt(p.id, p.name, p.id === v))),
        h('button', { class: 'btn sm ghost', type: 'button', onclick: (e) => { e.preventDefault(); setTab('lists'); } }, 'Folders')));
      case 'module': {
        const mods = E.allModules(A.project).filter((x) => x.id !== m.id && x.type !== 'heading' && (!f.types || f.types.includes(x.type)));
        return wrap(h('select', { class: 'inp', onchange: (e) => upd((mm) => { mm.cfg[f.k] = e.target.value; }) }, opt('', f.blank || '—', !v), (f.pre || []).map(([k, l]) => opt(k, l, k === v)), mods.map((x) => opt(x.id, `${x.cfg.label || E.TYPES[x.type].name} (${x.cfg.key || x.type})`, x.id === v))));
      }
      case 'tablecol': return wrap(h('select', { class: 'inp', onchange: (e) => upd((mm) => { mm.cfg[f.k] = e.target.value; }) }, opt('', f.blank, !v), (c.columns || []).map((x) => opt(x.name, x.name, x.name === v))));
      case 'columns': return columnsEditor(m, upd);
      default: return h('span');
    }
  }

  function columnsEditor(m, upd) {
    const cols = m.cfg.columns || [];
    const set = (fn) => upd((mm) => { mm.cfg.columns = E.clone(mm.cfg.columns || []); fn(mm.cfg.columns); });
    return h('div', { class: 'fld' }, h('span', null, 'Columns'),
      h('div', { class: 'cols-ed' }, cols.map((c, i) => h('div', { class: 'col-ed' },
        h('div', { class: 'row' },
          h('input', { class: 'inp sm', value: c.name, onchange: (e) => set((C) => { const old = C[i].name; C[i].name = e.target.value.trim() || old; }) }),
          h('select', { class: 'inp sm', onchange: (e) => set((C) => { C[i].type = e.target.value; }) }, [['text', 'Text'], ['number', 'Number'], ['toggle', 'Tick box'], ['list', 'From a list']].map(([k, l]) => opt(k, l, k === (c.type || 'text')))),
          i > 0 ? h('button', { class: 'icon-x sm', title: 'Move up', onclick: (e) => { e.preventDefault(); set((C) => { [C[i - 1], C[i]] = [C[i], C[i - 1]]; }); } }, '↑') : null,
          h('button', { class: 'icon-x sm', title: 'Remove column', onclick: (e) => { e.preventDefault(); set((C) => C.splice(i, 1)); } }, '×')),
        c.type === 'list' ? h('div', { class: 'row' },
          h('select', { class: 'inp sm', onchange: (e) => set((C) => { C[i].list = e.target.value; const L = A.project.lists.find((l) => l.id === e.target.value); C[i].col = L ? L.columns[0] : ''; C[i].extra = []; }) }, opt('', '— list —', !c.list), A.project.lists.map((l) => opt(l.id, l.name, l.id === c.list))),
          (() => { const L = A.project.lists.find((l) => l.id === c.list); return L ? h('select', { class: 'inp sm', onchange: (e) => set((C) => { C[i].col = e.target.value; }) }, L.columns.map((x) => opt(x, x, x === c.col))) : null; })()) : null,
        c.type === 'list' && c.list ? (() => { const L = A.project.lists.find((l) => l.id === c.list); const cur = new Set(c.extra || []); return L && L.columns.length > 1 ? h('div', { class: 'checks' }, h('span', { class: 'dim small' }, 'also output'), L.columns.filter((x) => x !== c.col).map((x) => h('label', { class: 'check-pill' + (cur.has(x) ? ' on' : '') }, h('input', { type: 'checkbox', checked: cur.has(x), onchange: (e) => set((C) => { const s = new Set(C[i].extra || []); e.target.checked ? s.add(x) : s.delete(x); C[i].extra = [...s]; }) }), x))) : null; })() : null,
        h('div', { class: 'row' }, h('span', { class: 'dim small' }, 'Image folder'), h('select', { class: 'inp sm', onchange: (e) => set((C) => { C[i].imgPath = e.target.value; }) }, opt('', '— none —', !c.imgPath), A.project.paths.map((p) => opt(p.id, p.name, p.id === c.imgPath)))),
        c.type === 'toggle' ? h('div', { class: 'row' }, h('input', { class: 'inp sm', placeholder: 'On text (TRUE)', value: c.on || '', onchange: (e) => set((C) => { C[i].on = e.target.value; }) }), h('input', { class: 'inp sm', placeholder: 'Off text (FALSE)', value: c.off || '', onchange: (e) => set((C) => { C[i].off = e.target.value; }) })) : null)),
      h('button', { class: 'btn sm', onclick: (e) => { e.preventDefault(); set((C) => C.push({ name: 'Column ' + (C.length + 1), type: 'text' })); } }, '+ Column')));
  }

  // ================================================================== expose to panels.js
  window.App = { A, E, h, opt, $, $$, toast, modal, copy, download, later, commit, setValue, setTab, setMode, renderTab, renderControl, applyTheme, THEMES, panels, parseGrid, showHome, createFrom, importBackup, rebuildCols, typing, addModuleRaw: null };
  window.addEventListener('DOMContentLoaded', () => {});
  setTimeout(boot, 0);
})();
