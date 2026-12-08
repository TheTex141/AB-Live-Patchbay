/* node test/run.js — engine + brain checks (no dependencies) */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const E = require('../public/engine.js');
const B = require('../public/brain.js');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('  ✓', name); };

const tpl = (k) => { const d = E.TEMPLATES[k].make(); return { p: E.sanitizeProject(JSON.parse(JSON.stringify(d.project))), v: d.values }; };

t('every template builds a feed', () => {
  for (const k of Object.keys(E.TEMPLATES)) {
    const { p, v } = tpl(k);
    const out = E.buildOutput(p, v);
    assert(Array.isArray(out) && out.length >= 1);
    const keys = Object.keys(out[0]);
    for (const row of out) assert.deepStrictEqual(Object.keys(row), keys, 'every row has every column');
  }
});

t('esports: names, extras, images, veto', () => {
  const { p, v } = tpl('esports');
  const c = Object.fromEntries(E.buildColumns(p, v, 0).map((x) => [x.name, x.rows]));
  assert.deepStrictEqual(c.TALENT, ['Caster One', 'Host Person', 'Caster Two']);
  assert.strictEqual(c.TALENT_SOCIAL[1], '@hostperson');
  assert.strictEqual(c.MATCH_A_LOGO[0], 'D:\\Show\\Datalink\\Logos\\Team Alpha.png');
  assert.strictEqual(c.MATCH_SCORE[0], '1 - 0');
  assert.strictEqual(c.VETO_TEXT[2], 'Team Alpha PICK');
  assert.strictEqual(c.VETO_IMAGE[2], 'D:\\Show\\Datalink\\Maps\\AncientPICK.png');
  assert.deepStrictEqual(c.VETO_PLAYED_MAP, ['Ancient', 'Nuke', 'Inferno']);
  assert.strictEqual(c.MATCH_TITLE[0], 'TEAM ALPHA VS TEAM BRAVO');
  assert.deepStrictEqual(c.GROUP_POS, ['1st', '2nd', '2nd', '4th']);
});

t('machine profile switches {ROOT}', () => {
  const { p, v } = tpl('esports');
  p.settings.profile = p.profiles[1].id;
  const c = Object.fromEntries(E.buildColumns(p, v, 0).map((x) => [x.name, x.rows]));
  assert(c.MATCH_A_LOGO[0].startsWith('E:\\WORK\\Show\\Datalink\\Logos\\'));
});

t('rename + duplicate names', () => {
  const { p, v } = tpl('esports');
  const talent = E.allModules(p).find((m) => m.cfg.key === 'TALENT');
  talent.cfg.rename = { _: 'Caster', SOCIAL: 'DAY' };
  const names = E.buildColumns(p, v).map((x) => x.name);
  assert(names.includes('Caster'));
  assert(names.includes('DAY_2'), 'duplicate gets _2');
});

t('timer + rotator follow the clock', () => {
  const p = E.newProject('x');
  const tm = { id: 'tm', type: 'timer', x: 0, y: 0, w: 4, h: 3, cfg: { ...E.TYPES.timer.cfg, duration: 60 } };
  const rt = { id: 'rt', type: 'rotator', x: 0, y: 3, w: 4, h: 3, cfg: { ...E.TYPES.rotator.cfg, interval: 10 } };
  p.pages[0].modules.push(tm, rt);
  const v = { tm: { running: true, startedAt: 1000, acc: 0 }, rt: { index: 0, running: true, startedAt: 1000, off: [] } };
  const c = Object.fromEntries(E.buildColumns(p, v, 1000 + 25000).map((x) => [x.name, x.rows]));
  assert.strictEqual(c.TIMER[0], '0:35');
  assert.strictEqual(c.SPONSOR[0], 'Sponsor 3');
  assert(E.needsTick(p, v));
});

