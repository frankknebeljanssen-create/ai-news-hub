'use strict';

const APP_VERSION = '1.0.0';
const APP_DATE = '2026-10-05';

const THEMEN = [
  ['KI & Lernen', 'aiti'], ['Modelle und Produkte', 'modelle'], ['Forschung', 'forschung'], ['Business', 'business'],
  ['Politik und Regulierung', 'politik'], ['Unternehmen DE', 'unternehmen'], ['Sicherheit und Ethik', 'sicherheit'],
];
const THEMA_ALIAS = { 'Weiterbildung DE': 'KI & Lernen', 'AITI': 'KI & Lernen' };
const normThema = (t) => THEMA_ALIAS[t] || t;
const THEMA_SHORT = {
  'Modelle und Produkte': 'Technik', 'Forschung': 'Forschung', 'Business': 'Wirtschaft', 'Politik und Regulierung': 'Politik',
  'KI & Lernen': 'KI & Lernen', 'Unternehmen DE': 'Unternehmen DE', 'Sicherheit und Ethik': 'Sicherheit & Ethik',
};
const THEMA_VAR = Object.fromEntries(THEMEN.map(([n, k]) => [n, `var(--t-${k})`]));
const REGIONEN = [['', 'Alle'], ['intl', 'International'], ['de', 'Deutschland']];
const PAGE = 30; // Karten je Seite in Archiv-Gruppen

const $app = document.getElementById('app');

/* Neu seit dem letzten Besuch: eine Sitzung endet nach 30 Minuten Pause, ihr Ende ist dann die neue Basis */
const VISIT = (() => {
  const now = Date.now();
  let base = 0, active = 0;
  try { base = Number(localStorage.getItem('visitBase')) || 0; active = Number(localStorage.getItem('visitActive')) || 0; } catch (e) { /* kein Speicher */ }
  if (!base) base = now;
  else if (now - active > 30 * 60 * 1000) base = active;
  try { localStorage.setItem('visitBase', String(base)); localStorage.setItem('visitActive', String(now)); } catch (e) { /* kein Speicher */ }
  return { base };
})();
const isNew = (i) => Date.parse(i.added || i.published) > VISIT.base;
function touchActive() { try { localStorage.setItem('visitActive', String(Date.now())); } catch (e) { /* kein Speicher */ } }
function paintNewCount() {
  const n = store.index ? store.index.items.filter(isNew).length : 0;
  document.querySelectorAll('[data-new-count]').forEach((el) => { el.textContent = n > 99 ? '99+' : n || ''; el.hidden = !n; });
}
function relTime(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min`;
  const hrs = Math.round(m / 60);
  if (hrs < 24) return `vor ${hrs} Std`;
  const d = Math.round(hrs / 24);
  return `vor ${d} ${d === 1 ? 'Tag' : 'Tagen'}`;
}
const render = (...nodes) => $app.replaceChildren(...nodes.flat().filter((n) => n != null && n !== false));
const store = { index: null, days: {}, fuse: null, shards: new Map(), gen: 0 };
// Jede Navigation bekommt eine Nummer; eine langsame, inzwischen ueberholte Ansicht rendert nicht mehr
const isStale = (tok) => tok !== route.seq;
const motionOk = () => matchMedia('(prefers-reduced-motion: no-preference)').matches;
const scrollToEl = (el, block = 'start') => { if (el) el.scrollIntoView({ behavior: motionOk() ? 'smooth' : 'auto', block }); };
const idle = (fn, timeout = 3000) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout }) : setTimeout(fn, 200));

/* ---------- Helfer ---------- */

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const tzDay = (d) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d); // YYYY-MM-DD
const todayStr = () => tzDay(new Date());
const dayShift = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtLong = (s) => new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(s + 'T12:00:00Z'));
const fmtShort = (s) => new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(new Date(s + 'T12:00:00Z'));
const fmtTime = (d) => new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }).format(d);

function dayLabel(s) {
  const t = todayStr();
  if (s === t) return 'Heute, ' + fmtLong(s);
  if (s === dayShift(t, -1)) return 'Gestern, ' + fmtLong(s);
  return fmtLong(s);
}

// Deutlicher, mitlaufender Tagestrenner fuer Listen ueber mehrere Tage
function dayDivider(date, n) {
  return h('div', { class: 'day-divider' }, h('span', null, dayLabel(date)), n ? h('span', { class: 'dd-count' }, `${n} Meldung${n === 1 ? '' : 'en'}`) : null);
}
function withDayDividers(items, make = (i) => card(i)) {
  const out = [];
  let last = null;
  items.forEach((i) => {
    if (i.date !== last) { last = i.date; out.push(dayDivider(i.date, items.filter((x) => x.date === i.date).length)); }
    out.push(make(i));
  });
  return out;
}

function dayLabelShort(s) {
  const t = todayStr();
  const d = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(s + 'T12:00:00Z'));
  const wd = new Intl.DateTimeFormat('de-DE', { weekday: 'short', timeZone: 'UTC' }).format(new Date(s + 'T12:00:00Z'));
  return (s === t ? 'Heute' : s === dayShift(t, -1) ? 'Gestern' : wd) + ', ' + d;
}

function standText(iso) {
  const d = new Date(iso);
  const day = tzDay(d), t = todayStr();
  const when = day === t ? 'heute' : day === dayShift(t, -1) ? 'gestern' : 'am ' + fmtShort(day);
  return { text: `aktualisiert ${when} ${fmtTime(d)}`, old: day !== t };
}

// Nur http(s)-Adressen werden verlinkt; alles andere ergibt null und damit keinen Link
const safeUrl = (u) => { try { const p = new URL(u); return /^https?:$/.test(p.protocol) ? p.href : null; } catch { return null; } };
// Externer Link in neuem Tab; ohne gueltige Adresse nur Text (kein toter Link mit target=_blank)
function extLink(url, attrs, ...kids) {
  const href = safeUrl(url);
  return href ? h('a', { ...attrs, href, target: '_blank', rel: 'noopener noreferrer' }, ...kids) : h('span', { class: attrs && attrs.class }, ...kids);
}
const srOnly = (t) => h('span', { class: 'sr-only' }, t);
const LOCK = '🔒';
// Schloss fuer Bezahlquellen: mit verstecktem Klartext, ausserhalb von Links als kleiner Info-Link
function lockMark(asLink) {
  return asLink
    ? h('a', { class: 'pw-info', href: '#/einstellungen?info=quellen', title: 'Bezahlschranke: Was heißt das?' }, h('span', { 'aria-hidden': 'true' }, LOCK), srOnly('(Bezahlschranke, Infos)'))
    : h('span', { class: 'pw' }, h('span', { 'aria-hidden': 'true' }, LOCK), srOnly('(Bezahlschranke)'));
}
const paySrc = (it, asLink) => (it.paywall ? [lockMark(asLink), ' ', it.source] : [it.source]);

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), q: Object.fromEntries(new URLSearchParams(qs)) };
}

function go(path, q, replace) {
  store.linkNav = true;
  const qs = new URLSearchParams(Object.entries(q || {}).filter(([, v]) => v)).toString();
  const target = '#' + path + (qs ? '?' + qs : '');
  if (replace) history.replaceState(null, '', target);
  else location.hash = target;
}

async function getJSON(url, fresh) {
  // fresh: am Zwischenspeicher vorbei; der Marker ?fresh= laesst auch den Service Worker direkt ans Netz
  const r = await fetch(fresh ? `${url}?fresh=${Date.now()}` : url, { cache: fresh ? 'no-store' : 'no-cache' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
const dayFile = (d) => `data/${d.slice(0, 4)}/${d.slice(5, 7)}/${d}.json`;

/* Der Bestand ist zweigeteilt: recent.json (letzte Tage, schnell) startet die App. Aeltere Meldungen liegen
   monatsweise in data/archive/JJJJ-MM.json (Liste in months.json) und werden nur bei Bedarf nachgeladen. */
function rebuildIndex() {
  // Nebenmeldungen (dup_of) stecken als "auch bei" in der Hauptmeldung und werden nicht einzeln gelistet
  const have = new Set(store.recentItems.map((i) => i.id));
  const all = store.recentItems.slice();
  [...store.shards.keys()].sort().reverse().forEach((m) => store.shards.get(m).forEach((i) => { if (!have.has(i.id)) { have.add(i.id); all.push(i); } }));
  all.forEach((i) => { i.thema = normThema(i.thema); });
  const items = all.filter((i) => !i.dup_of);
  const byId = new Map(all.map((i) => [i.id, i]));
  // alles auf einmal austauschen: eine laufende Ansicht sieht nie einen halben Stand
  Object.assign(store, {
    allItems: all, byId, fuse: null, gen: store.gen + 1,
    index: { updated: store.updated, items, count: items.length },
    full: store.months ? store.months.every((m) => store.shards.has(m.month)) : false,
  });
  paintNewCount();
}
store.resolve = (id) => { const i = store.byId.get(id); return i && i.dup_of ? (store.byId.get(i.dup_of) || i) : i; };

function applyRecent(r) {
  store.updated = r.updated;
  store.recentItems = r.items || [];
  store.recentMin = store.recentItems.reduce((m, i) => (i.date < m ? i.date : m), '9999-99-99');
  store.dayMeta = r.days || null;
  store.dates = store.dayMeta ? Object.keys(store.dayMeta).sort().reverse() : [...new Set(store.recentItems.filter((i) => !i.dup_of).map((i) => i.date))].sort().reverse();
  // Gesamtzahl aus der Tagesliste (ohne Nebenmeldungen), damit Zaehler ohne Archiv stimmen
  store.total = store.dayMeta ? Object.values(store.dayMeta).reduce((a, b) => a + b, 0) : null;
  store.shards = new Map(); store.monthLoads = {}; store.days = {}; store.renderDay = null;
  rebuildIndex();
  document.getElementById('gq').placeholder = `Suchen in ${store.total || store.index.count} Meldungen`;
}

let recentLoad = null;
async function loadIndex(full) {
  if (!store.index) {
    // eine gemeinsame Anfrage, auch wenn mehrere Ansichten gleichzeitig fragen
    if (!recentLoad) recentLoad = getJSON('data/recent.json').then(applyRecent).finally(() => { recentLoad = null; });
    await recentLoad;
  }
  if (full && !store.full) await loadMonths((await monthList()).map((m) => m.month));
  return store.index;
}

let monthsLoad = null;
async function monthList() {
  if (store.months) return store.months;
  if (!monthsLoad) {
    monthsLoad = getJSON('data/archive/months.json')
      .then((d) => { store.months = (d.months || []).filter((m) => /^\d{4}-\d{2}$/.test(m.month)).sort((a, b) => b.month.localeCompare(a.month)); return store.months; })
      .finally(() => { monthsLoad = null; });
  }
  try { return await monthsLoad; } catch (e) { return []; } // Fehler nicht merken: beim naechsten Mal neu versuchen
}

/* Monate nachladen (je Monat nur eine Anfrage gleichzeitig, Fehler werden nicht gemerkt) */
async function loadMonths(months) {
  await loadIndex();
  const known = new Set((await monthList()).map((m) => m.month));
  const want = [...new Set(months)].filter((m) => known.has(m) && !store.shards.has(m));
  if (!want.length) return store.index;
  const shards = store.shards;
  await Promise.all(want.map((m) => {
    if (!store.monthLoads[m]) {
      store.monthLoads[m] = getJSON(`data/archive/${m}.json`)
        .then((d) => { if (store.shards === shards) shards.set(m, d.items || []); })
        .catch(() => { /* ohne diesen Monat weiterarbeiten */ })
        .finally(() => { delete store.monthLoads[m]; });
    }
    return store.monthLoads[m];
  }));
  if (store.shards === shards) rebuildIndex();
  return store.index;
}
// Zeitraum sicherstellen: nur wenn er vor die letzten Tage reicht, werden Monate geladen
function monthsBetween(from, to) {
  const out = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7);) {
    out.push(m);
    const [y, mo] = m.split('-').map(Number);
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  }
  return out;
}
async function loadRange(from, to) {
  await loadIndex();
  if (from >= store.recentMin) return store.index;
  return loadMonths(monthsBetween(from, to < store.recentMin ? to : store.recentMin));
}

async function loadDay(date) {
  if (!store.days[date]) {
    try { const d = await getJSON(dayFile(date)); (d.items || []).forEach((i) => { i.thema = normThema(i.thema); }); store.days[date] = d; }
    catch { return null; } // Fehler nicht merken, beim naechsten Aufruf neu versuchen
  }
  return store.days[date];
}

/* ---------- Merkliste (nur localStorage, keine Server-Daten) ---------- */

const FAV_KEY = 'favs';
const FAV_FIELDS = ['id', 'date', 'published', 'headline', 'summary', 'thema', 'region', 'relevanz', 'tags', 'source', 'source_id', 'quelle_titel', 'url', 'kurios', 'praxis', 'kontext', 'paywall'];
let favMem = null;
const ID_RE = /^[\w-]{1,64}$/;
// Speicher ohne Prototyp: Schluessel wie "constructor" oder "__proto__" sind gewoehnliche Eintraege
function readStore(key) {
  const out = Object.create(null);
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(key)); } catch (e) { raw = null; }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) Object.keys(raw).forEach((k) => { if (ID_RE.test(k)) out[k] = raw[k]; });
  return out;
}

function favLoad() {
  if (!favMem) {
    favMem = readStore(FAV_KEY);
    Object.keys(favMem).forEach((k) => {
      const e = favMem[k], item = e && cleanItem(e.item);
      if (item && item.id === k) favMem[k] = { savedAt: Number(e.savedAt) || 0, item }; else delete favMem[k];
    });
  }
  return favMem;
}
function favSave() {
  try { localStorage.setItem(FAV_KEY, JSON.stringify(favMem)); } catch (e) { /* Speicher gesperrt, bleibt bis zum Neuladen im Speicher */ }
  paintFavCount();
}
const isFav = (id) => id in favLoad();
function toggleFav(item) {
  const f = favLoad();
  if (f[item.id]) delete f[item.id]; else f[item.id] = { savedAt: Date.now(), item };
  favSave();
}
/* Gelesen-Markierung (nur localStorage): markierte Karten werden auf eine Zeile eingeklappt oder ausgeblendet */
const SEEN_KEY = 'seen';
let seenMem = null;
function seenLoad() {
  if (!seenMem) {
    seenMem = readStore(SEEN_KEY);
    const cut = Date.now() - 90 * 864e5;
    Object.keys(seenMem).forEach((k) => { if (!(seenMem[k] > cut)) delete seenMem[k]; });
  }
  return seenMem;
}
function seenSave() { try { localStorage.setItem(SEEN_KEY, JSON.stringify(seenMem)); } catch (e) { /* bleibt bis zum Neuladen im Speicher */ } }
const isSeen = (id) => id in seenLoad();
function toggleSeen(id) { const m = seenLoad(); if (m[id]) delete m[id]; else m[id] = Date.now(); seenSave(); }

function paintFavCount() {
  const n = Object.keys(favLoad()).length;
  document.querySelectorAll('[data-fav-count]').forEach((el) => { el.textContent = n || ''; el.hidden = !n; });
}
function cleanItem(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !ID_RE.test(raw.id) || typeof raw.headline !== 'string' || typeof raw.url !== 'string' || !safeUrl(raw.url)) return null;
  const it = {};
  FAV_FIELDS.forEach((k) => { if (raw[k] != null) it[k] = raw[k]; });
  it.tags = Array.isArray(it.tags) ? it.tags.map(String).slice(0, 5) : [];
  it.relevanz = Math.min(5, Math.max(1, parseInt(it.relevanz, 10) || 3));
  it.summary = String(it.summary || ''); it.quelle_titel = String(it.quelle_titel || it.headline);
  it.source = String(it.source || ''); it.thema = normThema(String(it.thema || '')); it.date = String(it.date || todayStr());
  it.published = String(it.published || it.date);
  return it;
}
function exportFavs() {
  const blob = new Blob([JSON.stringify({ version: 1, exported: new Date().toISOString(), items: Object.values(favLoad()) }, null, 1)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `merkliste-${todayStr()}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function importFavs(file) {
  try {
    const data = JSON.parse(await file.text());
    const f = favLoad(); let added = 0;
    (Array.isArray(data.items) ? data.items : []).forEach((e) => {
      const item = cleanItem(e && e.item);
      if (item && !f[item.id]) { f[item.id] = { savedAt: Number(e.savedAt) || Date.now(), item }; added++; }
    });
    favSave();
    return added;
  } catch (e) { return -1; }
}

function starBtn(item) {
  // feste Beschriftung, der Zustand steckt in aria-pressed
  const b = h('button', { class: 'star', type: 'button', 'aria-label': 'Merken', title: 'Merken' });
  const paint = () => {
    const on = isFav(item.id);
    b.setAttribute('aria-pressed', String(on));
    b.textContent = on ? '★' : '☆';
  };
  b.addEventListener('click', () => { toggleFav(item); paint(); if (route.last === 'merkliste') route(); });
  paint();
  return b;
}

/* ---------- Teilen: Link kopieren, WhatsApp, Teams, E-Mail (nichts wird gesendet, bevor der Nutzer wählt) ---------- */

function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200);
}

