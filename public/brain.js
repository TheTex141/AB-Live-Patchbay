/*
 * AB LIVE Patchbay — the "brain"
 * Works out how vMix GT title fields link to this controller's feed.
 *
 * The matching rules are AutoLink's own (src/matcher.js from AB-Live-AutoLink, copied unchanged),
 * so a field that links here links the same way in AutoLink.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Brain = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ================================================================ AutoLink matcher (verbatim port)
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ALIASES = [
    ['pos', 'position', 'place', 'placing', 'rank', 'ranking', 'no', 'num', 'number'],
    ['player', 'name', 'playername', 'runner', 'competitor', 'contestant', 'person', 'fullname'],
    ['team', 'teamname', 'club', 'side'],
    ['time', 'besttime', 'laptime', 'result'],
    ['score', 'points', 'pts'],
    ['title', 'headline', 'heading'],
    ['subtitle', 'description', 'desc', 'strap', 'role', 'job', 'jobtitle'],
    ['image', 'photo', 'picture', 'logo', 'pic', 'img', 'headshot'],
  ];
  const aliasOf = {};
  ALIASES.forEach((g, i) => g.forEach((w) => { aliasOf[w] = i; }));

  function fieldBase(field) { return String(field).replace(/\.(Text|Source|Fill\.Bitmap|Bitmap|Fill\.Color|Color|Visible)$/i, '').trim(); }
  // image layers (.Source) and shapes filled with a picture (.Fill.Bitmap) both take a file path
  const IMAGE_FIELD = /\.(Source|Fill\.Bitmap|Bitmap)$/i;
  function splitNumbered(base) {
    let m = base.match(/^(.*?\D)[\s_#.\-]*(\d+)$/);
    if (m && m[1].trim()) return { name: m[1].replace(/[\s_#.\-]+$/, ''), n: +m[2] };
    m = base.match(/^(\d+)[\s_#.\-]*(\D.*)$/);
    if (m) return { name: m[2], n: +m[1] };
    m = base.match(/^(\D+?)[\s_#.\-]*(\d+)[\s_#.\-]*(\D.*)$/);
    if (m) return { name: `${m[1]} ${m[3]}`, n: +m[2] };
    return null;
  }
  function tokens(h) { return String(h || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); }
  function readings(h) {
    const t = tokens(h), out = [];
    for (let k = 0; k < t.length; k++) out.push({ prefix: t.slice(0, k).join('_'), name: t.slice(k).join(''), k });
    return out;
  }
  function quality(colName, n) {
    if (!colName || !n) return 0;
    if (colName === n) return 3;
    if (aliasOf[colName] != null && aliasOf[colName] === aliasOf[n]) return 2;
    if (colName.length >= 3 && n.length >= 3 && (colName.startsWith(n) || n.startsWith(colName))) return 1;
    return 0;
  }
  function candidates(name, headers) {
    const n = norm(name), out = [];
    headers.forEach((h, i) => { for (const r of readings(h)) { const q = quality(r.name, n); if (q) out.push({ h, i, prefix: r.prefix, q, k: r.k }); } });
    return out.sort((a, b) => b.q - a.q || a.k - b.k || a.i - b.i);
  }
  const inGroup = (prefix, g) => !g || prefix === g || prefix.startsWith(g + '_');
  function columnFor(name, headers, prefix) {
    let c = candidates(name, headers);
    if (prefix) c = c.filter((x) => inGroup(x.prefix, prefix));
    if (!c.length) return null;
    if (c[0].q === 1 && new Set(c.filter((x) => x.q === 1).map((x) => x.h)).size > 1) return null;
    return c[0].h;
  }
  const LIST_PREFIX = /^(lb|leaderboard|board|standings?|results?|rankings?|table|list|top)$/;
  function groupsOf(table) {
    const seen = new Map();
    for (const h of table.headers) for (const r of readings(h)) if (r.prefix && !r.prefix.includes('_')) seen.set(r.prefix, (seen.get(r.prefix) || 0) + 1);
    return [...seen].filter(([, n]) => n >= 2).map(([g]) => g);
  }
  function cmp(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; }
  function pickGroup(names, table, maxN) {
    const options = ['', ...groupsOf(table)];
    let best = null;
    for (const g of options) {
      const cols = {}; let qsum = 0;
      for (const n of names) { const c = candidates(n, table.headers).filter((x) => inGroup(x.prefix, g))[0]; if (c) { cols[n] = c.h; qsum += c.q; } }
      const matched = Object.keys(cols).length;
      if (!matched) continue;
      const idx = Object.values(cols).map((h) => table.headers.indexOf(h));
      let depth = 0;
      for (let r = 0; r < Math.min(table.rows.length, maxN || table.rows.length); r++) if (idx.every((i) => String(table.rows[r][i] ?? '').trim())) depth++;
      const score = [matched, depth >= 2 ? depth : 0, LIST_PREFIX.test(g) ? 1 : 0, qsum, g === '' ? 1 : 0];
      if (!best || cmp(score, best.score) > 0) best = { group: g, cols, score };
    }
    return best;
  }
  function keyIndex(table) {
    if (!table || table.headers.length < 2) return null;
    const idx = new Map();
    table.rows.forEach((r, i) => { const k = norm(r[0]); if (k && !idx.has(k)) idx.set(k, i); });
    return idx.size ? idx : null;
  }
  function valueColumn(table) { return columnFor('value', table.headers.slice(1)) || columnFor('text', table.headers.slice(1)) || table.headers[1]; }
  function keyMatch(base, table, ki) {
    if (ki && ki.has(norm(base))) return { src: 'key', table: table.name, keyCol: table.headers[0], key: base, col: valueColumn(table), auto: true };
    return null;
  }
  function matchTable(fields, table, group) {
    const parsed = fields.map((f) => ({ f, base: fieldBase(f), sp: splitNumbered(fieldBase(f)) }));
    const nums = parsed.filter((p) => p.sp).map((p) => p.sp.n);
    const zeroBased = nums.length > 0 && Math.min(...nums) === 0;
    const maxN = nums.length ? Math.max(...nums) + (zeroBased ? 1 : 0) : 0;
    const ki = keyIndex(table);
    const names = [...new Set(parsed.filter((p) => p.sp && !(ki && ki.has(norm(p.base)))).map((p) => p.sp.name))];
    let chosen = null;
    if (names.length) {
      if (group == null) chosen = pickGroup(names, table, maxN);
      else { const cols = {}; for (const n of names) { const h = columnFor(n, table.headers, group) || columnFor(n, table.headers); if (h) cols[n] = h; } chosen = { group, cols }; }
    }
    const map = {}; let hits = 0;
    for (const p of parsed) {
      let m = keyMatch(p.base, table, ki);
      if (!m && p.sp) { const col = (chosen && chosen.cols[p.sp.name]) || columnFor(p.sp.name, table.headers); if (col) m = { src: 'cell', table: table.name, col, row: zeroBased ? p.sp.n + 1 : p.sp.n, auto: true }; }
      if (!m) { const col = columnFor(p.base, table.headers); if (col) m = { src: 'cell', table: table.name, col, row: 1, auto: true }; }
      map[p.f] = m || { src: 'none', auto: true };
      if (m) hits++;
    }
    return { table: table.name, group: chosen ? chosen.group : null, groups: groupsOf(table), map, hits, total: fields.length };
  }
  function resolve(m, tables, offset = 0) {
    if (!m || m.src === 'none') return null;
    if (m.src === 'fixed') return String(m.value ?? '');
    const t = tables.find((x) => x.name === m.table);
    if (!t) return null;
    const ci = t.headers.indexOf(m.col);
    if (ci < 0) return null;
    if (m.src === 'key') { const ki = t.headers.indexOf(m.keyCol); const r = t.rows.find((row) => norm(row[ki < 0 ? 0 : ki]) === norm(m.key)); return r ? String(r[ci] ?? '') : ''; }
    const r = t.rows[(+m.row || 1) - 1 + (+offset || 0)];
    return r ? String(r[ci] ?? '') : '';
  }

  // ================================================================ feed as an AutoLink table
  // AutoLink reads a JSON URL whose root is an array as one table called "data".
  function feedTable(cols) {
    const n = Math.max(1, ...cols.map((c) => c.rows.length));
    return { name: 'data', headers: cols.map((c) => c.name), rows: Array.from({ length: n }, (_, i) => cols.map((c) => c.rows[i] ?? '')) };
  }

  // GT field names that link to each column automatically
  function namesFor(col, maxRows) {
    const n = Math.max(1, Math.min(col.rows.length || 1, maxRows || 99));
    const one = col.rows.length <= 1;
    const list = one ? [col.name] : Array.from({ length: n }, (_, i) => `${col.name} ${i + 1}`);
    return { list, image: col.kind === 'image', vmixField: (x) => `${x}.${col.kind === 'image' ? 'Source' : 'Text'}` };
  }

  // ================================================================ suggestions for fields that don't link
  function lev(a, b) {
    if (a === b) return 0;
    const d = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = d[0]; d[0] = i;
      for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
    }
    return d[b.length];
  }
  // extra meaning used only for suggestions (never for real links): sides, talent words, team ~ name
  const HINTS = {
    a: 'SIDEA', home: 'SIDEA', left: 'SIDEA', blue: 'SIDEA', t1: 'SIDEA', team1: 'SIDEA', first: 'SIDEA',
    b: 'SIDEB', away: 'SIDEB', right: 'SIDEB', red: 'SIDEB', t2: 'SIDEB', team2: 'SIDEB', second: 'SIDEB',
    caster: 'TALENT', casters: 'TALENT', talent: 'TALENT', host: 'TALENT', commentator: 'TALENT', presenter: 'TALENT', comms: 'TALENT', analyst: 'TALENT',
    twitter: 'SOCIAL', handle: 'SOCIAL', social: 'SOCIAL', socials: 'SOCIAL', tag: 'SOCIAL',
    team: 'TEAMNAME', name: 'TEAMNAME', teamname: 'TEAMNAME',
    map: 'MAP', maps: 'MAP', countdown: 'TIMER', timer: 'TIMER', clock: 'TIMER', sponsor: 'SPONSOR', sponsors: 'SPONSOR', ad: 'SPONSOR', ads: 'SPONSOR',
  };
  const tokAlias = (t) => HINTS[t] || (aliasOf[t] != null ? 'A' + aliasOf[t] : t);
  function similarity(name, header) {
    const a = norm(name), b = norm(header);
    if (!a || !b) return 0;
    let ratio = 1 - lev(a, b) / Math.max(a.length, b.length);
    if (ratio < 0.75) ratio *= 0.5;
    const ta = new Set(tokens(name).map(tokAlias)), tb = new Set(tokens(header).map(tokAlias));
    let inter = 0; ta.forEach((t) => { if (tb.has(t)) inter++; });
    const jac = inter / (ta.size + tb.size - inter || 1);
    const tail = readings(header).reduce((q, r) => Math.max(q, quality(r.name, a)), 0) / 3;
    const contains = b.includes(a) || a.includes(b) ? 0.6 : 0;
    return Math.max(ratio, jac, tail * 0.9, contains);
  }
  // Best columns for a field, with the reason it's a guess
  function suggest(field, cols, kind) {
    const base = fieldBase(field), sp = splitNumbered(base), name = sp ? sp.name : base;
    return cols
      .map((c) => {
        let s = similarity(name, c.name);
        if (kind && c.kind === 'image' && kind === 'image') s += 0.15;
        if (kind === 'image' && c.kind !== 'image') s -= 0.2;
        if (sp && c.rows.length > 1) s += 0.05;
        if (!sp && c.rows.length <= 1) s += 0.03;
        return { col: c.name, score: Math.max(0, Math.min(1, s)) };
      })
      .filter((x) => x.score >= 0.35)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
  }

  // Full analysis of one title against the feed: per field → where it goes (+ override), or suggestions
  function analyse(fields, cols, overrides = {}) {
    const table = feedTable(cols);
    const names = fields.map((f) => f.name);
    const r = matchTable(names, table);
    const byName = Object.fromEntries(cols.map((c) => [c.name, c]));
    const rows = fields.map((f) => {
      const ov = overrides[f.name];
      const m = ov ? { src: ov.src || 'cell', table: 'data', col: ov.col, row: ov.row || 1, value: ov.value, auto: false } : r.map[f.name];
      const col = m && m.col ? byName[m.col] : null;
      const value = resolve(m, [table]);
      const base = fieldBase(f.name), sp = splitNumbered(base);
      let warn = '';
      if (m && m.src === 'cell' && col) {
        if (f.kind === 'image' && col.kind !== 'image') warn = 'Image layer linked to a text column';
        else if (f.kind !== 'image' && col.kind === 'image') warn = 'Text field linked to an image path';
        else if ((+m.row || 1) > col.rows.length && col.rows.length) warn = `Row ${m.row} is past the end of ${col.name} (${col.rows.length} rows)`;
      }
      return {
        field: f.name, kind: f.kind, base, n: sp ? sp.n : null, map: m, manual: !!ov,
        linked: !!(m && m.src !== 'none'), col: m && m.col, row: m && m.row, value, warn,
        suggestions: m && m.src !== 'none' && !warn ? [] : suggest(f.name, cols, f.kind),
      };
    });
    return { rows, group: r.group, hits: rows.filter((x) => x.linked).length, total: rows.length, table };
  }

  // What to rename a column to so the GT field links by name
  function renameTarget(field) {
    const base = fieldBase(field), sp = splitNumbered(base);
    return (sp ? sp.name : base).trim();
  }

  // ================================================================ AutoLink mappings file
  function autolinkExport(titles, cols, overridesByTitle, version) {
    const maps = {};
    for (const t of titles) {
      const a = analyse(t.fields, cols, (overridesByTitle || {})[t.name] || {});
      const map = {};
      for (const r of a.rows) map[r.field] = r.map ? { ...r.map, table: r.map.src === 'fixed' || r.map.src === 'none' ? undefined : 'data', auto: !r.manual } : { src: 'none', auto: true };
      maps[t.name] = { table: 'data', group: a.group, groupChoice: 'auto', offset: 0, live: false, map };
    }
    return { app: 'AB LIVE AutoLink', version: version || 'patchbay', source: 'AB LIVE Patchbay', maps };
  }

  // ================================================================ build modules from GT fields
  // Groups numbered fields (PLAYER 1..10, TIME 1..10) into a table, single fields into text boxes.
  function planModules(fields) {
    const groups = new Map(), singles = [];
    for (const f of fields) {
      const base = fieldBase(f.name), sp = splitNumbered(base);
      if (sp) {
        const g = groups.get(norm(sp.name)) || { name: sp.name, kind: f.kind, max: 0, zero: false };
        g.max = Math.max(g.max, sp.n); if (sp.n === 0) g.zero = true;
        if (f.kind === 'image') g.kind = 'image';
        groups.set(norm(sp.name), g);
      } else singles.push({ name: base, kind: f.kind });
    }
    // numbered groups with the same count go in one table
    const byCount = new Map();
    for (const g of groups.values()) { const n = g.max + (g.zero ? 1 : 0); if (!byCount.has(n)) byCount.set(n, []); byCount.get(n).push(g); }
    const plan = [];
    for (const [n, gs] of byCount) plan.push({ type: 'table', rows: n, columns: gs.map((g) => ({ name: g.name, image: g.kind === 'image' })) });
    for (const s of singles) plan.push({ type: 'text', name: s.name, image: s.kind === 'image' });
    return plan;
  }

  // ================================================================ reading vMix projects (.vmix / .vmixZip)
  function decodeXml(s) {
    return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (m, e) => {
      e = e.toLowerCase();
      if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1));
      return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e];
    });
  }
  function attrs(tag) { const out = {}; const re = /\s([\w:-]+)="([^"]*)"/g; let m; while ((m = re.exec(tag))) out[m[1]] = m[2]; return out; }
  function parsePreset(xml) {
    xml = String(xml).replace(/^﻿/, '');
    if (!/<XML\b|<Input\b/.test(xml)) throw new Error('This does not look like a vMix project');
    const titles = [];
    const re = /<Input\b([^>]*)>([^<]*)<\/Input>|<Input\b([^>]*)\/>/g;
    let m, number = 0;
    while ((m = re.exec(xml))) {
      number++;
      const a = attrs(m[1] || m[3]);
      const fileRef = decodeXml(m[2] || '');
      if (!a.DataSourcesXML) continue;
      const ds = decodeXml(a.DataSourcesXML);
      const fields = []; const fre = /<dataSource\b([^>]*?)\/?>/g; let f;
      while ((f = fre.exec(ds))) { const fa = attrs(f[1]); if (fa.name) fields.push({ name: decodeXml(fa.name), linked: Object.keys(fa).length > 1 }); }
      if (!fields.length) continue;
      const values = {}; const items = a.XML ? decodeXml(a.XML) : '';
      const ire = /<item\b[^>]*name="([^"]*)"[^>]*>[\s\S]*?<value>([\s\S]*?)<\/value>/g; let it;
      while ((it = ire.exec(items))) values[decodeXml(it[1])] = decodeXml(it[2]);
      const title = decodeXml(a.Title || a.OriginalTitle || fileRef.replace(/\\/g, '/').split('/').pop());
      titles.push({ key: a.Key, number, title, file: fileRef, fields: fields.map((x) => ({ name: x.name, kind: IMAGE_FIELD.test(x.name) ? 'image' : 'text', value: values[x.name] ?? '', linked: x.linked })) });
    }
    return titles;
  }
  // GT field list pasted as text: one per line, or vMix API XML (<text name="X.Text">)
  function parseFieldText(text) {
    text = String(text || '');
    const out = [], seen = new Set();
    const xmlRe = /<(text|image)\b[^>]*name="([^"]+)"/gi; let m;
    while ((m = xmlRe.exec(text))) { const n = decodeXml(m[2]); if (!seen.has(n)) { seen.add(n); out.push({ name: n, kind: m[1].toLowerCase() === 'image' || IMAGE_FIELD.test(n) ? 'image' : 'text' }); } }
    if (out.length) return out;
    for (let l of text.split(/[\r\n,;\t]+/)) {
      l = l.trim(); if (!l) continue;
      let kind = IMAGE_FIELD.test(l) || /^(img|image)\s*[:=]/i.test(l) ? 'image' : 'text';
      l = l.replace(/^(img|image|text)\s*[:=]\s*/i, '');
      if (!/\.(Text|Source|Fill\.Bitmap|Bitmap)$/i.test(l)) l += kind === 'image' ? '.Source' : '.Text';
      if (!seen.has(l)) { seen.add(l); out.push({ name: l, kind }); }
    }
    return out;
  }
  // minimal zip reader (stored + deflate) for .vmixZip, using the browser's DecompressionStream
  async function unzipText(buf, want) {
    const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('Not a zip file');
    const count = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
    const entries = [];
    for (let i = 0; i < count; i++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      entries.push({ name: new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen)), method, csize, off });
      p += 46 + nlen + xlen + clen;
    }
    const e = entries.find((x) => want.test(x.name));
    if (!e) return null;
    const start = e.off + 30 + dv.getUint16(e.off + 26, true) + dv.getUint16(e.off + 28, true);
    const data = u8.subarray(start, start + e.csize);
    if (e.method === 0) return new TextDecoder().decode(data);
    const ds = new DecompressionStream('deflate-raw');
    const out = await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer();
    return new TextDecoder().decode(out);
  }
  async function readProjectFile(buf) {
    const u8 = new Uint8Array(buf);
    if (u8[0] === 0x50 && u8[1] === 0x4b) {
      const xml = (await unzipText(buf, /(^|\/)preset\.xml$/i)) || (await unzipText(buf, /\.vmix$/i));
      if (!xml) throw new Error('No preset.xml inside this .vmixZip');
      return parsePreset(xml);
    }
    return parsePreset(new TextDecoder().decode(u8));
  }

  return {
    norm, tokens, fieldBase, splitNumbered, columnFor, groupsOf, matchTable, resolve,
    feedTable, namesFor, similarity, suggest, analyse, renameTarget, autolinkExport, planModules,
    parsePreset, parseFieldText, readProjectFile, decodeXml,
  };
});