t('brain uses AutoLink rules on a real vMix project', () => {
  const titles = B.parsePreset(fs.readFileSync(path.join(__dirname, 'fixtures/leaderboard.vmix'), 'utf8'));
  assert.strictEqual(titles[0].fields.length, 31);
  const { p, v } = tpl('leaderboard');
  const a = B.analyse(titles[0].fields, E.buildColumns(p, v));
  const pos3 = a.rows.find((r) => r.field === 'Pos 3.Text');
  assert.strictEqual(pos3.col, 'LB_POS'); assert.strictEqual(pos3.row, 3);
  const time = a.rows.find((r) => r.field === 'TIME 1.Text');
  assert(!time.linked, 'TIME has no column yet');
});

t('brain: rename fixes a field, suggestions understand home/away & casters', () => {
  const { p, v } = tpl('esports');
  const cols = E.buildColumns(p, v);
  const f = B.parseFieldText('Home Team\nAway Logo.Source\nCaster 2');
  const a = B.analyse(f, cols);
  assert.strictEqual(a.rows[0].suggestions[0].col, 'MATCH_A_NAME');
  assert.strictEqual(a.rows[1].suggestions[0].col, 'MATCH_B_LOGO');
  assert.strictEqual(a.rows[2].suggestions[0].col, 'TALENT');
  E.allModules(p).find((m) => m.cfg.key === 'TALENT').cfg.rename = { _: B.renameTarget('Caster 2.Text') };
  const b = B.analyse(f, E.buildColumns(p, v));
  assert.strictEqual(b.rows[2].value, 'Host Person');
});

t('brain: plan modules from fields, AutoLink export shape', () => {
  const plan = B.planModules(B.parseFieldText('PLAYER 1\nPLAYER 2\nTIME 1\nTIME 2\nHeadline\nLogo.Source'));
  assert.strictEqual(plan[0].type, 'table'); assert.strictEqual(plan[0].rows, 2);
  assert.strictEqual(plan.length, 3);
  const { p, v } = tpl('esports');
  const x = B.autolinkExport([{ name: 'T', fields: B.parseFieldText('TALENT 1') }], E.buildColumns(p, v), {});
  assert.strictEqual(x.app, 'AB LIVE AutoLink');
  assert.deepStrictEqual(x.maps.T.map['TALENT 1.Text'], { src: 'cell', table: 'data', col: 'TALENT', row: 1, auto: true });
});

t('sanitize survives Firebase-style objects for arrays', () => {
  const { p } = tpl('esports');
  const fb = JSON.parse(JSON.stringify(p));
  fb.pages = Object.assign({}, fb.pages);
  const s = E.sanitizeProject(fb);
  assert(Array.isArray(s.pages) && s.pages.length === 3);
});

t('timer: typed times, count to a time of day, clock set by hand', () => {
  assert.strictEqual(E.parseDur('5:00'), 300000); assert.strictEqual(E.parseDur('1:30:00'), 5400000);
  assert.strictEqual(E.parseDur('90'), 90000); assert.strictEqual(E.parseDur('1h 30m'), 5400000); assert.strictEqual(E.parseDur('abc'), null);
  assert.strictEqual(E.parseClock('14:30'), 52200); assert.strictEqual(E.parseClock('2:30pm'), 52200); assert.strictEqual(E.parseClock('12am'), 0); assert.strictEqual(E.parseClock('25:00'), null);
  const p = E.newProject('x');
  const cd = { id: 'cd', type: 'timer', x: 0, y: 0, w: 4, h: 3, cfg: { ...E.TYPES.timer.cfg, duration: 60 } };
  const ck = { id: 'ck', type: 'timer', x: 0, y: 3, w: 4, h: 3, cfg: { ...E.TYPES.timer.cfg, key: 'CLOCK', mode: 'clock', tz: 'UTC' } };
  p.pages[0].modules.push(cd, ck);
  const now = Date.UTC(2026, 0, 1, 12, 0, 0);
  let c = Object.fromEntries(E.buildColumns(p, { cd: { dur: 90000 } }, now).map((x) => [x.name, x.rows]));
  assert.strictEqual(c.TIMER[0], '1:30');
  c = Object.fromEntries(E.buildColumns(p, { cd: { target: now + 125000 }, ck: { offset: 3600000 } }, now).map((x) => [x.name, x.rows]));
  assert.strictEqual(c.TIMER[0], '2:05'); assert.strictEqual(c.TIMER_RUNNING[0], 'TRUE');
  assert.strictEqual(c.CLOCK[0], '13:00');
});