async function copyText(txt) {
  try { await navigator.clipboard.writeText(txt); return true; } catch (e) { /* Fallback unten */ }
  try {
    const ta = h('textarea', { style: 'position:fixed;opacity:0;left:-9999px' }); ta.value = txt; document.body.append(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch (e) { return false; }
}

/* Teilen-Liste: einfache Schaltflaechen (kein role=menu), Escape gibt den Fokus an den Ausloeser zurueck.
   Die Dokument-Listener leben nur, solange die Liste offen ist, und enden spaetestens mit der Ansicht. */
let share = null;
function closeShare(refocus) {
  if (!share) return;
  const { menu, anchor, ac } = share;
  share = null; ac.abort(); menu.remove();
  anchor.setAttribute('aria-expanded', 'false');
  if (refocus && anchor.isConnected) anchor.focus();
}

function shareItem(item, anchor) {
  const again = share && share.anchor === anchor;
  closeShare();
  if (again) return;
  const url = safeUrl(item.url) || '', title = item.headline, text = `${title}\n${url}`;
  const open = (u) => { window.open(u, '_blank', 'noopener'); closeShare(); };
  const row = (label, fn) => h('button', { class: 'share-row', type: 'button', onclick: fn }, label);
  const rows = [
    row('Link kopieren', async () => { closeShare(true); toast((await copyText(url)) ? 'Link kopiert' : 'Kopieren nicht möglich'); }),
    row('WhatsApp', () => open('https://wa.me/?text=' + encodeURIComponent(text))),
    row('Microsoft Teams', () => open('https://teams.microsoft.com/share?href=' + encodeURIComponent(url) + '&msgText=' + encodeURIComponent(title))),
    row('E-Mail', () => { location.href = 'mailto:?subject=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(text); closeShare(); }),
  ];
  if (navigator.share) rows.push(row('Mehr …', async () => { closeShare(true); try { await navigator.share({ title, text: title, url }); } catch (e) { /* abgebrochen */ } }));
  const menu = h('div', { class: 'share-menu', id: 'share-menu', role: 'group', 'aria-label': 'Teilen' }, h('div', { class: 'share-title', 'aria-hidden': 'true' }, 'Teilen'), rows);
  const ac = new AbortController();
  share = { menu, anchor, ac };
  document.body.append(menu);
  anchor.setAttribute('aria-expanded', 'true');
  const r = anchor.getBoundingClientRect(), w = menu.offsetWidth, hgt = menu.offsetHeight;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
  const top = r.bottom + 6 + hgt > window.innerHeight ? Math.max(8, r.top - hgt - 6) : r.bottom + 6;
  menu.style.left = `${left + window.scrollX}px`; menu.style.top = `${top + window.scrollY}px`;
  const opts = { signal: ac.signal };
  document.addEventListener('click', (e) => { if (!menu.contains(e.target) && !anchor.contains(e.target)) closeShare(); }, opts);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeShare(true); } }, opts);
  if (store.viewAbort) store.viewAbort.signal.addEventListener('abort', () => closeShare(), opts);
  menu.querySelector('.share-row').focus();
}

const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6"/></svg>';
function shareBtn(item, label) {
  const b = h('button', { class: 'share-btn', type: 'button', title: 'Teilen', 'aria-label': 'Teilen: ' + item.headline, 'aria-expanded': 'false', 'aria-controls': 'share-menu' });
  b.innerHTML = SHARE_ICON + (label ? `<span aria-hidden="true">${label}</span>` : '');
  b.addEventListener('click', (e) => { e.stopPropagation(); shareItem(item, b); });
  return b;
}

/* ---------- Offline speichern: alle Daten und App-Dateien in den Zwischenspeicher des Service Workers laden ---------- */

const OFFLINE_KEY = 'offlineSaved';
function offlineInfo() { try { return JSON.parse(localStorage.getItem(OFFLINE_KEY)) || null; } catch (e) { return null; } }
// Der Name des Zwischenspeichers steht nur in sw.js; hier wird der aktuelle kinews-Speicher gesucht (der neueste zuletzt)
async function swCache() {
  const names = (await caches.keys()).filter((k) => k.startsWith('kinews-'));
  if (!names.length) throw new Error('kein Service-Worker-Speicher');
  return caches.open(names[names.length - 1]);
}

async function offlineUrls() {
  await loadIndex();
  const months = await monthList();
  const html = await (await fetch('index.html', { cache: 'no-cache' })).text();
  const assets = [...html.matchAll(/(?:href|src)="((?:css|js|icons)\/[^"]+)"/g)].map((m) => m[1]);
  // recent.json fehlt absichtlich: die haelt der Service Worker selbst aktuell
  const urls = ['./', 'index.html', 'manifest.webmanifest', 'data/state.json', 'data/archive/months.json', 'content/glossar.json', 'content/modelle.json', 'impressum.json',
    'icons/icon-192.png?v=4', 'icons/icon.svg?v=4', 'icons/apple-touch-icon.png?v=4', ...assets,
    ...months.map((m) => `data/archive/${m.month}.json`), ...store.dates.map(dayFile)];
  return [...new Set(urls)];
}

/* Laedt alles herunter und legt es im Speicher des Service Workers ab; prueft danach, dass jede Datei dort liegt. */
async function offlineSync(onProgress) {
  if (!navigator.onLine) throw new Error('offline');
  const cache = await swCache();
  const urls = await offlineUrls();
  let done = 0, bytes = 0, failed = 0;
  const queue = urls.slice();
  const worker = async () => {
    while (queue.length) {
      const u = queue.shift();
      try { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(String(r.status)); bytes += (await r.clone().blob()).size; await cache.put(new Request(u), r.clone()); } catch (e) { failed++; }
      done++; if (onProgress) onProgress(done, urls.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  let stored = 0;
  for (const u of urls) { if (await cache.match(new Request(u))) stored++; }
  const info = { at: Date.now(), total: urls.length, stored, failed, mb: Math.round(bytes / 1048576 * 10) / 10, updated: (store.index && store.index.updated) || null };
  try { localStorage.setItem(OFFLINE_KEY, JSON.stringify(info)); } catch (e) { /* ignorieren */ }
  return info;
}

const fmtMb = (mb) => `${String(mb).replace('.', ',')} MB`;
const offlineText = (i) => (i ? `Zuletzt gespeichert am ${new Date(i.at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })} Uhr: ${i.stored} von ${i.total} Dateien (${fmtMb(i.mb)})` : 'Noch nichts für Offline gespeichert.');

/* Mobilfunk oder Datensparmodus: automatisches Offline-Speichern ist dann standardmaessig aus */
function meteredNet() {
  const c = navigator.connection;
  return !!(c && (c.saveData || c.type === 'cellular'));
}

/* Automatisch: sobald die App offen ist und es neue Daten gibt (oder nach Rueckkehr in die App), alles fuer Offline nachladen.
   Mindestens 20 Minuten Abstand, nur mit Netz und im Leerlauf, abschaltbar in den Einstellungen. */
let offlineBusy = false;
async function autoOffline() {
  if (offlineBusy || !getSettings().autoOffline || !navigator.onLine || !('caches' in window) || (navigator.connection && navigator.connection.saveData)) return;
  const i = offlineInfo();
  if (i && Date.now() - i.at < 20 * 60 * 1000) return;
  offlineBusy = true;
  try {
    const idx = await loadIndex();
    if (!i || i.updated !== idx.updated || i.stored < i.total) await offlineSync();
  } catch (e) { /* ignorieren */ } finally { offlineBusy = false; }
}
window.addEventListener('load', () => setTimeout(() => idle(autoOffline, 15000), 4000));
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => idle(autoOffline, 15000), 1500); });

/* ---------- Einstellungen (nur localStorage) ---------- */

const SET_KEY = 'settings';
const SET_DEFAULT = { startBriefing: false, region: '', grouping: 'woche', showTop: true, showDE: true, showKurios: true, expandAll: false, showTags: true, autoOffline: !meteredNet(), hidden: [] };
let setMem = null;

function getSettings() {
  if (!setMem) {
    let raw = {};
    try { raw = JSON.parse(localStorage.getItem(SET_KEY)) || {}; } catch (e) { raw = {}; }
    setMem = { ...SET_DEFAULT, ...raw };
    if (!Array.isArray(setMem.hidden)) setMem.hidden = [];
    setMem.hidden = setMem.hidden.map(normThema);
  }
  return setMem;
}
function saveSettings(patch) {
  setMem = { ...getSettings(), ...patch };
  try { localStorage.setItem(SET_KEY, JSON.stringify(setMem)); } catch (e) { /* Speicher gesperrt */ }
  applySettings();
}
function applySettings() { document.body.classList.toggle('no-tags', !getSettings().showTags); document.body.classList.toggle('hide-seen', !!getSettings().hideSeen); }

/* ---------- Bausteine ---------- */



/* Meldungen zum selben Ereignis (aehnliche Schlagzeilen aus mehreren Quellen) in Boxen nur einmal zeigen */
function dedupeSimilar(list, max) {
  const words = (t) => new Set(t.toLowerCase().replace(/[^a-zäöüß0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 5));
  const out = [];
  for (const it of list) {
    const w = words(it.headline);
    const dup = out.some((o) => { const ow = o.w; const inter = [...w].filter((x) => ow.has(x)).length; return inter >= 2 && inter / Math.min(w.size, ow.size) >= 0.5; });
    if (!dup) out.push({ it, w });
    if (out.length >= max) break;
  }
  return out.map((o) => o.it);
}

/* Einfachauswahl (Chips oder Segmente) als Radiogruppe: Pfeiltasten wechseln die Auswahl, nur die gewaehlte Option ist per Tab erreichbar.
   data-key erlaubt es, nach dem Neuzeichnen den Fokus auf dieselbe Option zu setzen. */
function chipRow(options, current, onPick, label) {
  const themed = options.some(([v]) => v === PRAXIS || v in THEMA_VAR);
  const colorFor = (v) => (v === PRAXIS ? 'var(--t-business)' : THEMA_VAR[v] || 'var(--muted)');
  const hasCur = options.some(([v]) => v === current);
  const btns = options.map(([val, text], k) => h('button', {
    class: themed ? 'chip cat' : 'seg-btn', type: 'button', role: 'radio', style: themed ? `--c:${colorFor(val)}` : null,
    'aria-checked': String(val === current), tabindex: val === current || (!hasCur && k === 0) ? '0' : '-1', 'data-key': `${label}:${val}`,
    onclick: () => { if (val !== current) onPick(val); },
  }, text));
  const onKey = (e) => {
    const k = btns.indexOf(document.activeElement);
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: -k, End: btns.length - 1 - k }[e.key];
    if (k < 0 || step === undefined) return;
    e.preventDefault();
    const n = (k + step + btns.length) % btns.length;
    btns[n].focus();
    if (options[n][0] !== current) onPick(options[n][0]);
  };
  if (themed) return h('div', { class: 'chips cats', role: 'radiogroup', 'aria-label': label, onkeydown: onKey }, btns);
  // wenige Optionen: ruhiger segmentierter Schalter
  return h('div', { class: 'seg-wrap' },
    h('span', { class: 'seg-label', 'aria-hidden': 'true' }, label),
    h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label, onkeydown: onKey }, btns));
}

/* Gelesen-Schalter: feste Beschriftung, der Zustand steckt in aria-pressed */
function seenToggle(item, cls, onChange) {
  const b = h('button', { class: cls, type: 'button', 'aria-pressed': 'false', title: 'Als gelesen markieren und einklappen' }, h('span', { 'aria-hidden': 'true' }, '✓ '), 'Gelesen');
  const paint = () => {
    const on = isSeen(item.id);
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Gelesen: antippen zum Wieder-Ausklappen' : 'Als gelesen markieren und einklappen';
    if (onChange) onChange(on);
  };
  b.addEventListener('click', () => { toggleSeen(item.id); paint(); });
  b.paint = paint;
  return b;
}
function seenPill(item) {
  const b = seenToggle(item, 'seen-btn mini', (on) => { const box = b.closest('li, .b-one'); if (box) box.classList.toggle('seen', on); });
  Promise.resolve().then(b.paint);
  return b;
}

const origLink = (item, cls = 'b-src') => extLink(item.url, { class: cls }, 'Zum Original ↗');

function withMore(meta, item, opts = {}) {
  // opts.skipFirst: der erste Satz der Kurzfassung steht oben schon, im Aufklapptext nicht wiederholen
  const parts = splitSentences(item.summary);
  const rest = opts.skipFirst && parts.length > 1 ? parts.slice(1).join(' ') : (opts.skipFirst ? '' : item.summary);
  const hasAlso = !!(item.also && item.also.length);
  if (!rest && !hasAlso && !item.kontext) return [h('div', { class: 'row-meta' }, ...meta, origLink(item), shareBtn(item), seenPill(item))];
  const open0 = getSettings().expandAll;
  const [kBtn, kP] = kontextBlock(item);
  const panel = h('div', { class: 'more-panel', hidden: !open0 },
    rest ? h('p', null, rest) : null,
    kBtn, kP,
    alsoLine(item),
    origLink(item));
  const btn = h('button', { class: 'more-link', type: 'button', 'aria-expanded': String(!!open0) }, open0 ? 'Weniger' : 'Mehr lesen');
  btn.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = open ? 'Weniger' : 'Mehr lesen';
  });
  return [h('div', { class: 'row-meta' }, ...meta, btn, shareBtn(item), seenPill(item)), panel];
}

/* Tagesauswahl: Antippen der Datums-Karte klappt die Liste der letzten 4 Wochen auf (einfache Liste von Schaltflaechen) */
const weekdayName = (d) => new Intl.DateTimeFormat('de-DE', { weekday: 'long', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z'));
const fmtWeekdayDate = (s) => new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(s + 'T12:00:00Z'));

let daySelN = 0;
function daySelect(date, text, pick) {
  const wrap = h('div', { class: 'daysel' });
  const popId = 'daypop-' + (++daySelN);
  const pop = h('div', { class: 'daypop', id: popId, role: 'group', 'aria-label': 'Tag wählen', hidden: true });
  const btn = h('button', { class: 'daybtn', type: 'button', 'aria-expanded': 'false', 'aria-controls': popId, 'data-key': 'daysel' }, text, h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾'));
  let ac = null; // Dokument-Listener nur, solange die Liste offen ist; endet auch mit der Ansicht
  function close(refocus) {
    pop.hidden = true; btn.setAttribute('aria-expanded', 'false');
    if (ac) { ac.abort(); ac = null; }
    if (refocus) btn.focus();
  }
  function build() {
    pop.replaceChildren();
    const counts = store.dayMeta || {};
    const newest = store.dates[0], t = todayStr();
    let lastWeek = '';
    store.dates.filter((d) => d >= dayShift(newest, -27)).forEach((d) => {
      const w = isoWeek(d);
      if (w.key !== lastWeek) { lastWeek = w.key; pop.append(h('div', { class: 'daypop-week' }, `KW ${w.week} · ${fmtShort(w.start)} bis ${fmtShort(w.end)}`)); }
      const tag = d === t ? 'Heute' : d === dayShift(t, -1) ? 'Gestern' : '';
      const n = counts[d] || 0;
      pop.append(h('button', { class: 'daypop-item', type: 'button', 'aria-current': d === date ? 'date' : null, onclick: () => { close(); pick(d); } },
        h('span', { class: 'dp-day' }, fmtWeekdayDate(d)), tag ? h('span', { class: 'dp-tag' }, tag) : null,
        h('span', { class: 'dp-n' }, h('span', { 'aria-hidden': 'true' }, n), srOnly(`, ${n} Meldungen`))));
    });
    pop.append(h('a', { class: 'daypop-more', href: '#/archiv?g=tag' }, 'Ältere Tage im Archiv ›'));
  }
  btn.addEventListener('click', () => {
    if (!pop.hidden) return close();
    build(); pop.hidden = false; btn.setAttribute('aria-expanded', 'true');
    ac = new AbortController();
    const opts = { signal: ac.signal };
    document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) close(); }, { ...opts, capture: true });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(true); } }, opts);
    if (store.viewAbort) store.viewAbort.signal.addEventListener('abort', () => close(), opts);
    // am Rand des Inhaltsbereichs ausrichten, damit nichts abgeschnitten wird
    pop.style.left = '0'; pop.style.right = 'auto';
    const lim = $app.getBoundingClientRect(), r = pop.getBoundingClientRect();
    if (r.right > lim.right - 4) { pop.style.left = 'auto'; pop.style.right = '0'; }
    const sel = pop.querySelector('[aria-current]') || pop.querySelector('.daypop-item');
    if (sel) { pop.scrollTop = Math.max(0, sel.offsetTop - 60); sel.focus({ preventScroll: true }); }
  });
  wrap.append(btn, pop);
  return wrap;
}

