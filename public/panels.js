/* AB LIVE Patchbay — the other tabs: Lists & paths, vMix link (the brain), Theme, Settings. */
(() => {
  'use strict';
  const { A, E, h, opt, $, toast, modal, copy, download, later, commit, setTab, panels, parseGrid, THEMES } = window.App;
  const B = window.Brain;
  const str = E.str;

  // ================================================================== LISTS & PATHS
  let curList = null;
  panels.lists = function () {
    const P = A.project;
    if (!P.lists.some((l) => l.id === curList)) curList = P.lists[0] ? P.lists[0].id : null;
    const L = P.lists.find((l) => l.id === curList);
    const side = h('aside', { class: 'side' },
      h('div', { class: 'side-h' }, 'Lists', h('span', { class: 'dim small' }, 'teams, talent, maps…')),
      P.lists.map((l) => h('button', { class: 'side-item' + (l.id === curList ? ' on' : ''), onclick: () => { curList = l.id; window.App.renderTab(); } }, h('span', null, l.name || 'Untitled'), h('span', { class: 'dim small' }, l.rows.length))),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn sm', onclick: () => { const id = E.uid('l'); commit((p) => p.lists.push({ id, name: 'New list', columns: ['Name'], rows: [['']] }), { render: 'none' }); curList = id; window.App.renderTab(); } }, '+ New list'),
        h('button', { class: 'btn sm ghost', onclick: importSheet }, 'From Google Sheet')));
    const ed = h('section', { class: 'card grow' });
    if (!L) ed.append(h('div', { class: 'empty' }, 'Lists hold the things operators pick from: team names, casters, maps, shows. Make one, paste it from a spreadsheet, or pull a tab from a Google Sheet.'));
    else ed.append(listEditor(L));
    return h('div', { class: 'panel' }, h('div', { class: 'split' }, side, ed), pathsCard(), profilesCard());
  };

  function listEditor(L) {
    const upd = (fn, render = true) => commit((p) => fn(p.lists.find((x) => x.id === L.id)), { render: render ? 'all' : 'none' });
    const used = E.allModules(A.project).filter((m) => m.cfg.list === L.id || (m.cfg.columns || []).some((c) => c.list === L.id));
    return h('div', { class: 'col' },
      h('div', { class: 'row between' },
        h('input', { class: 'inp title-inp', value: L.name, onchange: (e) => upd((l) => { l.name = e.target.value.trim() || 'List'; }) }),
        h('div', { class: 'row' },
          h('button', { class: 'btn sm ghost', onclick: () => { const ta = h('textarea', { class: 'inp mono', rows: 12, placeholder: 'Copy cells from Google Sheets / Excel (with the header row) and paste here' }); const hdr = h('input', { type: 'checkbox', checked: true });
            const close = modal('Paste into “' + L.name + '”', h('div', { class: 'col' }, ta, h('label', { class: 'fld check' }, hdr, h('span', null, 'First row is column names')),
              h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => { const g = parseGrid(ta.value); if (!g.length) return; upd((l) => { if (hdr.checked) { l.columns = g.shift().map((x, i) => str(x).trim() || 'Column ' + (i + 1)); } l.rows = g.map((r) => l.columns.map((_, i) => str(r[i]).trim())); }); close(); } }, 'Replace list')))); setTimeout(() => ta.focus(), 30); } }, 'Paste from sheet'),
          h('button', { class: 'btn sm ghost', onclick: () => download(`${L.name}.csv`, [L.columns, ...L.rows].map((r) => r.map((x) => /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x).join(',')).join('\n'), 'text/csv') }, 'CSV'),
          h('button', { class: 'btn sm ghost danger', onclick: () => { if (confirm(`Delete the list "${L.name}"?` + (used.length ? ` ${used.length} module(s) use it.` : ''))) commit((p) => { p.lists = p.lists.filter((x) => x.id !== L.id); }); } }, 'Delete'))),
      used.length ? h('div', { class: 'dim small' }, 'Used by: ' + used.map((m) => m.cfg.label || m.type).join(', ')) : null,
      h('div', { class: 'table-scroll tall' }, h('table', { class: 'grid-table list-table' },
        h('thead', null, h('tr', null, h('th', null, '#'), L.columns.map((c, j) => h('th', null, h('div', { class: 'row' },
          h('input', { class: 'inp sm th-inp', value: c, onchange: (e) => { const nv = e.target.value.trim() || c; upd((l) => { l.columns[j] = nv; }, false); for (const m of E.allModules(A.project)) if (m.cfg.list === L.id) commit((p) => { const mm = E.findModule(p, m.id); for (const k of ['col', 'imgCol', 'filterCol']) if (mm.cfg[k] === c) mm.cfg[k] = nv; mm.cfg.extra = (mm.cfg.extra || []).map((x) => (x === c ? nv : x)); }, { render: 'none', history: false }); } }),
          L.columns.length > 1 ? h('button', { class: 'icon-x sm', title: 'Delete column', onclick: () => { if (confirm(`Delete column "${c}"?`)) upd((l) => { l.columns.splice(j, 1); l.rows.forEach((r) => r.splice(j, 1)); }); } }, '×') : null))),
          h('th', null, h('button', { class: 'btn sm ghost', onclick: () => upd((l) => { l.columns.push('Column ' + (l.columns.length + 1)); l.rows.forEach((r) => r.push('')); }) }, '+ Col')))),
        h('tbody', null, L.rows.map((r, i) => h('tr', null, h('td', { class: 'num' }, i + 1),
          L.columns.map((_, j) => h('td', null, h('input', { class: 'inp sm', value: str(r[j]), oninput: (e) => { const v = e.target.value; later(`cell:${L.id}:${i}:${j}`, () => upd((l) => { l.rows[i][j] = v; }, false), 300); } }))),
          h('td', null, h('button', { class: 'icon-x sm', title: 'Move up', onclick: () => i && upd((l) => { [l.rows[i - 1], l.rows[i]] = [l.rows[i], l.rows[i - 1]]; }) }, '↑'), h('button', { class: 'icon-x sm', title: 'Delete row', onclick: () => upd((l) => { l.rows.splice(i, 1); }) }, '×'))))))),
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => upd((l) => { l.rows.push(l.columns.map(() => '')); }) }, '+ Row'), h('span', { class: 'dim small' }, `${L.rows.length} rows · ${L.columns.length} columns`)));
  }

  function importSheet() {
    const url = h('input', { class: 'inp', placeholder: 'https://docs.google.com/spreadsheets/d/…' });
    const tab = h('input', { class: 'inp', placeholder: 'Tab name, e.g. Variables (blank = first tab)' });
    const hdr = h('input', { type: 'number', class: 'inp', value: 1, min: 0 });
    const msg = h('div', { class: 'dim small' }, 'The sheet must be shared as “Anyone with the link → Viewer”. Each column with a header becomes a list column; empty columns are skipped. Pick the columns you want after loading.');
    const out = h('div', { class: 'col' });
    let grid = null;
    const load = async () => {
      const m = url.value.match(/\/d\/([a-zA-Z0-9-_]+)/); if (!m) return toast('Paste a Google Sheets link');
      const gid = (url.value.match(/[#&?]gid=(\d+)/) || [])[1];
      const u = `https://docs.google.com/spreadsheets/d/${m[1]}/gviz/tq?tqx=out:csv${tab.value.trim() ? '&sheet=' + encodeURIComponent(tab.value.trim()) : gid ? '&gid=' + gid : ''}&headers=0`;
      out.innerHTML = 'Loading…';
      try {
        const r = await fetch(u); if (!r.ok) throw new Error(r.status === 404 ? 'Not found — check the link and that it is shared' : r.statusText);
        grid = parseGrid(await r.text());
        render();
      } catch (e) { out.innerHTML = ''; out.append(h('div', { class: 'err' }, 'Could not load: ' + e.message)); }
    };
    function render() {
      out.innerHTML = '';
      const hi = Math.max(0, E.num(hdr.value, 1) - 1);
      const heads = grid[hi] || [];
      const cols = heads.map((x, i) => ({ i, name: str(x).trim() })).filter((c) => c.name);
      if (!cols.length) { out.append(h('div', { class: 'err' }, 'No column headers on that row.')); return; }
      const picks = cols.map((c) => ({ ...c, box: h('input', { type: 'checkbox', checked: true }) }));
      const name = h('input', { class: 'inp', value: tab.value.trim() || 'Imported' });
      out.append(h('div', { class: 'dim small' }, `${grid.length} rows found. Choose the columns for one list (make several lists from one tab if it holds different things side by side, like the E49 Variables tab).`),
        h('div', { class: 'checks' }, picks.map((c) => h('label', { class: 'check-pill on' }, c.box, c.name))),
        h('label', { class: 'fld' }, h('span', null, 'List name'), name),
        h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => {
          const ch = picks.filter((c) => c.box.checked); if (!ch.length) return;
          const rows = grid.slice(hi + 1).map((r) => ch.map((c) => str(r[c.i]).trim())).filter((r) => r.some(Boolean));
          const id = E.uid('l');
          commit((p) => p.lists.push({ id, name: name.value.trim() || 'Imported', columns: ch.map((c) => c.name), rows }), { render: 'none' });
          curList = id; toast(`Added ${rows.length} rows`); window.App.renderTab();
          picks.forEach((c) => { if (c.box.checked) c.box.checked = false; });
        } }, 'Add as list')));
    }
    hdr.onchange = () => grid && render();
    modal('Import from Google Sheets', h('div', { class: 'col' }, h('label', { class: 'fld' }, h('span', null, 'Sheet link'), url), h('div', { class: 'row' }, h('label', { class: 'fld grow' }, h('span', null, 'Tab'), tab), h('label', { class: 'fld sm' }, h('span', null, 'Header row'), hdr)), msg,
      h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: load }, 'Load')), out), { wide: true });
  }

  function pathsCard() {
    const P = A.project, ctx = E.makeCtx(P, A.values, Date.now());
    const upd = (fn) => commit((p) => fn(p), { render: 'none' });
    const body = h('tbody');
    P.paths.forEach((f, i) => body.append(h('tr', null,
      h('td', null, h('input', { class: 'inp sm', value: f.name, onchange: (e) => { upd((p) => { p.paths[i].name = e.target.value; }); window.App.renderTab(); } })),
      h('td', null, h('input', { class: 'inp sm mono', value: f.value, placeholder: 'D:\\Show\\Logos\\  or  {ROOT}Logos\\', onchange: (e) => { upd((p) => { p.paths[i].value = e.target.value; }); window.App.renderTab(); } })),
      h('td', null, h('input', { class: 'inp sm mono', style: { width: '70px' }, value: f.ext, onchange: (e) => { upd((p) => { p.paths[i].ext = e.target.value; }); window.App.renderTab(); } })),
      h('td', { class: 'mono small dim', title: 'Example' }, (ctx.pathOf(f.id) || {}).base + 'Name' + f.ext),
      h('td', null, h('button', { class: 'icon-x sm', onclick: () => { upd((p) => p.paths.splice(i, 1)); window.App.renderTab(); } }, '×')))));
    return h('section', { class: 'card' },
      h('div', { class: 'row between' }, h('h3', null, 'Image folders'), h('button', { class: 'btn sm', onclick: () => { upd((p) => p.paths.push({ id: E.uid('f'), name: 'Folder ' + (p.paths.length + 1), value: p.profiles.length ? '{ROOT}' : '', ext: '.png' })); window.App.renderTab(); } }, '+ Folder')),
      h('p', { class: 'dim small' }, 'Image outputs are built as folder + name + extension, e.g. ', h('code', null, 'D:\\Datalink\\Logos\\Team Alpha.png'), '. vMix loads the file from that path, so it has to exist on the vMix PC. Write ', h('code', null, '{ROOT}'), ' to use the machine root below.'),
      P.paths.length ? h('table', { class: 'grid-table' }, h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', null, 'Folder'), h('th', null, 'Ext'), h('th', null, 'Gives'), h('th'))), body) : h('div', { class: 'dim' }, 'No folders yet.'));
  }

  function profilesCard() {
    const P = A.project;
    const upd = (fn) => { commit((p) => fn(p), { render: 'none' }); window.App.renderTab(); };
    return h('section', { class: 'card' },
      h('div', { class: 'row between' }, h('h3', null, 'Machines'), h('button', { class: 'btn sm', onclick: () => upd((p) => { const id = E.uid('r'); p.profiles.push({ id, name: 'Machine ' + (p.profiles.length + 1), root: '' }); if (!p.settings.profile) p.settings.profile = id; }) }, '+ Machine')),
      h('p', { class: 'dim small' }, 'Same show, different PC? Give each machine its own root folder and switch between them from the Control tab (like the producer picker in the E49 sheet).'),
      P.profiles.map((r, i) => h('div', { class: 'row' },
        h('input', { type: 'radio', name: 'prof', checked: r.id === P.settings.profile || (!P.settings.profile && !i), onchange: () => upd((p) => { p.settings.profile = r.id; }) }),
        h('input', { class: 'inp sm', value: r.name, onchange: (e) => upd((p) => { p.profiles[i].name = e.target.value; }) }),
        h('input', { class: 'inp sm mono grow', value: r.root, placeholder: 'D:\\Show\\Datalink\\', onchange: (e) => upd((p) => { p.profiles[i].root = e.target.value; }) }),
        h('button', { class: 'icon-x sm', onclick: () => upd((p) => { p.profiles.splice(i, 1); if (p.settings.profile === r.id) p.settings.profile = p.profiles[0] ? p.profiles[0].id : ''; }) }, '×'))));
  }

  // ================================================================== vMIX LINK (+ the brain)
  let curTitle = null, linkView = null;
  panels.link = function () {
    const P = A.project;
    const feed = A.store.feedURL(A.id), data = A.store.feedURL(A.id, 'data');
    const urlRow = (label, u) => h('div', { class: 'url-row' }, h('span', { class: 'dim small' }, label), h('code', { class: 'url' }, u), h('button', { class: 'btn sm', onclick: () => copy(u) }, 'Copy'), h('a', { class: 'btn sm ghost', href: u, target: '_blank' }, 'Open ↗'));
    const connect = h('section', { class: 'card' }, h('h3', null, 'Connect vMix'),
      feed ? [urlRow('vMix / AutoLink', feed), urlRow('Nested JSON (overlays, Companion)', data),
        A.store.kind === 'local' && A.store.info ? (A.store.info.addresses || []).map((ip) => urlRow(`On the network (${ip})`, `http://${ip}:${A.store.info.port}/c/${A.id}/output.json`)) : null,
        h('ol', { class: 'steps' },
          h('li', null, 'vMix → ', h('b', null, 'Settings → Data Sources → Add → JSON'), ', paste the URL, refresh every 1 second.'),
          h('li', null, 'Or let ', h('b', null, 'AutoLink'), ' do the binding: choose ', h('b', null, 'JSON'), ', paste the same URL, connect to vMix. Fields named like the guide below link by themselves.'),
          h('li', null, 'Image fields get a full file path — the files must exist on the vMix PC.'))]
        : [h('p', { class: 'warn-box' }, 'This controller is only saved in this browser, so there is no live URL for vMix. Run it online or with the local server (node server.js) to get one. You can still download the feed:'),
          h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => download('output.json', JSON.stringify(E.buildOutput(P, A.values), null, 2)) }, 'Download output.json'))]);

    const brain = h('section', { class: 'card', id: 'brain' });
    const guide = h('section', { class: 'card', id: 'guide' });
    const preview = h('section', { class: 'card', id: 'feedprev' });
    linkView = { brain, guide, preview };
    renderBrain(); renderGuide(); renderPreview();
    return h('div', { class: 'panel' }, connect, brain, guide, preview);
  };
  panels.linkRefresh = () => { if (!linkView) return; if (!linkView.brain.contains(document.activeElement)) renderBrain(); renderPreview(); };

  function moduleName(id) { const m = E.findModule(A.project, id); return m ? m.cfg.label || E.TYPES[m.type].name : ''; }

  function renderPreview() {
    const box = linkView.preview; box.innerHTML = '';
    const cols = A.cols, out = E.buildTable(A.project, A.values, Date.now(), cols);
    box.append(h('div', { class: 'row between' }, h('h3', null, 'Live feed'), h('span', { class: 'dim small' }, `${cols.length} columns × ${out.rows.length} rows — exactly what vMix receives`)),
      h('div', { class: 'table-scroll tall' }, h('table', { class: 'grid-table feed' },
        h('thead', null, h('tr', null, h('th', null, 'Row'), cols.map((c) => h('th', { class: c.dup ? 'dup' : '', title: moduleName(c.module) + (c.dup ? ' — duplicate name, renamed' : '') }, c.name, c.kind === 'image' ? h('span', { class: 'kind k-image' }, 'img') : null)))),
        h('tbody', null, out.rows.map((r, i) => h('tr', null, h('td', { class: 'num' }, i + 1), r.map((x, j) => h('td', { class: cols[j].kind === 'image' ? 'path-cell' : '', title: x }, cols[j].kind === 'image' && x ? x.split(/[\\/]/).pop() : x))))))));
  }

  function renderGuide() {
    const box = linkView.guide; box.innerHTML = '';
    const all = [];
    const byMod = new Map();
    for (const c of A.cols) { if (!byMod.has(c.module)) byMod.set(c.module, []); byMod.get(c.module).push(c); }
    box.append(h('div', { class: 'row between' }, h('h3', null, 'GT naming guide'),
      h('button', { class: 'btn sm', onclick: () => copy(all.join('\n')) }, 'Copy all names')),
      h('p', { class: 'dim small' }, 'In GT Title Designer, give each text or image layer one of these names and it links with no set-up: ', h('code', null, 'NAME 2'), ' = column NAME, row 2. Case, spaces and underscores don\'t matter. Click a name to copy it.'));
    for (const [id, cols] of byMod) {
      box.append(h('div', { class: 'guide-mod' }, h('div', { class: 'guide-h' }, moduleName(id)),
        cols.map((c) => { const n = B.namesFor(c, 20); all.push(...n.list); return h('div', { class: 'guide-row' },
          h('span', { class: 'kind k-' + c.kind }, c.kind === 'image' ? 'image layer' : c.kind === 'color' ? 'colour' : 'text'),
          h('div', { class: 'guide-names' }, n.list.map((x) => h('button', { class: 'name-chip', title: n.vmixField(x), onclick: () => copy(x) }, x)), c.rows.length > 20 ? h('span', { class: 'dim small' }, `…to ${c.rows.length}`) : null)); })));
    }
  }

  // ------------------------------------------------------------------ brain
  function titles() { return Object.entries(A.project.links || {}).map(([name, t]) => ({ name, fields: t.fields || [], over: t.over || {} })); }
  function saveTitle(name, patch) { commit((p) => { p.links = p.links || {}; p.links[name] = { fields: [], over: {}, ...(p.links[name] || {}), ...patch }; }, { render: 'none' }); }

  function renderBrain() {
    const box = linkView.brain; box.innerHTML = '';
    const T = titles();
    if (!T.some((t) => t.name === curTitle)) curTitle = T[0] ? T[0].name : null;
    box.append(h('div', { class: 'row between' }, h('h3', null, 'Link a GT title ', h('span', { class: 'chip' }, 'brain')),
      h('div', { class: 'row' },
        h('button', { class: 'btn sm primary', onclick: openProject }, 'Open vMix project…'),
        h('button', { class: 'btn sm', onclick: pasteFields }, 'Paste field names'),
        T.length ? h('button', { class: 'btn sm ghost', title: 'Import this in AutoLink (Mappings → Import)', onclick: exportAutoLink }, 'Export for AutoLink') : null)),
      h('p', { class: 'dim small' }, 'Bring in a title’s fields and Patchbay works out where each one links — with the same rules AutoLink uses. For anything it can’t place, it suggests a column, renames an output to match your GT, or builds the modules for you.'));
    if (!T.length) { box.append(h('div', { class: 'empty' }, 'No titles yet. Open your .vmix / .vmixZip project (nothing leaves your computer) or paste the field names from GT Title Designer.')); return; }
    box.append(h('div', { class: 'title-tabs' }, T.map((t) => {
      const a = B.analyse(t.fields, A.cols, t.over);
      return h('button', { class: 'title-tab' + (t.name === curTitle ? ' on' : ''), onclick: () => { curTitle = t.name; renderBrain(); } }, t.name, h('span', { class: 'score ' + (a.hits === a.total ? 'ok' : a.hits ? 'mid' : 'bad') }, `${a.hits}/${a.total}`));
    })));
    const t = T.find((x) => x.name === curTitle);
    const a = B.analyse(t.fields, A.cols, t.over);
    const unlinked = a.rows.filter((r) => !r.linked || r.warn);
    const fixable = unlinked.filter((r) => r.suggestions[0] && r.suggestions[0].score >= 0.55);
    box.append(h('div', { class: 'brain-sum' },
      h('div', { class: 'big-score ' + (a.hits === a.total ? 'ok' : 'mid') }, `${a.hits}/${a.total}`),
      h('div', null, h('b', null, a.hits === a.total ? 'Every field links.' : `${a.total - a.hits} field${a.total - a.hits === 1 ? '' : 's'} won’t link yet.`),
        h('div', { class: 'dim small' }, a.group ? `Numbered fields use the ${a.group.toUpperCase()}_ columns.` : 'Matched by name.')),
      h('div', { class: 'row wrap' },
        fixable.length ? h('button', { class: 'btn sm primary', title: 'Rename feed columns to the GT names using the best suggestion for each', onclick: () => fixAll(t, fixable) }, `Rename ${fixable.length} to match`) : null,
        unlinked.length ? h('button', { class: 'btn sm', onclick: () => buildModules(t, unlinked) }, `Build modules for ${unlinked.length}`) : null,
        h('button', { class: 'btn sm ghost danger', onclick: () => { if (confirm(`Forget the title "${t.name}"?`)) commit((p) => { delete p.links[t.name]; }, { render: 'all' }); } }, 'Remove'))));
    const colOpts = A.cols.map((c) => c.name);
    box.append(h('div', { class: 'table-scroll tall' }, h('table', { class: 'grid-table brain' },
      h('thead', null, h('tr', null, h('th', null, 'GT field'), h('th', null, 'Links to'), h('th', null, 'Row'), h('th', null, 'Value now'), h('th', null, 'Brain'))),
      h('tbody', null, a.rows.map((r) => {
        const setOver = (o) => saveTitle(t.name, { over: { ...t.over, [r.field]: o } }) || renderBrain();
        const clearOver = () => { const o = { ...t.over }; delete o[r.field]; saveTitle(t.name, { over: o }); renderBrain(); };
        const colSel = h('select', { class: 'inp sm', onchange: (e) => { if (e.target.value === '__none') setOver({ src: 'none' }); else setOver({ col: e.target.value, row: r.n || 1 }); renderBrain(); } },
          opt('', r.linked ? r.col : '— not linked —', true), colOpts.filter((c) => c !== r.col).map((c) => opt(c, c)), opt('__none', 'Don’t link'));
        const rowIn = r.linked && r.map.src === 'cell' ? h('input', { class: 'inp sm mono', type: 'number', min: 1, style: { width: '64px' }, value: r.row, onchange: (e) => { setOver({ col: r.col, row: Math.max(1, E.num(e.target.value, 1)) }); renderBrain(); } }) : null;
        return h('tr', { class: r.linked && !r.warn ? 'ok' : 'no' },
          h('td', null, h('span', { class: 'kind k-' + (r.kind === 'image' ? 'image' : 'text') }, r.kind === 'image' ? 'img' : 'txt'), ' ', h('span', { class: 'mono' }, r.field)),
          h('td', null, colSel, r.manual ? h('button', { class: 'linkish small', title: 'Back to automatic', onclick: clearOver }, 'auto') : null),
          h('td', null, rowIn),
          h('td', { class: 'val', title: r.value || '' }, r.value == null ? '' : r.kind === 'image' && r.value ? r.value.split(/[\\/]/).pop() : r.value || h('i', { class: 'dim' }, 'empty')),
          h('td', null, r.linked && !r.warn ? h('span', { class: 'ok-t' }, r.manual ? '✓ set by hand' : '✓ links') :
            h('div', { class: 'sugg' }, r.warn ? h('div', { class: 'warn-t' }, r.warn) : null,
              r.suggestions.slice(0, 3).map((s) => h('div', { class: 'sugg-row' },
                h('span', { class: 'mono' }, s.col), h('span', { class: 'conf' }, Math.round(s.score * 100) + '%'),
                h('button', { class: 'btn xs', title: `Link ${r.field} to ${s.col}`, onclick: () => { setOver({ col: s.col, row: r.n || 1 }); renderBrain(); } }, 'Use'),
                h('button', { class: 'btn xs ghost', title: `Rename the feed column ${s.col} to “${B.renameTarget(r.field)}” so it links by name everywhere`, onclick: () => { renameColumn(s.col, B.renameTarget(r.field)); } }, 'Rename'))),
              !r.suggestions.length ? h('span', { class: 'dim small' }, 'No close match — build a module for it') : null)));
      })))));
  }

  function renameColumn(colName, target) {
    const c = A.cols.find((x) => x.name === colName); if (!c) return;
    if (A.cols.some((x) => x.name === target && x !== c)) { if (!confirm(`A column called "${target}" already exists. Rename anyway? (the other one gets _2)`)) return; }
    commit((p) => { const m = E.findModule(p, c.module); m.cfg.rename = { ...(m.cfg.rename || {}), [c.f || '_']: target }; E.renameRefs(p, colName, target); }, { render: 'none' });
    toast(`${colName} → ${target}`); renderBrain(); renderGuide(); renderPreview();
  }
  function fixAll(t, rows) {
    const done = new Set();
    commit((p) => {
      for (const r of rows) {
        const target = B.renameTarget(r.field), s = r.suggestions[0];
        if (done.has(s.col) || done.has('t:' + target)) continue;
        const c = A.cols.find((x) => x.name === s.col); if (!c) continue;
        const m = E.findModule(p, c.module); m.cfg.rename = { ...(m.cfg.rename || {}), [c.f || '_']: target };
        E.renameRefs(p, s.col, target);
        done.add(s.col); done.add('t:' + target);
      }
    }, { render: 'none' });
    toast(`Renamed ${done.size / 2} column${done.size === 2 ? '' : 's'}`); renderBrain(); renderGuide(); renderPreview();
  }
  function buildModules(t, rows) {
    const plan = B.planModules(rows.map((r) => ({ name: r.field, kind: r.kind })));
    const pid = E.uid('p');
    const imgPath = A.project.paths[0] ? A.project.paths[0].id : '';
    let y = 0;
    const mods = plan.map((pl) => {
      if (pl.type === 'table') {
        const d = E.defaultsFor('table');
        const rename = {};
        const columns = pl.columns.map((c) => {
          const col = { name: c.name, type: 'text', extra: [] };
          if (c.image) { col.imgPath = imgPath; rename[E.keyify(c.name)] = c.name + ' FILE'; rename[E.keyify(c.name) + '_IMAGE'] = c.name; }
          return col;
        });
        const m = { id: E.uid(), type: 'table', x: 0, y, w: 12, h: Math.min(12, 3 + Math.ceil(pl.rows * 0.9)), color: '', cfg: { ...d.cfg, label: pl.columns.map((c) => c.name).join(' / '), key: '', columns, rows: pl.rows, rename } };
        y += m.h; return m;
      }
      const d = E.defaultsFor('text');
      const m = { id: E.uid(), type: 'text', x: (y % 2) * 6, y, w: 6, h: 2, color: '', cfg: { ...d.cfg, label: pl.name, key: '', rename: pl.image ? { _: pl.name + ' FILE', IMAGE: pl.name } : { _: pl.name }, imgPath: pl.image ? imgPath : '' } };
      y += 2; return m;
    });
    commit((p) => { p.pages.push({ id: pid, name: t.name.replace(/\.(gtzip|gtxml|xaml)$/i, '').slice(0, 24) || 'From GT', modules: mods }); }, { render: 'none' });
    toast(`Added ${mods.length} module${mods.length === 1 ? '' : 's'} on a new page${plan.some((x) => x.image) && !imgPath ? ' — add an image folder for the image fields' : ''}`);
    renderBrain(); renderGuide(); renderPreview();
  }

  function openProject() {
    const inp = h('input', { type: 'file', accept: '.vmix,.vmixZip,.vmixzip,.xml' });
    inp.onchange = async () => {
      try {
        const list = await B.readProjectFile(await inp.files[0].arrayBuffer());
        if (!list.length) return toast('No GT titles with fields in that project');
        const picks = list.map((t) => ({ t, box: h('input', { type: 'checkbox', checked: true }) }));
        const close = modal(`${inp.files[0].name} — ${list.length} title${list.length === 1 ? '' : 's'}`, h('div', { class: 'col' },
          h('p', { class: 'dim small' }, 'Pick the titles this controller drives. Each one is checked against the feed.'),
          h('div', { class: 'pick-list' }, picks.map(({ t, box }) => { const a = B.analyse(t.fields, A.cols); return h('label', { class: 'pick' }, box, h('span', { class: 'grow' }, h('b', null, t.title), h('span', { class: 'dim small' }, ` · input ${t.number} · ${t.fields.length} fields`)), h('span', { class: 'score ' + (a.hits === a.total ? 'ok' : a.hits ? 'mid' : 'bad') }, `${a.hits}/${a.total} link now`)); })),
          h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => {
            const ch = picks.filter((p) => p.box.checked);
            commit((p) => { p.links = p.links || {}; for (const { t } of ch) p.links[t.title] = { fields: t.fields.map((f) => ({ name: f.name, kind: f.kind })), over: (p.links[t.title] || {}).over || {} }; }, { render: 'none' });
            curTitle = ch[0] ? ch[0].t.title : curTitle; close(); renderBrain();
          } }, 'Add titles'))), { wide: true });
      } catch (e) { toast(e.message); }
    };
    inp.click();
  }
  function pasteFields() {
    const name = h('input', { class: 'inp', placeholder: 'Title name, e.g. Lower Third.gtzip' });
    const ta = h('textarea', { class: 'inp mono', rows: 10, placeholder: 'One field per line, e.g.\nTeam 1\nTeam 2\nLogo 1.Source\n\n…or paste the XML from http://<vmix>:8088/api' });
    const close = modal('Paste GT field names', h('div', { class: 'col' }, h('label', { class: 'fld' }, h('span', null, 'Title'), name), ta,
      h('p', { class: 'dim small' }, 'Image layers: end the name with .Source (or start the line with image:).'),
      h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => {
        const f = B.parseFieldText(ta.value); if (!f.length) return toast('No fields found');
        const n = name.value.trim() || 'Title ' + (titles().length + 1);
        saveTitle(n, { fields: f }); curTitle = n; close(); renderBrain();
      } }, 'Check fields'))));
    setTimeout(() => ta.focus(), 30);
  }
  function exportAutoLink() {
    const T = titles();
    const over = Object.fromEntries(T.map((t) => [t.name, t.over]));
    const file = B.autolinkExport(T.map((t) => ({ name: t.name, fields: t.fields })), A.cols, over);
    download(`${A.project.name.replace(/[^\w\- ]+/g, '')} - AutoLink mappings.json`, JSON.stringify(file, null, 2));
    toast('In AutoLink: Mappings → Import');
  }

  // ================================================================== THEME
  panels.theme = function () {
    const t = A.project.theme;
    const set = (patch) => commit((p) => { p.theme = { ...p.theme, ...patch }; }, { render: 'all' });
    const base = THEMES[t.preset] || THEMES.ablive;
    const colorFld = (k, label) => h('label', { class: 'fld sm' }, h('span', null, label), h('div', { class: 'row' },
      h('input', { type: 'color', class: 'colorpick', value: t[k] || base[k], oninput: (e) => later('th:' + k, () => set({ [k]: e.target.value }), 120) }),
      t[k] ? h('button', { class: 'icon-x sm', title: 'Back to preset', onclick: () => set({ [k]: '' }) }, '×') : null));
    const seg = (k, label, opts, def) => h('div', { class: 'fld' }, h('span', null, label), h('div', { class: 'seg' }, opts.map(([v, l]) => h('button', { class: (t[k] || def) === v ? 'on' : '', onclick: () => set({ [k]: v }) }, l))));
    return h('div', { class: 'panel' },
      h('section', { class: 'card' }, h('h3', null, 'Presets'),
        h('div', { class: 'theme-grid' }, Object.entries(THEMES).map(([k, th]) => h('button', { class: 'theme-card' + (t.preset === k ? ' on' : ''), style: { background: th.bg, color: th.text, borderColor: t.preset === k ? th.accent : '' }, onclick: () => commit((p) => { p.theme = { ...p.theme, preset: k, accent: '', bg: '', panel: '', text: '', glow: '' }; }) },
          h('span', { class: 'tc-panel', style: { background: th.panel } }, h('span', { class: 'tc-bar', style: { background: th.accent } }), h('span', { class: 'tc-line' }), h('span', { class: 'tc-line short' })),
          h('span', { class: 'tc-name' }, th.name))))),
      h('section', { class: 'card' }, h('h3', null, 'Customise'),
        h('div', { class: 'row wrap' }, colorFld('accent', 'Accent'), colorFld('bg', 'Background'), colorFld('panel', 'Panels'), colorFld('text', 'Text'), colorFld('glow', 'Glow')),
        seg('density', 'Density', [['compact', 'Compact'], ['normal', 'Normal'], ['touch', 'Touch screen']], 'normal'),
        seg('font', 'Font', [['barlow', 'Barlow (AB LIVE)'], ['inter', 'Inter'], ['system', 'System'], ['mono', 'Mono']], 'barlow'),
        seg('heads', 'Module headers', [['bar', 'Accent bar'], ['plain', 'Plain'], ['filled', 'Filled']], 'bar'),
        h('div', { class: 'row wrap' },
          h('label', { class: 'fld' }, h('span', null, `Corner radius: ${t.radius ?? 6}px`), h('input', { type: 'range', min: 0, max: 18, value: t.radius ?? 6, oninput: (e) => later('th', () => set({ radius: +e.target.value }), 80) })),
          h('label', { class: 'fld' }, h('span', null, `Text size: ${t.scale || 100}%`), h('input', { type: 'range', min: 85, max: 140, step: 5, value: t.scale || 100, oninput: (e) => later('th', () => set({ scale: +e.target.value }), 80) }))),
        h('p', { class: 'dim small' }, 'The theme is saved with the controller, so every operator sees the same look. Give a single module its own colour in Edit mode (⚙ → Accent) — handy for team colours.')));
  };

  // ================================================================== SETTINGS
  panels.settings = function () {
    const P = A.project;
    const share = location.origin + location.pathname + '?c=' + A.id;
    return h('div', { class: 'panel' },
      h('section', { class: 'card' }, h('h3', null, 'Controller'),
        h('label', { class: 'fld' }, h('span', null, 'Name'), h('input', { class: 'inp', value: P.name, onchange: (e) => commit((p) => { p.name = e.target.value.trim() || 'Controller'; }) })),
        h('div', { class: 'row wrap' },
          h('label', { class: 'fld sm' }, h('span', null, 'Minimum feed rows'), h('input', { class: 'inp', type: 'number', min: 1, value: P.settings.minRows, onchange: (e) => commit((p) => { p.settings.minRows = Math.max(1, E.num(e.target.value, 1)); }) })),
          h('label', { class: 'fld grow' }, h('span', null, 'Blank image (used when an image output is empty)'), h('input', { class: 'inp mono', value: P.settings.blankImage, placeholder: 'D:\\Show\\Blank.png — leave empty to clear the image', onchange: (e) => commit((p) => { p.settings.blankImage = e.target.value.trim(); }) }))),
        h('p', { class: 'dim small' }, 'Every column is padded to the same number of rows so empty slots clear in vMix.')),
      h('section', { class: 'card' }, h('h3', null, 'Share'),
        A.store.kind === 'browser' ? h('p', { class: 'warn-box' }, 'Saved in this browser only — other people can’t open it. Export a backup to move it.') :
          [h('div', { class: 'url-row' }, h('code', { class: 'url' }, share), h('button', { class: 'btn sm', onclick: () => copy(share) }, 'Copy link')),
            h('p', { class: 'dim small' }, 'Anyone with this link can run and edit the controller. Every open copy stays in sync.')]),
      h('section', { class: 'card' }, h('h3', null, 'Backup'),
        h('div', { class: 'row wrap' },
          h('button', { class: 'btn sm', onclick: () => download(`${P.name.replace(/[^\w\- ]+/g, '')} backup ${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`, JSON.stringify({ app: 'AB LIVE Patchbay', project: P, values: A.values }, null, 2)) }, 'Export backup'),
          h('button', { class: 'btn sm ghost', onclick: () => {
            const inp = h('input', { type: 'file', accept: '.json' });
            inp.onchange = async () => { try { const d = JSON.parse(await inp.files[0].text()); if (!d.project) throw new Error('Not a Patchbay backup'); if (!confirm('Replace this controller with the backup?')) return; const keep = A.id; commit((p) => { Object.assign(p, E.sanitizeProject(d.project), { id: keep }); }); for (const [k, v] of Object.entries(d.values || {})) window.App.setValue(k, v); toast('Restored'); } catch (e) { toast(e.message); } };
            inp.click(); } }, 'Restore from backup…'),
          h('button', { class: 'btn sm ghost', onclick: () => { if (confirm('Clear every live value (scores, picks, text)? The layout stays.')) { for (const m of E.allModules(P)) if (A.values[m.id] !== undefined) window.App.setValue(m.id, E.clone(E.TYPES[m.type].val)); toast('Values reset'); } } }, 'Reset all values'))),
      h('section', { class: 'card' }, h('h3', null, 'Keys'),
        h('div', { class: 'keys' }, [['E', 'Switch between Live and Edit'], ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo layout changes (Edit)'], ['Delete', 'Remove the selected module (Edit)'], ['Esc', 'Deselect']].map(([k, d]) => h('div', null, h('kbd', null, k), h('span', null, d))))),
      h('div', { class: 'row' }, h('a', { class: 'btn ghost', href: './' }, '← All controllers')));
  };
})();
