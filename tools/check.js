#!/usr/bin/env node
/* Schnellpruefung vor dem Veroeffentlichen: Syntax, JSON, Daten-Form, Kern-Dateien des Service Workers, Versionsnummern. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const root = path.resolve(__dirname, '..');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FEHLER ') + m); if (!c) fails++; };
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(root, f));
const json = (f) => { try { return JSON.parse(read(f)); } catch (e) { return undefined; } };

for (const f of ['sw.js', 'js/app.js', 'js/modelle.js']) {
  try { execFileSync(process.execPath, ['--check', path.join(root, f)]); ok(true, `${f} Syntax`); } catch (e) { ok(false, `${f} Syntax`); }
}
for (const f of ['content/glossar.json', 'content/modelle.json', 'data/recent.json', 'data/state.json', 'data/archive/months.json', 'manifest.webmanifest', 'impressum.json']) {
  ok(json(f) !== undefined, `${f} gueltig`);
}
// alte Sammeldateien sind optional (data/index.json und data/archive.json werden nicht mehr gebraucht)
for (const f of ['data/index.json', 'data/archive.json']) if (exists(f)) ok(json(f) !== undefined, `${f} gueltig (veraltet, wird nicht mehr gelesen)`);

/* Daten: recent.json, Monatsliste und jede Monatsdatei */
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const itemProblems = (items) => {
  const bad = [];
  (items || []).forEach((i, k) => {
    if (!i || typeof i.id !== 'string' || !i.id) bad.push(`#${k}: id fehlt`);
    else if (typeof i.date !== 'string' || !DATE.test(i.date)) bad.push(`${i.id}: date ${i.date}`);
    else if (typeof i.url !== 'string' || !/^https?:\/\//.test(i.url)) bad.push(`${i.id}: url ${String(i.url).slice(0, 40)}`);
  });
  return bad;
};
const recent = json('data/recent.json');
if (recent) {
  const bad = itemProblems(recent.items);
  ok(Array.isArray(recent.items) && !bad.length, `recent.json: ${(recent.items || []).length} Meldungen mit id, date, http(s)-url${bad.length ? ' (' + bad.slice(0, 3).join('; ') + ')' : ''}`);
  ok(!!recent.updated && recent.days && typeof recent.days === 'object', 'recent.json: updated und days vorhanden');
  const newest = Object.keys(recent.days || {}).sort().pop() || (recent.items || []).map((i) => i.date).sort().pop();
  ok(!!newest && exists(`data/${newest.slice(0, 4)}/${newest.slice(5, 7)}/${newest}.json`), `Tagesdatei fuer den neuesten Tag vorhanden (${newest})`);
}
const months = json('data/archive/months.json');
if (months) {
  const list = Array.isArray(months.months) ? months.months : [];
  ok(list.length > 0 && list.every((m) => /^\d{4}-\d{2}$/.test(m.month) && Number.isInteger(m.count)), `months.json: ${list.length} Monate mit month und count`);
  const sorted = list.map((m) => m.month).join() === list.map((m) => m.month).sort().reverse().join();
  ok(sorted, 'months.json: neueste Monate zuerst');
  for (const m of list) {
    const f = `data/archive/${m.month}.json`;
    const shard = json(f);
    if (shard === undefined) { ok(false, `${f} fehlt oder ungueltig`); continue; }
    const items = shard.items || [];
    const bad = itemProblems(items);
    const wrongMonth = items.filter((i) => typeof i.date === 'string' && i.date.slice(0, 7) !== m.month).length;
    ok(Array.isArray(shard.items) && !bad.length && !wrongMonth, `${f}: ${items.length} Meldungen gueltig${bad.length ? ' (' + bad.slice(0, 3).join('; ') + ')' : ''}${wrongMonth ? `, ${wrongMonth} aus anderem Monat` : ''}`);
  }
}

/* Service Worker und App */
const sw = read('sw.js');
const app = read('js/app.js');
const html = read('index.html');
const core = ((sw.match(/const CORE = \[(.*?)\];/s) || [, ''])[1].match(/'([^']+)'/g) || []).map((s) => s.slice(1, -1));
for (const c of core) {
  const p = c.split('?')[0];
  if (p === './') continue;
  ok(exists(p), `Kern-Datei vorhanden: ${p}`);
}
// ein einziger Speichername: nur in sw.js, die App sucht ihn ueber das Praefix
const cacheName = (sw.match(/const CACHE = '([^']+)'/) || [])[1] || '';
ok(/^kinews-/.test(cacheName), `Speichername in sw.js beginnt mit kinews- (${cacheName})`);
ok(!/kinews-v\d+/.test(app) && /startsWith\('kinews-'\)/.test(app), 'app.js nutzt keinen eigenen Speichernamen, sondern das Praefix kinews-');
// Symbole: ?v= in CORE wie in index.html
const iconV = (txt) => new Map([...txt.matchAll(/(icons\/[\w.-]+)\?v=(\d+)/g)].map((m) => [m[1], m[2]]));
const htmlIcons = iconV(html), coreIcons = iconV(core.join(' '));
for (const [icon, v] of coreIcons) if (htmlIcons.has(icon)) ok(htmlIcons.get(icon) === v, `Symbol-Version gleich in sw.js und index.html: ${icon} (v=${v})`);
// Manifest-Symbole vorhanden
const manifest = json('manifest.webmanifest') || {};
(manifest.icons || []).forEach((ic) => ok(exists(ic.src.split('?')[0]), `Manifest-Symbol vorhanden: ${ic.src}`));

const vers = [...html.matchAll(/(?:js|css)\/[\w.\/-]+\?v=(\d+)/g)].map((m) => m[1]);
ok(vers.length >= 3 && new Set(vers).size === 1, `Versionsnummern einheitlich (${[...new Set(vers)].join(',')})`);
const refs = [...html.matchAll(/(?:src|href)="((?:js|css)\/[^"?]+)/g)].map((m) => m[1]);
refs.forEach((r) => ok(exists(r), `eingebunden und vorhanden: ${r}`));
ok(!/[—–]/.test(read('content/modelle.json')), 'keine Gedankenstriche in modelle.json');
console.log(fails ? `\n${fails} Pruefung(en) fehlgeschlagen` : '\nalle Pruefungen bestanden');
process.exit(fails ? 1 : 0);