// Quellen mit Anzahl, einmal je Datenstand gezaehlt
function sourceCounts() {
  if (store.srcGen !== store.gen) {
    const counts = new Map();
    store.index.items.forEach((i) => counts.set(i.source, (counts.get(i.source) || 0) + 1));
    store.srcCounts = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'de'));
    store.srcGen = store.gen;
  }
  return store.srcCounts;
}
const sourceOptions = () => [['', 'Alle Quellen'], ...sourceCounts().map(([n, c]) => [n, `${n} (${c})`])];

const regionCounts = (list) => ({ '': list.length, intl: list.filter((i) => i.region === 'intl').length, de: list.filter((i) => i.region === 'de').length });
const regionOptions = (list) => { const c = regionCounts(list); return REGIONEN.map(([v, t]) => [v, h('span', null, t, h('span', { class: 'seg-n' }, c[v]))]); };

function selectField(label, options, current, onPick) {
  return h('label', { class: 'field sel' }, h('span', { class: 'f-label' }, label),
    h('select', { onchange: (e) => onPick(e.target.value), 'data-key': 'sel:' + label }, options.map(([v, t]) => h('option', { value: v, selected: v === current }, t))));
}

function sourceSelect(current, onPick) {
  return h('label', { class: 'src-pick' }, h('span', null, 'Quelle'),
    h('select', { onchange: (e) => onPick(e.target.value), 'data-key': 'sel:Quelle' },
      sourceOptions().map(([v, t]) => h('option', { value: v, selected: v === current }, t))));
}

function alsoLine(item) {
  if (!item.also || !item.also.length) return null;
  const dups = (store.allItems || []).filter((d) => d.dup_of === item.id);
  const byUrl = new Map(dups.map((d) => [d.url, d]));
  const sorted = item.also.slice().sort((a, b) => (a.paywall ? 1 : 0) - (b.paywall ? 1 : 0));
  const label = item.paywall && sorted.some((a) => !a.paywall) ? 'Frei lesbar bei' : 'Auch berichtet bei';
  // Jede zusammengefasste Meldung bleibt als eigene schmale Zeile sichtbar: Quelle, Schlagzeile, Link
  const rows = sorted.map((a) => {
    const d = byUrl.get(a.url);
    return extLink(a.url, { class: 'also-row' },
      h('b', null, ...paySrc(a)), d ? h('span', null, d.headline) : null, h('i', { 'aria-hidden': 'true' }, '↗'));
  });
  return h('div', { class: 'also' }, h('div', { class: 'also-label' }, label), ...rows);
}

/* Zweite Stufe: Hintergrundtext (kontext) aus frei zugaenglichen Quellen, per Klick auf "Mehr Kontext" */
function kontextBlock(item) {
  if (!item.kontext) return [null, null];
  const p = h('p', { class: 'kontext', hidden: true }, h('b', null, 'Hintergrund: '), item.kontext);
  const b = h('button', { class: 'more-link kontext-btn', type: 'button', 'aria-expanded': 'false' }, 'Mehr Kontext');
  b.addEventListener('click', () => { const open = p.hidden; p.hidden = !open; b.setAttribute('aria-expanded', String(open)); b.textContent = open ? 'Weniger Kontext' : 'Mehr Kontext'; });
  return [b, p];
}

const relDots = (n) => h('span', { class: 'rel', role: 'img', title: `Relevanz ${n} von 5`, 'aria-label': `Relevanz ${n} von 5` }, '●'.repeat(n));

function card(item, query) {
  const color = THEMA_VAR[item.thema] || 'var(--accent)';
  const mark = (txt) => (query ? highlight(txt, query) : txt);
  const more = h('button', { class: 'more-btn', type: 'button', hidden: true, 'aria-expanded': 'false' }, 'Mehr lesen');
  const [kB, kT] = kontextBlock(item);
  const el = h('article', { class: 'card', style: `--c:${color}` });
  const seenBtn = seenToggle(item, 'seen-btn', (on) => { el.classList.toggle('seen', on); });
  el.append(...[
    h('div', { class: 'card-top' },
      h('span', { class: 'tag-thema' }, item.thema),
      isNew(item) ? h('span', { class: 'badge new' }, 'Neu') : null,
      item.praxis ? h('span', { class: 'badge praxis' }, 'Praxistipp') : null,
      item.kurios ? h('span', { class: 'badge kur-badge' }, 'Kurios') : null,
      item.region === 'de' ? h('span', { class: 'badge' }, 'DE') : null,
      seenBtn,
      starBtn(item)),
    h('h3', null, extLink(item.url, null, mark(item.headline))),
    item.kurios ? h('p', { class: 'k-hook card-hook' }, item.kurios) : null,
    h('p', { class: 'summary' }, mark(item.summary)),
    h('div', { class: 'card-actions' }, more, kB),
    kT,
    h('div', { class: 'card-foot' },
      h('span', { class: 'src-name' }, ...paySrc(item, true)),
      h('span', null, fmtShort(item.date)),
      relDots(item.relevanz),
      shareBtn(item, 'Teilen'),
      extLink(item.url, { class: 'orig', title: item.quelle_titel }, 'Zum Original ↗')),
    alsoLine(item),
    item.tags && item.tags.length ? h('div', { class: 'tags' }, item.tags.map((t) => h('span', { class: t === 'AITI' ? 'tag-aiti' : null }, '#' + t))) : null,
  ].filter(Boolean));
  const setOpen = (on) => { el.classList.toggle('open', on); more.textContent = on ? 'Weniger' : 'Mehr lesen'; more.setAttribute('aria-expanded', String(on)); };
  if (getSettings().expandAll) setOpen(true);
  more.addEventListener('click', () => setOpen(!el.classList.contains('open')));
  seenBtn.addEventListener('click', () => fitCards(el.parentNode));
  seenBtn.paint();
  return el;
}

/* Auf dem Handy sind Kurztexte gekuerzt: "Mehr lesen" nur zeigen, wenn wirklich etwas abgeschnitten ist.
   Erst alle Masse lesen, dann alles schreiben, damit der Browser nur einmal neu berechnet. */
function fitCards(root) {
  const cards = [...(root || document).querySelectorAll('.card:not(.open)')];
  const clipped = cards.map((c) => { const p = c.querySelector('.summary'); return p.scrollHeight > p.clientHeight + 1; });
  cards.forEach((c, k) => {
    c.querySelector('.more-btn').hidden = !clipped[k];
    const act = c.querySelector('.card-actions'); if (act) act.hidden = !clipped[k] && !act.querySelector('.kontext-btn');
    c.classList.toggle('fits', !clipped[k]);
  });
}
let fitFrame = 0;
window.addEventListener('resize', () => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(() => fitCards()); });

function highlight(text, query) {
  const words = query.split(/\s+/).filter((w) => w.length > 1).map(escRe);
  if (!words.length) return text;
  const re = new RegExp('(' + words.join('|') + ')', 'ig');
  const frag = document.createDocumentFragment();
  text.split(re).forEach((part, i) => frag.append(i % 2 ? h('mark', { class: 'hl' }, part) : part));
  return frag;
}

function stateBox(msg) { return h('p', { class: 'state' }, msg); }

/* ---------- Ansicht: Tag ---------- */

async function viewDay(dateArg, q) {
  const tok = route.seq;
  await loadIndex();
  if (isStale(tok)) return;
  if (!store.dates.length) return render(stateBox('Noch keine Nachrichten vorhanden.'));
  const date = dateArg && store.dates.includes(dateArg) ? dateArg : store.dates[0];
  // aelterer Tag: nur die Monate fuer diesen Tag und die Woche davor nachladen
  const [day] = await Promise.all([loadDay(date), loadRange(dayShift(date, -6), date)]);
  if (isStale(tok)) return;
  const index = store.index;
  const st = getSettings();
  const region = q.region !== undefined ? q.region : (store.regionSel !== undefined ? store.regionSel : st.region);
  const dayAll = day ? day.items.filter((i) => !i.dup_of) : index.items.filter((i) => i.date === date);
  const items = dayAll.filter((i) => !region || i.region === region);
  const newN = dayAll.filter(isNew).length;
  const wk = isoWeek(date);
  const pos = store.dates.indexOf(date);
  const stand = standText(index.updated);

  const nav = h('div', { class: 'daynav' },
    h('button', { class: 'btn', type: 'button', 'aria-label': 'Älterer Tag', disabled: pos >= store.dates.length - 1, onclick: () => go('/tag/' + store.dates[pos + 1], { region }) }, '‹'),
    daySelect(date, [h('span', { class: 'lbl-long' }, dayLabel(date)), h('span', { class: 'lbl-short' }, dayLabelShort(date))], (d) => go(d === store.dates[0] ? '/' : '/tag/' + d, { region })),
    h('button', { class: 'btn', type: 'button', 'aria-label': 'Neuerer Tag', disabled: pos <= 0, onclick: () => go(pos === 1 ? '/' : '/tag/' + store.dates[pos - 1], { region }) }, '›'));

  const top = ((day && day.overview) || []).map((o) => ({ o, item: store.resolve(o.id) })).filter((x) => x.item && (!region || x.item.region === region))
    .filter((x, k, arr) => arr.findIndex((y) => y.item.id === x.item.id) === k);

  const kAll = index.items.filter((i) => i.kurios && (!region || i.region === region)).sort((a, b) => b.relevanz - a.relevanz || b.published.localeCompare(a.published));
  const kDay = kAll.filter((i) => i.date === date);
  const kWeek = kAll.filter((i) => i.date <= date && i.date >= dayShift(date, -6));
  const kScope = kDay.length >= 2 ? 'an diesem Tag' : 'in den letzten 7 Tagen';
  const kList = dedupeSimilar(kDay.length >= 2 ? kDay : kWeek, 4);

  const deAll = index.items.filter((i) => i.region === 'de').sort((a, b) => b.relevanz - a.relevanz || b.published.localeCompare(a.published));
  const deDay = deAll.filter((i) => i.date === date);
  const deWeek = deAll.filter((i) => i.date <= date && i.date >= dayShift(date, -6));
  const deScope = deDay.length >= 3 ? 'an diesem Tag' : 'in den letzten 7 Tagen';
  const deList = dedupeSimilar(deDay.length >= 3 ? deDay : deWeek, 6);

  const secItems = store.onlyNew && newN ? items.filter(isNew) : items;
  const aitiN = aitiItems().length;
  const sections = THEMEN.map(([name]) => [name, secItems.filter((i) => i.thema === name).sort((a, b) => b.relevanz - a.relevanz)]).filter(([n, l]) => l.length && !st.hidden.includes(n));

  render(
    h('div', { class: 'day-head' },
      h('div', { class: 'day-title' },
        h('h1', null, 'KI News'),
        h('p', { class: 'sub' }, h('span', { class: 'stand' + (stand.old ? ' old' : '') }, stand.text), ` \u00B7 ${items.length} Meldungen`,
          newN ? [' \u00B7 ', h('button', { class: 'newonly', type: 'button', 'data-key': 'newonly', 'aria-pressed': String(!!(store.onlyNew && newN)), title: 'Nur neue Meldungen zeigen', onclick: () => { store.onlyNew = !store.onlyNew; route(); } }, store.onlyNew ? `Nur Neues (${newN}) \u2715` : `${newN} neu`)] : null)),
      nav),
    h('div', { class: 'day-tools' },
      chipRow(regionOptions(dayAll), region, (v) => { store.regionSel = v; go(dateArg ? '/tag/' + date : '/', { region: v }, true); route(); }, 'Bereich'),
      h('div', { class: 'brief-pair' },
        h('a', { class: 'brief-btn', href: '#/briefing' + (pos === 0 ? '' : '?d=' + date) },
          h('span', null, h('strong', null, 'Kurzbriefing'), h('small', null, 'Der Tag in Kürze'))),
        h('a', { class: 'brief-btn week', href: '#/woche' + (pos === 0 ? '' : '?w=' + wk.key) },
          h('span', null, h('strong', null, 'Wochenbriefing'), h('small', null, 'Die Woche in Kürze'))))),
    aitiN ? h('a', { class: 'brief-btn aiti', href: '#/aiti' },
      h('span', null, h('strong', null, 'Für AITI'), h('small', null, 'Weiterbildung, KI-Kompetenz, Bildungsmarkt')),
      h('span', { class: 'aiti-n' }, h('span', { 'aria-hidden': 'true' }, aitiN), srOnly(`, ${aitiN} Meldungen`))) : null,
    st.showTop && top.length ? h('section', { class: 'top-stories', 'aria-labelledby': 'ts' },
      h('h2', { id: 'ts' }, 'Top-Stories'),
      h('ol', null, top.map(({ o, item }) => h('li', { style: `--c:${THEMA_VAR[item.thema] || 'var(--accent)'}` }, h('div', null,
        h('span', { class: 'ts-label' }, THEMA_SHORT[item.thema] || item.thema),
        isNew(item) ? h('span', { class: 'ts-label new' }, 'Neu') : null,
        item.praxis ? h('span', { class: 'ts-label praxis' }, 'Praxistipp') : null,
        h('p', null, o.text),
        withMore([extLink(item.url, { class: 'src' }, ...paySrc(item), ' \u2197')], item, { skipFirst: true })))))) : null,
    st.showDE && !region && deList.length ? h('section', { class: 'kurios de-box', 'aria-labelledby': 'deb' },
      h('div', { class: 'kurios-head' }, h('h2', { id: 'deb' }, 'Aus Deutschland'), h('span', { class: 'k-scope' }, deScope)),
      h('ul', null, deList.map((i) => h('li', { style: `--c:${THEMA_VAR[i.thema] || 'var(--accent)'}` },
        h('span', null, h('span', { class: 'ts-label' }, THEMA_SHORT[i.thema] || i.thema), i.praxis ? h('span', { class: 'ts-label praxis' }, 'Praxistipp') : null),
        extLink(i.url, { class: 'k-title' }, i.headline),
        withMore([h('span', { class: 'k-meta' }, ...paySrc(i, true), ` \u00B7 ${fmtShort(i.date)}`)], i))))) : null,
    st.showKurios && kList.length ? h('section', { class: 'kurios', 'aria-labelledby': 'kur' },
      h('div', { class: 'kurios-head' }, h('h2', { id: 'kur' }, 'Kurios & krass'), h('span', { class: 'k-scope' }, kScope), h('a', { class: 'k-all', href: '#/archiv?thema=' + KURIOS }, 'Alle ansehen \u203A')),
      h('ul', null, kList.map((i) => h('li', null,
        h('span', { class: 'k-hook' }, i.kurios),
        extLink(i.url, { class: 'k-title' }, i.headline),
        withMore([h('span', { class: 'k-meta' }, ...paySrc(i, true), ` \u00B7 ${fmtShort(i.date)}`)], i))))) : null,
    sections.length > 1 ? h('nav', { class: 'jump', 'aria-label': 'Zu Thema springen' }, sections.map(([name, list]) => h('button', {
      class: 'chip jump-chip', type: 'button', style: `--c:${THEMA_VAR[name]}`,
      onclick: () => scrollToEl(document.getElementById('sec-' + name.replace(/\W+/g, '-'))),
    }, `${THEMA_SHORT[name] || name} ${list.length}`))) : null,
    ...(sections.length ? sections.map(([name, list]) => h('section', { class: 'section', id: 'sec-' + name.replace(/\W+/g, '-'), style: `--c:${THEMA_VAR[name]}` },
      h('div', { class: 'section-head' }, h('span', { class: 'dot' }), h('h2', null, name), h('span', { class: 'count' }, list.length)),
      list.map((i) => card(i)))) : [h('p', { class: 'empty' }, 'Keine Meldungen für diese Auswahl.')]),
    null);
}