t('matches: several fixtures, live match, standings', () => {
  const { p, v } = tpl('esports');
  const c = Object.fromEntries(E.buildColumns(p, v, 0).map((x) => [x.name, x.rows]));
  assert.deepStrictEqual(c.GROUPB_STATUS, ['Final', 'Final', 'Live', 'Upcoming']);
  assert.strictEqual(c.GROUPB_LIVE_A_NAME[0], 'Team Alpha');
  assert.deepStrictEqual(c.GROUPB_TABLE_TEAM.slice(0, 2), ['Team Delta', 'Team Alpha']);
  assert.deepStrictEqual(c.GROUPB_TABLE_PTS, ['3', '3', '0', '0']);
  assert.strictEqual(c.GROUPB_A_LOGO[1], 'D:\\Show\\Datalink\\Logos\\Team Bravo.png');
});

t('player cards: score in image names, up next, second photo, .Fill.Bitmap fields', () => {
  const titles = B.parsePreset(fs.readFileSync(path.join(__dirname, 'fixtures/jj26.vmix'), 'utf8'));
  const vs = titles.find((x) => x.title === 'Gt_VS.gtzip');
  assert.strictEqual(vs.fields.find((f) => f.name === 'Score L.Fill.Bitmap').kind, 'image');
  assert.strictEqual(B.fieldBase('Score L.Fill.Bitmap'), 'Score L');
  const p = E.newProject('x');
  p.profiles = [{ id: 'r', name: 'PC', root: 'C:\\JJ26\\' }]; p.settings.profile = 'r';
  p.paths = [{ id: 'S', name: 'Scores', value: '{ROOT}Scores\\', ext: '.png' }, { id: 'L', name: 'L3', value: '{ROOT}L3 Photos\\', ext: '.png' }];
  p.lists = [{ id: 'P', name: 'Players', columns: ['Names'], rows: [['Boba'], ['Pedguin'], ['Martyn'], ['Ravs']] }];
  const src = { list: 'P', col: 'Names', imgPath: 'S', imgScore: true };
  p.pages[0].modules.push({ id: 'vs', type: 'versus', x: 0, y: 0, w: 8, h: 4, cfg: { ...E.TYPES.versus.cfg, ...src, photoPath: 'L' } },
    { id: 'mt', type: 'matches', x: 0, y: 4, w: 12, h: 7, cfg: { ...E.TYPES.matches.cfg, key: 'MATCHES', ...src } });
  const c = Object.fromEntries(E.buildColumns(p, { vs: { a: 'Boba', b: 'Pedguin', sa: 0, sb: 2 }, mt: { live: 0, rows: [{ a: 'Boba', b: 'Pedguin', sa: 0, sb: 2 }, { a: 'Martyn', b: 'Ravs' }] } }).map((x) => [x.name, x.rows]));
  assert.strictEqual(c.MATCH_A_LOGO[0], 'C:\\JJ26\\Scores\\Boba0.png');
  assert.strictEqual(c.MATCH_B_LOGO[0], 'C:\\JJ26\\Scores\\Pedguin2.png');
  assert.strictEqual(c.MATCH_A_PHOTO[0], 'C:\\JJ26\\L3 Photos\\Boba.png');
  assert.strictEqual(c.MATCHES_LIVE_B_LOGO[0], 'C:\\JJ26\\Scores\\Pedguin2.png');
  assert.strictEqual(c.MATCHES_NEXT_A_LOGO[0], 'C:\\JJ26\\Scores\\Martyn.png');
  assert.strictEqual(c.MATCHES_NEXT_B_NAME[0], 'Ravs');
});

console.log(`\n  ${n} passed\n`);
