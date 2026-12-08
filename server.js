#!/usr/bin/env node
/*
 * AB LIVE Patchbay — local server (offline / same-network fallback)
 * Zero dependencies. Serves the builder and every controller's live JSON feed for vMix.
 *
 *   node server.js            → http://localhost:8090   (8088 is left free for vMix's own Web Controller)
 *   PORT=9000 node server.js  → custom port
 *
 * vMix: Data Sources → JSON → http://<this-pc>:8090/c/<controller id>/output.json
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const E = require('./public/engine.js');

const PORT = Number(process.env.PORT) || 8090;
const PUBLIC = path.join(__dirname, 'public');
const DATA = path.join(__dirname, 'data');
const STORE = path.join(DATA, 'controllers');
const FEEDS = path.join(DATA, 'feeds');
fs.mkdirSync(STORE, { recursive: true });
fs.mkdirSync(FEEDS, { recursive: true });

// ---------------------------------------------------------------- controllers on disk
const ctl = new Map();   // id → { project, values, updated }
for (const f of fs.readdirSync(STORE)) {
  if (!f.endsWith('.json')) continue;
  try { const d = JSON.parse(fs.readFileSync(path.join(STORE, f), 'utf8')); d.project = E.sanitizeProject(d.project); ctl.set(d.project.id, d); } catch (e) { console.error('Skipped', f, e.message); }
}
const safeId = (id) => /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const timers = new Map();
function persist(id) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => {
    const d = ctl.get(id); if (!d) return;
    try {
      fs.writeFileSync(path.join(STORE, id + '.json'), JSON.stringify(d, null, 2));
      writeFeed(d);
    } catch (e) { console.error('Save failed:', e.message); }
  }, 150));
}
// mirror each feed to disk too, so vMix can read it as a local file
function writeFeed(d) {
  const name = d.project.name.replace(/[^\w\- ]+/g, '').trim() || d.project.id;
  fs.writeFileSync(path.join(FEEDS, `${name}.json`), JSON.stringify(E.buildOutput(d.project, d.values, Date.now()), null, 2));
}
setInterval(() => { for (const d of ctl.values()) if (E.needsTick(d.project, d.values)) { try { writeFeed(d); } catch { /* */ } } }, 1000);

// ---------------------------------------------------------------- live updates (SSE)
const clients = new Map();   // id → Set(res)
function broadcast(id, msg) { for (const res of clients.get(id) || []) res.write(`data: ${JSON.stringify(msg)}\n\n`); }
setInterval(() => { for (const set of clients.values()) for (const res of set) res.write(': ping\n\n'); }, 20000);

// ---------------------------------------------------------------- http
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon' };
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, PUT, PATCH, DELETE, OPTIONS' });
  res.end(body);
}
const json = (res, obj, code = 200) => send(res, code, JSON.stringify(obj, null, 2));
function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', (c) => { buf += c; if (buf.length > 5e6) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(buf || '{}')); } catch (e) { reject(e); } });
  });
}
const meta = (d) => ({ id: d.project.id, name: d.project.name, deleted: d.deleted || 0, updated: d.updated || 0, pages: d.project.pages.length, modules: d.project.pages.reduce((a, p) => a + p.modules.length, 0) });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 204, '');
  try {
    // --- vMix feeds:  /c/<id>/output.json   /c/<id>/data.json   (and /output.json = the most recent controller)
    let m = p.match(/^\/c\/([^/]+)\/(output|data|table)\.json$/);
    if (!m && (p === '/output.json' || p === '/data.json')) {
      const last = [...ctl.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0))[0];
      if (last) m = [p, last.project.id, p.slice(1, -5)];
    }
    if (m) {
      const d = ctl.get(m[1]);
      if (!d) return json(res, { error: 'No controller with that id' }, 404);
      const now = Date.now();
      if (m[2] === 'output') return json(res, E.buildOutput(d.project, d.values, now));
      if (m[2] === 'table') return json(res, E.buildTable(d.project, d.values, now));
      return json(res, E.buildData(d.project, d.values, now));
    }

    // --- API
    if (p === '/api/info') return json(res, { port: PORT, addresses: lanAddresses(), controllers: ctl.size });
    if (p === '/api/list') return json(res, [...ctl.values()].map(meta));
    m = p.match(/^\/api\/c\/([^/]+)(\/project|\/values|\/events)?$/);
    if (m) {
      const id = m[1], sub = m[2] || '';
      if (!safeId(id)) return json(res, { error: 'bad id' }, 400);
      const d = ctl.get(id);
      if (sub === '/events') {
        if (!d) return json(res, { error: 'not found' }, 404);
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
        res.write(`data: ${JSON.stringify({ project: d.project, values: d.values })}\n\n`);
        if (!clients.has(id)) clients.set(id, new Set());
        clients.get(id).add(res);
        req.on('close', () => clients.get(id).delete(res));
        return;
      }
      if (req.method === 'GET' && !sub) return d ? json(res, { project: d.project, values: d.values }) : json(res, { error: 'not found' }, 404);
      if (req.method === 'PUT' && !sub) {
        const b = await readBody(req);
        const project = E.sanitizeProject(b.project); project.id = id;
        ctl.set(id, { project, values: b.values || {}, updated: Date.now() });
        persist(id); return json(res, { ok: true });
      }
      if (req.method === 'DELETE' && !sub) {
        // ?forever=1 really deletes; otherwise it goes to the bin (restorable)
        if (url.searchParams.get('forever') || !d) { ctl.delete(id); try { fs.unlinkSync(path.join(STORE, id + '.json')); } catch { /* */ } }
        else { d.deleted = Date.now(); persist(id); }
        return json(res, { ok: true });
      }
      if (req.method === 'POST' && sub === '' && url.searchParams.get('restore')) {
        if (!d) return json(res, { error: 'not found' }, 404);
        delete d.deleted; d.updated = Date.now(); persist(id); return json(res, { ok: true });
      }
      if (!d) return json(res, { error: 'not found' }, 404);
      if (req.method === 'PUT' && sub === '/project') {
        const b = await readBody(req);
        d.project = E.sanitizeProject(b.project); d.project.id = id; d.updated = Date.now();
        persist(id); broadcast(id, { project: d.project });
        return json(res, { ok: true });
      }
      if (req.method === 'PATCH' && sub === '/values') {
        const b = await readBody(req);
        for (const [k, v] of Object.entries(b.values || {})) { if (v === null) delete d.values[k]; else d.values[k] = v; }
        d.updated = Date.now();
        persist(id); broadcast(id, { values: b.values, merge: true });
        return json(res, { ok: true });
      }
      return json(res, { error: 'unsupported' }, 405);
    }

    // --- the local server is its own backend, so never point the page at the hosted database
    if (p === '/config.js') return send(res, 200, 'window.CB_CONFIG = { databaseURL: "", feedURL: "" };', 'text/javascript');

    // --- static
    const file = path.normalize(path.join(PUBLIC, p === '/' ? 'index.html' : decodeURIComponent(p)));
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden', 'text/plain');
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, 'Not found', 'text/plain');
      send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
    });
  } catch (e) { json(res, { error: e.message }, 400); }
});

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  return out;
}

server.listen(PORT, () => {
  console.log('\n  AB LIVE  ·  Patchbay');
  console.log('  ────────────────────');
  console.log(`  Builder      : http://localhost:${PORT}/`);
  console.log(`  vMix feeds   : http://localhost:${PORT}/c/<controller id>/output.json`);
  for (const ip of lanAddresses()) console.log(`  On the LAN   : http://${ip}:${PORT}/`);
  console.log(`  Feed files   : ${FEEDS}\n`);
});