/* ---------- Ansicht: Archiv ---------- */

function isoWeek(s) {
  const d = new Date(s + 'T12:00:00Z');
  const mon = new Date(d); mon.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  const thu = new Date(mon); thu.setUTCDate(mon.getUTCDate() + 3);
  const y = thu.getUTCFullYear();
  const jan4 = new Date(Date.UTC(y, 0, 4, 12));
  const w1 = new Date(jan4); w1.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
  const week = Math.round((mon - w1) / 604800000) + 1;
  const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
  return { key: `${y}-W${String(week).padStart(2, '0')}`, week, start: mon.toISOString().slice(0, 10), end: sun.toISOString().slice(0, 10) };
}
const fmtMonth = (s) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(s + 'T12:00:00Z'));
const GROUPINGS = [['tag', 'Tage'], ['woche', 'Wochen'], ['monat', 'Monate'], ['kategorie', 'Kategorien']];
const SORTS = [['neu', 'Neueste'], ['rel', 'Wichtigste']];
const PRAXIS = '__praxis';
const KURIOS = '__kurios';

function groupKey(mode, item) {
  if (mode === 'kategorie') return { key: item.thema, label: item.thema, order: THEMEN.findIndex(([n]) => n === item.thema) };
  if (mode === 'tag') return { key: item.date, label: dayLabel(item.date) };
  if (mode === 'monat') return { key: item.date.slice(0, 7), label: fmtMonth(item.date) };
  const w = isoWeek(item.date);
  return { key: w.key, label: `KW ${w.week} · ${fmtShort(w.start)} bis ${fmtShort(w.end)}${w.end.slice(0, 4)}` };
}

/* Archiv: die letzten Tage sind immer da, aeltere Monate kommen bei Bedarf dazu (neueste zuerst).
   Mit Themen-, Quellen- oder Datumsfilter werden die dafuer noetigen Monate geladen. */
async function viewArchive(q) {
  const tok = route.seq;
  await loadIndex();
  const months = await monthList();
  if (isStale(tok)) return;
  const g = GROUPINGS.some(([k]) => k === q.g) ? q.g : getSettings().grouping;
  const sort = q.s === 'rel' ? 'rel' : 'neu';
  const f = { thema: q.thema || '', region: q.region || '', von: q.von || '', bis: q.bis || '', quelle: q.quelle || '', g, s: sort };
  const inRange = (m) => (!f.von || m >= f.von.slice(0, 7)) && (!f.bis || m <= f.bis.slice(0, 7));
  const wanted = months.filter((m) => inRange(m.month)).map((m) => m.month);
  store.archMonths = Math.max(1, store.archMonths || 1);
  const need = f.thema || f.quelle || f.von || f.bis ? wanted : wanted.slice(0, store.archMonths);
  if (need.some((m) => !store.shards.has(m))) {
    render(h('h1', null, 'Archiv'), stateBox('Archiv wird geladen …'));
    await loadMonths(need);
    if (isStale(tok)) return;
  }
  const index = store.index;
  const missing = wanted.filter((m) => !store.shards.has(m)); // noch nicht geladene Monate, neueste zuerst
  const matchOther = (i) => (!f.thema || (f.thema === PRAXIS ? i.praxis : f.thema === KURIOS ? i.kurios : i.thema === f.thema)) &&
    (!f.quelle || i.source === f.quelle) && (!f.von || i.date >= f.von) && (!f.bis || i.date <= f.bis);
  const rc = regionCounts(index.items.filter(matchOther));
  const filtered = index.items.filter((i) => matchOther(i) && (!f.region || i.region === f.region))
    .sort((a, b) => b.published.localeCompare(a.published));
  const set = (patch) => { go('/archiv', { ...f, ...patch }, true); route(); };
  const loadOlder = async (n) => {
    store.archMonths = Math.min(months.length, store.archMonths + n);
    await loadMonths(months.slice(0, store.archMonths).map((m) => m.month));
    if (!isStale(tok)) route();
  };

  const minD = store.dates[store.dates.length - 1], maxD = store.dates[0];
  const groups = new Map();
  filtered.forEach((i) => {
    const k = groupKey(g, i);
    if (!groups.has(k.key)) groups.set(k.key, { key: k.key, label: k.label, order: k.order, items: [] });
    groups.get(k.key).items.push(i);
  });
  let ordered = [...groups.values()];
  if (g === 'kategorie') ordered.sort((a, b) => a.order - b.order);
  if (sort === 'rel') ordered.forEach((grp) => grp.items.sort((a, b) => b.relevanz - a.relevanz || b.published.localeCompare(a.published)));

  // Gruppen sind einklappbar; Karten entstehen erst beim Aufklappen und dann in Seiten zu je PAGE Stueck
  const view = JSON.stringify(f);
  if (!store.archOpen || store.archOpen.view !== view) store.archOpen = Object.assign(new Set(ordered[0] ? [ordered[0].key] : []), { view });
  const list = h('div', { class: 'groups' });
  ordered.forEach((grp) => {
    const body = h('div', { class: 'group-body' });
    const perDay = new Map();
    grp.items.forEach((i) => perDay.set(i.date, (perDay.get(i.date) || 0) + 1));
    const dividers = g !== 'tag' && sort === 'neu';
    let shown = 0, lastDate = null;
    const moreBtn = h('button', { class: 'btn more-cards', type: 'button' });
    const page = (focusNew) => {
      const slice = grp.items.slice(shown, shown + PAGE);
      const nodes = [];
      slice.forEach((i) => {
        if (dividers && i.date !== lastDate) { lastDate = i.date; nodes.push(dayDivider(i.date, perDay.get(i.date))); }
        nodes.push(card(i));
      });
      moreBtn.before(...nodes);
      shown += slice.length;
      const rest = grp.items.length - shown;
      moreBtn.hidden = rest <= 0;
      moreBtn.textContent = `Mehr anzeigen (${rest} weitere)`;
      fitCards(body);
      if (focusNew) { const a = nodes.find((x) => x.classList.contains('card')); const l = a && a.querySelector('h3 a'); if (l) l.focus(); }
    };
    moreBtn.addEventListener('click', () => page(true));
    const fill = () => { if (!shown) { body.append(moreBtn); page(false); } };
    const open = store.archOpen.has(grp.key);
    const det = h('details', { class: 'group', open }, h('summary', null, h('span', { class: 'g-title' }, grp.label), h('span', { class: 'count' }, grp.items.length)), body);
    if (open) fill();
    det.addEventListener('toggle', () => {
      if (det.open) { store.archOpen.add(grp.key); fill(); } else store.archOpen.delete(grp.key);
    });
    list.append(det);
  });
  // Monatsansicht: noch nicht geladene Monate stehen als zugeklappte Gruppen da und laden beim Aufklappen
  if (g === 'monat' && !f.thema && !f.quelle) {
    missing.forEach((m) => {
      const meta = months.find((x) => x.month === m);
      const det = h('details', { class: 'group pending' }, h('summary', null, h('span', { class: 'g-title' }, fmtMonth(m + '-15')), h('span', { class: 'count' }, meta ? meta.count : '')),
        h('div', { class: 'group-body' }, stateBox('Wird geladen …')));
      det.addEventListener('toggle', () => { if (det.open) { store.archOpen.add(m); loadOlder(months.findIndex((x) => x.month === m) + 1 - store.archMonths); } });
      list.append(det);
    });
  }
  const toggleAll = (open) => list.querySelectorAll('details:not(.pending)').forEach((d) => { d.open = open; });
  const unit = (groups.size === 1 ? { tag: 'Tag', woche: 'Woche', monat: 'Monat', kategorie: 'Kategorie' } : { tag: 'Tagen', woche: 'Wochen', monat: 'Monaten', kategorie: 'Kategorien' })[g];
  const praxisN = index.items.filter((i) => i.praxis).length;
  const kuriosN = index.items.filter((i) => i.kurios).length;
  const activeN = [f.thema, f.region, f.quelle, f.von, f.bis].filter(Boolean).length + (g !== getSettings().grouping ? 1 : 0) + (sort !== 'neu' ? 1 : 0);
  const next = missing.length ? months.find((m) => m.month === missing[0]) : null;
  const oldestLoaded = [...store.shards.keys()].sort()[0];

  render(
    h('h1', null, 'Archiv'),
    h('p', { class: 'sub' }, `${filtered.length} ${filtered.length === 1 ? 'Meldung' : 'Meldungen'} in ${groups.size === 1 ? (g === 'tag' || g === 'monat' ? 'einem' : 'einer') : groups.size} ${unit}`,
      missing.length ? ` · geladen ab ${oldestLoaded ? fmtMonth(oldestLoaded + '-15') : 'den letzten Tagen'}, insgesamt ${store.total || '?'}` : ''),
    h('details', { class: 'filterbox', open: store.filterOpen ?? matchMedia('(min-width: 720px)').matches, ontoggle: (e) => { store.filterOpen = e.target.open; } },
      h('summary', null, 'Filter & Sortierung', activeN ? h('span', { class: 'count-badge' }, h('span', { 'aria-hidden': 'true' }, activeN), srOnly(` (${activeN} aktiv)`)) : null),
      h('div', { class: 'filter-grid' },
        selectField('Kategorie', [['', 'Alle Themen'], [PRAXIS, `Praxistipps & Tools (${praxisN})`], [KURIOS, `Kurios & krass (${kuriosN})`], ...THEMEN.map(([n]) => [n, n])], f.thema, (v) => set({ thema: v })),
        selectField('Quelle', sourceOptions(), f.quelle, (v) => set({ quelle: v })),
        selectField('Bereich', REGIONEN.map(([v, t]) => [v, `${t} (${rc[v]})`]), f.region, (v) => set({ region: v })),
        selectField('Gruppierung', GROUPINGS, g, (v) => set({ g: v })),
        selectField('Sortierung', SORTS, sort, (v) => set({ s: v })),
        h('label', { class: 'field sel' }, h('span', { class: 'f-label' }, 'Von'), h('input', { type: 'date', value: f.von, min: minD, max: maxD, 'data-key': 'von', onchange: (e) => set({ von: e.target.value }) })),
        h('label', { class: 'field sel' }, h('span', { class: 'f-label' }, 'Bis'), h('input', { type: 'date', value: f.bis, min: minD, max: maxD, 'data-key': 'bis', onchange: (e) => set({ bis: e.target.value }) })),
        (f.thema || f.region || f.von || f.bis || f.quelle) ? h('button', { class: 'btn reset-btn', type: 'button', onclick: () => { go('/archiv', { g, s: sort }, true); route(); } }, 'Zurücksetzen') : null)),
    groups.size > 1 ? h('div', { class: 'row actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => toggleAll(true) }, 'Alle öffnen'),
      h('button', { class: 'btn', type: 'button', onclick: () => toggleAll(false) }, 'Alle schließen')) : null,
    filtered.length || missing.length ? list : h('p', { class: 'empty' }, 'Keine Meldungen für diese Filter.'),
    next && g !== 'monat' ? h('div', { class: 'row actions load-older' },
      h('button', { class: 'btn', type: 'button', 'data-key': 'older', onclick: () => loadOlder(1) }, `Ältere Monate laden (${fmtMonth(next.month + '-15')}, ${next.count} Meldungen)`),
      missing.length > 1 ? h('button', { class: 'btn', type: 'button', onclick: () => loadOlder(months.length) }, 'Ganzes Archiv laden') : null) : null);
}

/* ---------- Ansicht: Suche ---------- */

// Suchindex erst bei Bedarf bauen (erste Eingabe oder Leerlauf); er gilt fuer genau einen Datenstand
function getFuse() {
  if (!store.fuse && store.index) {
    store.fuse = new Fuse(store.index.items, {
      keys: [{ name: 'headline', weight: 3 }, { name: 'tags', weight: 2 }, { name: 'summary', weight: 1.2 }, { name: 'source', weight: 1 }, { name: 'quelle_titel', weight: 1 }],
      threshold: 0.32, ignoreLocation: true, minMatchCharLength: 2, ignoreDiacritics: true,
    });
  }
  return store.fuse;
}

async function viewSearch(q) {
  const tok = route.seq;
  await loadIndex();
  if (isStale(tok)) return;
  const query = (q.q || '').trim();
  const region = q.region || '';
  const quelle = q.quelle || '';
  const sort = q.sort === 'relevanz' ? 'relevanz' : 'neu';   // Standard: neueste zuerst, nach Tagen getrennt
  const results = h('div');
  const status = h('p', { class: 'sub', role: 'status' });

  const showResults = (text) => {
    results.replaceChildren();
    const index = store.index;
    const base = text.length >= 2 ? getFuse().search(text).map((r) => r.item) : (quelle ? index.items.slice() : []);
    let hits = base.filter((i) => (!region || i.region === region) && (!quelle || i.source === quelle));
    // Gibt es woertliche Treffer, nur diese zeigen (die unscharfe Suche bleibt fuer Tippfehler)
    if (text.length >= 2) {
      const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const needle = norm(text);
      const exact = hits.filter((i) => [i.headline, i.summary, i.source, i.quelle_titel, ...(i.tags || [])].some((v) => norm(v).includes(needle)));
      if (exact.length) hits = exact;
    }
    hits = hits.slice(0, 80);
    const scope = store.full ? `${index.items.length} Meldungen` : `${index.items.length} Meldungen der letzten Tage (Archiv wird geladen …)`;
    status.textContent = text.length < 2 && !quelle ? `Suche in ${scope} (Titel, Text, Tags, Quelle).` : `${hits.length} Treffer${store.full ? '' : ' in den letzten Tagen, Archiv wird geladen …'}`;
    if ((text.length >= 2 || quelle) && !hits.length && store.full) results.append(h('p', { class: 'empty' }, 'Keine Treffer.'));
    if (sort === 'neu') {
      hits.sort((x, y) => y.date.localeCompare(x.date) || (y.published || '').localeCompare(x.published || ''));
      results.append(...withDayDividers(hits, (i) => card(i, text)));
    } else {
      hits.forEach((i) => { const c = card(i, text); c.querySelector('.card-top')?.prepend(h('span', { class: 'badge date-badge' }, dayLabelShort(i.date))); results.append(c); });
    }
    fitCards(results);
  };

  const input = h('input', { type: 'search', value: query, placeholder: 'Suchen, z. B. AI Act, OpenAI, Weiterbildung', 'aria-label': 'Suchbegriff', autocomplete: 'off', enterkeyhint: 'search', 'data-key': 'q' });
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { go('/suche', { q: input.value.trim(), region, quelle, sort: sort === 'neu' ? '' : sort }, true); showResults(input.value.trim()); }, 160);
  });

  render(
    h('h1', null, 'Suche'),
    h('div', { class: 'filters' }, h('form', { class: 'searchbar', role: 'search', onsubmit: (e) => { e.preventDefault(); clearTimeout(timer); input.blur(); go('/suche', { q: input.value.trim(), region, quelle, sort: sort === 'neu' ? '' : sort }, true); showResults(input.value.trim()); } }, input, h('button', { class: 'btn primary', type: 'submit', 'aria-label': 'Suchen' }, '\u{1F50D}︎')), chipRow(REGIONEN, region, (v) => { go('/suche', { q: input.value.trim(), region: v, quelle, sort: sort === 'neu' ? '' : sort }, true); route(); }, 'Bereich'),
      chipRow([['', 'Neueste zuerst'], ['relevanz', 'Beste Treffer']], sort === 'neu' ? '' : sort, (v) => { go('/suche', { q: input.value.trim(), region, quelle, sort: v }, true); route(); }, 'Sortierung'),
      h('div', { class: 'row' }, sourceSelect(quelle, (v) => { go('/suche', { q: input.value.trim(), region, quelle: v, sort: sort === 'neu' ? '' : sort }, true); route(); }))),
    h('p', { class: 'sub gl-hint' }, 'Begriff unklar? ', h('a', { href: '#/glossar' }, 'Im Glossar nachschlagen')),
    status, results);
  showResults(query);
  if (!query) { input.focus({ preventScroll: true }); store.focusDone = true; }
  // Volltextsuche ueber das ganze Archiv: Monate im Hintergrund laden, dann die Treffer auffrischen
  if (!store.full) {
    await loadIndex(true);
    if (!isStale(tok)) showResults(input.value.trim());
  } else if (!query) idle(getFuse);
}

