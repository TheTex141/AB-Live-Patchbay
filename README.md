# AB LIVE — Patchbay

**Build vMix controllers from modules, run them from any browser, and feed vMix a live JSON Data Source that AutoLink links by itself.**

Patchbay replaces controller spreadsheets (like the E49 Stage, TradeIt FE Masters and Camp Yog sheets): instead of Controller / Variables / OUTPUT tabs and formulas, you drop modules onto a page, and every module writes its own columns into the feed.

## How it works

| Spreadsheet | Patchbay |
|---|---|
| Controller tab | **Pages** of **modules** on a 12-column grid. **Edit** to build, **Live** to run the show |
| Variables tab | **Lists**: teams, talent, maps, shows. Paste from a sheet or pull a tab from Google Sheets |
| Path cells + `&".png"` formulas | **Image folders**: folder + name + extension, with `{ROOT}` per **machine** |
| OUTPUT tab | The **feed**: `/c/<id>/output.json`, a flat array of rows, same shape as the Screwball Scramble feed |
| Formulas | **Formula** module: `{MATCH_A_NAME} VS {MATCH_B_NAME}`, `{VETO_MAP#3}`, `{TEAM|TBD}`, `{NAME^}` |

### Modules

Text · Number / score · Toggle · Colour · Picker (dropdown or buttons, with extra columns + image path) · Slots (on-air talent, couch) · Match A vs B (scores, logos, swap, BO1–BO7, winner) · Map veto (ban/pick/decider, follows the match, filters maps by game, images like `AncientPICK.png`, sides, results) · Table (standings, brackets, schedules; sorted + ranked output) · Ticker · Rotator (sponsors/ads on a timer) · Timer / clock · Formula · Heading / note

Every module can have its own accent colour. Column names are `<KEY>_<FIELD>` and can be renamed to anything.

### Themes
Presets (AB LIVE, BLK MKT, Neon, Ocean, Ember, Pitch, Daylight) plus your own accent, background, panel, text and glow colours, density (compact → touch screen), font, header style, radius and text size. The theme is saved with the controller.

## vMix + AutoLink

Each controller's **vMix link** tab has:

- **Connect vMix**: the feed URL. In vMix: *Settings → Data Sources → Add → JSON*, refresh 1 s. Or paste it into **AutoLink** as a JSON source.
- **GT naming guide**: the field name for every column and row (`TALENT 2`, `MATCH_A_LOGO`). Name your GT layers like that and they link with no set-up. Image columns are image layers (`.Source`).
- **The brain**: open your `.vmix` / `.vmixZip` (read in the browser; nothing is uploaded) or paste field names. Patchbay checks every field with **AutoLink's own matching rules** (`brain.js` carries AutoLink's `matcher.js` unchanged), shows where each one links and what it would show right now, and for anything that doesn't link:
  - suggests the right column (it understands *Home/Away*, *Left/Right*, *Caster/Talent/Host*, *Logo/Image*, …),
  - **Use** links it by hand, **Rename** renames the feed column to your GT name (formulas follow),
  - **Rename N to match** fixes them all at once,
  - **Build modules** creates a page of modules for fields that have nothing to link to (`PLAYER 1…10` + `TIME 1…10` → one 10-row table),
  - **Export for AutoLink** saves a mappings file for AutoLink's *Mappings → Import*, including links set by hand.

## Running it

### Online (GitHub Pages + Firebase)
Anyone with a controller's link can run it from any browser, and every open copy stays in sync. Data lives in the same Firebase Realtime Database as Screwball Scramble, under `patchbay/`.

One-time setup:
1. **GitHub Pages:** (site: https://thetex141.github.io/AB-Live-Patchbay/) repo *Settings → Pages → Source: GitHub Actions*. Every push to `main` runs the tests and publishes `public/`.
2. **Firebase rules:** *AB Live Timesheets → Realtime Database → Rules*: paste `database.rules.json` (it keeps the `scramble` rules and adds `patchbay`) → **Publish**.
3. **Feed Worker:** see `worker/README.md`.
4. *(Optional)* custom domain: add `public/CNAME` and a GoDaddy CNAME record pointing to `thetex141.github.io`.

Until the rules are published, the page tells you and works in **this browser only** (no live vMix URL).

### Local / offline
Node.js 16+, no install step. Double-click `start.bat` (Windows) or `start.command` (Mac), or run `node server.js`.

- Builder: **http://localhost:8090**. Port 8088 is left free for vMix's Web Controller (and AutoLink).
- Feed: `http://<this-pc>:8090/c/<id>/output.json`. Phones and tablets on the same network can open the builder as extra controllers.
- Every feed is also written to `data/feeds/<controller name>.json` if you'd rather point vMix at a file.

## Files

| | |
|---|---|
| `public/engine.js` | modules → output columns → feed (shared by the page and the server) |
| `public/brain.js` | AutoLink matcher, suggestions, `.vmix` reader, AutoLink export |
| `public/app.js` | sync (Firebase / local server / browser), grid builder, live modules, inspector |
| `public/panels.js` | Lists & paths, vMix link, Theme, Settings |
| `server.js` | local server |
| `worker/feed-worker.js` | Cloudflare Worker for the hosted feed |

Tests: `node test/run.js`
