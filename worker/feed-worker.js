/*
 * AB LIVE Patchbay — vMix feed (Cloudflare Worker)
 *
 * Firebase sorts object keys alphabetically, so the builder stores each controller's feed as a JSON
 * string { columns, rows }. This Worker turns it back into flat rows with the columns in the
 * controller's order — the shape vMix Data Sources and AutoLink read.
 *
 *   /c/<id>/output.json  → flat rows for vMix / AutoLink
 *   /c/<id>/data.json    → nested JSON (columns + kinds) for HTML overlays, Companion, scripts
 */
const DB = 'https://ab-live-timesheets-default-rtdb.europe-west1.firebasedatabase.app/patchbay';

const HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*',
};
const parse = (s) => (typeof s === 'string' ? JSON.parse(s) : s);

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const m = pathname.match(/^\/c\/([A-Za-z0-9_-]+)\/(output|data)\.json$/);
    if (!m) return new Response(JSON.stringify({ error: 'Use /c/<controller id>/output.json' }), { status: 404, headers: HEADERS });
    const [, id, kind] = m;
    try {
      const r = await fetch(`${DB}/${id}/${kind === 'data' ? 'data' : 'table'}.json`, { cf: { cacheTtl: 0 } });
      const raw = await r.json();
      if (raw == null) return new Response(JSON.stringify({ error: 'No controller with that id' }), { status: 404, headers: HEADERS });
      if (kind === 'data') return new Response(JSON.stringify(parse(raw), null, 2), { headers: HEADERS });
      const table = parse(raw) || { columns: [], rows: [] };
      const columns = table.columns || [];
      const rows = (table.rows || []).map((row) => {
        const o = {};
        columns.forEach((c, i) => { o[c] = row && row[i] != null ? row[i] : ''; });
        return o;
      });
      return new Response(JSON.stringify(rows, null, 2), { headers: HEADERS });
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e) }), { status: 502, headers: HEADERS });
    }
  },
};