/* ---------- Ansicht: Merkliste ---------- */

function viewFavs(q) {
  const entries = Object.values(favLoad()).sort((a, b) => b.savedAt - a.savedAt);
  const thema = q.thema || '';
  const list = entries.filter((e) => !thema || e.item.thema === thema);
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  // Meldung nach dem Import ueberlebt das Neuzeichnen: sie steht in store.favNote und wird hier einmal gezeigt
  const msg = store.favNote; store.favNote = null;
  const note = h('p', { class: 'sub', role: 'status' }, msg || `${entries.length} gemerkt. Die Liste liegt nur in diesem Browser, per Export lässt sie sich sichern oder auf ein anderes Gerät übertragen.`);
  fileInput.addEventListener('change', async () => {
    if (!fileInput.files[0]) return;
    const n = await importFavs(fileInput.files[0]);
    if (n < 0) { note.textContent = 'Datei konnte nicht gelesen werden.'; return; }
    store.favNote = n === 1 ? '1 neuer Eintrag importiert.' : `${n} neue Einträge importiert.`;
    route();
  });
  const used = new Set(entries.map((e) => e.item.thema));

  render(
    h('h1', null, 'Merkliste'),
    note,
    h('div', { class: 'row actions' },
      h('button', { class: 'btn', type: 'button', disabled: !entries.length, onclick: exportFavs }, 'Exportieren'),
      h('button', { class: 'btn', type: 'button', 'data-key': 'import', onclick: () => fileInput.click() }, 'Importieren'),
      h('button', { class: 'btn', type: 'button', disabled: !entries.length, onclick: () => { if (confirm('Alle gemerkten Meldungen entfernen?')) { favMem = Object.create(null); favSave(); route(); } } }, 'Leeren'),
      fileInput),
    entries.length > 1 ? h('div', { class: 'filter-grid solo' }, selectField('Thema', [['', 'Alle Themen'], ...THEMEN.filter(([n]) => used.has(n)).map(([n]) => [n, n])], thema, (v) => { go('/merkliste', { thema: v }, true); route(); })) : null,
    ...(list.length ? withDayDividers(list.map((e) => e.item).sort((x, y) => y.date.localeCompare(x.date) || y.published.localeCompare(x.published))) : [h('p', { class: 'empty' }, entries.length ? 'Keine Einträge für dieses Thema.' : 'Noch nichts gemerkt. Tippe bei einer Meldung auf den Stern, um sie hier zu sammeln.')]));
}

/* ---------- Ansicht: Glossar ---------- */

async function loadGlossary() {
  if (!store.glossary) store.glossary = await getJSON('content/glossar.json');
  return store.glossary;
}
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const glBase = (t) => t.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
const glSlug = (t) => t.toLowerCase().replace(/[^a-z0-9äöüß]+/g, '-').replace(/^-|-$/g, '');
function glLetter(t) {
  const c = t.replace(/^[§\s"„(]+/, '').charAt(0).toUpperCase().replace('Ä', 'A').replace('Ö', 'O').replace('Ü', 'U');
  return /[A-Z]/.test(c) ? c : '#';
}

/* Meldungen je Glossarbegriff: einmal je Datenstand gezaehlt und gemerkt, nicht bei jedem Tastendruck */
function glossaryCounts(gl) {
  if (store.glCountGen === store.gen && store.glCounts) return store.glCounts;
  const hay = store.index.items.map((i) => `${i.headline} ${i.summary} ${(i.tags || []).join(' ')}`.toLowerCase());
  const counts = new Map();
  gl.forEach((x) => {
    const base = glBase(x.term).toLowerCase();
    if (base.length < 2) return;
    const re = base.length <= 4 ? new RegExp('\\b' + escRe(base) + '\\b', 'i') : null;
    let n = 0;
    for (const t of hay) if (re ? re.test(t) : t.includes(base)) n++;
    counts.set(x.term, n);
  });
  store.glCounts = counts; store.glCountGen = store.gen;
  return counts;
}

function backLabel(hsh) {
  const a = hsh.replace(/^#\//, '').split('?')[0].split('/')[0];
  return ({ '': 'Heute', tag: 'Heute', briefing: 'Kurzbriefing', woche: 'Wochenbriefing', aiti: 'AITI', modelle: 'Modelle', archiv: 'Archiv', suche: 'Suche', merkliste: 'Merkliste', einstellungen: 'Optionen', status: 'Status' })[a] || 'vorheriger Seite';
}

/* ---------- Ansicht: AITI (alle Meldungen mit dem Tag "AITI") ---------- */

const aitiItems = () => store.index.items.filter((i) => (i.tags || []).includes('AITI')).sort((a, b) => b.date.localeCompare(a.date) || b.relevanz - a.relevanz);

// Zuerst die letzten Tage; aeltere AITI-Meldungen erst auf Wunsch aus dem Archiv
async function viewAiti() {
  const tok = route.seq;
  await loadIndex();
  if (isStale(tok)) return;
  const list = aitiItems();
  const days = [...new Set(list.map((i) => i.date))];
  const more = async (e) => {
    e.currentTarget.disabled = true; e.currentTarget.textContent = 'Wird geladen …';
    await loadIndex(true);
    if (!isStale(tok)) route();
  };
  render(
    h('h1', null, 'AITI'),
    h('p', { class: 'sub' }, `${list.length} Meldungen${store.full ? '' : ' aus den letzten Tagen'}, die für uns interessant sind: Weiterbildung, KI-Kompetenz, Bildungsmarkt, Qualifizierung und mehr.`),
    !list.length ? h('p', { class: 'empty' }, 'Noch keine Meldungen mit AITI-Bezug.') : null,
    ...days.map((d) => h('section', { class: 'section day-section', style: '--c:var(--t-aiti, var(--accent))' },
      dayDivider(d, list.filter((i) => i.date === d).length),
      list.filter((i) => i.date === d).map((i) => card(i)))),
    store.full ? null : h('div', { class: 'row actions load-older' }, h('button', { class: 'btn', type: 'button', 'data-key': 'aiti-older', onclick: more }, 'Ältere AITI-Meldungen laden')));
}

async function viewGlossary(q) {
  const tok = route.seq;
  const backHref = store.hashPrev && !store.hashPrev.startsWith('#/glossar') ? store.hashPrev : null;
  const [gl] = await Promise.all([loadGlossary(), loadIndex().catch(() => null)]);
  if (isStale(tok)) return;
  const byName = new Map(gl.map((x) => [x.term.toLowerCase(), x]));
  let counts = store.index ? glossaryCounts(gl) : new Map();

  const status = h('p', { class: 'sub', role: 'status' });
  const checkedMax = gl.reduce((m, x) => (x.geprueft && x.geprueft > m ? x.geprueft : m), '');
  const note = checkedMax ? h('p', { class: 'gl-note' }, `Rechtliche und zeitabhängige Einträge zuletzt geprüft am ${checkedMax.split('-').reverse().join('.')}. Das Glossar ersetzt keine Rechtsberatung.`) : null;
  const alpha = h('nav', { class: 'alpha', 'aria-label': 'Anfangsbuchstabe' });
  const list = h('div', { class: 'gl-list' });
  const input = h('input', { type: 'search', value: q.s || '', placeholder: `Im Glossar suchen (${gl.length} Begriffe)`, 'aria-label': 'Glossar durchsuchen', autocomplete: 'off', enterkeyhint: 'search', 'data-key': 'gls' });

  const entry = (x, text) => {
    const n = counts.get(x.term) || 0;
    const rel = (x.related || []).map((r) => (typeof r === 'string' ? r : r.term)).filter((r) => r && byName.has(String(r).toLowerCase()));
    return h('article', { class: 'gl-item', id: 'gl-' + glSlug(x.term) },
      h('h3', null, text ? highlight(x.term, text) : x.term),
      x.aliases && x.aliases.length ? h('div', { class: 'gl-alias' }, 'auch: ' + x.aliases.join(', ')) : null,
      h('p', null, text ? highlight(x.def, text) : x.def),
      x.more ? h('details', { class: 'gl-more' }, h('summary', null, 'Mehr dazu'), h('p', null, x.more)) : null,
      (n || rel.length || x.geprueft) ? h('div', { class: 'gl-foot' },
        n ? h('a', { class: 'gl-news', href: '#/suche?q=' + encodeURIComponent(glBase(x.term)) }, `${n} ${n === 1 ? 'Meldung' : 'Meldungen'} dazu`) : null,
        rel.slice(0, 4).map((r) => h('a', { class: 'gl-rel', href: '#/glossar?t=' + encodeURIComponent(r) }, r)),
        x.geprueft ? h('span', { class: 'gl-checked', title: 'Inhalt und rechtlicher Stand wurden an diesem Tag geprüft' }, 'Geprüft ' + x.geprueft.split('-').reverse().join('.')) : null) : null);
  };

  const paint = (raw) => {
    const t = raw.trim().toLowerCase();
    const re = t ? new RegExp('(^|[^a-zäöüß0-9])' + escRe(t), 'i') : null;
    const rank = (x) => { const n = x.term.toLowerCase(), al = (x.aliases || []).map((a) => a.toLowerCase()); return n === t || al.includes(t) ? 0 : n.startsWith(t) || al.some((a) => a.startsWith(t)) ? 1 : re.test(x.term) ? 2 : 3; };
    const hits = t ? gl.filter((x) => re.test(`${x.term} ${(x.aliases || []).join(' ')} ${x.def}`)) : gl;
    if (t) hits.sort((a, b) => rank(a) - rank(b));
    status.textContent = t ? `${hits.length} Treffer` : `${gl.length} Begriffe, Abkürzungen und Konzepte rund um KI`;
    list.replaceChildren(); alpha.replaceChildren();
    if (!hits.length) { list.append(h('p', { class: 'empty' }, 'Kein Begriff gefunden.')); return; }
    const groups = new Map();
    if (t) groups.set('', hits);
    else hits.forEach((x) => { const l = glLetter(x.term); if (!groups.has(l)) groups.set(l, []); groups.get(l).push(x); });
    if (!t) {
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'.split('').forEach((l) => alpha.append(h('button', {
        type: 'button', class: 'alpha-btn', disabled: !groups.has(l), 'aria-label': l === '#' ? 'Ziffern und Zeichen' : l,
        onclick: () => scrollToEl(document.getElementById('gl-letter-' + (l === '#' ? 'x' : l))),
      }, l)));
    }
    [...groups.keys()].sort((a, b) => (a === '#') - (b === '#') || a.localeCompare(b)).forEach((l) => {
      const items = groups.get(l);
      const sec = h('section', { class: 'gl-group' }, l ? h('h2', { class: 'gl-letter', id: 'gl-letter-' + (l === '#' ? 'x' : l) }, l) : null);
      items.forEach((x) => sec.append(entry(x, t)));
      list.append(sec);
    });
  };

  let timer;
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { go('/glossar', { s: input.value.trim() }, true); paint(input.value); }, 140); });

  render(
    backHref ? h('a', { class: 'back-link', href: backHref, onclick: () => { store.restore = true; } }, `‹ Zurück zu ${backLabel(backHref)}`) : null,
    backHref ? h('a', { class: 'back-fab', href: backHref, 'aria-hidden': 'true', tabindex: '-1', onclick: () => { store.restore = true; } }, `‹ Zurück zu ${backLabel(backHref)}`) : null,
    h('h1', null, 'Glossar'),
    status,
    note,
    h('div', { class: 'gl-sticky' },
      h('form', { class: 'searchbar', role: 'search', onsubmit: (e) => { e.preventDefault(); input.blur(); paint(input.value); } }, input,
        h('button', { class: 'btn primary', type: 'submit', 'aria-label': 'Suchen' }, '\u{1F50D}︎')),
      alpha),
    list);
  paint(q.s || '');
  const target = q.t && byName.get(String(q.t).toLowerCase());
  if (target) {
    const el = document.getElementById('gl-' + glSlug(target.term));
    if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); }
  }
  // Zaehler "Meldungen dazu" ueber das ganze Archiv: im Hintergrund laden, dann nur die Zaehler neu zeichnen
  if (!store.full) {
    await loadIndex(true);
    if (isStale(tok)) return;
    counts = glossaryCounts(gl);
    const y = window.scrollY, had = document.activeElement === input;
    paint(input.value);
    window.scrollTo(0, y);
    if (had) input.focus({ preventScroll: true });
  }
}

/* ---------- Ansicht: Einstellungen ---------- */

const BUILD = ([...document.scripts].map((el) => /app\.js\?v=(\d+)/.exec(el.src)).find(Boolean) || [0, '0'])[1];

function acc(title, open, ...kids) {
  return h('details', { class: 'acc', open }, h('summary', null, title), h('div', { class: 'acc-body' }, ...kids));
}

function toggleRow(label, hint, key) {
  const st = getSettings();
  return h('label', { class: 'toggle' },
    h('span', null, h('b', null, label), hint ? h('small', null, hint) : null),
    h('input', { type: 'checkbox', checked: !!st[key], 'data-key': 'set:' + key, onchange: (e) => saveSettings({ [key]: e.target.checked }) }));
}

