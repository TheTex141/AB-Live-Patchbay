/*
 * AB LIVE Patchbay — engine
 * Shared by the web page (window.Engine) and the local server (require('./public/engine.js')).
 *
 * A controller ("project") is a set of pages, each holding modules on a 12-column grid.
 * Every module turns its live value into one or more output COLUMNS; all columns together
 * make the vMix feed: a flat array of rows (row 1 = index 0), the same shape as the
 * Screwball Scramble output.json, so AutoLink and vMix Data Sources read it directly.
 *
 *   column name = <module key>_<field>   e.g.  MATCH_A_NAME, TALENT, TALENT_SOCIAL
 *   GT field    = <column> <row>         e.g.  "TALENT 2"  →  column TALENT, row 2
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------------ helpers
  const uid = (p = 'm') => p + Math.random().toString(36).slice(2, 9);
  const str = (v) => (v == null ? '' : String(v));
  const keyify = (s) => str(s).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const lines = (s) => str(s).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
  const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
  const pad = (n, w) => String(n).padStart(w, '0');
  const isNum = (v) => str(v).trim() !== '' && Number.isFinite(Number(v));

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function fmtDur(ms, fmt, up) {
    ms = Math.max(0, ms);
    const total = up ? Math.floor(ms / 1000) : Math.ceil(ms / 1000);
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    const cs = Math.floor((ms % 1000) / 10);
    switch (fmt) {
      case 'hh:mm:ss': return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}`;
      case 'mm:ss': return `${pad(h * 60 + m, 2)}:${pad(s, 2)}`;
      case 'm:ss.cc': return `${h * 60 + m}:${pad(s, 2)}.${pad(cs, 2)}`;
      case 'seconds': return String(total);
      default: return h ? `${h}:${pad(m, 2)}:${pad(s, 2)}` : `${m}:${pad(s, 2)}`;
    }
  }

  // "1:30:00", "5:00", "90", "90s", "5m", "1h 30m" → milliseconds (null if it can't be read)
  function parseDur(text) {
    const t = str(text).trim().toLowerCase();
    if (!t) return null;
    if (/^\d+(\.\d+)?$/.test(t)) return Math.round(parseFloat(t) * 1000);
    if (/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(t)) {
      const p = t.split(':').map(parseFloat);
      const sec = p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
      return Math.round(sec * 1000);
    }
    const re = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)/g;
    let m, ms = 0, hit = false;
    while ((m = re.exec(t))) { hit = true; const u = m[2][0]; ms += parseFloat(m[1]) * (u === 'h' ? 3600000 : u === 'm' ? 60000 : 1000); }
    return hit ? Math.round(ms) : null;
  }
  // "14:30", "14:30:15", "2:30pm", "9am" → seconds after midnight (null if it can't be read)
  function parseClock(text) {
    const t = str(text).trim().toLowerCase().replace(/\s+/g, '');
    const m = t.match(/^(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?(am|pm)?$/);
    if (!m) return null;
    let h = +m[1]; const mi = +(m[2] || 0), se = +(m[3] || 0);
    if (m[4] === 'pm' && h < 12) h += 12;
    if (m[4] === 'am' && h === 12) h = 0;
    if (h > 23 || mi > 59 || se > 59 || (!m[2] && !m[4])) return null;
    return h * 3600 + mi * 60 + se;
  }
  // seconds after midnight right now, in a time zone (or the computer's own)
  function secOfDay(now, tz) {
    const [h, m, s] = clockText(now, 'hh:mm:ss', tz).split(':').map(Number);
    return h * 3600 + m * 60 + s + (now % 1000) / 1000;
  }

  function clockText(now, fmt, tz) {
    try {
      const o = { hour: '2-digit', minute: '2-digit', hour12: false };
      if (fmt === 'hh:mm:ss') o.second = '2-digit';
      if (tz) o.timeZone = tz;
      return new Intl.DateTimeFormat('en-GB', o).format(new Date(now));
    } catch { return new Date(now).toTimeString().slice(0, fmt === 'hh:mm:ss' ? 8 : 5); }
  }

  // ------------------------------------------------------------------ module catalogue
  // Inspector field kinds: text, textarea, number, bool, select, list, listcol, listcols, path, module, color, columns, lines
  const SOURCE_FIELDS = [
    { k: 'source', label: 'Options from', t: 'select', options: [['list', 'A list'], ['options', 'Typed options']] },
    { k: 'list', label: 'List', t: 'list', when: (c) => c.source !== 'options' },
    { k: 'col', label: 'Show column', t: 'listcol', of: 'list', when: (c) => c.source !== 'options' },
    { k: 'options', label: 'Options (one per line)', t: 'textarea', when: (c) => c.source === 'options' },
    { k: 'filterCol', label: 'Filter: only rows where column', t: 'listcol', of: 'list', blank: '— no filter —', when: (c) => c.source !== 'options' },
    { k: 'filterBy', label: '…equals the value of', t: 'module', blank: '— pick a module —', when: (c) => c.source !== 'options' && c.filterCol },
    { k: 'extra', label: 'Also output these columns', t: 'listcols', of: 'list', when: (c) => c.source !== 'options' },
  ];
  const IMAGE_FIELDS = [
    { k: 'imgPath', label: 'Image output: folder', t: 'path', blank: '— no image —', group: 'Image' },
    { k: 'imgCol', label: 'File name from column', t: 'listcol', of: 'list', blank: '(the shown value)', when: (c) => c.imgPath && c.source !== 'options' },
    { k: 'imgSuffix', label: 'Add to file name', t: 'text', placeholder: 'e.g. White', when: (c) => c.imgPath },
  ];
  const BASE = [
    { k: 'label', label: 'Label', t: 'text' },
    { k: 'key', label: 'Output name (column prefix)', t: 'text', mono: true, upper: true },
  ];

  const TYPES = {
    heading: {
      name: 'Heading / note', icon: 'H', cat: 'Layout', desc: 'Section title or a note for operators. No output.',
      size: [12, 1], cfg: { text: 'Section', sub: '', style: 'title' }, val: null,
      fields: [
        { k: 'text', label: 'Text', t: 'text' }, { k: 'sub', label: 'Sub text', t: 'text' },
        { k: 'style', label: 'Style', t: 'select', options: [['title', 'Section title'], ['note', 'Note'], ['warn', 'Warning']] },
      ],
      out: () => [],
    },

    text: {
      name: 'Text', icon: 'T', cat: 'Inputs', desc: 'A line of text — names, titles, lower thirds.',
      size: [4, 2], cfg: { label: 'Text', key: 'TEXT', multiline: false, placeholder: '', presets: '', imgPath: '', imgSuffix: '' }, val: '',
      fields: [...BASE, { k: 'placeholder', label: 'Placeholder', t: 'text' }, { k: 'multiline', label: 'Multi-line box', t: 'bool' },
        { k: 'presets', label: 'Quick-fill buttons (one per line)', t: 'textarea' },
        { k: 'imgPath', label: 'Treat as image: folder', t: 'path', blank: '— plain text —', group: 'Image' },
        { k: 'imgSuffix', label: 'Add to file name', t: 'text', when: (c) => c.imgPath }],
      out: (m, v, ctx) => {
        const o = [{ f: '', kind: 'text', rows: [str(v)] }];
        if (m.cfg.imgPath) o.push({ f: 'IMAGE', kind: 'image', rows: [ctx.img(m.cfg.imgPath, v, m.cfg.imgSuffix)] });
        return o;
      },
    },

    number: {
      name: 'Number / score', icon: '#', cat: 'Inputs', desc: 'A counter with − / + buttons.',
      size: [3, 2], cfg: { label: 'Score', key: 'SCORE', min: 0, max: '', step: 1, pad: 0, prefix: '', suffix: '' }, val: 0,
      fields: [...BASE, { k: 'min', label: 'Min', t: 'number' }, { k: 'max', label: 'Max (blank = none)', t: 'number' }, { k: 'step', label: 'Step', t: 'number' },
        { k: 'pad', label: 'Pad with zeros to digits', t: 'number' }, { k: 'prefix', label: 'Prefix', t: 'text' }, { k: 'suffix', label: 'Suffix', t: 'text' }],
      out: (m, v) => {
        const n = num(v), w = num(m.cfg.pad);
        const s = w > 0 ? pad(Math.abs(n), w) : String(Math.abs(n));
        return [{ f: '', kind: 'text', rows: [str(m.cfg.prefix) + (n < 0 ? '-' : '') + s + str(m.cfg.suffix)] }];
      },
    },

    toggle: {
      name: 'Toggle', icon: '◐', cat: 'Inputs', desc: 'On / off switch — outputs TRUE/FALSE or your own words.',
      size: [3, 2], cfg: { label: 'Toggle', key: 'TOGGLE', on: 'TRUE', off: 'FALSE', onLabel: 'On', offLabel: 'Off' }, val: false,
      fields: [...BASE, { k: 'onLabel', label: 'Button text when on', t: 'text' }, { k: 'offLabel', label: 'Button text when off', t: 'text' },
        { k: 'on', label: 'Output when on', t: 'text' }, { k: 'off', label: 'Output when off', t: 'text' }],
      out: (m, v) => [{ f: '', kind: 'text', rows: [v ? str(m.cfg.on) : str(m.cfg.off)] }],
    },

    color: {
      name: 'Colour', icon: '●', cat: 'Inputs', desc: 'Colour picker with swatches — outputs a hex code.',
      size: [3, 2], cfg: { label: 'Colour', key: 'COLOUR', swatches: '#E3141F\n#2E62B4\n#2BB673\n#F2A93B\n#FFFFFF\n#000000' }, val: '#E3141F',
      fields: [...BASE, { k: 'swatches', label: 'Swatches (one hex per line)', t: 'textarea' }],
      out: (m, v) => [{ f: '', kind: 'color', rows: [str(v)] }],
    },

    select: {
      name: 'Picker', icon: '▾', cat: 'Lists', desc: 'Pick one item from a list — dropdown or big buttons. Can output extra columns and an image path.',
      size: [4, 2], cfg: { label: 'Pick', key: 'PICK', style: 'dropdown', source: 'list', list: '', col: '', options: 'Option 1\nOption 2', extra: [], filterCol: '', filterBy: '', imgPath: '', imgCol: '', imgSuffix: '' }, val: '',
      fields: [...BASE, { k: 'style', label: 'Style', t: 'select', options: [['dropdown', 'Dropdown'], ['buttons', 'Buttons']] }, ...SOURCE_FIELDS, ...IMAGE_FIELDS],
      out: (m, v, ctx) => {
        const row = ctx.rowFor(m, v);
        return [{ f: '', kind: 'text', rows: [str(v)] }, ...ctx.extras(m, [row]), ...ctx.images(m, [v], [row])];
      },
    },

    slots: {
      name: 'Slots', icon: '☰', cat: 'Lists', desc: 'Several pickers in a row — on-air talent, couch, line-ups. Outputs one row per slot.',
      size: [6, 4], cfg: { label: 'Talent', key: 'TALENT', labels: 'Host\nCaster 1\nCaster 2', source: 'list', list: '', col: '', options: '', extra: [], filterCol: '', filterBy: '', imgPath: '', imgCol: '', imgSuffix: '', outLabels: false }, val: [],
      fields: [...BASE, { k: 'labels', label: 'Slots (one label per line)', t: 'textarea' }, { k: 'outLabels', label: 'Output the slot labels too (_LABEL)', t: 'bool' }, ...SOURCE_FIELDS, ...IMAGE_FIELDS],
      out: (m, v, ctx) => {
        const n = Math.max(1, lines(m.cfg.labels).length);
        const vals = Array.from({ length: n }, (_, i) => str(v[i]));
        const rows = vals.map((x) => ctx.rowFor(m, x));
        const o = [{ f: '', kind: 'text', rows: vals }, ...ctx.extras(m, rows), ...ctx.images(m, vals, rows)];
        if (m.cfg.outLabels) o.push({ f: 'LABEL', kind: 'text', rows: lines(m.cfg.labels) });
        return o;
      },
    },

    versus: {
      name: 'Match (A vs B)', icon: '⚔', cat: 'Esports', desc: 'Two teams with scores, logos, swap sides and series format.',
      size: [8, 4], cfg: { label: 'Match', key: 'MATCH', nameA: 'Team A', nameB: 'Team B', format: 'BO3', scores: true, imgScore: false, photoPath: '', rowsLayout: false, source: 'list', list: '', col: '', options: '', extra: [], filterCol: '', filterBy: '', imgPath: '', imgCol: '', imgSuffix: '' },
      val: { a: '', b: '', sa: 0, sb: 0 },
      fields: [...BASE, { k: 'nameA', label: 'Left label', t: 'text' }, { k: 'nameB', label: 'Right label', t: 'text' },
        { k: 'format', label: 'Series', t: 'select', options: [['', 'None'], ['BO1', 'Best of 1'], ['BO3', 'Best of 3'], ['BO5', 'Best of 5'], ['BO7', 'Best of 7']] },
        { k: 'scores', label: 'Show scores', t: 'bool' },
        { k: 'imgScore', label: 'Add the score to image names (Boba0.png, Boba1.png…)', t: 'bool', when: (c) => c.imgPath && c.scores },
        { k: 'photoPath', label: 'Second picture: folder (outputs A_PHOTO / B_PHOTO)', t: 'path', blank: '— none —', group: 'Image' },
        { k: 'rowsLayout', label: 'Also output as rows (TEAM 1 / TEAM 2)', t: 'bool' },
        ...SOURCE_FIELDS, ...IMAGE_FIELDS],
      out: (m, v, ctx) => {
        const c = m.cfg, ra = ctx.rowFor(m, v.a), rb = ctx.rowFor(m, v.b);
        const sa = num(v.sa), sb = num(v.sb);
        const bo = parseInt(str(c.format).replace(/\D/g, ''), 10) || 0, need = bo ? Math.ceil(bo / 2) : 0;
        const winner = need && sa >= need ? str(v.a) : need && sb >= need ? str(v.b) : '';
        const o = [
          { f: 'A_NAME', kind: 'text', rows: [str(v.a)] }, { f: 'B_NAME', kind: 'text', rows: [str(v.b)] },
        ];
        if (c.scores) o.push({ f: 'A_SCORE', kind: 'text', rows: [String(sa)] }, { f: 'B_SCORE', kind: 'text', rows: [String(sb)] }, { f: 'SCORE', kind: 'text', rows: [`${sa} - ${sb}`] });
        for (const x of ctx.extras(m, [ra])) o.push({ ...x, f: 'A_' + x.f });
        for (const x of ctx.extras(m, [rb])) o.push({ ...x, f: 'B_' + x.f });
        if (c.imgPath) {
          const sx = (n) => (c.imgScore && c.scores ? String(n) : '');
          o.push({ f: 'A_LOGO', kind: 'image', rows: [ctx.imgFor(m, v.a, ra, sx(sa))] }, { f: 'B_LOGO', kind: 'image', rows: [ctx.imgFor(m, v.b, rb, sx(sb))] });
        }
        if (c.photoPath) o.push({ f: 'A_PHOTO', kind: 'image', rows: [ctx.img(c.photoPath, v.a)] }, { f: 'B_PHOTO', kind: 'image', rows: [ctx.img(c.photoPath, v.b)] });
        if (c.format) o.push({ f: 'FORMAT', kind: 'text', rows: [str(c.format)] }, { f: 'WINNER', kind: 'text', rows: [winner] });
        if (c.rowsLayout) {
          o.push({ f: 'TEAM', kind: 'text', rows: [str(v.a), str(v.b)] });
          if (c.scores) o.push({ f: 'TEAM_SCORE', kind: 'text', rows: [String(sa), String(sb)] });
          if (c.imgPath) o.push({ f: 'TEAM_LOGO', kind: 'image', rows: [ctx.imgFor(m, v.a, ra, c.imgScore && c.scores ? String(sa) : ''), ctx.imgFor(m, v.b, rb, c.imgScore && c.scores ? String(sb) : '')] });
        }
        return o;
      },
    },

    matches: {
      name: 'Matches (fixtures & standings)', icon: '⚔⚔', cat: 'Esports', desc: 'Several A vs B matches in one module — fixtures, results and the live match — with an automatic standings table.',
      size: [12, 7], cfg: {
        label: 'Matches', key: 'MATCHES', pushTo: '', count: 4, imgScore: false, labels: '', format: 'BO3', scores: true, times: true, status: true,
        standings: true, winPts: 3, drawPts: 1, lossPts: 0, sortBy: 'pts',
        source: 'list', list: '', col: '', options: '', extra: [], filterCol: '', filterBy: '', imgPath: '', imgCol: '', imgSuffix: '',
      },
      val: { rows: [], live: 0 },
      fields: [...BASE,
        { k: 'pushTo', label: 'Put on air / Live sends the match to', t: 'module', types: ['versus'], blank: 'The first Match panel (automatic)', pre: [['none', 'Nowhere — keep it in this module']] },
        { k: 'count', label: 'Matches to start with', t: 'number' },
        { k: 'labels', label: 'Match names (one per line, e.g. Quarter-final 1)', t: 'textarea' },
        { k: 'format', label: 'Series', t: 'select', options: [['', 'None'], ['BO1', 'Best of 1'], ['BO3', 'Best of 3'], ['BO5', 'Best of 5'], ['BO7', 'Best of 7']] },
        { k: 'scores', label: 'Scores', t: 'bool' }, { k: 'times', label: 'Start times', t: 'bool' },
        { k: 'imgScore', label: 'Add the score to on-air image names (Boba0.png…)', t: 'bool', when: (c) => c.imgPath && c.scores }, { k: 'status', label: 'Status (Upcoming / Live / Final)', t: 'bool' },
        { k: 'standings', label: 'Work out a standings table from the results', t: 'bool', group: 'Standings' },
        { k: 'winPts', label: 'Points for a win', t: 'number', when: (c) => c.standings },
        { k: 'drawPts', label: 'Points for a draw', t: 'number', when: (c) => c.standings },
        { k: 'lossPts', label: 'Points for a loss', t: 'number', when: (c) => c.standings },
        { k: 'sortBy', label: 'Rank by', t: 'select', options: [['pts', 'Points, then score difference'], ['wins', 'Wins, then score difference'], ['diff', 'Score difference']], when: (c) => c.standings },
        ...SOURCE_FIELDS, ...IMAGE_FIELDS],
      out: (m, v, ctx) => {
        const c = m.cfg, M = ctx.matchRows(m, v);
        const names = lines(c.labels);
        const col = (f, fn, kind = 'text') => ({ f, kind, rows: M.map(fn) });
        const o = [col('LABEL', (r, i) => names[i] || `Match ${i + 1}`)];
        if (c.times) o.push(col('TIME', (r) => str(r.time)));
        o.push(col('A_NAME', (r) => str(r.a)), col('B_NAME', (r) => str(r.b)));
        if (c.scores) o.push(col('A_SCORE', (r) => (r.played ? String(r.sa) : '')), col('B_SCORE', (r) => (r.played ? String(r.sb) : '')), col('SCORE', (r) => (r.played ? `${r.sa} - ${r.sb}` : '')));
        for (const side of ['A', 'B']) for (const x of ctx.extras(m, M.map((r) => (side === 'A' ? r.ra : r.rb)))) o.push({ ...x, f: side + '_' + x.f });
        if (c.imgPath) o.push(col('A_LOGO', (r) => ctx.imgFor(m, r.a, r.ra), 'image'), col('B_LOGO', (r) => ctx.imgFor(m, r.b, r.rb), 'image'));
        o.push(col('WINNER', (r) => r.winner));
        if (c.status) o.push(col('STATUS', (r) => r.status));
        o.push(col('LIVE', (r, i) => (i === v.live ? 'TRUE' : 'FALSE')));
        // the match that's on now, as single values — ready for a scorebug
        const cur = M[v.live] || M[0];
        if (cur) {
          o.push({ f: 'LIVE_LABEL', kind: 'text', rows: [names[v.live] || `Match ${v.live + 1}`] },
            { f: 'LIVE_A_NAME', kind: 'text', rows: [str(cur.a)] }, { f: 'LIVE_B_NAME', kind: 'text', rows: [str(cur.b)] });
          if (c.scores) o.push({ f: 'LIVE_A_SCORE', kind: 'text', rows: [String(cur.sa)] }, { f: 'LIVE_B_SCORE', kind: 'text', rows: [String(cur.sb)] });
          const sx = (n) => (c.imgScore && c.scores ? String(n) : '');
          if (c.imgPath) o.push({ f: 'LIVE_A_LOGO', kind: 'image', rows: [ctx.imgFor(m, cur.a, cur.ra, sx(cur.sa))] }, { f: 'LIVE_B_LOGO', kind: 'image', rows: [ctx.imgFor(m, cur.b, cur.rb, sx(cur.sb))] });
        }
        // the match after the one on air — for "up next" graphics (plain images, no score)
        const ni = (Number(v.live) || 0) + 1, nx = M[ni];
        o.push({ f: 'NEXT_LABEL', kind: 'text', rows: [nx ? names[ni] || `Match ${ni + 1}` : ''] },
          { f: 'NEXT_A_NAME', kind: 'text', rows: [nx ? str(nx.a) : ''] }, { f: 'NEXT_B_NAME', kind: 'text', rows: [nx ? str(nx.b) : ''] });
        if (c.times) o.push({ f: 'NEXT_TIME', kind: 'text', rows: [nx ? str(nx.time) : ''] });
        if (c.imgPath) o.push({ f: 'NEXT_A_LOGO', kind: 'image', rows: [nx ? ctx.imgFor(m, nx.a, nx.ra) : ctx.blank] }, { f: 'NEXT_B_LOGO', kind: 'image', rows: [nx ? ctx.imgFor(m, nx.b, nx.rb) : ctx.blank] });
        if (c.standings) {
          const T = ctx.standings(m, M);
          o.push({ f: 'TABLE_POS', kind: 'text', rows: T.map((t) => ordinal(t.pos)) },
            { f: 'TABLE_TEAM', kind: 'text', rows: T.map((t) => t.team) },
            { f: 'TABLE_P', kind: 'text', rows: T.map((t) => String(t.p)) }, { f: 'TABLE_W', kind: 'text', rows: T.map((t) => String(t.w)) },
            { f: 'TABLE_D', kind: 'text', rows: T.map((t) => String(t.d)) }, { f: 'TABLE_L', kind: 'text', rows: T.map((t) => String(t.l)) },
            { f: 'TABLE_DIFF', kind: 'text', rows: T.map((t) => (t.diff > 0 ? '+' : '') + t.diff) }, { f: 'TABLE_PTS', kind: 'text', rows: T.map((t) => String(t.pts)) });
          for (const x of ctx.extras(m, T.map((t) => t.row))) o.push({ ...x, f: 'TABLE_' + x.f });
          if (c.imgPath) o.push({ f: 'TABLE_LOGO', kind: 'image', rows: T.map((t) => ctx.imgFor(m, t.team, t.row)) });
        }
        return o;
      },
    },

    veto: {
      name: 'Map veto', icon: '⛌', cat: 'Esports', desc: 'Ban / pick / decider sequence linked to a Match, with map images, sides and results.',
      size: [8, 6], cfg: {
        label: 'Map veto', key: 'VETO', versus: '', format: 'auto',
        seqBO1: 'BAN,BAN,BAN,BAN,BAN,BAN,DECIDER', seqBO3: 'BAN,BAN,PICK,PICK,BAN,BAN,DECIDER', seqBO5: 'BAN,BAN,PICK,PICK,PICK,PICK,DECIDER',
        source: 'list', list: '', col: '', options: '', extra: [], filterCol: '', filterBy: '',
        imgPath: '', imgCol: '', imgSuffix: '', imgAction: true, sides: true, sideOptions: 'CT SIDE\nT SIDE', results: true, waiting: 'AWAITING MAP VETO',
      },
      val: { rows: [] },
      fields: [...BASE, { k: 'versus', label: 'Teams from Match module', t: 'module', types: ['versus'], blank: '— none —' },
        { k: 'format', label: 'Format', t: 'select', options: [['auto', 'Follow the Match series'], ['BO1', 'Best of 1'], ['BO3', 'Best of 3'], ['BO5', 'Best of 5']] },
        { k: 'seqBO1', label: 'BO1 order', t: 'text', mono: true }, { k: 'seqBO3', label: 'BO3 order', t: 'text', mono: true }, { k: 'seqBO5', label: 'BO5 order', t: 'text', mono: true },
        ...SOURCE_FIELDS, ...IMAGE_FIELDS,
        { k: 'imgAction', label: 'Add BAN / PICK to image name (AncientPICK.png)', t: 'bool', when: (c) => c.imgPath },
        { k: 'sides', label: 'Side picks', t: 'bool' }, { k: 'sideOptions', label: 'Side options', t: 'textarea', when: (c) => c.sides },
        { k: 'results', label: 'Map results (winner + score)', t: 'bool' }, { k: 'waiting', label: 'Status text before the veto starts', t: 'text' }],
      out: (m, v, ctx) => {
        const c = m.cfg, seq = ctx.vetoSeq(m), teams = ctx.vetoTeams(m);
        const R = seq.map((action, i) => {
          const r = (v.rows || [])[i] || {};
          const side = r.team === '-' ? '' : r.team || (action === 'DECIDER' ? '' : i % 2 ? 'B' : 'A');
          return { action, side, team: side ? teams[side] : '', map: str(r.map), pickSide: str(r.side), winner: r.winner ? teams[r.winner] : '', score: str(r.score) };
        });
        const started = R.some((r) => r.map);
        const text = R.map((r) => (r.action === 'DECIDER' ? 'DECIDER' : `${r.team} ${r.action}`.trim()));
        const image = R.map((r) => (r.map ? ctx.imgFor(m, r.map, ctx.rowFor(m, r.map), c.imgAction ? r.action : '') : ctx.blank));
        const played = R.filter((r) => r.action !== 'BAN');
        const o = [
          { f: 'ACTION', kind: 'text', rows: R.map((r) => r.action) },
          { f: 'TEAM', kind: 'text', rows: R.map((r) => r.team) },
          { f: 'MAP', kind: 'text', rows: R.map((r) => r.map) },
          { f: 'TEXT', kind: 'text', rows: text },
        ];
        if (c.imgPath) o.push({ f: 'IMAGE', kind: 'image', rows: image });
        if (c.sides) o.push({ f: 'SIDE', kind: 'text', rows: R.map((r) => r.pickSide) });
        o.push({ f: 'PLAYED_MAP', kind: 'text', rows: played.map((r) => r.map) });
        if (c.imgPath) o.push({ f: 'PLAYED_IMAGE', kind: 'image', rows: played.map((r) => (r.map ? ctx.imgFor(m, r.map, ctx.rowFor(m, r.map), '') : ctx.blank)) });
        if (c.results) o.push({ f: 'PLAYED_WINNER', kind: 'text', rows: played.map((r) => r.winner) }, { f: 'PLAYED_SCORE', kind: 'text', rows: played.map((r) => r.score) });
        o.push({ f: 'STATUS', kind: 'text', rows: [started ? '' : str(c.waiting)] });
        return o;
      },
    },

    table: {
      name: 'Table', icon: '▦', cat: 'Data', desc: 'Editable grid — standings, brackets, schedules, rosters. Each column becomes an output column; can sort and rank.',
      size: [8, 6], cfg: { label: 'Standings', key: 'TABLE', columns: [{ name: 'Name', type: 'text' }, { name: 'Points', type: 'number' }], rows: 8, sortBy: '', sortDir: 'desc', rank: false, rankStyle: 'ordinal' },
      val: { rows: [] },
      fields: [...BASE, { k: 'columns', label: 'Columns', t: 'columns' }, { k: 'rows', label: 'Rows', t: 'number' },
        { k: 'sortBy', label: 'Sort the output by', t: 'tablecol', blank: '— keep my order —' },
        { k: 'sortDir', label: 'Direction', t: 'select', options: [['desc', 'Highest first'], ['asc', 'Lowest first']], when: (c) => c.sortBy },
        { k: 'rank', label: 'Add a position column (POS)', t: 'bool' },
        { k: 'rankStyle', label: 'Position style', t: 'select', options: [['ordinal', '1st, 2nd…'], ['number', '1, 2…']], when: (c) => c.rank }],
      out: (m, v, ctx) => {
        const cols = m.cfg.columns || [];
        const n = (v.rows || []).length || num(m.cfg.rows, 0);
        let rows = Array.from({ length: n }, (_, i) => cols.map((_, j) => ((v.rows || [])[i] || [])[j]));
        const si = cols.findIndex((c) => c.name === m.cfg.sortBy);
        if (si >= 0) {
          const dir = m.cfg.sortDir === 'asc' ? 1 : -1;
          const filled = rows.filter((r) => r.some((x) => str(x).trim() && x !== false));
          const empty = rows.filter((r) => !r.some((x) => str(x).trim() && x !== false));
          filled.sort((a, b) => {
            const x = a[si], y = b[si];
            if (isNum(x) && isNum(y)) return (x - y) * dir;
            if (isNum(x) !== isNum(y)) return isNum(x) ? -1 : 1;
            return str(x).localeCompare(str(y)) * dir;
          });
          rows = filled.concat(empty);
        }
        const o = [];
        if (m.cfg.rank) {
          const pos = []; let last = null, p = 0;
          rows.forEach((r, i) => {
            const filled = r.some((x) => str(x).trim() && x !== false);
            if (!filled) { pos.push(''); return; }
            const key = si >= 0 ? str(r[si]) : i;
            if (key !== last) p = i + 1;
            last = key;
            pos.push(m.cfg.rankStyle === 'number' ? String(p) : ordinal(p));
          });
          o.push({ f: 'POS', kind: 'text', rows: pos });
        }
        cols.forEach((c, j) => {
          const f = keyify(c.name) || 'COL' + (j + 1);
          const vals = rows.map((r) => (c.type === 'toggle' ? (r[j] ? str(c.on || 'TRUE') : str(c.off || 'FALSE')) : str(r[j])));
          o.push({ f, kind: 'text', rows: vals });
          if (c.imgPath) o.push({ f: f + '_IMAGE', kind: 'image', rows: vals.map((x) => (x ? ctx.img(c.imgPath, x, c.imgSuffix) : ctx.blank)) });
          if (c.type === 'list' && c.list && c.extra && c.extra.length) {
            const L = ctx.list(c.list);
            for (const e of c.extra) {
              const ei = L ? L.columns.indexOf(e) : -1, ci = L ? Math.max(0, L.columns.indexOf(c.col)) : 0;
              o.push({ f: f + '_' + keyify(e), kind: 'text', rows: vals.map((x) => { const r = L && L.rows.find((row) => str(row[ci]) === x); return r && ei >= 0 ? str(r[ei]) : ''; }) });
            }
          }
        });
        return o;
      },
    },

    ticker: {
      name: 'Ticker', icon: '≫', cat: 'Data', desc: 'Ticker items you can switch on and off, joined into one line.',
      size: [6, 4], cfg: { label: 'Ticker', key: 'TICKER', sep: '     |     ', prefix: '', suffix: '' },
      val: { items: [{ t: 'Welcome to the show', on: true }] },
      fields: [...BASE, { k: 'sep', label: 'Between items', t: 'text', mono: true }, { k: 'prefix', label: 'Start with', t: 'text' }, { k: 'suffix', label: 'End with', t: 'text' }],
      out: (m, v) => {
        const items = (v.items || []).filter((x) => x && x.on && str(x.t).trim()).map((x) => str(x.t).trim());
        return [{ f: '', kind: 'text', rows: [items.length ? str(m.cfg.prefix) + items.join(str(m.cfg.sep)) + str(m.cfg.suffix) : ''] }, { f: 'ITEM', kind: 'text', rows: items }];
      },
    },

    rotator: {
      name: 'Rotator', icon: '⟳', cat: 'Data', desc: 'Cycles through items (sponsors, ads, plugs) automatically or on Next.',
      size: [4, 3], cfg: { label: 'Sponsors', key: 'SPONSOR', interval: 10, source: 'options', list: '', col: '', options: 'Sponsor 1\nSponsor 2\nSponsor 3', extra: [], filterCol: '', filterBy: '', imgPath: '', imgCol: '', imgSuffix: '' },
      val: { index: 0, running: false, startedAt: 0, off: [] },
      fields: [...BASE, { k: 'interval', label: 'Seconds per item', t: 'number' }, ...SOURCE_FIELDS, ...IMAGE_FIELDS],
      out: (m, v, ctx) => {
        const items = ctx.rotItems(m, v);
        const i = ctx.rotIndex(m, v), cur = items[i], nxt = items.length ? items[(i + 1) % items.length] : null;
        return [
          { f: '', kind: 'text', rows: [cur ? cur.value : ''] },
          ...ctx.extras(m, [cur ? cur.row : null]),
          ...ctx.images(m, [cur ? cur.value : ''], [cur ? cur.row : null]),
          { f: 'NEXT', kind: 'text', rows: [nxt ? nxt.value : ''] },
        ];
      },
    },

    timer: {
      name: 'Timer / clock', icon: '◷', cat: 'Data', desc: 'Countdown, stopwatch or time-of-day clock.',
      size: [4, 3], cfg: { label: 'Back in', key: 'TIMER', mode: 'countdown', duration: 300, format: 'auto', endText: '', tz: '' },
      val: { running: false, startedAt: 0, acc: 0, dur: null, target: 0, offset: 0 },
      fields: [...BASE, { k: 'mode', label: 'Mode', t: 'select', options: [['countdown', 'Countdown'], ['stopwatch', 'Stopwatch'], ['clock', 'Clock (time of day)']] },
        { k: 'duration', label: 'Countdown length (seconds)', t: 'number', when: (c) => c.mode === 'countdown' },
        { k: 'format', label: 'Format', t: 'select', options: [['auto', 'Auto (m:ss / h:mm:ss)'], ['mm:ss', 'mm:ss'], ['hh:mm:ss', 'hh:mm:ss'], ['m:ss.cc', 'm:ss.cc'], ['seconds', 'Seconds']] },
        { k: 'endText', label: 'Text when it reaches zero', t: 'text', when: (c) => c.mode === 'countdown' },
        { k: 'tz', label: 'Time zone (e.g. Europe/London)', t: 'text', when: (c) => c.mode === 'clock' }],
      out: (m, v, ctx) => [{ f: '', kind: 'text', rows: [ctx.timerText(m, v)] }, { f: 'RUNNING', kind: 'text', rows: [m.cfg.mode === 'clock' || v.running || (m.cfg.mode === 'countdown' && v.target && ctx.timerLeft(m, v) > 0) ? 'TRUE' : 'FALSE'] }],
    },

    template: {
      name: 'Formula', icon: 'ƒ', cat: 'Data', desc: 'Builds text from other outputs, like a spreadsheet formula: {MATCH_A_NAME} VS {MATCH_B_NAME}.',
      size: [6, 3], cfg: { label: 'Formula', key: 'TITLE', lines: '{MATCH_A_NAME} VS {MATCH_B_NAME}' }, val: null,
      fields: [...BASE, { k: 'lines', label: 'One output row per line. {COLUMN} = row 1, {COLUMN#3} = row 3, {COLUMN|fallback}, {COLUMN^} = UPPER CASE', t: 'textarea', mono: true }],
      out: (m, v, ctx) => [{ f: '', kind: 'text', rows: str(m.cfg.lines).split(/\r?\n/).map((l) => ctx.render(l)) }],
    },
  };

  const CATEGORIES = ['Inputs', 'Lists', 'Esports', 'Data', 'Layout'];

  function defaultsFor(type) {
    const T = TYPES[type];
    return { cfg: clone(T.cfg), val: clone(T.val), w: T.size[0], h: T.size[1] };
  }

  // value of a module, always in the right shape
  function valueOf(m, values) {
    const T = TYPES[m.type];
    if (!T) return null;
    let v = values ? values[m.id] : undefined;
    const d = T.val;
    if (v === undefined || v === null) return clone(d);
    if (Array.isArray(d)) return Array.isArray(v) ? v : Object.values(v || {});
    if (d && typeof d === 'object') {
      if (typeof v !== 'object' || Array.isArray(v)) return clone(d);
      const o = { ...clone(d), ...v };
      for (const k of Object.keys(d)) if (Array.isArray(d[k]) && !Array.isArray(o[k])) o[k] = Object.values(o[k] || {});
      return o;
    }
    if (typeof d === 'boolean') return v === true || v === 'true';
    if (typeof d === 'number') return num(v);
    return str(v);
  }

  // ------------------------------------------------------------------ project
  function newProject(name = 'New controller') {
    return {
      v: 1, id: uid('c'), name,
      theme: { preset: 'ablive' },
      settings: { minRows: 1, blankImage: '', profile: '' },
      profiles: [], paths: [], lists: [],
      pages: [{ id: uid('p'), name: 'Show', modules: [] }],
      links: {},
    };
  }

  function sanitizeProject(p) {
    const d = newProject();
    p = p && typeof p === 'object' ? p : {};
    const arr = (x) => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []);
    const out = { ...d, ...p };
    out.theme = { ...d.theme, ...(p.theme || {}) };
    out.settings = { ...d.settings, ...(p.settings || {}) };
    out.profiles = arr(p.profiles).map((x) => ({ id: x.id || uid('r'), name: str(x.name), root: str(x.root) }));
    out.paths = arr(p.paths).map((x) => ({ id: x.id || uid('f'), name: str(x.name), value: str(x.value), ext: x.ext == null ? '.png' : str(x.ext) }));
    out.lists = arr(p.lists).map((l) => ({ id: l.id || uid('l'), name: str(l.name), columns: arr(l.columns).map(str), rows: arr(l.rows).map((r) => arr(r).map(str)) }));
    out.pages = arr(p.pages).map((pg) => ({
      id: pg.id || uid('p'), name: str(pg.name) || 'Page',
      modules: arr(pg.modules).filter((m) => m && TYPES[m.type]).map((m) => {
        const T = TYPES[m.type];
        const cfg = { ...clone(T.cfg), ...(m.cfg || {}) };
        if (Array.isArray(T.cfg.extra)) cfg.extra = arr(cfg.extra);
        if (m.type === 'table') cfg.columns = arr(cfg.columns).map((c) => ({ ...c, extra: arr(c.extra) }));
        if (cfg.rename && typeof cfg.rename !== 'object') cfg.rename = {};
        return { id: m.id || uid(), type: m.type, x: num(m.x), y: num(m.y), w: Math.max(1, Math.min(12, num(m.w, T.size[0]))), h: Math.max(1, num(m.h, T.size[1])), color: str(m.color), cfg };
      }),
    }));
    if (!out.pages.length) out.pages = d.pages;
    out.links = p.links && typeof p.links === 'object' ? p.links : {};
    return out;
  }

  const allModules = (p) => p.pages.flatMap((pg) => [...pg.modules].sort((a, b) => a.y - b.y || a.x - b.x));
  const findModule = (p, id) => { for (const pg of p.pages) { const m = pg.modules.find((x) => x.id === id); if (m) return m; } return null; };

  // ------------------------------------------------------------------ context used by modules
  function makeCtx(project, values, now) {
    const lists = project.lists || [];
    const listById = (id) => lists.find((l) => l.id === id) || lists.find((l) => l.name === id) || null;
    const profile = (project.profiles || []).find((r) => r.id === project.settings.profile) || (project.profiles || [])[0];
    const blank = str(project.settings.blankImage);
    const cols = {};

    function pathOf(id) {
      const p = (project.paths || []).find((x) => x.id === id || x.name === id);
      if (!p) return null;
      let base = str(p.value).replace(/\{ROOT\}/gi, profile ? profile.root : '');
      if (base && !/[\\/]$/.test(base)) base += /\\/.test(base) ? '\\' : '/';
      return { base, ext: p.ext == null ? '.png' : str(p.ext) };
    }
    function img(pathId, name, suffix) {
      name = str(name).trim();
      if (!name) return blank;
      if (/^([a-z]:[\\/]|\\\\|\/|https?:)/i.test(name)) return name;
      const p = pathOf(pathId);
      if (!p) return name;
      const hasExt = /\.[a-z0-9]{2,4}$/i.test(name) && !suffix;
      return p.base + name + str(suffix) + (hasExt ? '' : p.ext);
    }
    function options(m) {
      const c = m.cfg;
      if (c.source === 'options') return lines(c.options).map((value) => ({ value, row: null }));
      const L = listById(c.list);
      if (!L) return [];
      const ci = Math.max(0, L.columns.indexOf(c.col));
      let rows = L.rows;
      if (c.filterCol && c.filterBy) {
        const fi = L.columns.indexOf(c.filterCol);
        const fm = findModule(project, c.filterBy);
        if (fi >= 0 && fm) {
          const fv = str(valueOf(fm, values)).trim().toLowerCase();
          if (fv) rows = rows.filter((r) => str(r[fi]).trim().toLowerCase() === fv);
        }
      }
      return rows.filter((r) => str(r[ci]).trim()).map((r) => ({ value: str(r[ci]), row: r }));
    }
    function rowFor(m, value) {
      if (!str(value) || m.cfg.source === 'options') return null;
      const L = listById(m.cfg.list);
      if (!L) return null;
      const ci = Math.max(0, L.columns.indexOf(m.cfg.col));
      return L.rows.find((r) => str(r[ci]) === str(value)) || null;
    }
    function extras(m, rows) {
      const L = m.cfg.source === 'options' ? null : listById(m.cfg.list);
      if (!L) return [];
      return (m.cfg.extra || []).filter((e) => L.columns.includes(e)).map((e) => {
        const ei = L.columns.indexOf(e);
        return { f: keyify(e), kind: 'text', rows: rows.map((r) => (r ? str(r[ei]) : '')) };
      });
    }
    function imgFor(m, value, row, extraSuffix = '') {
      const c = m.cfg;
      if (!c.imgPath || !str(value)) return blank;
      let name = str(value);
      if (c.imgCol && row) { const L = listById(c.list); const ii = L ? L.columns.indexOf(c.imgCol) : -1; if (ii >= 0) name = str(row[ii]) || name; }
      return img(c.imgPath, name, str(c.imgSuffix) + str(extraSuffix));
    }
    function images(m, vals, rows) {
      if (!m.cfg.imgPath) return [];
      return [{ f: 'IMAGE', kind: 'image', rows: vals.map((v, i) => imgFor(m, v, rows[i])) }];
    }
    function vetoTeams(m) {
      const vs = m.cfg.versus && findModule(project, m.cfg.versus);
      const vv = vs ? valueOf(vs, values) : null;
      return { A: vv ? str(vv.a) || str(vs.cfg.nameA) : 'Team A', B: vv ? str(vv.b) || str(vs.cfg.nameB) : 'Team B' };
    }
    function vetoSeq(m) {
      let f = m.cfg.format;
      if (f === 'auto') { const vs = m.cfg.versus && findModule(project, m.cfg.versus); f = (vs && vs.cfg.format) || 'BO3'; }
      if (!['BO1', 'BO3', 'BO5'].includes(f)) f = 'BO3';
      return str(m.cfg['seq' + f]).split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
    }
    // matches module: one clean record per match
    function matchRows(m, v) {
      // the starting count only applies until the operator has a list of their own (so deleting works)
      const n = (v.rows || []).length || Math.max(num(m.cfg.count, 0), 1);
      const bo = parseInt(str(m.cfg.format).replace(/\D/g, ''), 10) || 0, need = bo ? Math.ceil(bo / 2) : 0;
      return Array.from({ length: n }, (_, i) => {
        const r = (v.rows || [])[i] || {};
        const sa = num(r.sa), sb = num(r.sb);
        const status = m.cfg.status ? str(r.status) || (i === v.live ? 'Live' : 'Upcoming') : '';
        const final = m.cfg.status ? status === 'Final' : !!(need && (sa >= need || sb >= need));
        const played = final || status === 'Live' || sa > 0 || sb > 0;
        const winner = final || (need && (sa >= need || sb >= need)) ? (sa > sb ? str(r.a) : sb > sa ? str(r.b) : '') : '';
        return { a: str(r.a), b: str(r.b), sa, sb, time: str(r.time), status, final, played, winner, ra: rowFor(m, r.a), rb: rowFor(m, r.b) };
      });
    }
    function standings(m, M) {
      const c = m.cfg, T = new Map();
      const team = (name, row) => { if (!T.has(name)) T.set(name, { team: name, row, p: 0, w: 0, d: 0, l: 0, sf: 0, sa: 0, pts: 0 }); return T.get(name); };
      // every team in a fixture appears, even before it has played
      for (const r of M) { if (r.a) team(r.a, r.ra); if (r.b) team(r.b, r.rb); }
      for (const r of M) {
        if (!r.final || !r.a || !r.b) continue;
        const A = team(r.a), B = team(r.b);
        A.p++; B.p++; A.sf += r.sa; A.sa += r.sb; B.sf += r.sb; B.sa += r.sa;
        if (r.sa > r.sb) { A.w++; B.l++; } else if (r.sb > r.sa) { B.w++; A.l++; } else { A.d++; B.d++; }
      }
      const list = [...T.values()].map((t) => ({ ...t, diff: t.sf - t.sa, pts: t.w * num(c.winPts, 3) + t.d * num(c.drawPts, 1) + t.l * num(c.lossPts, 0) }));
      const key = (t) => (c.sortBy === 'wins' ? [t.w, t.diff, t.sf] : c.sortBy === 'diff' ? [t.diff, t.sf, t.w] : [t.pts, t.diff, t.sf]);
      list.sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i]; return a.team.localeCompare(b.team); });
      let last = null;
      list.forEach((t, i) => { const k = key(t).join('|'); t.pos = k === last ? list[i - 1].pos : i + 1; last = k; });
      return list;
    }
    function rotItems(m, v) { const off = new Set((v.off || []).map(String)); return options(m).filter((o) => !off.has(o.value)); }
    function rotIndex(m, v) {
      const n = rotItems(m, v).length;
      if (!n) return 0;
      let i = num(v.index);
      if (v.running && v.startedAt) i += Math.floor((now - num(v.startedAt)) / (Math.max(1, num(m.cfg.interval, 10)) * 1000));
      return ((i % n) + n) % n;
    }
    function timerElapsed(v) { return num(v.acc) + (v.running && v.startedAt ? now - num(v.startedAt) : 0); }
    // countdown length: the operator's own (set live) or the one in the module settings
    function timerDur(m, v) { return v.dur != null && v.dur !== '' ? num(v.dur) : num(m.cfg.duration, 300) * 1000; }
    function timerLeft(m, v) { return v.target ? num(v.target) - now : timerDur(m, v) - timerElapsed(v); }
    function timerText(m, v) {
      const c = m.cfg;
      if (c.mode === 'clock') return clockText(now + num(v.offset), c.format === 'hh:mm:ss' ? 'hh:mm:ss' : 'hh:mm', c.tz);
      if (c.mode === 'stopwatch') return fmtDur(timerElapsed(v), c.format, true);
      const left = timerLeft(m, v);
      if (left <= 0 && str(c.endText)) return str(c.endText);
      return fmtDur(left, c.format, false);
    }
    function col(name, row = 1) {
      const k = Object.keys(cols).find((x) => x === name) || Object.keys(cols).find((x) => x.toLowerCase() === str(name).toLowerCase());
      return k ? str(cols[k].rows[row - 1]) : null;
    }
    function render(tpl) {
      return str(tpl).replace(/\{([^{}#|^]+?)(?:#(\d+))?(\^)?(?:\|([^{}]*))?\}/g, (all, name, row, up, fb) => {
        const v = col(name.trim(), row ? +row : 1);
        let out = v === null ? (fb != null ? fb : all) : v === '' && fb != null ? fb : v;
        return up ? out.toUpperCase() : out;
      });
    }
    return { now, project, values, cols, blank, list: listById, pathOf, img, options, rowFor, extras, imgFor, images, vetoTeams, vetoSeq, rotItems, rotIndex, matchRows, standings, timerElapsed, timerDur, timerLeft, timerText, col, render };
  }

  // ------------------------------------------------------------------ output
  function columnName(m, f) {
    const r = m.cfg.rename || {};
    const clean = (x) => str(x).replace(/[.#$\[\]\/]/g, '').trim();   // Firebase-safe, vMix-safe
    if (clean(r[f || '_'])) return clean(r[f || '_']);
    const key = clean(m.cfg.key);
    return [key, f].filter(Boolean).join('_') || keyify(m.cfg.label) || 'FIELD';
  }

  // All output columns in feed order: [{ name, kind, rows, module, f, dup }]
  function buildColumns(project, values, now = Date.now()) {
    const ctx = makeCtx(project, values, now);
    const out = [], seen = new Map();
    const mods = allModules(project);
    const add = (m, list) => {
      for (const o of list) {
        let name = columnName(m, o.f);
        let dup = false;
        if (seen.has(name)) { dup = true; let i = 2; while (seen.has(`${name}_${i}`)) i++; name = `${name}_${i}`; }
        seen.set(name, 1);
        const c = { name, kind: o.kind || 'text', rows: (o.rows || []).map(str), module: m.id, f: o.f || '', dup };
        out.push(c); ctx.cols[name] = c;
      }
    };
    for (const pass of [0, 1]) {
      for (const m of mods) {
        if ((m.type === 'template') !== (pass === 1)) continue;
        let list = [];
        try { list = TYPES[m.type].out(m, valueOf(m, values), ctx) || []; } catch (e) { list = []; }
        add(m, list);
      }
    }
    // keep feed order = page/module order (templates were evaluated last)
    const order = new Map(mods.map((m, i) => [m.id, i]));
    return out.map((c, i) => [c, i]).sort((a, b) => order.get(a[0].module) - order.get(b[0].module) || a[1] - b[1]).map((x) => x[0]);
  }

  function rowCount(project, cols) {
    return Math.max(1, num(project.settings && project.settings.minRows, 1), ...cols.map((c) => c.rows.length));
  }

  // vMix feed: [{ COL: value, ... }, ...]   (fixed length so empty slots clear)
  function buildOutput(project, values, now = Date.now(), cols) {
    cols = cols || buildColumns(project, values, now);
    const n = rowCount(project, cols);
    return Array.from({ length: n }, (_, i) => { const o = {}; for (const c of cols) o[c.name] = c.rows[i] == null ? '' : c.rows[i]; return o; });
  }
  // Same feed as { columns, rows } so its order survives Firebase (which sorts object keys)
  function buildTable(project, values, now = Date.now(), cols) {
    cols = cols || buildColumns(project, values, now);
    const n = rowCount(project, cols);
    return { columns: cols.map((c) => c.name), rows: Array.from({ length: n }, (_, i) => cols.map((c) => (c.rows[i] == null ? '' : c.rows[i]))) };
  }
  // Nested JSON for HTML overlays, Companion, scripts
  function buildData(project, values, now = Date.now(), cols) {
    cols = cols || buildColumns(project, values, now);
    const columns = {}, kinds = {};
    for (const c of cols) { columns[c.name] = c.rows; kinds[c.name] = c.kind; }
    return { controller: project.name, id: project.id, updated: new Date(now).toISOString(), columns, kinds };
  }

  function needsTick(project, values) {
    return allModules(project).some((m) => {
      if (m.type === 'timer') { const v = valueOf(m, values); return m.cfg.mode === 'clock' || v.running || (m.cfg.mode === 'countdown' && !!v.target); }
      if (m.type === 'rotator') return valueOf(m, values).running;
      return false;
    });
  }

  // ------------------------------------------------------------------ starter templates
  function M(type, x, y, w, h, cfg = {}, extra = {}) {
    const d = defaultsFor(type);
    return { id: uid(), type, x, y, w, h, color: '', cfg: { ...d.cfg, ...cfg }, ...extra };
  }

  const TEMPLATES = {
    blank: { name: 'Blank', desc: 'An empty page — build it your way.', make: () => ({ project: newProject('New controller'), values: {} }) },

    esports: {
      name: 'Esports stage', desc: 'Show picker, talent, match with scores and logos, map veto, standings, ticker and sponsors.',
      make() {
        const p = newProject('Esports Stage Controller');
        const R = { id: uid('r'), name: 'Studio PC', root: 'D:\\Show\\Datalink\\' };
        const R2 = { id: uid('r'), name: 'Home PC', root: 'E:\\WORK\\Show\\Datalink\\' };
        p.profiles = [R, R2]; p.settings.profile = R.id;
        const P = (name, value) => ({ id: uid('f'), name, value, ext: '.png' });
        const fLogos = P('Team logos', '{ROOT}Logos\\'), fMaps = P('Maps', '{ROOT}Maps\\'), fShows = P('Show logos', '{ROOT}Show Logos\\'), fSpon = P('Sponsors', '{ROOT}Sponsors\\');
        p.paths = [fLogos, fMaps, fShows, fSpon];
        const L = (name, columns, rows) => ({ id: uid('l'), name, columns, rows });
        const casters = L('Talent', ['Name', 'Social'], [['Caster One', '@casterone'], ['Caster Two', '@castertwo'], ['Caster Three', '@casterthree'], ['Host Person', '@hostperson']]);
        const teams = L('Teams', ['Team', 'Tricode', 'Colour'], [['Team Alpha', 'ALP', '#E3141F'], ['Team Bravo', 'BRV', '#2E62B4'], ['Team Charlie', 'CHA', '#2BB673'], ['Team Delta', 'DEL', '#F2A93B']]);
        const games = L('Games', ['Game'], [['CS2'], ['VAL'], ['OW']]);
        const maps = L('Maps', ['Game', 'Map'], [['CS2', 'Ancient'], ['CS2', 'Anubis'], ['CS2', 'Dust 2'], ['CS2', 'Inferno'], ['CS2', 'Mirage'], ['CS2', 'Nuke'], ['CS2', 'Train'], ['VAL', 'Ascent'], ['VAL', 'Bind'], ['VAL', 'Haven'], ['VAL', 'Lotus'], ['VAL', 'Split'], ['VAL', 'Sunset'], ['VAL', 'Abyss']]);
        const shows = L('Shows', ['Show', 'Time'], [['Opening Ceremony', '12:00'], ['CS2 Finals', '13:15'], ['Community Showdown', '16:30'], ['End of Day', '23:00']]);
        p.lists = [casters, teams, games, maps, shows];

        const game = M('select', 0, 1, 4, 2, { label: 'Game', key: 'GAME', style: 'buttons', list: games.id, col: 'Game' });
        const show = M('select', 4, 1, 5, 2, { label: 'Show', key: 'SHOW', list: shows.id, col: 'Show', extra: ['Time'], imgPath: fShows.id });
        const day = M('text', 9, 1, 3, 2, { label: 'Day', key: 'DAY', presets: 'Day 1\nDay 2\nDay 3\nDay 4' });
        const talent = M('slots', 0, 3, 6, 4, { label: 'On-air talent', key: 'TALENT', labels: 'Left\nMiddle\nRight', list: casters.id, col: 'Name', extra: ['Social'] });
        const ticker = M('ticker', 6, 3, 6, 4, { label: 'Ticker', key: 'TICKER' });
        const brk = M('timer', 0, 7, 4, 3, { label: 'Back in', key: 'BREAK', mode: 'countdown', duration: 300, endText: 'SOON' });
        const spon = M('rotator', 4, 7, 4, 3, { label: 'Sponsor rotator', key: 'SPONSOR', options: 'Sponsor A\nSponsor B\nSponsor C', imgPath: fSpon.id, interval: 15 });
        const clock = M('timer', 8, 7, 4, 3, { label: 'Local time', key: 'CLOCK', mode: 'clock', tz: 'Europe/London' });
        const head1 = M('heading', 0, 0, 12, 1, { text: 'Show', sub: 'What’s on air right now' });

        const match = M('versus', 0, 1, 8, 4, { label: 'Current match', key: 'MATCH', list: teams.id, col: 'Team', extra: ['Tricode', 'Colour'], imgPath: fLogos.id, format: 'BO3' });
        const title = M('template', 8, 1, 4, 4, { label: 'Match titles', key: 'MATCH_TITLE', lines: '{MATCH_A_NAME^} VS {MATCH_B_NAME^}\n{MATCH_A_TRICODE} {MATCH_SCORE} {MATCH_B_TRICODE}\n{GAME} · {MATCH_FORMAT}' });
        const veto = M('veto', 0, 5, 8, 7, { label: 'Map veto', key: 'VETO', versus: match.id, list: maps.id, col: 'Map', filterCol: 'Game', filterBy: game.id, imgPath: fMaps.id });
        const swap = M('toggle', 8, 5, 4, 2, { label: 'Swap sides on screen', key: 'SWAP' });
        const head2 = M('heading', 0, 0, 12, 1, { text: 'Match', sub: 'Teams, scores and veto' });
        const std = M('table', 0, 1, 8, 7, { label: 'Group standings', key: 'GROUP', columns: [{ name: 'Team', type: 'list', list: teams.id, col: 'Team', imgPath: fLogos.id, extra: [] }, { name: 'W', type: 'number' }, { name: 'L', type: 'number' }, { name: 'Pts', type: 'number' }], rows: 4, sortBy: 'Pts', sortDir: 'desc', rank: true });
        const gtitle = M('text', 8, 1, 4, 2, { label: 'Group title', key: 'GROUP_TITLE', presets: 'Standings Group A\nStandings Group B' });
        const fixtures = M('matches', 0, 8, 12, 9, { label: 'Group B matches', key: 'GROUPB', labels: 'Round 1 · Match 1\nRound 1 · Match 2\nRound 2 · Match 1\nRound 2 · Match 2', list: teams.id, col: 'Team', extra: ['Tricode'], imgPath: fLogos.id, format: 'BO3' });

        p.pages = [
          { id: uid('p'), name: 'Show', modules: [head1, game, show, day, talent, ticker, brk, spon, clock] },
          { id: uid('p'), name: 'Match', modules: [head2, match, title, veto, swap] },
          { id: uid('p'), name: 'Standings', modules: [std, gtitle, fixtures] },
        ];
        const values = {
          [game.id]: 'CS2', [show.id]: 'CS2 Finals', [day.id]: 'Day 1',
          [talent.id]: ['Caster One', 'Host Person', 'Caster Two'],
          [ticker.id]: { items: [{ t: 'Welcome to the finals', on: true }, { t: 'Follow us for highlights', on: true }, { t: 'Grab a drink at the bar', on: false }] },
          [match.id]: { a: 'Team Alpha', b: 'Team Bravo', sa: 1, sb: 0 },
          [veto.id]: { rows: [{ map: 'Anubis' }, { map: 'Mirage' }, { map: 'Ancient', side: 'CT SIDE', winner: 'A', score: '13-9' }, { map: 'Nuke', side: 'T SIDE' }, { map: 'Train' }, { map: 'Dust 2' }, { map: 'Inferno' }] },
          [std.id]: { rows: [['Team Alpha', 2, 0, 6], ['Team Bravo', 1, 1, 3], ['Team Charlie', 1, 1, 3], ['Team Delta', 0, 2, 0]] },
          [gtitle.id]: 'Standings Group A',
          [fixtures.id]: { live: 2, rows: [{ a: 'Team Alpha', b: 'Team Charlie', sa: 2, sb: 1, status: 'Final', time: '12:00' }, { a: 'Team Bravo', b: 'Team Delta', sa: 0, sb: 2, status: 'Final', time: '13:00' }, { a: 'Team Alpha', b: 'Team Delta', sa: 1, sb: 0, time: '14:00' }, { a: 'Team Bravo', b: 'Team Charlie', time: '15:00' }] },
        };
        return { project: p, values };
      },
    },

    talent: {
      name: 'Stream & breaks', desc: 'Lower thirds, couch names, up-next schedule, ad rotator and a ticker — like a charity stream controller.',
      make() {
        const p = newProject('Stream Controller');
        const fAds = { id: uid('f'), name: 'Ads', value: 'C:\\Stream\\Break Screen\\L3 Ads\\', ext: '.png' };
        p.paths = [fAds];
        const sched = { id: uid('l'), name: 'Schedule', columns: ['Stream', 'Start', 'End'], rows: [['Camp Quiz', '14:00', '16:45'], ['Camp Activities', '17:00', '19:45'], ['Late Night Games', '20:00', '23:00']] };
        p.lists = [sched];
        const l3n = M('text', 0, 0, 6, 2, { label: 'Lower third — name', key: 'L3_NAME' });
        const l3t = M('text', 6, 0, 6, 2, { label: 'Lower third — title', key: 'L3_TITLE', presets: 'Host\nGuest\nSpeedrunner' });
        const couch = M('slots', 0, 2, 6, 5, { label: 'Couch', key: 'COUCH', labels: 'Seat 1\nSeat 2\nSeat 3\nSeat 4', source: 'options', options: 'Name 1\nName 2\nName 3\nName 4\nName 5' });
        const next = M('select', 6, 2, 6, 2, { label: 'Up next', key: 'UP_NEXT', list: sched.id, col: 'Stream', extra: ['Start'], style: 'buttons' });
        const ads = M('rotator', 6, 4, 6, 3, { label: 'L3 ads', key: 'AD', options: 'MERCH\nSUBSCRIBE\nTWITCH CHAT', imgPath: fAds.id, interval: 20 });
        const tick = M('ticker', 0, 7, 8, 4, { label: 'Ticker', key: 'TICKER' });
        const back = M('timer', 8, 7, 4, 4, { label: 'Back in', key: 'BACK_IN', duration: 600 });
        p.pages = [{ id: uid('p'), name: 'Show', modules: [l3n, l3t, couch, next, ads, tick, back] }];
        return { project: p, values: { [l3n.id]: 'Your Name', [l3t.id]: 'Host', [tick.id]: { items: [{ t: 'UP NEXT: Late Night Games', on: true }, { t: '!merch in chat', on: true }] } } };
      },
    },

    leaderboard: {
      name: 'Leaderboard', desc: 'A ranked table with an event title — like the Screwball Scramble board.',
      make() {
        const p = newProject('Leaderboard');
        const t = M('text', 0, 0, 12, 2, { label: 'Event title', key: 'TITLE' });
        const lb = M('table', 0, 2, 12, 9, { label: 'Leaderboard', key: 'LB', columns: [{ name: 'Name', type: 'text' }, { name: 'Score', type: 'number' }], rows: 10, sortBy: 'Score', sortDir: 'desc', rank: true });
        p.pages = [{ id: uid('p'), name: 'Board', modules: [t, lb] }];
        return { project: p, values: { [t.id]: 'Leaderboard', [lb.id]: { rows: [['Player 1', 42], ['Player 2', 57], ['Player 3', 31]] } } };
      },
    },
  };

  // After a column is renamed, point every formula at the new name
  function renameRefs(project, from, to) {
    if (!from || !to || from === to) return;
    const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('\\{' + esc + '(?=[#|^}])', 'gi');
    for (const m of allModules(project)) if (m.type === 'template') m.cfg.lines = str(m.cfg.lines).replace(re, '{' + to);
  }

  // Bump whenever the feed's shape changes. Open tabs on an older engine stop writing the feed and ask for a reload.
  const VERSION = 4;

  return {
    VERSION, renameRefs, TYPES, CATEGORIES, TEMPLATES, uid, keyify, lines, str, clone, num, ordinal, fmtDur,
    parseDur, parseClock, secOfDay, clockText, defaultsFor, valueOf, newProject, sanitizeProject, allModules, findModule, makeCtx, columnName,
    buildColumns, buildOutput, buildTable, buildData, needsTick,
  };
});