function setTheme(mode) {
  try { if (mode === 'auto') localStorage.removeItem('theme'); else localStorage.setItem('theme', mode); } catch (e) { /* privater Modus */ }
  if (mode === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = mode;
  paintTheme();
}

const fmtDateTime = (iso) => `${new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin' })} Uhr`;

/* Info "Quellen, Bezahlschranken und Urheberrecht" (vom Schloss-Symbol aus verlinkt: #/einstellungen?info=quellen) */
function infoQuellen(imp, open) {
  const sec = (title, ...kids) => [h('h3', { class: 'info-h' }, title), ...kids];
  const p = (t) => h('p', { class: 'set-text' }, t);
  return h('details', { class: 'acc', id: 'info-quellen', open },
    h('summary', null, 'Quellen, Bezahlschranken und Urheberrecht'),
    h('div', { class: 'acc-body info' },
      sec('Woher kommen die Meldungen?',
        p('KI News sammelt Meldungen aus öffentlich zugänglichen Quellen: Nachrichtenseiten, Fachmedien, Blogs von Unternehmen und Forschungseinrichtungen sowie abonnierte Newsletter. Wir lesen nur, was frei im Netz steht. Bezahlschranken umgehen wir nicht.')),
      sec('Was zeigt die App, und was nicht?',
        h('ul', { class: 'set-text info-list' },
          h('li', null, 'Zu jeder Meldung schreiben wir eine eigene, kurze Zusammenfassung auf Deutsch, mit Hilfe von KI erstellt.'),
          h('li', null, 'Wir übernehmen keine Volltexte und keine längeren Zitate. Der Originaltitel und der Link zur Quelle sind immer dabei.'),
          h('li', null, 'Die Rechte an den Originalartikeln liegen bei den jeweiligen Verlagen und Autorinnen und Autoren.'))),
      sec('Warum brauche ich für manche Artikel ein Abo?',
        p('Viele gute Medien finanzieren ihren Journalismus über Abonnements. Diese Artikel sind mit einem Schloss markiert. Die App enthält keine Abos und kann sie auch nicht ersetzen. Ob ein Abo für dich sinnvoll ist, entscheidest du selbst.')),
      sec('Und wenn ein Artikel hinter einer Bezahlschranke liegt?',
        p('Oft berichten mehrere Medien über dasselbe Thema. Dann zeigt die App unter "Frei lesbar bei" oder "Auch berichtet bei" weitere Quellen, die du ohne Abo lesen kannst. Unsere eigene Kurzfassung gibt dir in jedem Fall einen ersten Überblick.')),
      sec('Ein Hinweis zur KI',
        p('Die Zusammenfassungen entstehen automatisch und können Fehler enthalten. Für Entscheidungen lies bitte immer den Originalartikel.')),
      h('p', { class: 'set-text' }, 'Du siehst ein Problem mit einer Quelle oder einem Text? Schreib uns: ',
        imp.email ? h('a', { href: 'mailto:' + imp.email }, imp.email) : 'Kontakt siehe Impressum', '.')));
}

async function viewSettings(q = {}) {
  const tok = route.seq;
  const index = await loadIndex().catch(() => null);
  const st = getSettings();
  let stored = 'auto';
  try { stored = localStorage.getItem('theme') || 'auto'; } catch (e) { /* ignorieren */ }
  const redo = () => route();
  const favN = Object.keys(favLoad()).length;
  const [imp, runState, glossary] = await Promise.all([getJSON('impressum.json').catch(() => ({})), getJSON('data/state.json').catch(() => null), loadGlossary().catch(() => [])]);
  if (isStale(tok)) return;
  const glN = glossary.length;
  const total = store.total || (index ? index.count : 0);

  // Quellen der letzten Tage (aus recent.json, ohne das Archiv zu laden)
  const bySource = new Map();
  (index ? index.items : []).forEach((i) => {
    const e = bySource.get(i.source) || { n: 0, last: '' };
    e.n++; if (i.date > e.last) e.last = i.date;
    bySource.set(i.source, e);
  });
  const sources = [...bySource.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0], 'de'));
  const stand = index ? standText(index.updated) : null;
  const off = offlineInfo();
  const sizeHint = off && off.mb ? `zuletzt ${fmtMb(off.mb)}` : 'die Größe steht hier nach dem ersten Speichern';

  const card_ = (title, ...kids) => h('section', { class: 'set-card' }, h('h2', null, title), ...kids);

  render(
    h('h1', null, 'Optionen'),
    h('p', { class: 'sub' }, 'Alles wird nur in diesem Browser gespeichert.'),

    card_('Darstellung',
      h('div', { class: 'set-label', 'aria-hidden': 'true' }, 'Farbschema'),
      chipRow([['auto', 'System'], ['light', 'Hell'], ['dark', 'Dunkel']], stored, (v) => { setTheme(v); redo(); }, 'Farbschema'),
      h('div', { class: 'set-label', id: 'fs-label' }, 'Schriftgröße'),
      h('div', { class: 'fs-row', role: 'group', 'aria-labelledby': 'fs-label' },
        h('button', { class: 'btn', type: 'button', 'data-key': 'fs-', 'aria-label': 'Schrift kleiner', disabled: fsNow <= FS_STEPS[0], onclick: () => { stepFs(-1); redo(); } }, 'A−'),
        h('span', { class: 'fs-val', role: 'status' }, fsLabel(fsNow)),
        h('button', { class: 'btn', type: 'button', 'data-key': 'fs+', 'aria-label': 'Schrift größer', disabled: fsNow >= FS_STEPS[FS_STEPS.length - 1], onclick: () => { stepFs(1); redo(); } }, 'A+'),
        h('button', { class: 'btn', type: 'button', 'data-key': 'fs0', onclick: () => { try { localStorage.removeItem('fs'); } catch (e) { /* ignorieren */ } applyFs(FS_DEFAULT); redo(); } }, 'Standard (100 %)')),
      h('p', { class: 'set-text fs-hint' }, 'Die Schrift richtet sich nach der Grundschrift deines Browsers oder Systems.')),

    card_('Offline lesen',
      h('p', { class: 'set-text' }, 'Speichert alle Meldungen, das Glossar, die Modelle und die App auf diesem Gerät, damit du sie auch ohne Netz lesen kannst, zum Beispiel im Flugzeug. Vorher mit WLAN oder Mobilfunk verbinden.'),
      (() => {
        const status = h('p', { class: 'set-text off-status', role: 'status' }, offlineText(off));
        const bar = h('div', { class: 'off-bar', hidden: true }, h('i', null));
        const btn = h('button', { class: 'btn primary', type: 'button' }, 'Für Offline speichern');
        btn.addEventListener('click', async () => {
          btn.disabled = true; bar.hidden = false; status.textContent = 'Wird gespeichert …';
          try {
            const info = await offlineSync((d, t) => { bar.firstChild.style.width = `${Math.round((d / t) * 100)}%`; status.textContent = `Wird gespeichert … ${d} von ${t}`; });
            status.textContent = (info.failed || info.stored < info.total ? `Nicht vollständig: ${info.total - info.stored} Datei(en) fehlen. ` : 'Fertig. ') + offlineText(info);
            toast(info.failed ? 'Teilweise gespeichert' : 'Alles offline gespeichert');
          } catch (e) {
            status.textContent = !('serviceWorker' in navigator) || !('caches' in window) ? 'Dieser Browser unterstützt den Offline-Modus nicht.' : navigator.onLine ? 'Speichern fehlgeschlagen. Bitte später erneut versuchen.' : 'Kein Netz. Zum Speichern bitte online gehen.';
          }
          bar.hidden = true; btn.disabled = false;
        });
        return [btn, bar, status];
      })(),
      toggleRow('Automatisch aktualisieren', `Lädt neue Meldungen für Offline nach, wenn die App offen ist und das Gerät gerade nichts zu tun hat (nur mit Netz, ${sizeHint}). Bei Mobilfunk oder Datensparmodus ist das anfangs aus.`, 'autoOffline')),

    card_('Startansicht',
      toggleRow('Kurzbriefing als Startseite', 'Beim Öffnen direkt das Kurzbriefing des Tages zeigen (2 bis 3 Minuten)', 'startBriefing'),
      h('div', { class: 'set-label', 'aria-hidden': 'true' }, 'Bereich in der Tagesansicht'),
      chipRow(REGIONEN, st.region, (v) => { saveSettings({ region: v }); store.regionSel = undefined; redo(); }, 'Bereich in der Tagesansicht'),
      h('div', { class: 'set-label', 'aria-hidden': 'true' }, 'Gruppierung im Archiv'),
      chipRow(GROUPINGS, st.grouping, (v) => { saveSettings({ grouping: v }); redo(); }, 'Gruppierung im Archiv')),

    card_('Anzeige',
      toggleRow('Top-Stories', 'Der Tagesüberblick oben', 'showTop'),
      toggleRow('Aus Deutschland', 'Eigene Box mit Meldungen aus Deutschland', 'showDE'),
      toggleRow('Kurios & krass', 'Außergewöhnliche Fälle und Fakten', 'showKurios'),
      toggleRow('Kurztexte immer ausklappen', 'Auf dem Handy sind sie sonst gekürzt', 'expandAll'),
      toggleRow('Tags anzeigen', null, 'showTags'),
      toggleRow('Gelesene ganz ausblenden', 'Als gelesen markierte Meldungen sind sonst auf eine Zeile eingeklappt', 'hideSeen'),
      Object.keys(seenLoad()).length ? h('button', { class: 'btn', type: 'button', onclick: () => { seenMem = Object.create(null); seenSave(); redo(); } }, `Alle ${Object.keys(seenLoad()).length} Gelesen-Markierungen aufheben`) : null,
      h('div', { class: 'set-label', id: 'themen-label' }, 'Themen in der Tagesansicht (antippen zum Ausblenden)'),
      h('div', { class: 'chips wrap', role: 'group', 'aria-labelledby': 'themen-label' },
        THEMEN.map(([n]) => h('button', {
          class: 'chip', type: 'button', 'aria-pressed': String(!st.hidden.includes(n)), style: `--c:${THEMA_VAR[n]}`, 'data-key': 'thema:' + n,
          onclick: () => { saveSettings({ hidden: st.hidden.includes(n) ? st.hidden.filter((x) => x !== n) : [...st.hidden, n] }); redo(); },
        }, n)))),

    card_('Daten',
      h('p', { class: 'set-text' }, stand ? `Stand: ${stand.text}. ${total} Meldungen im Archiv.` : 'Daten konnten nicht geladen werden.'),
      h('p', { class: 'set-text' }, `Merkliste: ${favN} ${favN === 1 ? 'Eintrag' : 'Einträge'}.`),
      h('div', { class: 'row actions' },
        h('a', { class: 'btn', href: '#/merkliste' }, 'Merkliste öffnen'),
        h('a', { class: 'btn', href: '#/status' }, 'Systemstatus'),
        h('button', { class: 'btn', type: 'button', onclick: () => { VISIT.base = Date.now(); try { localStorage.setItem('visitBase', String(VISIT.base)); } catch (e) { /* ignorieren */ } paintNewCount(); redo(); } }, 'Alles als gelesen markieren'),
        h('button', { class: 'btn', type: 'button', onclick: () => { if (confirm('Alle Einstellungen auf Standard zurücksetzen? Die Merkliste bleibt erhalten.')) { ['settings', 'theme', 'fs'].forEach((k) => { try { localStorage.removeItem(k); } catch (e) { /* ignorieren */ } }); setMem = null; delete document.documentElement.dataset.theme; store.regionSel = undefined; applySettings(); applyFs(FS_DEFAULT); paintTheme(); redo(); } } }, 'Einstellungen zurücksetzen'),
        h('button', { class: 'btn danger', type: 'button', disabled: !favN, onclick: () => { if (confirm('Die gesamte Merkliste löschen? Das lässt sich nicht rückgängig machen.')) { favMem = Object.create(null); favSave(); redo(); } } }, 'Merkliste löschen'))),

    card_('Quellen',
      acc(`${sources.length} Quellen mit Meldungen der letzten Tage`, false,
        h('ul', { class: 'src-list' }, sources.map(([name, e]) => h('li', null,
          h('a', { href: '#/archiv?quelle=' + encodeURIComponent(name) }, name),
          h('span', null, `${e.n} · zuletzt ${fmtShort(e.last)}`)))))),

    card_('Impressum, Version & Rechtliches',
      acc('Version', true,
        h('dl', { class: 'kv' },
          h('dt', null, 'App'), h('dd', null, `KI News ${APP_VERSION} (Build ${BUILD}, ${APP_DATE.split('-').reverse().join('.')})`),
          h('dt', null, 'Datenstand'), h('dd', null, index ? fmtDateTime(index.updated) : 'unbekannt'),
          h('dt', null, 'Letzter Lauf'), h('dd', null, runState && runState.last_success ? fmtDateTime(runState.last_success) : 'unbekannt'),
          h('dt', null, 'Inhalt'), h('dd', null, `${total} Meldungen, ${glN} Glossarbegriffe`),
          h('dt', null, 'Projekt'), h('dd', null, h('a', { href: 'https://github.com/frankknebeljanssen-create/ai-news-hub', target: '_blank', rel: 'noopener noreferrer' }, 'GitHub ↗')))),
      acc('Impressum', false,
        imp.name ? h('div', null,
          imp.hinweis ? h('p', { class: 'set-text imp-note' }, imp.hinweis) : null,
          h('p', { class: 'set-text' }, 'Angaben gemäß § 5 DDG'),
          h('p', { class: 'imp' }, imp.name, h('br'), imp.anschrift ? imp.anschrift.split('\n').flatMap((l, i) => (i ? [h('br'), l] : [l])) : h('span', { class: 'muted' }, 'Anschrift folgt')),
          imp.email || imp.telefon ? h('p', { class: 'imp' }, imp.email ? ['E-Mail: ', h('a', { href: 'mailto:' + imp.email }, imp.email)] : null, imp.email && imp.telefon ? h('br') : null, imp.telefon ? 'Telefon: ' + imp.telefon : null) : null,
          h('p', { class: 'set-text' }, 'Verantwortlich für den Inhalt (§ 18 Abs. 2 MStV): ' + imp.name))
          : h('p', { class: 'warn' }, 'Die Anbieterangaben (Name, Anschrift, E-Mail) fehlen noch. Sie werden aus der Datei impressum.json im Projekt gelesen.'),
        h('p', { class: 'set-text' }, 'Haftung für Links: Für die Inhalte verlinkter externer Seiten sind ausschließlich deren Betreiber verantwortlich. Zum Zeitpunkt der Verlinkung waren keine Rechtsverstöße erkennbar.')),
      acc('Datenschutz', false,
        imp.name ? h('p', { class: 'set-text' }, `Verantwortlich: ${imp.name}`, imp.email ? [', ', h('a', { href: 'mailto:' + imp.email }, imp.email)] : null, '.') : null,
        h('p', { class: 'set-text' }, 'Kein Tracking: Diese Seite setzt keine Cookies, nutzt keine Analyse- oder Tracking-Dienste und lädt keine Schriften oder Skripte von Dritten.'),
        h('p', { class: 'set-text' }, 'Einstellungen, Merkliste, Gelesen-Markierungen und Schriftgröße liegen nur auf deinem Gerät im Speicher des Browsers (localStorage). Sie werden nicht übertragen und lassen sich hier unter Daten oder über die Browser-Einstellungen löschen.'),
        h('p', { class: 'set-text' }, 'Hosting: Die Seite wird über GitHub Pages ausgeliefert (GitHub Inc., USA). Dabei verarbeitet GitHub technisch bedingt deine IP-Adresse in Server-Logfiles. Die Übermittlung in die USA stützt sich auf das EU-US Data Privacy Framework.'),
        h('p', { class: 'set-text' }, 'Die tägliche Zusammenfassung per E-Mail geht nur an eine interne Verteilerliste des Teams. Beim Aufruf verlinkter Quellen gelten die Datenschutzbestimmungen der jeweiligen Anbieter.')),
      acc('Hinweis zu KI-Inhalten', false,
        h('p', { class: 'set-text' }, 'Schlagzeilen, Kurzfassungen, Hintergrundtexte, Themenzuordnung, die Kennzeichnung als Praxistipp oder Kurioses und der Tagesüberblick werden automatisch mit KI (Claude von Anthropic) erstellt. Grundlage sind Titel und Teaser der Quellen, frei zugängliche Artikeltexte und abonnierte Newsletter.'),
        h('p', { class: 'set-text' }, 'Die Texte können Fehler enthalten und ersetzen nicht die Lektüre der Quelle. Maßgeblich ist stets der verlinkte Originalartikel. Angezeigt werden nur eigene Kurzfassungen mit Originaltitel und Link zur Quelle, keine Volltexte und keine längeren Zitate.')),
      infoQuellen(imp, q.info === 'quellen'),
      acc('Lizenzen', false,
        h('p', { class: 'set-text' }, 'Fuse.js 7.0.0 (', h('span', { lang: 'en' }, 'Apache License 2.0'), ') für die Suche. Symbole angelehnt an ', h('span', { lang: 'en' }, 'Feather Icons'), ' (MIT). Das Glossar besteht aus eigenen Texten.'))));
  if (q.info === 'quellen') {
    const box = document.getElementById('info-quellen');
    if (box) { box.scrollIntoView({ block: 'start' }); const s = box.querySelector('summary'); s.focus({ preventScroll: true }); store.focusDone = true; store.keepPos = true; }
  }
}

/* Farbige Kopfkarte fuer Kurzbriefing und Wochenbriefing */
function hero({ title, backHref, active, meta, nav }) {
  return h('header', { class: 'hero' + (active === 'woche' ? ' week' : '') },
    h('div', { class: 'hero-top' },
      h('a', { class: 'hero-back', href: backHref }, '\u2039 Alle Meldungen'),
      chipRow([['tag', 'Tag'], ['woche', 'Woche']], active, (v) => { if (v !== active) go(v === 'woche' ? '/woche' : '/briefing'); }, 'Ansicht')),
    h('h1', null, title),
    h('div', { class: 'hero-meta' }, ...[meta[0], meta[1] || h('div', { class: 'hero-sub' }, '\u00A0')]),
    nav);
}

/* ---------- Ansicht: Briefing (2 bis 3 Minuten) ---------- */

const ABBR = new Set(['z', 'B', 'd', 'h', 'u', 'a', 'ca', 'Nr', 'bzw', 'vgl', 'inkl', 'usw', 'ggf', 'Mio', 'Mrd', 'Dr', 'Prof', 'etc', 'ff', 'Abs', 'Art', 'Std', 'Min', 'sog', 'evtl', 'bspw', 'zzgl', 'max', 'mind', 'St', 'ca', 'Tel', 'Jh']);
const MONTHS = /^(Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)/;
function splitSentences(t) {
  t = (t || '').trim();
  const out = []; let start = 0; const re = /[.!?]+(\s+)(?=[A-ZÄÖÜ„"(])/g; let m;
  while ((m = re.exec(t))) {
    const before = t.slice(start, m.index + 1);
    const tok = ((/(\S+)$/.exec(before) || [])[1] || '').replace(/[.!?]+$/, '');
    const next = t.slice(m.index + m[0].length);
    if (ABBR.has(tok) || (/^\d+$/.test(tok) && MONTHS.test(next))) continue;
    out.push(t.slice(start, m.index + m[0].length - m[1].length).trim());
    start = m.index + m[0].length;
  }
  if (start < t.length) out.push(t.slice(start).trim());
  return out.filter(Boolean);
}
const firstSentence = (t) => splitSentences(t)[0] || (t || '');

async function viewBriefing(q) {
  const tok = route.seq;
  await loadIndex();
  if (isStale(tok)) return;
  if (!store.dates.length) return render(stateBox('Noch keine Nachrichten vorhanden.'));
  const date = q.d && store.dates.includes(q.d) ? q.d : store.dates[0];
  const pos = store.dates.indexOf(date);
  const [day, gl] = await Promise.all([loadDay(date), loadGlossary().catch(() => []), loadRange(dayShift(date, -7), date)]);
  if (isStale(tok)) return;
  const index = store.index;
  const dayAll = day ? day.items.filter((i) => !i.dup_of) : index.items.filter((i) => i.date === date);
  const stand = standText(index.updated);
  const newN = dayAll.filter(isNew).length;
  const byRel = (a, b) => (isNew(b) - isNew(a)) || b.relevanz - a.relevanz || b.published.localeCompare(a.published);
  const used = new Set();

  // 1. Top-Stories (aus dem Tagesueberblick, sonst die relevantesten Meldungen)
  const top = ((day && day.overview) || []).map((o) => ({ text: o.text, item: store.resolve(o.id) })).filter((x) => x.item)
    .filter((x, k, arr) => arr.findIndex((y) => y.item.id === x.item.id) === k).slice(0, 5);
  if (top.length < 5) {
    dedupeSimilar(dayAll.filter((i) => !top.some((t) => t.item.id === i.id)).sort(byRel), 5 - top.length)
      .forEach((i) => top.push({ text: firstSentence(i.summary), item: i }));
  }
  top.forEach((t) => used.add(t.item.id));

  // 2. bis 4.: erst der Tag, wenn zu wenig, dann die letzten Tage
  const recent = (days) => index.items.filter((i) => i.date <= date && i.date >= dayShift(date, -days));
  const pick = (test, n, days) => {
    let list = dayAll.filter((i) => test(i) && !used.has(i.id));
    if (list.length < n) list = recent(days).filter((i) => test(i) && !used.has(i.id));
    const out = dedupeSimilar(list.sort(byRel), n);
    out.forEach((i) => used.add(i.id));
    return out;
  };
  const de = pick((i) => i.region === 'de', 3, 3);
  const praxis = pick((i) => i.praxis, 1, 7)[0];
  const kurios = pick((i) => i.kurios, 1, 7)[0];

  // 5. Begriff des Tages (stabil pro Datum)
  const pool = gl.filter((x) => x.def && x.def.length <= 220);
  const term = pool.length ? pool[Number(date.replace(/-/g, '')) % pool.length] : null;

  const words = [...top.map((t) => t.text), ...de.map((i) => i.headline), praxis && praxis.headline, praxis && firstSentence(praxis.summary),
    kurios && kurios.kurios, kurios && kurios.headline, term && term.term, term && term.def].filter(Boolean).join(' ').split(/\s+/).length;
  const minutes = Math.max(1, Math.ceil(words / 150));

  const srcLink = (it) => extLink(it.url, { class: 'b-src' }, ...paySrc(it), ' \u2197');
  const title = (it, txt) => extLink(it.url, { class: 'b-title' }, txt || it.headline);
  const sec = (name, ...kids) => h('section', { class: 'brief-sec' }, h('h2', null, name), ...kids);
  const secTerm = (name, ...kids) => h('section', { class: 'brief-sec brief-term' }, h('h2', null, name), ...kids);

  const bar = h('div', { class: 'brief-progress', role: 'progressbar', 'aria-label': 'Fortschritt im Kurzbriefing', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i'));
  const fill = bar.firstChild;
  const update = () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    const p = max > 0 ? Math.min(100, Math.round((scrollY / max) * 100)) : 100;
    fill.style.width = p + '%'; bar.setAttribute('aria-valuenow', String(p));
  };
  const sig = store.viewAbort.signal;
  window.addEventListener('scroll', update, { passive: true, signal: sig });
  window.addEventListener('resize', update, { signal: sig });

  render(
    bar,
    h('div', { class: 'brief-frame', role: 'region', 'aria-label': 'Kurzbriefing' },
    hero({
      title: 'Kurzbriefing: der Tag', backHref: '#/' + (pos === 0 ? '' : 'tag/' + date), active: 'tag',
      meta: [h('div', null, `${dayLabel(date)} \u00B7 ca. ${minutes} Min`),
        h('div', { class: 'hero-sub' }, h('span', { class: 'stand' + (stand.old ? ' old' : '') }, stand.text), newN ? ` \u00B7 ${newN} neu` : null)],
      nav: h('div', { class: 'daynav' },
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Älterer Tag', disabled: pos >= store.dates.length - 1, onclick: () => go('/briefing', { d: store.dates[pos + 1] }) }, '\u2039'),
      daySelect(date, fmtShort(date) + date.slice(0, 4), (d) => go('/briefing', d === store.dates[0] ? {} : { d })),
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Neuerer Tag', disabled: pos <= 0, onclick: () => go('/briefing', pos === 1 ? {} : { d: store.dates[pos - 1] }) }, '\u203A')),
    }),

    sec('Das Wichtigste',
      h('ol', { class: 'b-top' }, top.map(({ text, item }) => h('li', { style: `--c:${THEMA_VAR[item.thema] || 'var(--accent)'}` },
        h('span', { class: 'ts-label' }, THEMA_SHORT[item.thema] || item.thema),
        isNew(item) ? h('span', { class: 'ts-label new' }, 'Neu') : null,
        h('p', null, text),
        withMore([srcLink(item)], item, { skipFirst: true }))))),

    de.length ? sec('Deutschland',
      h('ul', { class: 'b-list' }, de.map((i) => h('li', null, title(i), withMore([srcLink(i)], i))))) : null,

    praxis ? sec('Praxistipp des Tages',
      h('div', { class: 'b-one' }, title(praxis), h('p', null, firstSentence(praxis.summary)), withMore([srcLink(praxis)], praxis, { skipFirst: true }))) : null,

    kurios ? sec('Kurios & krass',
      h('div', { class: 'b-one' }, h('span', { class: 'k-hook' }, kurios.kurios), title(kurios), withMore([srcLink(kurios)], kurios))) : null,

    term ? secTerm('Begriff des Tages',
      h('div', { class: 'b-one' }, h('strong', { class: 'b-term' }, term.term), h('p', null, term.def),
        h('a', { class: 'b-src', href: '#/glossar?t=' + encodeURIComponent(term.term) }, 'Im Glossar \u203A'))) : null,

    h('div', { class: 'brief-end' },
      h('p', null, h('strong', null, 'Ende des Kurzbriefings.'), ' Du bist auf dem Stand.'))),
    h('div', { class: 'brief-after' },
      h('p', { class: 'sub' }, 'Mehr Details:'),
      h('div', { class: 'row actions' },
        h('a', { class: 'btn primary', href: '#/' + (pos === 0 ? '' : 'tag/' + date) }, 'Alle Meldungen des Tages'),
        h('a', { class: 'btn', href: '#/archiv' }, 'Archiv'))));
  update();
}

/* ---------- Ansicht: Wochenrückblick ---------- */

async function viewWeek(q) {
  const tok = route.seq;
  await loadIndex();
  if (isStale(tok)) return;
  if (!store.dates.length) return render(stateBox('Noch keine Nachrichten vorhanden.'));
  const weeks = [], seen = new Set();
  store.dates.forEach((d) => { const w = isoWeek(d); if (!seen.has(w.key)) { seen.add(w.key); weeks.push(w); } });
  const cur = weeks.find((w) => w.key === q.w) || weeks[0];
  const wi = weeks.indexOf(cur);
  // die laufende Woche kommt aus recent.json; aeltere Wochen laden nur ihre Monate nach
  await loadRange(cur.start, cur.end);
  if (isStale(tok)) return;
  const index = store.index;
  const items = index.items.filter((i) => i.date >= cur.start && i.date <= cur.end);
  const score = (i) => i.relevanz * 2 + Math.min((i.also || []).length, 5);
  const byScore = (a, b) => score(b) - score(a) || b.published.localeCompare(a.published);
  const sorted = items.slice().sort(byScore);

  // Top 7, höchstens 2 je Thema
  const perThema = {};
  const top = [];
  for (const i of sorted) {
    if ((perThema[i.thema] || 0) >= 2) continue;
    perThema[i.thema] = (perThema[i.thema] || 0) + 1;
    top.push(i);
    if (top.length >= 7) break;
  }
  const used = new Set(top.map((i) => i.id));
  const de = dedupeSimilar(sorted.filter((i) => i.region === 'de' && !used.has(i.id)), 4);
  de.forEach((i) => used.add(i.id));
  const praxis = sorted.filter((i) => i.praxis && !used.has(i.id)).slice(0, 3);
  const kurios = sorted.filter((i) => i.kurios && !used.has(i.id)).slice(0, 2);

  const themaStats = THEMEN.map(([n]) => [n, sorted.filter((i) => i.thema === n)]).filter(([, l]) => l.length);
  const maxN = Math.max(1, ...themaStats.map(([, l]) => l.length));
  const tagCount = new Map();
  items.forEach((i) => (i.tags || []).forEach((t) => { if (t.length >= 3) tagCount.set(t, (tagCount.get(t) || 0) + 1); }));
  const tags = [...tagCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
  const days = new Set(items.map((i) => i.date)).size;
  const sourcesN = new Set(items.map((i) => i.source)).size;
  const running = cur.end >= todayStr();

  const words = [...top.map((i) => i.headline + ' ' + firstSentence(i.summary)), ...de.map((i) => i.headline), ...praxis.map((i) => i.headline), ...kurios.map((i) => i.kurios)].join(' ').split(/\s+/).length;
  const minutes = Math.max(1, Math.ceil(words / 150));

  const dayTag = (it) => h('span', { class: 'wk-day' }, weekdayName(it.date));
  const sec = (name, ...kids) => h('section', { class: 'brief-sec' }, h('h2', null, name), ...kids);
  const srcLink = (it) => extLink(it.url, { class: 'b-src' }, ...paySrc(it), ' \u2197');
  const title = (it) => extLink(it.url, { class: 'b-title' }, it.headline);

  render(
    hero({
      title: 'Wochenbriefing: die Woche in Kürze', backHref: '#/', active: 'woche',
      meta: [h('div', null, `${items.length} Meldungen an ${days} ${days === 1 ? 'Tag' : 'Tagen'} \u00B7 ca. ${minutes} Min`),
        h('div', { class: 'hero-sub' }, running ? h('span', { class: 'stand' }, 'Zwischenstand, die Woche läuft noch') : 'Die Woche ist abgeschlossen')],
      nav: h('div', { class: 'daynav' },
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Ältere Woche', disabled: wi >= weeks.length - 1, onclick: () => go('/woche', { w: weeks[wi + 1].key }) }, '‹'),
      h('div', { class: 'label', title: `${fmtShort(cur.start)}${cur.start.slice(0, 4)} bis ${fmtShort(cur.end)}${cur.end.slice(0, 4)}` }, `KW ${cur.week} \u00B7 ${fmtShort(cur.start)} bis ${fmtShort(cur.end)}`),
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Neuere Woche', disabled: wi <= 0, onclick: () => go('/woche', wi === 1 ? {} : { w: weeks[wi - 1].key }) }, '›')),
    }),

    !items.length ? h('p', { class: 'empty' }, 'Für diese Woche gibt es noch keine Meldungen.') : null,

    top.length ? sec('Die wichtigsten Meldungen',
      h('ol', { class: 'b-top' }, top.map((i) => h('li', { style: `--c:${THEMA_VAR[i.thema] || 'var(--accent)'}` },
        h('span', { class: 'ts-label' }, THEMA_SHORT[i.thema] || i.thema),
        title(i),
        h('p', { class: 'b-sum' }, firstSentence(i.summary)),
        withMore([dayTag(i), srcLink(i)], i, { skipFirst: true }))))) : null,

    de.length ? sec('Deutschland', h('ul', { class: 'b-list' }, de.map((i) => h('li', null, title(i), withMore([dayTag(i), srcLink(i)], i))))) : null,

    themaStats.length ? sec('Nach Themen',
      h('div', { class: 'wk-bars' }, themaStats.map(([n, l]) => h('div', { class: 'wk-row', style: `--c:${THEMA_VAR[n]}` },
        h('div', { class: 'wk-head' }, h('span', { class: 'wk-name' }, n), h('span', { class: 'wk-n' }, l.length)),
        h('div', { class: 'wk-bar' }, h('i', { style: `width:${Math.round((l.length / maxN) * 100)}%` })),
        h('div', { class: 'wk-top' }, l.slice(0, 2).map((i) => extLink(i.url, { class: 'wk-item' }, h('span', { class: 'wk-title' }, i.headline), h('span', { class: 'wk-src' }, `${weekdayName(i.date)} \u00B7 ${i.source} \u2197`)))))))) : null,

    praxis.length ? sec('Praxistipps der Woche', h('ul', { class: 'b-list' }, praxis.map((i) => h('li', null, title(i), withMore([dayTag(i), srcLink(i)], i))))) : null,
    kurios.length ? sec('Kurios & krass', h('ul', { class: 'b-list' }, kurios.map((i) => h('li', null, h('span', { class: 'k-hook' }, i.kurios), title(i), withMore([dayTag(i), srcLink(i)], i))))) : null,

    items.length ? sec('Die Woche in Zahlen',
      h('dl', { class: 'kv' },
        h('dt', null, 'Meldungen'), h('dd', null, `${items.length} (International ${items.filter((i) => i.region === 'intl').length}, Deutschland ${items.filter((i) => i.region === 'de').length})`),
        h('dt', null, 'Quellen'), h('dd', null, String(sourcesN)),
        h('dt', null, 'Mehrfach berichtet'), h('dd', null, `${items.filter((i) => i.also && i.also.length).length} Ereignisse bei mehreren Quellen`),
        tags.length ? [h('dt', null, 'Häufige Tags'), h('dd', null, tags.map(([t, n]) => `#${t} (${n})`).join(' · '))] : null)) : null,

    h('div', { class: 'brief-end' },
      h('div', { class: 'row actions' },
        h('a', { class: 'btn primary', href: '#/briefing' }, 'Zum Kurzbriefing'),
        h('a', { class: 'btn', href: '#/archiv?g=woche' }, 'Archiv nach Wochen'))));
}

/* ---------- Ansicht: Systemstatus ---------- */

async function viewStatus() {
  const tok = route.seq;
  const [index, state, gl] = await Promise.all([loadIndex(), getJSON('data/state.json').catch(() => null), loadGlossary().catch(() => [])]);
  if (isStale(tok)) return;
  if (!state) return render(h('h1', null, 'Status'), stateBox('Der Status konnte nicht geladen werden.'));
  const names = new Map();
  store.allItems.forEach((i) => names.set(i.source_id, i.source));
  const srcs = Object.entries(state.sources || {}).map(([id, s]) => ({ ...s, id, name: s.name || names.get(id) || id }));
  const ok = srcs.filter((s) => s.ok === true), bad = srcs.filter((s) => s.ok === false), off = srcs.filter((s) => s.ok === null);
  const last = state.last_success ? Date.parse(state.last_success) : 0;
  const ageH = last ? (Date.now() - last) / 3600000 : null;
  const level = ageH == null || ageH > 26 ? 'late' : bad.length ? 'warn' : 'ok';
  const msg = { ok: 'Alles in Ordnung', warn: `Läuft, aber ${bad.length} ${bad.length === 1 ? 'Quelle hat' : 'Quellen haben'} Fehler`, late: 'Der letzte erfolgreiche Lauf ist überfällig' }[level];
  const fmt = (iso) => (iso ? `${new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin' })} Uhr` : 'unbekannt');
  const dup = store.allItems.filter((i) => i.dup_of).length;
  const dates = store.dates;
  const order = (s) => (s.ok === false ? 0 : s.ok === true ? 1 : 2);

  render(
    h('h1', null, 'Status'),
    h('p', { class: 'sub' }, 'Zustand der täglichen Pipeline und der Quellen.'),
    h('div', { class: 'status-banner ' + level, role: 'status' },
      h('strong', null, msg),
      h('span', null, last ? `Letzter erfolgreicher Lauf ${relTime(last)}` : 'Noch kein erfolgreicher Lauf bekannt.'),
      level === 'late' ? h('span', null, 'Mögliche Ursachen: Der Mac war aus, oder die Claude-Anmeldung ist abgelaufen (claude auth login).') : null),

    h('section', { class: 'set-card' }, h('h2', null, 'Lauf'),
      h('dl', { class: 'kv' },
        h('dt', null, 'Erfolgreich'), h('dd', null, fmt(state.last_success)),
        h('dt', null, 'Lauf-Tag'), h('dd', null, state.last_run_date ? state.last_run_date.split('-').reverse().join('.') : 'unbekannt'),
        h('dt', null, 'Zeitplan'), h('dd', null, 'täglich 07:00, beim Anmelden und stündlich'),
        h('dt', null, 'Datenstand'), h('dd', null, fmt(index.updated)))),

    h('section', { class: 'set-card' }, h('h2', null, 'Quellen'),
      h('p', { class: 'set-text' }, `${ok.length} in Ordnung, ${bad.length} mit Fehler, ${off.length} deaktiviert.`),
      bad.length ? h('ul', { class: 'src-list problems' }, bad.map((s) => h('li', null, h('span', null, h('strong', null, s.name), h('br'), h('small', null, s.error || 'Fehler')), h('span', null, s.checked ? relTime(Date.parse(s.checked)) : '')))) : null,
      acc('Alle Quellen anzeigen', false,
        h('ul', { class: 'src-list' }, srcs.slice().sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name, 'de')).map((s) => h('li', null,
          h('span', { class: 'st-name' }, h('i', { class: 'st-dot ' + (s.ok === true ? 'ok' : s.ok === false ? 'fail' : 'off') }), s.name),
          h('span', null, s.ok === null ? 'deaktiviert' : `${s.new ?? 0} neu · ${s.checked ? relTime(Date.parse(s.checked)) : '?'}`)))))),

    h('section', { class: 'set-card' }, h('h2', null, 'Datenbestand'),
      h('dl', { class: 'kv' },
        h('dt', null, 'Meldungen'), h('dd', null, `${store.total || index.items.length} im Archiv; in den letzten Tagen ${index.items.length}, dazu ${dup} Mehrfachmeldungen zusammengeführt`),
        h('dt', null, 'Zeitraum'), h('dd', null, dates.length ? `${fmtShort(dates[dates.length - 1])}${dates[dates.length - 1].slice(0, 4)} bis ${fmtShort(dates[0])}${dates[0].slice(0, 4)} (${dates.length} Tage)` : 'leer'),
        h('dt', null, 'Quellen'), h('dd', null, `${new Set(index.items.map((i) => i.source)).size} mit Meldungen in den letzten Tagen`),
        h('dt', null, 'Glossar'), h('dd', null, `${gl.length} Begriffe`))),

    h('div', { class: 'row actions' }, h('a', { class: 'btn', href: '#/einstellungen' }, 'Zu den Optionen')));
}

/* ---------- Router und Start ---------- */

const TITLES = { heute: 'KI News', archiv: 'Archiv', suche: 'Suche', merkliste: 'Merkliste', einstellungen: 'Optionen', glossar: 'Glossar', briefing: 'Kurzbriefing', woche: 'Wochenbriefing', status: 'Status', aiti: 'AITI', modelle: 'Modelle' };
const pathOf = (hsh) => (hsh || '#/').split('?')[0];
route.seq = 0;

/* Fokus: nach dem Neuzeichnen derselben Seite bleibt er auf dem gleichwertigen Bedienelement (data-key) */
function activeKey() {
  const a = document.activeElement;
  return a && $app.contains(a) && a.dataset && a.dataset.key ? a.dataset.key : null;
}
function refocus(key) {
  if (!key) return false;
  const el = [...$app.querySelectorAll('[data-key]')].find((x) => x.dataset.key === key && !x.disabled);
  if (el) { el.focus({ preventScroll: true }); return true; }
  return false;
}

async function route() {
  touchActive();
  const seq = ++route.seq;
  const curHash = location.hash || '#/';
  const prevHash = store.hashCur;
  const areaOf = (hsh) => (hsh.replace(/^#\//, '').split('?')[0].split('/')[0] || 'heute').replace(/^tag$/, 'heute');
  store.scrollMem = store.scrollMem || {};
  if (prevHash && prevHash !== curHash) {
    store.scrollMem[prevHash] = window.scrollY;
    if (areaOf(prevHash) !== areaOf(curHash)) store.hashPrev = prevHash;
  }
  store.stack = store.stack || [];
  if (store.stack[store.stack.length - 2] === curHash) store.stack.pop();
  else if (store.stack[store.stack.length - 1] !== curHash) store.stack.push(curHash);
  const cameBack = !store.linkNav && !!prevHash && prevHash !== curHash && curHash in store.scrollMem;
  const navigated = !!prevHash && pathOf(prevHash) !== pathOf(curHash);
  const focusKey = activeKey();
  store.hashCur = curHash;
  // Listener der vorigen Ansicht (Tagesauswahl, Teilen, Fortschrittsbalken) beenden
  if (store.viewAbort) store.viewAbort.abort();
  store.viewAbort = new AbortController();
  store.focusDone = false; store.keepPos = false;
  if (!location.hash && getSettings().startBriefing && !store.startDone) { store.startDone = true; history.replaceState(null, '', '#/briefing'); }
  const { parts, q } = parseHash();
  const area = ['archiv', 'suche', 'merkliste', 'einstellungen', 'glossar', 'briefing', 'woche', 'status', 'aiti', 'modelle'].includes(parts[0]) ? parts[0] : 'heute';
  document.querySelectorAll('[data-nav]').forEach((a) => ((a.dataset.nav === (area === 'woche' ? 'briefing' : area) || ((area === 'briefing' || area === 'woche') && a.closest('.tabbar') && a.dataset.nav === 'heute')) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  $app.classList.toggle('mode-week', area === 'woche');
  const isHome = area === 'heute' && parts[0] !== 'tag';
  document.getElementById('topback').hidden = isHome;
  document.body.classList.toggle('has-back', !isHome);
  document.getElementById('gsearch').hidden = area === 'suche' || area === 'modelle' || area === 'glossar' || area === 'briefing' || area === 'woche';
  const keepScroll = ['archiv', 'suche', 'merkliste', 'einstellungen', 'glossar'].includes(area) && route.last === area;
  route.last = area;
  store.renderDay = todayStr();
  try {
    if (area === 'archiv') await viewArchive(q);
    else if (area === 'suche') await viewSearch(q);
    else if (area === 'merkliste') viewFavs(q);
    else if (area === 'einstellungen') await viewSettings(q);
    else if (area === 'glossar') await viewGlossary(q);
    else if (area === 'briefing') await viewBriefing(q);
    else if (area === 'woche') await viewWeek(q);
    else if (area === 'status') await viewStatus();
    else if (area === 'aiti') await viewAiti();
    else if (area === 'modelle') await viewModelle();
    else await viewDay(parts[0] === 'tag' ? parts[1] : null, q);
  } catch (err) {
    console.error(err);
    if (seq === route.seq) render(stateBox('Die Nachrichten konnten nicht geladen werden. Bitte später erneut versuchen.'));
  }
  if (seq !== route.seq) return; // inzwischen weiternavigiert
  document.title = area === 'heute' ? 'KI News' : TITLES[area] + ' | KI News';
  fitCards();
  if (cameBack || store.restore) window.scrollTo(0, store.scrollMem[curHash] || 0);
  else if (!keepScroll && !store.keepPos && !(area === 'glossar' && q.t)) window.scrollTo(0, 0);
  // Fokus und Ansage: gleiches Bedienelement wieder fokussieren, sonst bei neuer Seite auf die Ueberschrift
  if (!refocus(focusKey) && navigated && !store.focusDone) {
    const h1 = $app.querySelector('h1');
    if (h1) { h1.setAttribute('tabindex', '-1'); if (!cameBack) h1.focus({ preventScroll: true }); }
  }
  if (navigated) announce(($app.querySelector('h1') || {}).textContent || TITLES[area]);
  store.linkNav = false; store.restore = false;
}

// Bildschirmleser: Seitenwechsel in einer unsichtbaren Live-Region ansagen
function announce(text) {
  const live = document.getElementById('sr-live');
  if (!live) return;
  live.textContent = '';
  setTimeout(() => { live.textContent = `${text}, Seite geladen`; }, 60);
}

document.getElementById('topback').addEventListener('click', () => {
  if ((store.stack || []).length > 1) history.back(); else location.hash = '#/';
});

/* Sprunglink "Zum Inhalt springen": ohne Hash-Wechsel, sonst wuerde der Router reagieren */
document.getElementById('skip').addEventListener('click', (e) => {
  e.preventDefault();
  const h1 = $app.querySelector('h1');
  const target = h1 || $app;
  target.setAttribute('tabindex', '-1');
  target.focus();
});

/* Schriftgroesse: Faktor zur Grundschrift des Browsers (100 % = Standard dieser App), gespeichert in Prozent */
const FS_STEPS = [75, 81.25, 87.5, 93.75, 100, 106.25, 112.5, 125]; // in Prozent der Browser-Grundschrift
const FS_DEFAULT = matchMedia('(max-width: 719px)').matches ? 87.5 : 93.75;
const $fsDown = document.getElementById('fs-down'), $fsUp = document.getElementById('fs-up');
const fsLabel = (v) => `${Math.round((v / FS_DEFAULT) * 100)} %`;
function getFs() {
  try {
    let v = parseFloat(localStorage.getItem('fs'));
    if (v >= 10 && v <= 24) v = (v / 16) * 100; // frueher in Pixeln gespeichert
    const near = FS_STEPS.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), FS_STEPS[0]);
    if (v && Math.abs(near - v) < 3) return near;
  } catch (e) { /* kein Speicher */ }
  return FS_DEFAULT;
}
let fsNow = getFs();
function applyFs(v) {
  fsNow = v;
  document.documentElement.style.fontSize = v === FS_DEFAULT ? '' : v + '%';
  $fsDown.disabled = v <= FS_STEPS[0];
  $fsUp.disabled = v >= FS_STEPS[FS_STEPS.length - 1];
  $fsDown.title = $fsUp.title = `Schriftgröße ${fsLabel(v)}`;
}
function stepFs(dir) {
  const v = FS_STEPS[Math.min(FS_STEPS.length - 1, Math.max(0, FS_STEPS.indexOf(fsNow) + dir))];
  try { localStorage.setItem('fs', String(v)); } catch (e) { /* privater Modus */ }
  applyFs(v);
  requestAnimationFrame(() => fitCards());
}
$fsDown.addEventListener('click', () => stepFs(-1));
$fsUp.addEventListener('click', () => stepFs(1));
applyFs(fsNow);

/* Darstellung (Hell/Dunkel) */
const ICONS = {
  light: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
};
function currentTheme() {
  return document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}
function paintTheme() {
  const btn = document.getElementById('theme');
  btn.innerHTML = currentTheme() === 'dark' ? ICONS.light : ICONS.dark;
  btn.setAttribute('aria-label', currentTheme() === 'dark' ? 'Helle Darstellung' : 'Dunkle Darstellung');
}
document.getElementById('theme').addEventListener('click', () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch (e) { /* privater Modus */ }
  paintTheme();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paintTheme);
paintTheme();

applySettings();
document.getElementById('gsearch').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('gq');
  const text = input.value.trim();
  input.value = '';
  input.blur();
  go('/suche', { q: text });
});
paintFavCount();
window.addEventListener('storage', (e) => { if (e.key === FAV_KEY) { favMem = null; paintFavCount(); if (route.last === 'merkliste') route(); } });
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('a[href^="#/"]')) store.linkNav = true; }, true);
window.addEventListener('hashchange', route);
route();

/* ---------- Frische Daten: nach Rueckkehr in die App, wieder online oder auf Hinweis des Service Workers ---------- */

/* Holt recent.json am Zwischenspeicher vorbei. Ist der Stand neuer, wird alles ausgetauscht und die Ansicht
   an derselben Stelle neu gezeichnet. Ist nur der Kalendertag weitergerueckt, wird ebenfalls neu gezeichnet,
   damit "Heute" nie den gestrigen Tag meint. */
let freshBusy = false;
async function refreshData(force) {
  if (freshBusy || !navigator.onLine) return;
  if (!force && Date.now() - (refreshData.last || 0) < 60000) { if (store.renderDay && store.renderDay !== todayStr()) redraw(); return; }
  refreshData.last = Date.now();
  freshBusy = true;
  try {
    const r = await getJSON('data/recent.json', true);
    const newer = r.updated && (!store.updated || Date.parse(r.updated) > Date.parse(store.updated));
    if (newer) {
      applyRecent(r);
      putRecent(r);
      await redraw();
      toast('Neue Meldungen geladen');
    } else if (store.renderDay && store.renderDay !== todayStr()) await redraw();
  } catch (e) { /* offline oder Fehler: beim naechsten Mal */ } finally { freshBusy = false; }
}
async function redraw() {
  const y = window.scrollY;
  store.restore = false;
  await route();
  window.scrollTo(0, y);
}
// den frischen Stand auch im Speicher des Service Workers ablegen, damit der naechste Start ihn sofort hat
async function putRecent(r) {
  try { (await swCache()).put(new Request('data/recent.json'), new Response(JSON.stringify(r), { headers: { 'Content-Type': 'application/json' } })); } catch (e) { /* kein Service Worker */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshData(); });
window.addEventListener('online', () => refreshData(true));

/* ---------- Offline ---------- */
(function () {
  const banner = document.getElementById('offline');
  const paint = () => {
    banner.hidden = navigator.onLine;
    // mitlaufende Leisten unter dem Kopf ruecken um die Hoehe des Hinweises nach unten
    document.documentElement.style.setProperty('--offline-h', banner.hidden ? '0px' : banner.offsetHeight + 'px');
  };
  window.addEventListener('online', paint);
  window.addEventListener('offline', paint);
  paint();
  if ('serviceWorker' in navigator) {
    // Hinweis des Service Workers auf neue Daten: hoechstens alle 30 Sekunden auffrischen, ein spaeter Hinweis wird nachgeholt
    let lastRun = 0, pending = null;
    const run = () => { pending = null; lastRun = Date.now(); refreshData(true); };
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (!e.data || e.data.type !== 'data-updated') return;
      const wait = 30000 - (Date.now() - lastRun);
      if (wait <= 0) run();
      else if (!pending) pending = setTimeout(run, wait);
    });
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { /* z. B. privater Modus */ }); });
  }
})();

/* ---------- Neue Version erkennen ---------- */
(function () {
  let last = 0;
  function showUpdate() {
    if (document.getElementById('update')) return;
    const bar = h('button', { id: 'update', class: 'update-bar', type: 'button' }, 'Neue Version verfügbar. Tippen zum Aktualisieren');
    bar.addEventListener('click', async () => {
      try { const regs = await navigator.serviceWorker.getRegistrations(); await Promise.all(regs.map((r) => r.update())); } catch (e) { /* ignorieren */ }
      location.reload();
    });
    document.body.prepend(bar);
  }
  async function check() {
    if (Date.now() - last < 120000 || !navigator.onLine) return;
    last = Date.now();
    try {
      const html = await (await fetch('index.html', { cache: 'no-store' })).text();
      const m = /app\.js\?v=(\d+)/.exec(html);
      if (m && Number(m[1]) > Number(BUILD)) showUpdate();
    } catch (e) { /* offline oder Fehler: nichts tun */ }
  }
  window.addEventListener('load', check);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
})();
