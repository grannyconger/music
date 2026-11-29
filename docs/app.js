'use strict';
/* Listening History - single-page explorer for Spotify Extended Streaming History.
   One copy serves everyone: each person's page (docs/<id>/index.html) sets window.PERSON = {id, name}.
   Data: data/<id>/bundle.bin (encrypted; opened with lock.js) holding meta, library, plays (columnar), art, similar. */

// ---------------------------------------------------------------- utilities
const $ = (s, el = document) => el.querySelector(s);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtInt = n => Math.round(n).toLocaleString('en-US');
const pct = (x, d = 0) => (isFinite(x) ? (x * 100).toFixed(d) : '0') + '%';
function fmtH(sec) {
  const h = sec / 3600;
  if (h < 1) return Math.round(sec / 60) + ' min';
  if (h < 10) return h.toFixed(1) + ' h';
  return fmtInt(h) + ' h';
}
const fmtHnum = sec => { const h = sec / 3600; return h === 0 ? '0' : h < 10 ? h.toFixed(1) : fmtInt(h); };
const dateOf = t => new Date(t * 1000);
function fmtDate(t) { if (!isFinite(t)) return '–'; const d = dateOf(t); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; }
const fmtDay = day => fmtDate(day * 86400);
function fmtTime(t) { const d = dateOf(t); let h = d.getUTCHours(); const m = d.getUTCMinutes(); const ap = h < 12 ? 'am' : 'pm'; h = h % 12 || 12; return `${h}:${String(m).padStart(2, '0')} ${ap}`; }
const hourLabel = h => (h % 12 || 12) + (h < 12 ? 'a' : 'p');
const PERSON = window.PERSON || { id: 'brian', name: 'Brian' };
// Saved choices are per person (lh:<id>:<name>), so friends sharing a device don't overwrite each other.
// The light/dark choice (lh-theme) stays shared by the whole device.
const store = {
  key: k => 'lh:' + PERSON.id + ':' + k.replace(/^lh-/, ''),
  get(k, d) { try { const v = localStorage.getItem(this.key(k)); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(this.key(k), JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
};
(function migrateOldKeys() { // before the site had several people, Brian's choices were saved without a person
  if (PERSON.id !== 'brian') return;
  try { ['lh-personal', 'lh-rules', 'lh-year', 'lh-spotify'].forEach(k => { const v = localStorage.getItem(k); if (v != null) { if (localStorage.getItem(store.key(k)) == null) localStorage.setItem(store.key(k), v); localStorage.removeItem(k); } }); } catch (e) { /* storage unavailable */ }
})();
const initials = s => esc(String(s || '?').replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '♪');
const debounce = (fn, ms) => { let id; return (...a) => { clearTimeout(id); id = setTimeout(() => fn(...a), ms); }; };

// ---------------------------------------------------------------- state
const D = {};          // meta, lib, art
const P = {};          // decoded play columns
const F = { personal: store.get('lh-personal', true), rules: store.get('lh-rules', null), year: store.get('lh-year', 'all') };
const KIND = { MUSIC: 0, POD: 1, BOOK: 2 };
let REASON = {};

async function load(key, onProgress) {
  const b = await Lock.open(PERSON.id, key, onProgress);
  if (!b || b.person !== PERSON.id || !b.meta || !b.library || !b.plays) throw new Lock.LockError('format', 'This page\'s data looks incomplete. Reload to try again.');
  const meta = b.meta, lib = b.library, plays = b.plays, art = b.art || {};
  if (b.similar) D.sim = b.similar;
  D.meta = meta; D.lib = lib; D.art = Object.assign({ albums: {}, artists: {}, shows: {}, books: {} }, art);
  meta.reasons.forEach((r, i) => { REASON[r] = i; });
  if (!F.rules) F.rules = Object.fromEntries(meta.rules.map(r => [r.id, r.enabled]));
  meta.rules.forEach(r => { if (!(r.id in F.rules)) F.rules[r.id] = r.enabled; });
  decode(plays);
}

function decode(pl) {
  const n = pl.t.length; P.n = n;
  P.t = new Float64Array(n); let acc = 0;
  for (let i = 0; i < n; i++) { acc += pl.t[i]; P.t[i] = acc; }
  P.s = Int32Array.from(pl.s); P.k = Uint8Array.from(pl.k); P.i = Int32Array.from(pl.i);
  P.rs = Uint8Array.from(pl.rs); P.re = Uint8Array.from(pl.re);
  P.f = Uint8Array.from(pl.f); P.x = Int32Array.from(pl.x);
  P.day = new Int32Array(n); P.year = new Uint16Array(n); P.mon = new Uint8Array(n); P.hour = new Uint8Array(n); P.dow = new Uint8Array(n);
  P.artist = new Int32Array(n); P.album = new Int32Array(n); P.show = new Int32Array(n);
  const ymCache = new Map(); const T = D.lib.tracks, E = D.lib.episodes;
  P.byDay = new Map();
  for (let p = 0; p < n; p++) {
    const t = P.t[p], day = Math.floor(t / 86400);
    P.day[p] = day; P.hour[p] = Math.floor((t - day * 86400) / 3600); P.dow[p] = ((day % 7) + 10) % 7; // 1970-01-01 was Thursday
    let ym = ymCache.get(day);
    if (!ym) { const d = new Date(day * 864e5); ym = [d.getUTCFullYear(), d.getUTCMonth()]; ymCache.set(day, ym); }
    P.year[p] = ym[0]; P.mon[p] = ym[1];
    const k = P.k[p], it = P.i[p];
    P.artist[p] = k === 0 ? T[it][1] : -1; P.album[p] = k === 0 ? T[it][2] : -1; P.show[p] = k === 1 ? E[it][1] : -1;
    let arr = P.byDay.get(day); if (!arr) P.byDay.set(day, arr = []); arr.push(p);
  }
  P.years = [...new Set(P.year)].sort((a, b) => a - b);
}

// ---------------------------------------------------------------- filters & memo
function ruleMask() { let m = 0; for (const r of D.meta.rules) if (F.rules[r.id]) m |= 1 << r.bit; return m; }
const effMask = () => (F.personal ? ruleMask() : 0);

// My groups: artists a person chose to hide, saved on this device (lh:<id>:groups) and applied
// instantly, no rebuild. Artists are kept by name so groups survive a fresh export.
// Shape: [{ id, name, on, artists: [name] }]
let GROUPS = (() => { const g = store.get('lh-groups', []); return Array.isArray(g) ? g.filter(x => x && Array.isArray(x.artists)) : []; })();
let GVER = 0, GSET = null, AIDX = null;
const liveGroups = () => (F.personal ? GROUPS.filter(g => g.on && g.artists.length) : []);
const artistIndex = () => AIDX || (AIDX = new Map(D.lib.artists.map((a, j) => [a, j])));
function groupSet() { // 1 for each artist hidden by a group that is on
  if (GSET) return GSET;
  const s = new Uint8Array(D.lib.artists.length), idx = artistIndex();
  liveGroups().forEach(g => g.artists.forEach(n => { const j = idx.get(n); if (j != null) s[j] = 1; }));
  return (GSET = s);
}
function saveGroups() { store.set('lh-groups', GROUPS); GVER++; GSET = null; }
/** how many filters are on: build rules plus My groups */
const filtersOn = () => (F.personal ? D.meta.rules.filter(r => F.rules[r.id]).length + liveGroups().length : 0);

const memoStore = new Map();
function memo(name, fn, withYear = true, year = F.year) {
  const key = `${name}|${effMask()}|${F.personal ? GVER : 0}|${withYear ? year : '*'}`;
  if (!memoStore.has(key)) memoStore.set(key, fn());
  return memoStore.get(key);
}
/** active: personal filter only (all years) */
const active = () => memo('active', () => {
  const m = effMask(), g = liveGroups().length ? groupSet() : null, a = new Uint8Array(P.n);
  for (let p = 0; p < P.n; p++) a[p] = (P.x[p] & m) || (g && P.artist[p] >= 0 && g[P.artist[p]]) ? 0 : 1;
  return a;
}, false);
/** scope: personal filter + global year filter (or a given year) */
function scope(year = F.year) {
  return memo('scope', () => {
    const a = active(); if (year === 'all') return a;
    const s = new Uint8Array(P.n);
    if (year === EARLY) { const c = earlyCut(); for (let p = 0; p < P.n; p++) s[p] = a[p] && P.year[p] < c ? 1 : 0; return s; }
    const y = +year; for (let p = 0; p < P.n; p++) s[p] = a[p] && P.year[p] === y ? 1 : 0; return s;
  }, true, year);
}
function scopeLabel(useYear = true) {
  const parts = [useYear && F.year !== 'all' ? String(F.year) : 'All years'];
  const on = D.meta.rules.filter(r => F.rules[r.id]).length;
  parts.push(F.personal ? 'personal listening' : 'everything');
  return parts.join(' · ');
}

// ---------------------------------------------------------------- aggregation
function itemStats(year = F.year) {
  return memo('items', () => {
    const sc = scope(year), L = D.lib;
    const mk = len => ({ secs: new Float64Array(len), plays: new Int32Array(len), first: new Float64Array(len).fill(Infinity), last: new Float64Array(len).fill(-Infinity) });
    const S = { tracks: mk(L.tracks.length), artists: mk(L.artists.length), albums: mk(L.albums.length), shows: mk(L.shows.length), episodes: mk(L.episodes.length), books: mk(L.books.length) };
    const add = (o, j, p) => { o.secs[j] += P.s[p]; if (P.s[p] >= 30) o.plays[j]++; if (P.t[p] < o.first[j]) o.first[j] = P.t[p]; if (P.t[p] > o.last[j]) o.last[j] = P.t[p]; };
    let total = 0, music = 0, pod = 0, book = 0, plays = 0; const days = new Set(); let first = Infinity;
    for (let p = 0; p < P.n; p++) {
      if (!sc[p]) continue;
      const s = P.s[p]; total += s; if (s >= 30) plays++; days.add(P.day[p]); if (P.t[p] < first) first = P.t[p];
      const k = P.k[p], it = P.i[p];
      if (k === 0) { music += s; add(S.tracks, it, p); add(S.artists, P.artist[p], p); add(S.albums, P.album[p], p); }
      else if (k === 1) { pod += s; add(S.episodes, it, p); add(S.shows, P.show[p], p); }
      else if (k === 2) { book += s; add(S.books, it, p); }
    }
    S.totals = { total, music, pod, book, plays, days: days.size, first };
    return S;
  }, true, year);
}
function topN(arr, n, filter) {
  const idx = []; for (let j = 0; j < arr.length; j++) if (arr[j] > 0 && (!filter || filter(j))) idx.push(j);
  idx.sort((a, b) => arr[b] - arr[a]); return idx.slice(0, n);
}
const allTime = () => itemStats('all');
function artistTopAlbum(ai) {
  const S = memo('artistTopAlbum', () => {
    const st = allTime(), best = new Int32Array(D.lib.artists.length).fill(-1), bestS = new Float64Array(D.lib.artists.length);
    D.lib.albums.forEach((al, j) => { const s = st.albums.secs[j]; if (s > bestS[al[1]] && D.art.albums[j]) { bestS[al[1]] = s; best[al[1]] = j; } });
    return best;
  }, false);
  return S[ai];
}

// ---------------------------------------------------------------- art helpers
function img(url, label, cls = '') {
  return url ? `<img class="art ${cls}" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="art ${cls}" aria-hidden="true">${initials(label)}</span>`;
}
const albumUrl = j => D.art.albums[j];
const trackUrl = ti => albumUrl(D.lib.tracks[ti][2]);
function artistUrl(ai) { if (D.art.artists[ai]) return D.art.artists[ai]; const a = artistTopAlbum(ai); return a >= 0 ? albumUrl(a) : null; }
const showUrl = si => D.art.shows[si];
// a larger copy of the same picture for full-width use (Deezer and Spotify serve bigger sizes at the same path)
const bigUrl = u => u ? u.replace(/\/\d+x\d+-000000-80-0-0\.jpg$/, '/1000x1000-000000-80-0-0.jpg').replace('ab67616d00001e02', 'ab67616d0000b273') : u;
const bookUrl = bi => D.art.books[bi];
const artistLink = ai => `<a href="#/artist/${ai}">${esc(D.lib.artists[ai])}</a>`;
const trackLink = ti => `<a href="#/track/${ti}">${esc(D.lib.tracks[ti][0])}</a>`;
function playLabel(p) {
  const k = P.k[p], it = P.i[p], L = D.lib;
  if (k === 0) return { title: L.tracks[it][0], sub: L.artists[L.tracks[it][1]], url: trackUrl(it), href: `#/track/${it}`, subHref: `#/artist/${L.tracks[it][1]}` };
  if (k === 1) return { title: L.episodes[it][0], sub: L.shows[L.episodes[it][1]], url: showUrl(L.episodes[it][1]), href: '#/podcasts' };
  if (k === 2) return { title: L.books[it][0], sub: 'Audiobook', url: bookUrl(it), href: '#/podcasts' };
  return { title: 'Unknown item', sub: '', url: null };
}

// ---------------------------------------------------------------- tooltip
const tipEl = () => $('#tip');
const tip = {
  show(html, ev) { const t = tipEl(); t.innerHTML = html; t.hidden = false; this.move(ev); },
  move(ev) {
    const t = tipEl(); if (t.hidden) return;
    const r = t.getBoundingClientRect(); let x = ev.clientX + 14, y = ev.clientY + 14;
    if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 14;
    t.style.left = Math.max(8, x) + 'px'; t.style.top = Math.max(8, y) + 'px';
  },
  hide() { tipEl().hidden = true; },
};
const tipRows = rows => rows.map(([k, v]) => `<div class="row"><span class="k">${esc(k)}</span><span class="num">${esc(v)}</span></div>`).join('');

// ---------------------------------------------------------------- chart primitives
function frame(el, height, m) {
  el.innerHTML = '';
  const w = Math.max(280, el.clientWidth || 600);
  const svg = d3.select(el).append('svg').attr('width', w).attr('height', height);
  const g = svg.append('g').attr('transform', `translate(${m.l},${m.t})`);
  return { svg, g, w, iw: w - m.l - m.r, ih: height - m.t - m.b };
}
// rounded top, square bottom (data-end rounded, anchored to baseline)
function barPath(x, y, w, h, r = 4) {
  if (h <= 0 || w <= 0) return '';
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
function hbarPath(x, y, w, h, r = 4) {
  if (h <= 0 || w <= 0) return '';
  r = Math.min(r, h / 2, w);
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}
function dataTable(el, headers, rows) {
  const d = document.createElement('details'); d.className = 'data-table';
  d.innerHTML = `<summary>Show data table</summary><div class="table-wrap"><table class="tbl"><thead><tr>${headers.map((h, i) => `<th class="${i ? 'r' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td class="${i ? 'r' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  el.after(d);
}
function yAxis(g, y, iw, fmt, ticks = 4) {
  g.append('g').attr('class', 'gridline').call(d3.axisLeft(y).ticks(ticks).tickSize(-iw).tickFormat(fmt)).call(s => s.select('.domain').remove()).call(s => s.selectAll('line').attr('stroke', 'var(--grid)')).call(s => s.selectAll('text').attr('x', -6));
}
/** Vertical bar chart. data: [{key,label,value,tip}] */
function barChart(el, { data, height = 220, fmt = v => fmtInt(v), color = 'var(--series-1)', onClick, highlight, labelEvery, tableHeaders }) {
  const m = { t: 10, r: 8, b: 26, l: 46 };
  const { g, iw, ih } = frame(el, height, m);
  const x = d3.scaleBand().domain(data.map(d => d.key)).range([0, iw]).paddingInner(data.length > 60 ? 0.12 : 0.22).paddingOuter(0.05);
  const y = d3.scaleLinear().domain([0, d3.max(data, d => d.value) || 1]).nice().range([ih, 0]);
  yAxis(g, y, iw, fmt);
  const every = labelEvery || Math.max(1, Math.ceil(data.length * 34 / iw));
  g.append('g').attr('transform', `translate(0,${ih})`).selectAll('text').data(data.filter((d, i) => i % every === 0)).join('text')
    .attr('x', d => x(d.key) + x.bandwidth() / 2).attr('y', 16).attr('text-anchor', 'middle').text(d => d.label);
  g.append('line').attr('x1', 0).attr('x2', iw).attr('y1', ih).attr('y2', ih).attr('stroke', 'var(--axis)');
  const bars = g.selectAll('.b').data(data).join('g').attr('class', 'b');
  bars.append('path').attr('d', d => barPath(x(d.key), y(d.value), x.bandwidth(), ih - y(d.value), Math.min(4, x.bandwidth() / 2)))
    .attr('fill', d => (highlight != null && d.key !== highlight ? 'var(--axis)' : color));
  bars.append('rect').attr('x', d => x(d.key) - x.step() * x.paddingInner() / 2).attr('width', x.step()).attr('y', 0).attr('height', ih).attr('fill', 'transparent')
    .style('cursor', onClick ? 'pointer' : 'default')
    .on('mouseenter', (ev, d) => tip.show(d.tip || `<b>${esc(d.label)}</b><br>${esc(fmt(d.value))}`, ev)).on('mousemove', ev => tip.move(ev)).on('mouseleave', () => tip.hide())
    .on('click', (ev, d) => { tip.hide(); onClick && onClick(d); });
  dataTable(el, tableHeaders || ['', 'Value'], data.map(d => [d.full || d.label, fmt(d.value)]));
}
/** Stacked vertical bars. keys: [{key,label,color}], data: [{key,label,values:{}}] */
function stackedBars(el, { keys, data, height = 240, fmt = v => fmtInt(v), onClick, highlight }) {
  const legend = document.createElement('div'); legend.className = 'legend';
  legend.innerHTML = keys.map(k => `<span><i style="background:${k.color}"></i>${esc(k.label)}</span>`).join('');
  el.before(legend);
  const m = { t: 10, r: 8, b: 26, l: 46 };
  const { g, iw, ih } = frame(el, height, m);
  const x = d3.scaleBand().domain(data.map(d => d.key)).range([0, iw]).paddingInner(0.25).paddingOuter(0.05);
  const tot = d => keys.reduce((s, k) => s + (d.values[k.key] || 0), 0);
  const y = d3.scaleLinear().domain([0, d3.max(data, tot) || 1]).nice().range([ih, 0]);
  yAxis(g, y, iw, fmt);
  g.append('g').selectAll('text').data(data).join('text').attr('x', d => x(d.key) + x.bandwidth() / 2).attr('y', ih + 16).attr('text-anchor', 'middle').text(d => d.label);
  g.append('line').attr('x1', 0).attr('x2', iw).attr('y1', ih).attr('y2', ih).attr('stroke', 'var(--axis)');
  data.forEach(d => {
    let base = 0; const segs = keys.filter(k => (d.values[k.key] || 0) > 0);
    segs.forEach((k, si) => {
      const v = d.values[k.key], y0 = y(base), y1 = y(base + v), top = si === segs.length - 1;
      const h = Math.max(0, y0 - y1 - (si > 0 ? 2 : 0)); // 2px surface gap between segments
      g.append('path').attr('d', top ? barPath(x(d.key), y1, x.bandwidth(), h) : `M${x(d.key)},${y1}h${x.bandwidth()}v${h}h${-x.bandwidth()}Z`)
        .attr('fill', highlight != null && highlight !== d.key ? 'var(--axis)' : k.color);
      base += v;
    });
  });
  g.selectAll('.hit').data(data).join('rect').attr('class', 'hit').attr('x', d => x(d.key)).attr('width', x.bandwidth()).attr('y', 0).attr('height', ih).attr('fill', 'transparent')
    .style('cursor', onClick ? 'pointer' : 'default')
    .on('mouseenter', (ev, d) => tip.show(`<b>${esc(d.label)}</b>${tipRows(keys.map(k => [k.label, fmt(d.values[k.key] || 0)]).concat([['Total', fmt(tot(d))]]))}`, ev))
    .on('mousemove', ev => tip.move(ev)).on('mouseleave', () => tip.hide()).on('click', (ev, d) => { tip.hide(); onClick && onClick(d); });
  dataTable(el, [''].concat(keys.map(k => k.label)), data.map(d => [d.label].concat(keys.map(k => fmt(d.values[k.key] || 0)))));
}
/** Multi-line chart with crosshair. series: [{name,color,values:[y per x]}], xLabels */
function lineChart(el, { series, xLabels, height = 240, fmt = v => fmtInt(v), yDomain }) {
  if (series.length > 1) {
    const legend = document.createElement('div'); legend.className = 'legend';
    legend.innerHTML = series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('');
    el.before(legend);
  }
  const m = { t: 12, r: series.length <= 4 && series.length > 1 ? 110 : 16, b: 26, l: 46 };
  const { g, iw, ih } = frame(el, height, m);
  const x = d3.scalePoint().domain(d3.range(xLabels.length)).range([0, iw]).padding(0.3);
  const y = d3.scaleLinear().domain(yDomain || [0, d3.max(series, s => d3.max(s.values)) || 1]).nice().range([ih, 0]);
  yAxis(g, y, iw, fmt);
  const every = Math.max(1, Math.ceil(xLabels.length * 40 / iw));
  g.append('g').selectAll('text').data(xLabels.map((l, i) => [l, i]).filter(([, i]) => i % every === 0)).join('text')
    .attr('x', d => x(d[1])).attr('y', ih + 16).attr('text-anchor', 'middle').text(d => d[0]);
  const line = d3.line().defined(v => v != null && isFinite(v)).x((v, i) => x(i)).y(v => y(v)).curve(d3.curveMonotoneX);
  const labels = [];
  series.forEach(s => {
    g.append('path').attr('d', line(s.values)).attr('fill', 'none').attr('stroke', s.color).attr('stroke-width', 2);
    if (series.length > 1 && series.length <= 4) {
      let li = s.values.length - 1; while (li > 0 && (s.values[li] == null || !isFinite(s.values[li]))) li--;
      labels.push({ x: x(li) + 8, y: y(s.values[li]) + 4, name: s.name });
    }
  });
  labels.sort((a, b) => a.y - b.y); // nudge direct labels apart so they never collide
  for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 14) labels[i].y = labels[i - 1].y + 14;
  labels.forEach(l => g.append('text').attr('class', 'lbl').attr('x', l.x).attr('y', l.y).text(l.name));
  const cross = g.append('line').attr('y1', 0).attr('y2', ih).attr('stroke', 'var(--axis)').style('display', 'none');
  const dots = g.selectAll('.dot').data(series).join('circle').attr('r', 4).attr('fill', s => s.color).attr('stroke', 'var(--surface-1)').attr('stroke-width', 2).style('display', 'none');
  g.append('rect').attr('width', iw).attr('height', ih).attr('fill', 'transparent')
    .on('mousemove', ev => {
      const [mx] = d3.pointer(ev); let i = Math.round((mx - x(0)) / (x.step() || 1)); i = Math.max(0, Math.min(xLabels.length - 1, i));
      cross.style('display', null).attr('x1', x(i)).attr('x2', x(i));
      dots.style('display', s => (s.values[i] == null ? 'none' : null)).attr('cx', x(i)).attr('cy', s => y(s.values[i] ?? 0));
      tip.show(`<b>${esc(xLabels[i])}</b>${tipRows(series.map(s => [s.name, s.values[i] == null ? '–' : fmt(s.values[i])]))}`, ev);
    })
    .on('mouseleave', () => { cross.style('display', 'none'); dots.style('display', 'none'); tip.hide(); });
  dataTable(el, [''].concat(series.map(s => s.name)), xLabels.map((l, i) => [l].concat(series.map(s => (s.values[i] == null ? '–' : fmt(s.values[i]))))));
}
const SEQ = ['var(--seq-0)', 'var(--seq-1)', 'var(--seq-2)', 'var(--seq-3)', 'var(--seq-4)', 'var(--seq-5)', 'var(--seq-6)'];
function seqScale(thresholds) { return v => { if (!v) return SEQ[0]; let i = 0; while (i < thresholds.length && v >= thresholds[i]) i++; return SEQ[Math.min(SEQ.length - 1, i + 1)]; }; }
function seqLegend(thresholds, fmt) {
  const parts = [`<span>less</span>`, `<i style="background:${SEQ[1]}"></i>`];
  thresholds.forEach((t, i) => parts.push(`<i style="background:${SEQ[i + 2]}" title="≥ ${esc(fmt(t))}"></i>`));
  parts.push('<span>more</span>');
  return `<div class="cal-scale">${parts.join('')}</div>`;
}

// ---------------------------------------------------------------- layout helpers
const view = () => $('#view');
const tile = (v, l, s = '') => `<div class="tile"><div class="v num">${v}</div><div class="l">${l}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
const ARROW_SVG = '<svg class="arrow" viewBox="0 0 32 32" width="36" height="36" aria-hidden="true"><path d="M6 16h20M18 8l8 8-8 8" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="square"/></svg>';
const PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" width="14" height="14"><path d="M7 4.5v15a1 1 0 0 0 1.53.85l12-7.5a1 1 0 0 0 0-1.7l-12-7.5A1 1 0 0 0 7 4.5Z" fill="currentColor"/></svg>';
function playBtn(type, id, label) {
  return id ? `<button class="play" type="button" data-play="${type}:${esc(id)}" aria-label="Play ${esc(label)}">${PLAY_SVG}</button>` : '';
}
/** song row: cover, title (link), artist (link), detail, play button */
function songRow(t, detail, n) {
  const [name, ai, , id] = D.lib.tracks[t];
  return `<li class="song">${n != null ? `<span class="n">${n}</span>` : ''}${img(trackUrl(t), name, 'sm')}<div class="who"><div><div class="t">${trackLink(t)}</div><div class="a">${artistLink(ai)}</div></div></div><span class="v">${esc(detail)}</span>${playBtn('track', id, name + ' by ' + D.lib.artists[ai])}</li>`;
}
function rankList(items) {
  return `<ol class="rank-list">${items.map((it, i) => `<li><span class="n">${i + 1}</span>${img(it.url, it.title, it.round ? 'sm round' : 'sm')}<div class="who"><div><div class="t">${it.titleHtml || esc(it.title)}</div>${it.sub ? `<div class="a">${it.subHtml || esc(it.sub)}</div>` : ''}</div></div><span class="v">${esc(it.value)}</span>${it.play || ''}</li>`).join('')}</ol>`;
}
function topArtistsList(st, n = 10) {
  return rankList(topN(st.artists.secs, n).map(a => ({ url: artistUrl(a), title: D.lib.artists[a], titleHtml: artistLink(a), value: fmtH(st.artists.secs[a]), round: true })));
}
function topSongsList(st, n = 10) {
  return `<ol class="rank-list">${topN(st.tracks.plays, n).map((t, i) => songRow(t, fmtInt(st.tracks.plays[t]) + ' plays', i + 1)).join('')}</ol>`;
}
/** Portrait grid. items: [{a (artist idx) | img, name, nameHtml, cap (html)}] */
function portraits(items, cls = '') {
  return `<ul class="portraits ${cls}">${items.map(it => {
    const url = it.a != null ? artistUrl(it.a) : it.img, name = it.a != null ? D.lib.artists[it.a] : it.name;
    const long = String(name).split(/\s+/).some(w => w.length > 11);
    return `<li class="${long ? 'long' : ''}"><figure>${url ? `<img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ph" aria-hidden="true">${initials(name)}</span>`}<figcaption><span class="t">${it.nameHtml || (it.a != null ? artistLink(it.a) : esc(name))}</span>${it.cap ? `<span class="c">${it.cap}</span>` : ''}</figcaption></figure></li>`;
  }).join('')}</ul>`;
}
const artistPortraits = (list, capFn, cls) => portraits(list.map(a => ({ a, cap: capFn ? capFn(a) : '' })), cls);
/** A superlative: big square cover, gold label, title, detail, play */
function superlative(label, t, detail, album) {
  const [name, ai, al, id] = D.lib.tracks[t];
  const title = album ? esc(D.lib.albums[al][0]) : trackLink(t);
  const ans = album ? `by ${artistLink(ai)}, most played song ${trackLink(t)}` : `${artistLink(ai)}${detail ? `, ${esc(detail)}` : ''}`;
  return `<div class="sup">${img(album ? albumUrl(al) : trackUrl(t), name, 'sup-art')}<div class="sup-txt"><h4 class="sup-l">${esc(label)}</h4><p class="sup-t">${title}</p><p class="sup-d">${ans}</p></div>${playBtn('track', id, name + ' by ' + D.lib.artists[ai])}</div>`;
}
/** The first few songs of a list as big covers, so lists open with music, not rows */
/** Eras' form: a book's contents page. Number, title and artist, a dotted gold leader, the count where a page
    number would be, and a small play control. rows: [[track, value, unit]] */
function toc(rows) {
  return `<ol class="toc">${rows.map(([t, v, unit], i) => { const [name, ai, , id] = D.lib.tracks[t];
    return `<li><span class="toc-n">${i + 1}</span>${img(trackUrl(t), name, 'sm toc-art')}<span class="toc-t"><span class="t">${trackLink(t)}</span> <span class="a">${artistLink(ai)}</span></span><span class="toc-lead" aria-hidden="true"></span><span class="toc-v${unit ? '' : ' long'}">${esc(v)}${unit ? `<small> ${esc(unit)}</small>` : ''}</span>${playBtn('track', id, name + ' by ' + D.lib.artists[ai])}</li>`; }).join('')}</ol>`;
}
/** The frontispiece: one large cover opening a volume, with its title set beside it */
function frontis(t, detail) {
  const [name, ai, , id] = D.lib.tracks[t];
  return `<div class="frontis">${id ? `<button class="cover-play" type="button" data-play="track:${esc(id)}" aria-label="Play ${esc(name)}">${img(trackUrl(t), name, 'big')}<span class="cover-btn" aria-hidden="true">${PLAY_SVG}</span></button>` : img(trackUrl(t), name, 'big')}
    <div><p class="frontis-l">The song of the era</p><p class="frontis-t">${trackLink(t)}</p><p class="frontis-d">${artistLink(ai)}, ${esc(detail)}</p></div></div>`;
}
/** Binges' form: the repeat counter. Covers stamped with how many times you played them; the biggest binge takes
    a double-size spot. rows: [[track, plays]] */
function counters(rows) {
  return `<ol class="counters">${rows.map(([t, n]) => { const [name, ai, , id] = D.lib.tracks[t];
    const art = id ? `<button class="cover-play" type="button" data-play="track:${esc(id)}" aria-label="Play ${esc(name)}, ${n} plays">${img(trackUrl(t), name, 'big')}<span class="cover-btn" aria-hidden="true">${PLAY_SVG}</span></button>` : img(trackUrl(t), name, 'big');
    return `<li><div class="ctr-art">${art}<span class="ctr" aria-hidden="true"><small>×</small>${fmtInt(n)}</span></div><span class="t">${trackLink(t)}</span><span class="a">${artistLink(ai)}</span></li>`; }).join('')}</ol>`;
}
/** Patterns' form: lists you can measure. Each row carries a bar for its share (r from 0 to 1). With half=true a
    mark sits at 50%, for the play-to-the-end vs skip comparison. */
function meterList(items, half = false) {
  return `<ol class="meters${half ? ' half' : ''}">${items.map(it => `<li class="${it.kind || ''}">${img(it.url, it.title, it.round ? 'sm round' : 'sm')}<div class="who"><div><div class="t">${it.titleHtml || esc(it.title)}</div>${it.sub ? `<div class="a">${it.subHtml || esc(it.sub)}</div>` : ''}</div></div>
    <span class="meter" aria-hidden="true"><i style="width:${(Math.max(0, Math.min(1, it.r)) * 100).toFixed(1)}%"></i></span><span class="v">${esc(it.value)}</span></li>`).join('')}</ol>`;
}
function coverRow(tracks, detailFn) {
  return `<ul class="cover-row">${tracks.map((t, i) => { const [name, ai, , id] = D.lib.tracks[t]; return `<li>${id ? `<button class="cover-play" type="button" data-play="track:${esc(id)}" aria-label="Play ${esc(name)}">${img(trackUrl(t), name, 'big')}<span class="cover-btn" aria-hidden="true">${PLAY_SVG}</span></button>` : img(trackUrl(t), name, 'big')}<span class="t">${trackLink(t)}</span><span class="a">${artistLink(ai)}${detailFn ? `<br>${esc(detailFn(t, i))}` : ''}</span></li>`; }).join('')}</ul>`;
}
const embed = (type, id) => id ? `<iframe class="embed" src="https://open.spotify.com/embed/${type}/${esc(id)}?utm_source=generator" loading="lazy" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" title="Spotify player"></iframe>` : '';
const storyYears = () => memo('storyYears', () => P.years.filter(y => itemStats(y).totals.music > 20 * 3600), false);
/** Years before the first full Story year are too thin for a page each; for a person whose settings name it
 *  (early_label, e.g. "Middle school") they make one early chapter */
const EARLY = 'early';
const earlyCut = () => storyYears()[0] ?? -Infinity;
const earlyYears = () => memo('earlyYears', () => P.years.filter(y => y < earlyCut() && itemStats(y).totals.music > 0), false);
const hasEarly = () => !!D.meta.early_label && earlyYears().length > 0 && itemStats(EARLY).totals.music > 2 * 3600;
const earlyLabel = () => D.meta.early_label;
const earlySpan = () => { const e = earlyYears(), a = e[0], b = e[e.length - 1]; return a === b ? String(a) : `${a}–${String(b).slice(-2)}`; };
const inYear = (p, Y) => Y === EARLY ? P.year[p] < earlyCut() : P.year[p] === Y;
function yearPicker(cur, onPick, includeAll = true) {
  const ys = storyYears();
  const html = `<nav class="picker" aria-label="Year">${includeAll ? `<button type="button" data-y="all" class="${cur === 'all' ? 'on' : ''}">All years</button>` : ''}${ys.map(y => `<button type="button" data-y="${y}" class="${+cur === y ? 'on' : ''}">${y}</button>`).join('')}</nav>`;
  return { html, bind: root => root.querySelectorAll('.picker [data-y]').forEach(b => b.onclick = () => onPick(b.dataset.y === 'all' ? 'all' : +b.dataset.y)) };
}
function filterNote() {
  const on = D.meta.rules.filter(r => F.rules[r.id]), mine = liveGroups();
  if (!F.personal || (!on.length && !mine.length)) return 'Showing everything you played.';
  const genres = on.filter(r => r.group === 'genre').map(r => r.short || r.label.toLowerCase());
  const parts = [];
  if (genres.length) parts.push(`${genres.join(' or ')} artists`);
  if (mine.length) parts.push(mine.length === 1 ? `your “${mine[0].name}” group` : `${mine.length} of your groups`);
  return `Showing your personal listening${parts.length ? `, without ${parts.join(' or ')}` : ''}.`;
}
const lastT = () => P.t[P.n - 1];
const monthName = t => `${MONTH[dateOf(t).getUTCMonth()]} ${dateOf(t).getUTCFullYear()}`;
/** first-ever play time per artist / track (current filters, all years) */
function firstSeen(what) {
  return memo('first-' + what, () => {
    const act = active(), len = what === 'artist' ? D.lib.artists.length : D.lib.tracks.length, out = new Float64Array(len).fill(Infinity);
    for (let p = 0; p < P.n; p++) { if (!act[p] || P.k[p] !== 0 || P.s[p] < 30) continue; const j = what === 'artist' ? P.artist[p] : P.i[p]; if (P.t[p] < out[j]) out[j] = P.t[p]; }
    return out;
  }, false);
}

// ---------------- reused chart builders
let raceTimer = null;
function race() {
  const act = active(), months = new Map();
  for (let p = 0; p < P.n; p++) { if (!act[p] || P.k[p] !== 0) continue; const mk = P.year[p] * 12 + P.mon[p]; let mm = months.get(mk); if (!mm) months.set(mk, mm = new Map()); mm.set(P.artist[p], (mm.get(P.artist[p]) || 0) + P.s[p]); }
  const keys = [...months.keys()].sort((a, b) => a - b).filter(k => k >= Math.min(...[...months].filter(([, v]) => [...v.values()].reduce((s, x) => s + x, 0) > 3600).map(([k]) => k)));
  const cum = new Float64Array(D.lib.artists.length), frames = [];
  for (const k of keys) { months.get(k).forEach((s, a) => { cum[a] += s; }); frames.push({ k, top: topN(cum, 12).map(a => [a, cum[a]]) }); }
  const el = $('#race'), slider = $('#raceSlider'), btn = $('#raceBtn'), lbl = $('#raceLbl');
  slider.max = frames.length - 1; slider.value = frames.length - 1;
  const m = { t: 6, r: 70, b: 6, l: 170 }, n = 12, bh = 26;
  const { g, iw } = frame(el, m.t + m.b + n * bh, m);
  const draw = (fi, dur) => {
    const fr = frames[fi]; lbl.textContent = `${MON[fr.k % 12]} ${Math.floor(fr.k / 12)}`;
    const x = d3.scaleLinear().domain([0, fr.top[0][1]]).range([0, iw]);
    const rows = g.selectAll('.rr').data(fr.top, d => d[0]);
    const ent = rows.enter().append('g').attr('class', 'rr').attr('transform', `translate(0,${n * bh})`).attr('opacity', 0);
    ent.append('path').attr('fill', 'var(--series-1)');
    ent.append('text').attr('class', 'lbl-strong nm').attr('x', -8).attr('y', bh / 2 + 4).attr('text-anchor', 'end');
    ent.append('text').attr('class', 'lbl val').attr('y', bh / 2 + 4);
    const all = ent.merge(rows);
    all.transition().duration(dur).ease(d3.easeLinear).attr('transform', (d, i) => `translate(0,${i * bh})`).attr('opacity', 1);
    all.select('path').transition().duration(dur).ease(d3.easeLinear).attr('d', d => hbarPath(0, 3, Math.max(1, x(d[1])), bh - 6));
    all.select('.nm').text(d => { const s = D.lib.artists[d[0]]; return s.length > 24 ? s.slice(0, 23) + '…' : s; });
    all.select('.val').transition().duration(dur).ease(d3.easeLinear).attr('x', d => x(d[1]) + 6).text(d => fmtInt(d[1] / 3600) + ' h');
    rows.exit().transition().duration(dur).attr('transform', `translate(0,${n * bh})`).attr('opacity', 0).remove();
  };
  draw(frames.length - 1, 0);
  const stop = () => { clearInterval(raceTimer); raceTimer = null; btn.textContent = 'Play'; };
  slider.oninput = () => { stop(); draw(+slider.value, 0); };
  btn.onclick = () => {
    if (raceTimer) return stop();
    if (+slider.value >= frames.length - 1) slider.value = 0;
    btn.textContent = 'Pause';
    raceTimer = setInterval(() => { const v = +slider.value + 1; if (v >= frames.length) return stop(); slider.value = v; draw(v, 140); }, 150);
  };
}

function sessions(sc) {
  const out = []; let cur = null, prevEnd = -Infinity;
  for (let p = 0; p < P.n; p++) {
    if (!sc[p]) continue;
    if (P.t[p] - prevEnd > 1800 || !cur) { cur = { start: P.t[p], secs: 0, n: 0, first: p, art: new Map() }; out.push(cur); }
    cur.secs += P.s[p]; cur.n++; prevEnd = Math.max(prevEnd, P.t[p] + P.s[p]);
    const key = P.k[p] === 0 ? 'a' + P.artist[p] : P.k[p] === 1 ? 's' + P.show[p] : 'b' + P.i[p];
    cur.art.set(key, (cur.art.get(key) || 0) + P.s[p]);
  }
  return out;
}

// ================================================================ VIEWS
const V = {};

// ---------------- Story: hero + one chapter per year
function yearFacts(Y) {
  return memo('yearFacts', () => {
    const st = itemStats(Y), act = active(), firstA = firstSeen('artist');
    const dayS = new Map(); let run = { n: 0 }, cur = { id: -1, n: 0 };
    for (let p = 0; p < P.n; p++) {
      if (!act[p] || !inYear(p, Y)) continue;
      dayS.set(P.day[p], (dayS.get(P.day[p]) || 0) + P.s[p]);
      if (P.k[p] === 0) { if (P.i[p] === cur.id) cur.n++; else cur = { id: P.i[p], n: 1 }; if (cur.n > run.n) run = { ...cur }; }
    }
    const newArtists = topN(st.artists.secs, 1e9).filter(a => Y === EARLY || dateOf(firstA[a]).getUTCFullYear() === Y);
    const bestDay = [...dayS].sort((a, b) => b[1] - a[1])[0];
    return { st, newArtists, bestDay, run, topAlbum: topN(st.albums.secs, 1, j => !!albumUrl(j))[0] ?? topN(st.albums.secs, 1)[0] };
  }, true, Y);
}
V.story = ([yr]) => {
  const all = allTime(), T = all.totals, years = storyYears();
  if (!years.length) { view().innerHTML = `<section class="page-intro"><h1>Story</h1><p>${esc(filterNote())} There is not enough listening to tell a story.</p></section>`; return; }
  const nArtists = all.artists.secs.filter(v => v > 0).length;
  const seq = hasEarly() ? [EARLY, ...years] : years;
  const Y = yr === EARLY && hasEarly() ? EARLY : years.includes(+yr) ? +yr : years[years.length - 1], i = seq.indexOf(Y);
  const prev = seq[i - 1], next = seq[i + 1], lbl = y => y === EARLY ? earlyLabel() : String(y);
  view().innerHTML = `
    <section class="cover-page">
      <h1>Your music, ${hasEarly() ? earlyYears()[0] : years[0]} to ${years[years.length - 1]}</h1>
      <p>${fmtInt(T.total / 3600)} hours of music across ${fmtInt(nArtists)} artists, starting in ${MONTH[dateOf(T.first).getUTCMonth()]} ${dateOf(T.first).getUTCFullYear()}.</p>
      <nav class="ribbon" aria-label="Years">${seq.map(y => { const f = yearFacts(y), al = f.topAlbum; return `<a href="#/story/${y}" class="${y === Y ? 'on' : ''}${y === EARLY ? ' early' : ''}" ${y === Y ? 'aria-current="page"' : ''}>${img(al != null ? albumUrl(al) : null, lbl(y), 'cover')}<span>${esc(lbl(y))}</span></a>`; }).join('')}</nav>
      <p class="note">${esc(filterNote())}</p>
    </section>
    ${chapter(Y)}
    <nav class="page-turn" aria-label="Turn the page">
      ${prev != null ? `<a href="#/story/${prev}" class="prev" aria-label="Previous, ${esc(lbl(prev))}">${ARROW_SVG}<span class="y">${esc(lbl(prev))}</span></a>` : '<span></span>'}
      ${next != null ? `<a href="#/story/${next}" class="next" aria-label="Next, ${esc(lbl(next))}"><span class="y">${esc(lbl(next))}</span>${ARROW_SVG}</a>` : '<span></span>'}
    </nav>`;
  if (yr) requestAnimationFrame(() => { const el = $('.spread'); if (el && el.getBoundingClientRect().top > innerHeight * 0.6) jumpTo('y' + Y, false); else if (el && el.getBoundingClientRect().top < 0) jumpTo('y' + Y, false); });
};
function jumpTo(id, smooth = true) { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto', block: 'start' }); }
function chapter(Y) {
  const f = yearFacts(Y), st = f.st, T = st.totals, L = D.lib;
  const ta = topN(st.artists.secs, 1)[0], tt = topN(st.tracks.plays, 1)[0];
  const newcomer = f.newArtists[0];
  const newSong = newcomer != null ? topN(st.tracks.plays, 1, t => L.tracks[t][1] === newcomer)[0] : null;
  const albumSong = f.topAlbum != null ? topN(st.tracks.plays, 1, t => L.tracks[t][2] === f.topAlbum)[0] : null;
  const sups = [];
  if (tt != null) sups.push(superlative('Most played', tt, `${fmtInt(st.tracks.plays[tt])} plays`));
  if (f.run.n >= 5 && f.run.id !== tt) sups.push(superlative('Most on repeat', f.run.id, `${f.run.n} times in a row`));
  if (albumSong != null) sups.push(superlative(Y === EARLY ? 'Top album' : 'Album of the year', albumSong, '', true));
  if (Y !== EARLY && newSong != null && newSong !== tt) sups.push(superlative('Best newcomer', newSong, `${fmtH(st.artists.secs[newcomer])} in your first year`));
  const songs = topN(st.tracks.plays, 10), early = Y === EARLY, name = early ? earlyLabel() : String(Y);
  const nA = st.artists.secs.filter(v => v > 0).length, ey = earlyYears();
  const lede = early
    ? `${esc(name)}, ${ey[0]} to ${ey[ey.length - 1]}: ${fmtH(T.total)} of music across ${fmtInt(nA)} artists${f.bestDay ? `. Your biggest day was ${fmtDay(f.bestDay[0])} with ${fmtH(f.bestDay[1])}` : ''}.`
    : `${fmtInt(T.total / 3600)} hours of music, ${fmtInt(f.newArtists.length)} artists heard for the first time${f.bestDay ? `, and your biggest day was ${fmtDay(f.bestDay[0]).replace(/, \d+$/, '')} with ${fmtH(f.bestDay[1])}` : ''}.`;
  const heroUrl = ta != null ? bigUrl(artistUrl(ta)) : null;
  return `<section class="spread" id="y${Y}" aria-labelledby="h${Y}">
    <div class="spread-hero">${heroUrl ? `<img src="${esc(heroUrl)}" alt="" referrerpolicy="no-referrer">` : ''}<div class="year" aria-hidden="true">${early ? earlySpan() : Y}</div></div>
    <div class="spread-head">
      <h2 id="h${Y}">${ta != null ? `${artistLink(ta)} was your top artist` : esc(name)}</h2>
      <p class="spread-lede">${lede}</p>
    </div>
    <div class="spread-port">${artistPortraits(topN(st.artists.secs, 8), a => fmtH(st.artists.secs[a]))}</div>
    <div class="gutter" aria-hidden="true"></div>
    <div class="spread-r">
      <h3 class="slab">Superlatives</h3>
      ${sups.join('')}
    </div>
    ${early ? '' : setlist(Y)}
    <details class="spread-songs">
      <summary><span class="slab">Top 10 songs${early ? `, ${esc(name.toLowerCase())}` : ` of ${Y}`}</span><span class="open-lbl">Show the list</span></summary>
      ${early ? mixTools(songs, `My top songs, ${name}`, `My 10 most played songs from ${ey[0]} to ${ey[ey.length - 1]}, from my listening history.`) : mixTools(songs, `My top songs of ${Y}`, `My 10 most played songs of ${Y}, from my listening history.`)}
      <ol class="rank-list two-col">${songs.map((t, i) => songRow(t, fmtInt(st.tracks.plays[t]) + ' plays', i + 1)).join('')}</ol>
    </details>
  </section>`;
}

// The setlist: the song that defined each month (plays that month squared over lifetime plays, the score Eras uses),
// each song used once, with the year's first play as the opening act and its last play as the encore
function setlistData(Y) {
  return memo('setlist', () => {
    const act = active(), life = trackStatsAll().plays, months = Array.from({ length: 12 }, () => new Map());
    let first = -1, last = -1;
    for (let p = 0; p < P.n; p++) {
      if (!act[p] || P.k[p] !== 0 || P.year[p] !== Y || P.s[p] < 30) continue;
      if (first < 0) first = p; last = p;
      const m = months[P.mon[p]]; m.set(P.i[p], (m.get(P.i[p]) || 0) + 1);
    }
    if (first < 0) return null;
    const used = new Set(), rows = [];
    months.forEach((m, mi) => {
      const best = [...m].filter(([t, c]) => c >= 3 && !used.has(t)).map(([t, c]) => [t, c, c * c / (life[t] || c)]).sort((a, b) => b[2] - a[2])[0];
      if (best) { used.add(best[0]); rows.push({ m: mi, t: best[0], n: best[1] }); }
    });
    return { rows, open: P.i[first], openT: P.t[first], close: P.i[last], closeT: P.t[last], done: lastT() >= Date.UTC(Y + 1, 0, 1) / 1000 };
  }, true, Y);
}
const RING_SVG = '<svg class="sl-ring" viewBox="0 0 84 48" aria-hidden="true"><path pathLength="1" d="M14 30C8 18 24 6 46 6c20 0 34 8 33 19-1 12-18 18-38 17C20 41 5 34 6 24c1-7 9-12 18-15"/></svg>';
function setlist(Y) {
  const s = setlistData(Y); if (!s || s.rows.length < 6) return '';
  const L = D.lib;
  const row = (lbl, t, detail, cls = '') => {
    const [name, ai, , id] = L.tracks[t];
    return `<li class="sl-row ${cls}"><span class="sl-m">${RING_SVG}<span>${lbl}</span></span><span class="sl-txt"><span class="t">${trackLink(t)}</span><span class="a">${artistLink(ai)}, ${esc(detail)}</span></span>${img(trackUrl(t), name, 'sm')}${playBtn('track', id, name)}</li>`;
  };
  const when = t => `${fmtMD(t)}, ${fmtTime(t)}`;
  const lines = [row('Opening act', s.open, `the first song of ${Y}, ${when(s.openT)}`, 'sl-end')]
    .concat(s.rows.map(r => row(MON[r.m], r.t, `${r.n} plays in ${MONTH[r.m]}`)))
    .concat(s.closeT !== s.openT ? [row(s.done ? 'Encore' : 'Latest', s.close, s.done ? `the last song of ${Y}, ${when(s.closeT)}` : `the most recent play, ${when(s.closeT)}`, 'sl-end')] : []);
  const firstId = [s.open, ...s.rows.map(r => r.t)].map(t => L.tracks[t][3]).find(Boolean);
  return `<div class="setlist" data-queue="The ${Y} setlist">
    <div class="sl-head">
      <h3 class="slab">The ${Y} setlist</h3>
      <p>The song that defined each month, in the order the year played them.</p>
      ${firstId ? `<button class="btn" type="button" data-play="track:${esc(firstId)}">${PLAY_SVG} Play the setlist</button>` : ''}
    </div>
    <ol class="sl-sheet">${lines.join('')}</ol>
  </div>`;
}
// the setlist sheet drops onto the page the first time it scrolls into view
let landObs = null;
function landSheets() {
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!landObs) landObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('landed'); landObs.unobserve(e.target); } }), { threshold: 0.15 });
  view().querySelectorAll('.setlist:not(.landed)').forEach(el => { el.classList.add('pre'); landObs.observe(el); });
}

// ---------------- Rediscover
const RD = { era: 'all', shown: 20, deepSeed: 1, weekOffset: 0 };
function trackStatsAll() {
  return memo('trackAll', () => {
    const act = active(), n = D.lib.tracks.length;
    const plays = new Int32Array(n), done = new Int32Array(n), started = new Int32Array(n), last = new Float64Array(n), peakYear = new Uint16Array(n);
    const yr = new Map();
    for (let p = 0; p < P.n; p++) {
      if (!act[p] || P.k[p] !== 0) continue;
      const t = P.i[p]; started[t]++; if (P.re[p] === REASON.trackdone) done[t]++;
      if (P.s[p] >= 30) { plays[t]++; last[t] = P.t[p]; const key = t * 100 + (P.year[p] - 2000); yr.set(key, (yr.get(key) || 0) + 1); }
    }
    const best = new Int32Array(n);
    yr.forEach((c, key) => { const t = Math.floor(key / 100); if (c > best[t]) { best[t] = c; peakYear[t] = 2000 + (key % 100); } });
    return { plays, done, started, last, peakYear, yr };
  }, false);
}
V.rediscover = () => {
  const S = trackStatsAll(), end = lastT(), cutoff = end - 365 * 86400;
  const forgotten = []; for (let t = 0; t < S.plays.length; t++) if (S.plays[t] >= 15 && S.last[t] < cutoff && (RD.era === 'all' || S.peakYear[t] === RD.era)) forgotten.push(t);
  forgotten.sort((a, b) => S.plays[b] - S.plays[a]);
  const deep = []; for (let t = 0; t < S.plays.length; t++) if (S.plays[t] >= 3 && S.plays[t] <= 9 && S.done[t] === S.started[t]) deep.push(t);
  let seed = RD.deepSeed; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const deepPick = deep.map(t => [t, rnd()]).sort((a, b) => a[1] - b[1]).slice(0, 12).map(x => x[0]);
  const eras = yearPicker(RD.era, y => { RD.era = y; RD.shown = 20; V.rediscover(); });
  view().innerHTML = `
    <section class="page-intro"><h1>Rediscover</h1><p>Songs worth playing again. Press play on any song to hear it here.</p></section>
    <section class="block">
      <h2>Forgotten favorites</h2>
      <p class="sub">Songs you played at least 15 times but not in the last year. Pick the year you loved them most.</p>
      ${eras.html}
      ${forgotten.length ? `${mixTools(forgotten.slice(0, 50), `Forgotten favorites${RD.era === 'all' ? '' : ' from ' + RD.era}`, 'Songs I loved and stopped playing, from my listening history.')}
        ${lifelines(forgotten.slice(0, RD.shown), S)}
        ${forgotten.length > RD.shown ? `<button class="btn ghost more" id="fmore">Show ${Math.min(20, forgotten.length - RD.shown)} more</button>` : ''}` : '<p class="muted">No forgotten favorites for this year.</p>'}
    </section>
    <section class="block" id="week"></section>
    <section class="block">
      <h2>Deep cuts</h2>
      <p class="sub">Songs you only played a few times, and never skipped.</p>
      <ul class="deck">${deepPick.map(t => { const [name, ai, , id] = D.lib.tracks[t]; return `<li>${id ? `<button class="cover-play" type="button" data-play="track:${esc(id)}" aria-label="Play ${esc(name)}">${img(trackUrl(t), name, 'big')}<span class="cover-btn" aria-hidden="true">${PLAY_SVG}</span></button>` : img(trackUrl(t), name, 'big')}<span class="t">${trackLink(t)}</span><span class="a">${artistLink(ai)}</span><span class="d">${S.plays[t]} plays</span></li>`; }).join('')}</ul>
      <button class="btn ghost more" id="reshuffle">Deal different songs</button>
    </section>`;
  eras.bind(view());
  const m = $('#fmore'); if (m) m.onclick = () => { RD.shown += 20; V.rediscover(); };
  $('#reshuffle').onclick = () => { RD.deepSeed = (RD.deepSeed * 48271) % 2147483647 || 7; V.rediscover(); };
  weekBlock();
};
/** Rediscover's form: each song's life as a line of years. A navy dot per year sized by plays (the peak year
    ringed in gold), small ticks for years it sat out, then a dashed gold line for the quiet since. */
function lifelines(tracks, S) {
  const y0 = P.years[0], y1 = P.years[P.years.length - 1], ys = []; for (let y = y0; y <= y1; y++) ys.push(y);
  const axis = `<li class="life-axis" aria-hidden="true"><span></span><span></span><span class="life" style="--n:${ys.length}">${ys.map(y => `<b>${y % 100 < 10 ? '’0' : '’'}${y % 100}</b>`).join('')}</span><span></span></li>`;
  const row = t => {
    const [name, ai, , id] = D.lib.tracks[t], lastY = dateOf(S.last[t]).getUTCFullYear();
    const counts = ys.map(y => S.yr.get(t * 100 + y - 2000) || 0), max = Math.max(...counts);
    const cells = ys.map((y, i) => {
      const c = counts[i];
      if (y > lastY) return '<i class="q"></i>';
      if (!c) return '<i class="z"></i>';
      return `<i class="d${y === S.peakYear[t] ? ' peak' : ''}" style="--s:${(7 + 17 * Math.sqrt(c / max)).toFixed(1)}px"></i>`;
    }).join('');
    const quiet = yearsSince(S.last[t]);
    const desc = `${fmtInt(S.plays[t])} plays, most in ${S.peakYear[t]}, last in ${monthName(S.last[t])}`;
    return `<li class="life-row">${img(trackUrl(t), name, 'life-art')}<div class="who"><div><div class="t">${trackLink(t)}</div><div class="a">${artistLink(ai)}</div></div></div>
      <span class="life" style="--n:${ys.length}" role="img" aria-label="${esc(desc)}">${cells}</span>
      <span class="life-end"><span class="life-q">${quiet}</span><span class="life-n">${fmtInt(S.plays[t])} plays</span></span>${playBtn('track', id, name + ' by ' + D.lib.artists[ai])}</li>`;
  };
  return `<ol class="lifelines">${axis}${tracks.map(row).join('')}</ol>`;
}
function yearsSince(t) {
  const days = (lastT() - t) / 86400;
  return days >= 700 ? `Quiet ${Math.round(days / 365)} years` : days >= 365 ? 'Quiet a year' : `Quiet ${Math.round(days / 30)} months`;
}
function weekBlock() {
  const act = active(), now = new Date(), base = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + RD.weekOffset * 7));
  const startMD = new Date(base.getTime() - ((base.getUTCDay() + 6) % 7) * 864e5); // Monday of that week
  const label = d => `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
  const endMD = new Date(startMD.getTime() + 6 * 864e5);
  const rows = storyYears().slice().reverse().map(y => {
    const d0 = Math.floor(Date.UTC(y, startMD.getUTCMonth(), startMD.getUTCDate()) / 864e5), c = new Map();
    for (let d = d0; d < d0 + 7; d++) for (const p of P.byDay.get(d) || []) if (act[p] && P.k[p] === 0 && P.s[p] >= 30) c.set(P.i[p], (c.get(P.i[p]) || 0) + 1);
    const top = [...c].sort((a, b) => b[1] - a[1]).slice(0, 3);
    return top.length ? `<li class="week-year"><h3>${y}</h3><ol>${top.map(([t, n], i) => { const [name, ai, , id] = D.lib.tracks[t]; return `<li class="${i ? 'more' : 'lead'}">${id ? `<button class="cover-play" type="button" data-play="track:${esc(id)}" aria-label="Play ${esc(name)}">${img(trackUrl(t), name, 'big')}<span class="cover-btn" aria-hidden="true">${PLAY_SVG}</span></button>` : img(trackUrl(t), name, 'big')}<span class="t">${trackLink(t)}</span><span class="a">${artistLink(ai)}, ${n} plays</span></li>`; }).join('')}</ol></li>` : '';
  }).join('');
  $('#week').innerHTML = `<h2>${label(startMD)} to ${label(endMD)} in past years</h2>
    <p class="sub">What you played most during this same week in each year.</p>
    <div class="toolbar"><button class="btn ghost" id="wprev">Previous week</button><button class="btn ghost" id="wnext">Next week</button>${RD.weekOffset ? '<button class="btn ghost" id="wnow">This week</button>' : ''}</div>
    ${rows ? `<ol class="week-strip">${rows}</ol>` : '<p class="muted">Nothing played this week in past years.</p>'}`;
  $('#wprev').onclick = () => { RD.weekOffset--; weekBlock(); };
  $('#wnext').onclick = () => { RD.weekOffset++; weekBlock(); };
  const wn = $('#wnow'); if (wn) wn.onclick = () => { RD.weekOffset = 0; weekBlock(); };
}

// ---------------- Binges: school years (Aug 1 to Jul 31), seasons and data-driven sub-eras
// Seasons follow the school year: Fall Aug to Nov, Winter Dec to Feb, Spring Mar to May, Summer Jun to Jul.
const SEASONS = ['Fall', 'Winter', 'Spring', 'Summer'];
const SEASON_MONTHS = ['Aug to Nov', 'Dec to Feb', 'Mar to May', 'Jun and Jul'];
const schoolYear = (y, m) => (m >= 7 ? y : y - 1);
const seasonQ = m => (m >= 7 && m <= 10 ? 0 : m === 11 || m <= 1 ? 1 : m <= 4 ? 2 : 3);
const seasonOf = (y, m) => schoolYear(y, m) * 4 + seasonQ(m);
const syLabel = sy => `${sy}–${String(sy + 1).slice(2)}`;
function seasonLabel(k) { const sy = Math.floor(k / 4), q = k % 4; return `${SEASONS[q]} ${q === 0 ? sy : q === 1 ? syLabel(sy) : sy + 1}`; }
const syStart = sy => Date.UTC(sy, 7, 1) / 1000, syEnd = sy => Date.UTC(sy + 1, 7, 1) / 1000;
const BINGE_MIN = 8; // plays in the season before a song can count as a binge
function bingeData() {
  return memo('binge', () => {
    const act = active(), total = trackStatsAll().plays, per = new Map(); // season -> Map(track -> {n, days})
    for (let p = 0; p < P.n; p++) {
      if (!act[p] || P.k[p] !== 0 || P.s[p] < 30) continue;
      const k = seasonOf(P.year[p], P.mon[p]); let m = per.get(k); if (!m) per.set(k, m = new Map());
      let o = m.get(P.i[p]); if (!o) m.set(P.i[p], o = { n: 0, days: new Map() });
      o.n++; o.days.set(P.day[p], (o.days.get(P.day[p]) || 0) + 1);
    }
    const seasons = [];
    per.forEach((m, k) => {
      const songs = [];
      m.forEach((o, t) => {
        if (o.n < BINGE_MIN) return;
        const share = o.n / (total[t] || o.n);
        const [bestDay, bestN] = [...o.days].sort((a, b) => b[1] - a[1])[0];
        songs.push({ t, n: o.n, share, bestDay, bestN, score: o.n * share });
      });
      songs.sort((a, b) => b.score - a.score);
      if (songs.length) seasons.push({ k, songs });
    });
    seasons.sort((a, b) => a.k - b.k);
    return seasons;
  }, false);
}
/** Merge neighbouring units (months or weeks) while their top artists stay alike */
function segmentUnits(units, MIN, THRESH) {
  const unit = m => { const v = new Map(); let s = 0; m.forEach((x, a) => { const r = Math.sqrt(x); v.set(a, r); s += r * r; }); s = Math.sqrt(s) || 1; v.forEach((x, a) => v.set(a, x / s)); return v; };
  const sum = (u, v) => { const o = new Map(u); v.forEach((x, a) => o.set(a, (o.get(a) || 0) + x)); return o; };
  const cos = (u, v) => { let d = 0, nu = 0, nv = 0; const [sm, lg] = u.size < v.size ? [u, v] : [v, u]; sm.forEach((x, a) => { const y = lg.get(a); if (y) d += x * y; }); u.forEach(x => { nu += x * x; }); v.forEach(x => { nv += x * x; }); return d / Math.sqrt(nu * nv || 1); };
  let segs = units.map(u => ({ a: u.k, b: u.k, n: 1, v: unit(u.m) }));
  while (segs.length > 1) {
    let bi = -1, bs = -Infinity;
    for (let i = 0; i < segs.length - 1; i++) { const sc = cos(segs[i].v, segs[i + 1].v) + (Math.min(segs[i].n, segs[i + 1].n) < MIN ? 1 : 0); if (sc > bs) { bs = sc; bi = i; } }
    if (bs < THRESH) break;
    const x = segs[bi], y = segs[bi + 1];
    segs.splice(bi, 2, { a: x.a, b: y.b, n: x.n + y.n, v: sum(x.v, y.v) });
  }
  return segs;
}
const SUB_MIN_WEEKS = 4, SUB_THRESH = 0.72;
/** One school year: its sub-eras (from week-by-week artist changes), seasons and totals */
const schoolYearData = sy => subErasIn(syStart(sy), syEnd(sy), 'sy' + sy, sy);
/** One calendar year, January to December: its binges (the same sub-eras, cut at New Year) */
const calYearData = y => subErasIn(Date.UTC(y, 0, 1) / 1000, Date.UTC(y + 1, 0, 1) / 1000, 'cy' + y, y);
function subErasIn(t0, t1, key, sy) {
  return memo('sy', () => {
    const { seq } = musicSeq(), d0 = Math.floor(t0 / 86400);
    let lo = 0, hi = seq.length; while (lo < hi) { const m = (lo + hi) >> 1; if (P.t[seq[m]] < t0) lo = m + 1; else hi = m; }
    const plays = []; for (let j = lo; j < seq.length && P.t[seq[j]] < t1; j++) plays.push(seq[j]);
    if (!plays.length) return null;
    const weeks = new Map(), wk = p => Math.min(51, Math.floor((P.day[p] - d0) / 7));
    let secs = 0; const yearArt = new Map();
    for (const p of plays) { const w = wk(p); let m = weeks.get(w); if (!m) weeks.set(w, m = new Map()); m.set(P.artist[p], (m.get(P.artist[p]) || 0) + P.s[p]); secs += P.s[p]; yearArt.set(P.artist[p], (yearArt.get(P.artist[p]) || 0) + P.s[p]); }
    const units = [...weeks.keys()].sort((a, b) => a - b).filter(w => { let x = 0; weeks.get(w).forEach(v => { x += v; }); return x >= 3600; }).map(w => ({ k: w, m: weeks.get(w) }));
    const segs = units.length ? segmentUnits(units, SUB_MIN_WEEKS, SUB_THRESH) : [{ a: 0, b: 51 }];
    segs.forEach((g, i) => { g.a = i === 0 ? 0 : g.a; g.b = i < segs.length - 1 ? segs[i + 1].a - 1 : 51; });
    const total = trackStatsAll().plays;
    const subs = segs.map(g => ({ a: g.a, b: g.b, start: (d0 + g.a * 7) * 86400, end: (g.b >= 51 ? t1 : Math.min(t1, (d0 + (g.b + 1) * 7) * 86400)) - 1, tr: new Map(), ar: new Map(), secs: 0 }));
    const subOf = w => subs.findIndex(x => w >= x.a && w <= x.b);
    for (const p of plays) { const x = subs[subOf(wk(p))]; x.secs += P.s[p]; x.tr.set(P.i[p], (x.tr.get(P.i[p]) || 0) + 1); x.ar.set(P.artist[p], (x.ar.get(P.artist[p]) || 0) + P.s[p]); }
    subs.forEach(x => {
      x.songs = [...x.tr].filter(([, c]) => c >= 4).map(([t, c]) => ({ t, n: c, share: c / (total[t] || c), score: c * c / (total[t] || c) })).sort((u, v) => v.score - u.score);
      x.artists = [...x.ar].sort((u, v) => v[1] - u[1]);
      const sig = [...x.ar].map(([a, v]) => [a, v * v / (yearArt.get(a) || v)]).sort((u, v) => v[1] - u[1]);
      x.lead = [sig[0][0]]; if (sig[1] && sig[1][1] > sig[0][1] * 0.45) x.lead.push(sig[1][0]);
    });
    return { sy, secs, subs: subs.filter(x => x.secs > 0), plays: plays.length };
  }, true, key);
}
const subName = x => listText(x.lead.map(a => D.lib.artists[a]));
const fmtMD = t => { const d = dateOf(t); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`; };

// ---------------- Explore: library + cover wall
const LIB = { tab: 'tracks', q: '', sort: 'secs', shown: 50 };
V.explore = ([tab]) => {
  const TAB_ALIAS = { songs: 'tracks', covers: 'wall', podcasts: 'shows', audiobooks: 'books' };
  tab = TAB_ALIAS[tab] || tab;
  if (tab && !['tracks', 'artists', 'albums', 'shows', 'books', 'wall'].includes(tab)) tab = 'tracks'; // old or mistyped links
  if (tab && tab !== LIB.tab) { LIB.tab = tab; LIB.shown = 50; }
  const yp = yearPicker(F.year, y => { F.year = y; LIB.shown = 50; V.explore([LIB.tab]); });
  view().innerHTML = `
    <section class="page-intro"><h1>Explore</h1><p>Every song, artist, album, podcast and audiobook you've played. Click a name to see its story.</p></section>
    <div class="explore-controls">
      <nav class="picker" aria-label="Show">${[['tracks', 'Songs'], ['artists', 'Artists'], ['albums', 'Albums'], ['shows', 'Podcasts'], ['books', 'Audiobooks'], ['wall', 'Cover wall']].map(([k, l]) => `<a class="${LIB.tab === k ? 'on' : ''}" href="#/explore/${k}">${l}</a>`).join('')}</nav>
      ${LIB.tab === 'wall' ? '' : `<label class="field"><span class="sr-only">Filter this list</span><input id="q" class="input" type="search" placeholder="Filter this list" value="${esc(LIB.q)}"></label>`}
    </div>
    ${yp.html}
    <div id="libTable" class="table-wrap"></div>`;
  yp.bind(view());
  if (LIB.tab === 'wall') return coverWall($('#libTable'));
  const q = $('#q'); q.addEventListener('input', debounce(() => { LIB.q = q.value; LIB.shown = 50; libTable(); }, 150));
  libTable();
};
function libTable() {
  const st = itemStats(), L = D.lib, tab = LIB.tab, S = st[tab];
  const q = LIB.q.trim().toLowerCase();
  const nameOf = j => tab === 'tracks' ? L.tracks[j][0] : tab === 'artists' ? L.artists[j] : tab === 'albums' ? L.albums[j][0] : tab === 'shows' ? L.shows[j] : L.books[j][0];
  const subOf = j => tab === 'tracks' ? L.artists[L.tracks[j][1]] : tab === 'albums' ? L.artists[L.albums[j][1]] : '';
  const rows = []; for (let j = 0; j < S.secs.length; j++) if (S.secs[j] > 0 && (!q || (nameOf(j) + ' ' + subOf(j)).toLowerCase().includes(q))) rows.push(j);
  const key = LIB.sort;
  rows.sort({ secs: (a, b) => S.secs[b] - S.secs[a], plays: (a, b) => S.plays[b] - S.plays[a], first: (a, b) => S.first[a] - S.first[b], last: (a, b) => S.last[b] - S.last[a], name: (a, b) => nameOf(a).localeCompare(nameOf(b)) }[key]);
  const urlOf = j => tab === 'tracks' ? trackUrl(j) : tab === 'artists' ? artistUrl(j) : tab === 'albums' ? albumUrl(j) : tab === 'shows' ? showUrl(j) : bookUrl(j);
  const linkOf = j => tab === 'tracks' ? trackLink(j) : tab === 'artists' ? artistLink(j) : tab === 'albums' ? artistLink(L.albums[j][1]).replace(/>[^<]*</, `>${esc(nameOf(j))}<`) : esc(nameOf(j));
  const subLink = j => tab === 'tracks' ? artistLink(L.tracks[j][1]) : tab === 'albums' ? artistLink(L.albums[j][1]) : '';
  const th = (k, l, cls = '') => `<th class="sortable ${cls} ${key === k ? 'sorted' : ''}" data-k="${k}" aria-sort="${key === k ? 'descending' : 'none'}"><button type="button">${l}</button></th>`;
  const noun = { tracks: 'songs', artists: 'artists', albums: 'albums', shows: 'podcasts', books: 'audiobooks' }[tab];
  $('#libTable').innerHTML = `<p class="count">${fmtInt(rows.length)} ${noun}${F.year !== 'all' ? ` in ${F.year}` : ''}</p>
    <table class="tbl lib"><thead><tr><th class="rank"><span class="sr-only">Rank</span></th>${th('name', 'Name')}${th('plays', 'Plays', 'r')}${th('secs', 'Hours', 'r')}${th('first', 'First played', 'hide-sm')}${th('last', 'Last played', 'hide-sm')}${tab === 'tracks' ? '<th><span class="sr-only">Play</span></th>' : ''}</tr></thead><tbody>
    ${rows.slice(0, LIB.shown).map((j, i) => `<tr><td class="rank">${i + 1}</td><td><div class="who">${img(urlOf(j), nameOf(j), tab === 'artists' ? 'sm round' : 'sm')}<div><div class="t name">${linkOf(j)}</div>${subOf(j) ? `<div class="a">${subLink(j)}</div>` : ''}</div></div></td>
      <td class="r">${fmtInt(S.plays[j])}</td><td class="r">${fmtHnum(S.secs[j])}</td>
      <td class="num hide-sm">${fmtDate(S.first[j])}</td><td class="num hide-sm">${fmtDate(S.last[j])}</td>${tab === 'tracks' ? `<td>${playBtn('track', L.tracks[j][3], nameOf(j))}</td>` : ''}</tr>`).join('')}</tbody></table>
    ${rows.length > LIB.shown ? `<button class="btn ghost more" id="more">Show ${Math.min(100, rows.length - LIB.shown)} more</button>` : ''}`;
  $('#libTable').querySelectorAll('th.sortable button').forEach(b => b.addEventListener('click', () => { LIB.sort = b.parentElement.dataset.k; libTable(); }));
  const m = $('#more'); if (m) m.addEventListener('click', () => { LIB.shown += 100; libTable(); });
}
function coverWall(el) {
  const st = itemStats(), S = st.albums, L = D.lib;
  const ids = topN(S.secs, 120, j => !!albumUrl(j)), max = S.secs[ids[0]] || 1;
  el.innerHTML = `<p class="count">Your ${ids.length} most played albums${F.year !== 'all' ? ` in ${F.year}` : ''}. Bigger covers got more hours.</p><div class="covers">${ids.map(j => {
    const px = Math.round(72 + 128 * Math.sqrt(S.secs[j] / max));
    return `<a class="cover" href="#/artist/${L.albums[j][1]}" data-j="${j}" style="width:${px}px;height:${px}px" aria-label="${esc(L.albums[j][0])} by ${esc(L.artists[L.albums[j][1]])}, ${fmtH(S.secs[j])}"><img src="${esc(albumUrl(j))}" alt="" loading="lazy" referrerpolicy="no-referrer"></a>`;
  }).join('')}</div>`;
  el.querySelectorAll('.cover').forEach(a => {
    const j = +a.dataset.j;
    a.addEventListener('mouseenter', ev => tip.show(`<b>${esc(L.albums[j][0])}</b><br><span class="k">${esc(L.artists[L.albums[j][1]])}</span>${tipRows([['Hours', fmtHnum(S.secs[j])]])}`, ev));
    a.addEventListener('mousemove', ev => tip.move(ev)); a.addEventListener('mouseleave', () => tip.hide());
  });
}

// ---------------- Artist page
V.artist = ([aiS]) => {
  const ai = +aiS, act = active(), L = D.lib; if (!(ai >= 0 && ai < L.artists.length)) return V.notfound();
  const st = allTime();
  let secs = 0, plays = 0, started = 0, done = 0, first = Infinity, last = -Infinity; const monS = new Map(), trS = new Map(), trP = new Map(), alS = new Map();
  for (let p = 0; p < P.n; p++) {
    if (!act[p] || P.artist[p] !== ai) continue;
    const s = P.s[p]; secs += s; started++; if (s >= 30) plays++; if (P.re[p] === REASON.trackdone) done++;
    first = Math.min(first, P.t[p]); last = Math.max(last, P.t[p]);
    const mk = P.year[p] * 12 + P.mon[p]; monS.set(mk, (monS.get(mk) || 0) + s);
    trS.set(P.i[p], (trS.get(P.i[p]) || 0) + s); if (s >= 30) trP.set(P.i[p], (trP.get(P.i[p]) || 0) + 1); alS.set(P.album[p], (alS.get(P.album[p]) || 0) + s);
  }
  if (!secs) { view().innerHTML = `<section class="page-intro"><h1>${esc(L.artists[ai])}</h1><p>${esc(filterNote())} No plays for this artist are included.</p></section>`; return; }
  const rank = 1 + Array.prototype.filter.call(st.artists.secs, v => v > secs).length;
  const peak = [...monS].sort((a, b) => b[1] - a[1])[0];
  const topTracks = [...trP].sort((a, b) => b[1] - a[1]);
  view().innerHTML = `${backLink()}<section class="hero person">${img(artistUrl(ai), L.artists[ai], 'lg portrait')}<div class="meta"><h1>${esc(L.artists[ai])}</h1>
      <p>Your number ${rank} artist. You've listened for ${fmtH(secs)} since ${monthName(first)}, most of all in ${MONTH[peak[0] % 12]} ${Math.floor(peak[0] / 12)}.</p>${artistStart(ai)}</div></section>
    <p class="lead-text facts-line">${fmtInt(plays)} plays across ${fmtInt(topTracks.length)} different songs. You played ${pct(done / started)} of them to the end, and last played this artist in ${monthName(last)}.</p>
    <section class="block"><h2>Listening over time</h2><p class="sub">Hours per month</p><div class="chart" id="c-am"></div></section>
    <div class="grid g2">
      <section class="block"><h2>Top songs</h2><ol class="rank-list">${topTracks.slice(0, 15).map(([t, n], i) => songRow(t, fmtInt(n) + ' plays', i + 1)).join('')}</ol></section>
      <section class="block"><h2>Albums</h2>${rankList([...alS].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([al, s]) => ({ url: albumUrl(al), title: L.albums[al][0], value: fmtH(s) })))}</section>
    </div>
    ${artistLinksBlock(ai)}`;
  const m0 = Math.min(...monS.keys()), m1 = Math.max(...monS.keys());
  barChart($('#c-am'), { data: d3.range(m0, m1 + 1).map(mk => ({ key: mk, label: m1 - m0 < 24 ? MON[mk % 12] : (mk % 12 === 0 ? String(mk / 12) : ''), full: `${MON[mk % 12]} ${Math.floor(mk / 12)}`, value: (monS.get(mk) || 0) / 3600 })), fmt: v => fmtHnum(v * 3600) + ' h', labelEvery: 1, height: 220 });
  $('#c-am').querySelectorAll('svg text').forEach(t => { if (!t.textContent) t.remove(); });
};

// ---------------- Song page
V.track = ([tiS]) => {
  const ti = +tiS, act = active(), L = D.lib; if (!(ti >= 0 && ti < L.tracks.length)) return V.notfound();
  const [name, ai, al, id] = L.tracks[ti];
  let secs = 0, plays = 0, started = 0, done = 0, first = -1, last = -1, run = 0, best = { n: 0, p: -1 }, prev = -1; const monP = new Map(), hourP = new Float64Array(24);
  for (let p = 0; p < P.n; p++) {
    if (!act[p]) continue;
    if (P.k[p] === 0) { if (P.i[p] === ti) { run = prev === ti ? run + 1 : 1; if (run > best.n) best = { n: run, p }; } prev = P.i[p]; }
    if (P.k[p] !== 0 || P.i[p] !== ti) continue;
    started++; secs += P.s[p]; if (P.re[p] === REASON.trackdone) done++;
    if (P.s[p] >= 30) { plays++; const mk = P.year[p] * 12 + P.mon[p]; monP.set(mk, (monP.get(mk) || 0) + 1); hourP[P.hour[p]]++; if (first < 0) first = p; last = p; }
  }
  if (!plays) { view().innerHTML = `<section class="page-intro"><h1>${esc(name)}</h1><p>${esc(filterNote())} No plays of this song are included.</p></section>`; return; }
  const peak = [...monP].sort((a, b) => b[1] - a[1])[0];
  view().innerHTML = `${backLink()}<section class="hero">${img(trackUrl(ti), name, 'lg')}<div class="meta"><h1>${esc(name)}</h1>
      <p>${artistLink(ai)}, from ${esc(L.albums[al][0])}</p>
      <p>You first played it in ${monthName(P.t[first])} and have played it ${fmtInt(plays)} times since. It peaked in ${MONTH[peak[0] % 12]} ${Math.floor(peak[0] / 12)}.${lifeNote(ti)}</p>
      <button class="btn" type="button" data-play="track:${esc(id)}">${PLAY_SVG} Play</button></div></section>
    <p class="lead-text facts-line">You played it ${best.n} times in a row at most, played it to the end ${pct(done / started)} of the time, and last played it in ${monthName(P.t[last])}.</p>
    ${trackStartBlock(ti)}
    ${goesWithBlock(ti)}
    <section class="block"><h2>Plays per month</h2><div class="chart" id="c-tm"></div></section>
    <section class="block"><h2>Time of day</h2><p class="sub">Plays by hour</p><div class="chart" id="c-th"></div></section>`;
  const m0 = Math.min(...monP.keys()), m1 = Math.max(...monP.keys());
  barChart($('#c-tm'), { data: d3.range(m0, m1 + 1).map(mk => ({ key: mk, label: m1 - m0 < 24 ? MON[mk % 12] : (mk % 12 === 0 ? String(mk / 12) : ''), full: `${MON[mk % 12]} ${Math.floor(mk / 12)}`, value: monP.get(mk) || 0 })), labelEvery: 1, fmt: v => fmtInt(v), height: 200 });
  $('#c-tm').querySelectorAll('svg text').forEach(t => { if (!t.textContent) t.remove(); });
  barChart($('#c-th'), { data: d3.range(24).map(h => ({ key: h, label: hourLabel(h), value: hourP[h] })), fmt: v => fmtInt(v), height: 160 });
};

// ---------------- Patterns: the big picture
const PATTERN_SECTIONS = [['p-streak', 'Daily streak'], ['p-race', 'Artist race'], ['p-how', 'Play to the end or skip'], ['p-new', 'New music'], ['p-sessions', 'Sessions'], ['p-other', 'Podcasts and books'], ['p-when', 'When you listen']];
V.patterns = () => {
  const yp = yearPicker(F.year, y => { F.year = y; V.patterns(); });
  view().innerHTML = `
    <section class="page-intro"><h1>Patterns</h1><p>How your listening changed over the years.</p></section>
    <nav class="jump" aria-label="On this page">${PATTERN_SECTIONS.map(([id, l]) => `<a href="#${id}" data-to="${id}">${l}</a>`).join('')}</nav>
    <div class="year-bar"><label class="year-bar-l" for="ySelP">Year shown</label>${yp.html}<select id="ySelP" class="input select year-sel"><option value="all" ${F.year === 'all' ? 'selected' : ''}>All years</option>${storyYears().map(y => `<option value="${y}" ${+F.year === y ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
    <section class="block" id="p-streak"><h2>Daily streak</h2><div id="streak"></div></section>
    <section class="block" id="p-race"><h2>Artist race</h2><p class="sub">Total hours per artist, building month by month across every year.</p>
      <div class="toolbar"><button class="btn" id="raceBtn" type="button">Play</button><input type="range" id="raceSlider" min="0" value="0" aria-label="Month"><span id="raceLbl" class="num race-lbl"></span></div>
      <div class="chart" id="race"></div></section>
    <section class="block" id="p-how"><h2>Play to the end or skip</h2><p class="sub">Artists with at least 150 plays${F.year === 'all' ? '' : ` in ${F.year}`}. Skips count songs ended with the next button.</p>
      <div class="grid g2"><div><h3 class="sub-head">Artists you play to the end</h3><div id="comp-hi"></div></div><div><h3 class="sub-head">Artists you skip</h3><div id="comp-lo"></div></div></div></section>
    <section class="block" id="p-new"><h2>New music</h2><p class="sub">Artists you heard for the first time, by year.</p><div class="chart" id="c-na"></div></section>
    <section class="block" id="p-sessions"><h2>Sessions</h2><p class="sub">A session ends after 30 minutes of silence.</p><div id="sess"></div></section>
    <section class="block" id="p-other"><h2>Podcasts and audiobooks</h2><div id="pods"></div></section>
    <section class="block" id="p-when"><h2>When you listen</h2><p class="sub">Hours by weekday and hour of day.</p><div id="clock"></div>
      <h3 class="sub-head">By month of the year</h3><div class="chart" id="c-moy"></div></section>`;
  yp.bind($('.year-bar'));
  $('#ySelP').onchange = e => { F.year = e.target.value === 'all' ? 'all' : +e.target.value; V.patterns(); };
  view().querySelectorAll('[data-to]').forEach(a => a.onclick = e => { e.preventDefault(); jumpTo(a.dataset.to); });
  streakBlock(); race(); behavior(); discovery(); sessionsBlock(); podsBlock(); clockAndSeasons();
};
// Days in a row with music (a song played 30 s or more, filters applied). Always over the whole history,
// counted back from the last day of the export, since that is "now" for this history.
function streakBlock() {
  const st = memo('streak', () => {
    const act = active(), days = new Set();
    for (let p = 0; p < P.n; p++) if (act[p] && P.k[p] === 0 && P.s[p] >= 30) days.add(P.day[p]);
    const sorted = [...days].sort((a, b) => a - b);
    let best = { n: 0, from: 0, to: 0 }, run = 0, from = 0;
    sorted.forEach((d, i) => { if (i && d === sorted[i - 1] + 1) run++; else { run = 1; from = d; } if (run > best.n) best = { n: run, from, to: d }; });
    const end = P.day[P.n - 1];
    let cur = 0; while (days.has(end - cur)) cur++;
    return { days, best, cur, end };
  }, false);
  const { days, best, cur, end } = st, start = end - cur + 1;
  const W = 8, first = end - ((end % 7 + 10) % 7) - (W - 1) * 7; // the Monday that starts the strip, 8 weeks back
  const cells = []; for (let d = first; d < first + W * 7; d++) cells.push(d > end ? '<i class="sk-future"></i>' : `<i class="${days.has(d) ? 'on' : ''}${d >= start && cur ? ' cur' : ''}" title="${fmtDay(d)}${days.has(d) ? '' : ': no music'}"></i>`);
  const isBest = cur && cur === best.n;
  $('#streak').innerHTML = `<div class="sk">
    <div class="sk-now"><p class="sk-n num">${fmtInt(cur)}</p><p class="sk-l">${cur === 1 ? 'day' : 'days'} in a row</p>
      <p class="sub">${cur ? `Music every day since ${fmtDay(start)}, up to the last day in this history (${fmtDay(end)}).${isBest ? ' That ties or sets the record.' : ''}` : `No music on ${fmtDay(end)}, the last day in this history.`}</p></div>
    <div class="sk-best"><p class="sk-bl">Longest streak</p><p class="sk-bn num">${fmtInt(best.n)} days</p><p class="sk-bd">${fmtDay(best.from)} to ${fmtDay(best.to)}</p></div>
    <div class="sk-wk"><p class="sk-bl">Last 8 weeks</p><div class="sk-grid" role="img" aria-label="Days with music over the last 8 weeks">${DOW.map(d => `<em>${d[0]}</em>`).join('')}${cells.join('')}</div></div>
  </div>`;
}
function clockAndSeasons() {
  const sc = scope(), grid = Array.from({ length: 7 }, () => new Float64Array(24)), monS = new Float64Array(12); let total = 0;
  for (let p = 0; p < P.n; p++) { if (!sc[p]) continue; grid[P.dow[p]][P.hour[p]] += P.s[p]; monS[P.mon[p]] += P.s[p]; total += P.s[p]; }
  const el = $('#clock'), w = el.clientWidth, cw = Math.max(11, Math.floor((w - 50) / 24)), ch = Math.min(30, cw);
  const max = Math.max(...grid.map(r => Math.max(...r))) || 1, thr = [0.1, 0.25, 0.45, 0.65, 0.85].map(f => f * max), color = seqScale(thr);
  const svg = d3.select(el).append('svg').attr('width', 50 + 24 * cw).attr('height', 7 * ch + 22).attr('role', 'img').attr('aria-label', 'Listening by weekday and hour');
  DOW.forEach((d, i) => svg.append('text').attr('x', 40).attr('y', i * ch + ch / 2 + 4).attr('text-anchor', 'end').attr('class', 'axis-lbl').text(d));
  d3.range(0, 24, 3).forEach(h => svg.append('text').attr('x', 50 + h * cw + cw / 2).attr('y', 7 * ch + 16).attr('text-anchor', 'middle').attr('class', 'axis-lbl').text(hourLabel(h)));
  for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) svg.append('rect').attr('x', 50 + h * cw).attr('y', d * ch).attr('width', cw - 2).attr('height', ch - 2).attr('fill', color(grid[d][h]))
    .on('mouseenter', ev => tip.show(`<b>${DOW[d]} ${hourLabel(h)}m</b>${tipRows([['Hours', fmtHnum(grid[d][h])], ['Share', pct(grid[d][h] / total, 1)]])}`, ev)).on('mousemove', ev => tip.move(ev)).on('mouseleave', () => tip.hide());
  dataTable(el, ['Day'].concat(d3.range(24).map(hourLabel)), DOW.map((d, i) => [d].concat(Array.from(grid[i], v => fmtHnum(v)))));
  barChart($('#c-moy'), { data: MON.map((m, i) => ({ key: i, label: m, full: MONTH[i], value: monS[i] / 3600 })), fmt: v => fmtInt(v) + ' h', height: 180 });
}
function behavior() {
  const sc = scope();
  const st = itemStats(), comp = new Map();
  for (let p = 0; p < P.n; p++) { if (!sc[p] || P.k[p] !== 0) continue; const a = P.artist[p]; let o = comp.get(a); if (!o) comp.set(a, o = [0, 0]); o[0]++; if (P.re[p] === REASON.trackdone) o[1]++; }
  const elig = [...comp].filter(([, o]) => o[0] >= 150).map(([a, o]) => [a, o[1] / o[0], o[0]]);
  const li = list => meterList(list.map(([a, r, n]) => ({ url: artistUrl(a), title: D.lib.artists[a], titleHtml: artistLink(a), sub: `${fmtInt(n)} plays`, r, value: pct(r), round: true })), true);
  $('#comp-hi').innerHTML = elig.length ? li(elig.slice().sort((a, b) => b[1] - a[1]).slice(0, 8)) : '<p class="muted">Not enough plays.</p>';
  $('#comp-lo').innerHTML = elig.length ? li(elig.slice().sort((a, b) => a[1] - b[1]).slice(0, 8)) : '<p class="muted">Not enough plays.</p>';
}
function discovery() {
  const firstA = firstSeen('artist'), yrs = storyYears();
  const newA = new Map(yrs.map(y => [y, 0])); firstA.forEach(t => { if (isFinite(t)) { const y = dateOf(t).getUTCFullYear(); if (newA.has(y)) newA.set(y, newA.get(y) + 1); } });
  barChart($('#c-na'), { data: yrs.map(y => ({ key: y, label: String(y), full: String(y), value: newA.get(y) })), height: 200, highlight: F.year === 'all' ? null : +F.year });
}
function sessionsBlock() {
  const sc = scope(), ss = memo('sessions', () => sessions(sc)).filter(s => s.secs > 0);
  const lens = ss.map(s => s.secs).sort((a, b) => a - b), med = lens[Math.floor(lens.length / 2)] || 0;
  const buckets = [[0, 300, '< 5 min'], [300, 900, '5 to 15 min'], [900, 1800, '15 to 30 min'], [1800, 3600, '30 to 60 min'], [3600, 7200, '1 to 2 h'], [7200, Infinity, '2 h +']];
  const longest = ss.slice().sort((a, b) => b.secs - a.secs).slice(0, 6);
  const label = key => key[0] === 'a' ? D.lib.artists[+key.slice(1)] : key[0] === 's' ? D.lib.shows[+key.slice(1)] : D.lib.books[+key.slice(1)][0];
  const runs = []; let cur = null;
  for (let p = 0; p < P.n; p++) { if (!sc[p] || P.k[p] !== 0) continue; if (cur && cur.id === P.i[p]) cur.n++; else { if (cur && cur.n >= 5) runs.push(cur); cur = { id: P.i[p], n: 1, t: P.t[p] }; } }
  if (cur && cur.n >= 5) runs.push(cur); runs.sort((a, b) => b.n - a.n);
  $('#sess').innerHTML = `<p class="lead-text">${fmtInt(ss.length)} sessions. A typical one lasts ${Math.round(med / 60)} minutes${longest[0] ? `, and the longest ran for ${fmtH(longest[0].secs)}` : ''}.</p>
    <div class="grid g2"><div><h3 class="sub-head">How long sessions last</h3><div class="chart" id="c-sl"></div></div>
    <div><h3 class="sub-head">Longest sessions</h3><ol class="rank-list plain">${longest.map(s => `<li><div class="who"><div><div class="t">${fmtDate(s.start)}</div><div class="a">Mostly ${esc(label([...s.art].sort((a, b) => b[1] - a[1])[0][0]))}</div></div></div><span class="v">${fmtH(s.secs)}</span></li>`).join('')}</ol></div></div>
    <h3 class="sub-head">Songs on repeat</h3><ol class="runs">${runs.slice(0, 8).map(r => { const [name, ai, , id] = D.lib.tracks[r.id]; return `<li>${img(trackUrl(r.id), name, 'sm')}<div class="who"><div><div class="t">${trackLink(r.id)}</div><div class="a">${artistLink(ai)}, ${monthName(r.t)}</div></div></div><span class="run" role="img" aria-label="${r.n} plays in a row">${'<i></i>'.repeat(Math.min(r.n, 40))}${r.n > 40 ? '<b>+</b>' : ''}</span><span class="run-n">${r.n}<small> in a row</small></span>${playBtn('track', id, name)}</li>`; }).join('')}</ol>`;
  const shortL = ['<5 min', '5–15', '15–30', '30–60', '1–2 h', '2 h+'], narrow = $('#c-sl').clientWidth < 520;
  barChart($('#c-sl'), { data: buckets.map(([a, b, l], i) => ({ key: i, label: narrow ? shortL[i] : l, full: l, value: lens.filter(v => v >= a && v < b).length })), height: 180, labelEvery: 1 });
}
function podsBlock() {
  const st = itemStats(), act = active(), L = D.lib, py = new Map(), by = new Map();
  for (let p = 0; p < P.n; p++) { if (!act[p]) continue; if (P.k[p] === 1) py.set(P.year[p], (py.get(P.year[p]) || 0) + P.s[p]); if (P.k[p] === 2) by.set(P.year[p], (by.get(P.year[p]) || 0) + P.s[p]); }
  const ys = [...new Set([...py.keys(), ...by.keys()])].sort().filter(y => (py.get(y) || 0) + (by.get(y) || 0) > 1800);
  const shows = topN(st.shows.secs, 8), books = topN(st.books.secs, 8, j => st.books.secs[j] > 1800);
  $('#pods').innerHTML = `<div class="chart" id="c-pb"></div><div class="grid g2">
    <div><h3 class="sub-head">Top podcasts</h3>${meterList(shows.map(s => ({ url: showUrl(s), title: L.shows[s], r: st.shows.secs[s] / (st.shows.secs[shows[0]] || 1), value: fmtH(st.shows.secs[s]), kind: 'pod' })))}</div>
    <div><h3 class="sub-head">Top audiobooks</h3>${books.length ? meterList(books.map(b => ({ url: bookUrl(b), title: L.books[b][0], r: st.books.secs[b] / (st.books.secs[books[0]] || 1), value: fmtH(st.books.secs[b]), kind: 'book' }))) : '<p class="muted">None in this period.</p>'}</div></div>`;
  stackedBars($('#c-pb'), { keys: [{ key: 'p', label: 'Podcasts', color: 'var(--series-2)' }, { key: 'b', label: 'Audiobooks', color: 'var(--series-3)' }], data: ys.map(y => ({ key: y, label: String(y), values: { p: (py.get(y) || 0) / 3600, b: (by.get(y) || 0) / 3600 } })), fmt: v => fmtHnum(v * 3600) + ' h', height: 180 });
}

// ================================================================ CONNECTIONS AND ERAS
// Everything below uses only your own plays (current filters), except "You might like",
// which reads data/similar.json from scripts/fetch_similar.py (ListenBrainz).
const SESSION_GAP = 1800; // seconds of silence that end a session

/** Counted music plays (30 s or more) in time order, plus a session number for each */
function musicSeq() {
  return memo('musicSeq', () => {
    const act = active(), q = [];
    for (let p = 0; p < P.n; p++) if (act[p] && P.k[p] === 0 && P.s[p] >= 30) q.push(p);
    const seq = Int32Array.from(q), sess = new Int32Array(seq.length);
    let s = 0;
    for (let j = 1; j < seq.length; j++) { const a = seq[j - 1], b = seq[j]; if (P.t[b] - (P.t[a] + P.s[a]) > SESSION_GAP) s++; sess[j] = s; }
    return { seq, sess, nSess: s + 1 };
  }, false);
}
/** Play times per track, grouped (CSR layout): times[off[t] .. off[t+1]) */
function trackTimes() {
  return memo('trackTimes', () => {
    const { seq } = musicSeq(), n = D.lib.tracks.length, off = new Int32Array(n + 1);
    for (const p of seq) off[P.i[p] + 1]++;
    for (let t = 0; t < n; t++) off[t + 1] += off[t];
    const fill = off.slice(0, n), times = new Float64Array(seq.length), at = new Int32Array(seq.length);
    seq.forEach((p, j) => { const k = fill[P.i[p]]++; times[k] = P.t[p]; at[k] = j; });
    return { off, times, at };
  }, false);
}
const yearsText = (y0, y1) => (y0 === y1 ? String(y0) : `${y0} to ${y1}`);
const yearOf = t => dateOf(t).getUTCFullYear();
function listText(names) { return names.length <= 1 ? (names[0] || '') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]; }
function durText(sec) { const d = sec / 86400; if (d < 14) return `${Math.max(1, Math.round(d))} days`; if (d < 70) return `${Math.round(d / 7)} weeks`; return `${Math.round(d / 30.4)} months`; }

// ---------------- songs played near each other
/** Songs you often played within 3 songs of track ti, in the same session */
function goesWith(ti, n = 10) {
  const { seq, sess } = musicSeq(), T = trackTimes(), total = trackStatsAll().plays, W = 3;
  const days = new Map(); // track -> Set(day)
  for (let k = T.off[ti]; k < T.off[ti + 1]; k++) {
    const j = T.at[k];
    for (let d = -W; d <= W; d++) {
      const m = j + d; if (!d || m < 0 || m >= seq.length || sess[m] !== sess[j]) continue;
      const o = P.i[seq[m]]; if (o === ti) continue;
      let s = days.get(o); if (!s) days.set(o, s = new Set()); s.add(P.day[seq[j]]);
    }
  }
  const out = [];
  const own = D.lib.tracks[ti][1];
  days.forEach((s, o) => { if (s.size >= 2) { const ds = [...s]; out.push({ t: o, days: s.size, y0: yearOf(Math.min(...ds) * 86400), y1: yearOf(Math.max(...ds) * 86400), score: s.size / Math.sqrt(total[o] || 1) * (D.lib.tracks[o][1] === own ? 0.5 : 1) }); } });
  return out.sort((a, b) => b.score - a.score).slice(0, n);
}

// ---------------- artist graph: artists played right after one another
function artistGraph() {
  return memo('artistGraph', () => {
    const { seq, sess } = musicSeq(), edge = new Map(), last = new Map();
    const A = D.lib.artists.length, deg = new Float64Array(A);
    for (let j = 1; j < seq.length; j++) {
      if (sess[j] !== sess[j - 1]) continue;
      const a = P.artist[seq[j - 1]], b = P.artist[seq[j]]; if (a === b) continue;
      const key = a < b ? a * A + b : b * A + a;
      if (last.get(key) === sess[j]) continue; // count each pair once per session
      last.set(key, sess[j]); edge.set(key, (edge.get(key) || 0) + 1); deg[a]++; deg[b]++;
    }
    const adj = new Map();
    edge.forEach((c, key) => {
      if (c < 2) return;
      const a = Math.floor(key / A), b = key % A, sim = c / Math.sqrt(deg[a] * deg[b]);
      for (const [x, y] of [[a, b], [b, a]]) { let l = adj.get(x); if (!l) adj.set(x, l = []); l.push([y, c, sim]); }
    });
    return { adj, deg, A, sim: (a, b) => { const c = edge.get(a < b ? a * A + b : b * A + a) || 0; return c ? c / Math.sqrt(deg[a] * deg[b]) : 0; } };
  }, false);
}
const edgeCost = sim => -Math.log(Math.min(0.95, sim)) + 0.15; // strong links are short, every hop costs a little
function minHeap() {
  const h = [];
  return {
    get size() { return h.length; },
    push(x) { h.push(x); let i = h.length - 1; while (i) { const pa = (i - 1) >> 1; if (h[pa][0] <= h[i][0]) break; [h[pa], h[i]] = [h[i], h[pa]]; i = pa; } },
    pop() { const top = h[0], end = h.pop(); if (h.length) { h[0] = end; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h.length && h[l][0] < h[m][0]) m = l; if (r < h.length && h[r][0] < h[m][0]) m = r; if (m === i) break; [h[m], h[i]] = [h[i], h[m]]; i = m; } } return top; },
  };
}
function shortestPath(from, to) {
  const { adj } = artistGraph(), dist = new Map([[from, 0]]), prev = new Map(), heap = minHeap();
  heap.push([0, from]);
  while (heap.size) {
    const [d, u] = heap.pop(); if (u === to) break; if (d > dist.get(u)) continue;
    for (const [v, , sim] of adj.get(u) || []) { const nd = d + edgeCost(sim); if (nd < (dist.has(v) ? dist.get(v) : Infinity)) { dist.set(v, nd); prev.set(v, u); heap.push([nd, v]); } }
  }
  if (!dist.has(to)) return null;
  const path = [to]; while (path[0] !== from) path.unshift(prev.get(path[0]));
  return path;
}
/** For each hop of an artist path, the pair of songs you most often played back to back */
function pathSongs(path) {
  const { seq, sess } = musicSeq(), pos = new Map(path.map((a, i) => [a, i])), pairs = path.slice(1).map(() => new Map());
  for (let j = 1; j < seq.length; j++) {
    if (sess[j] !== sess[j - 1]) continue;
    const pa = seq[j - 1], pb = seq[j], ia = pos.get(P.artist[pa]), ib = pos.get(P.artist[pb]);
    if (ia == null || ib == null || Math.abs(ia - ib) !== 1) continue;
    const lo = Math.min(ia, ib), [x, y] = ia < ib ? [P.i[pa], P.i[pb]] : [P.i[pb], P.i[pa]], key = x + ':' + y;
    pairs[lo].set(key, (pairs[lo].get(key) || 0) + 1);
  }
  const blocks = path.map(() => ({ inn: [], out: [] }));
  pairs.forEach((m, h) => {
    [...m].sort((a, b) => b[1] - a[1]).slice(0, 2).forEach(([key]) => { const [x, y] = key.split(':').map(Number); blocks[h].out.push(x); blocks[h + 1].inn.push(y); });
  });
  const out = [];
  blocks.forEach(b => { // arrive on the top incoming song, leave on the top outgoing song
    const order = [b.inn[0], b.inn[1], b.out[1], b.out[0]].filter(t => t != null);
    order.forEach(t => { if (!out.includes(t)) out.push(t); });
  });
  return out;
}
/** Artists that sit between groups of your top artists (weighted betweenness) */
function bridgeArtists() {
  return memo('bridges', () => {
    const st = allTime(), top = topN(st.artists.secs, 150), inTop = new Set(top), { adj } = artistGraph();
    const nb = new Map(top.map(a => [a, (adj.get(a) || []).filter(([b]) => inTop.has(b))]));
    const bc = new Map(top.map(a => [a, 0]));
    for (const s of top) { // Brandes with Dijkstra
      const S = [], pred = new Map(top.map(a => [a, []])), sigma = new Map(top.map(a => [a, 0])), dist = new Map();
      sigma.set(s, 1); dist.set(s, 0); const Q = minHeap(), done = new Set(); Q.push([0, s]);
      while (Q.size) {
        const [d, v] = Q.pop(); if (done.has(v)) continue; done.add(v); S.push(v);
        for (const [w, , sim] of nb.get(v)) {
          const nd = d + edgeCost(sim), dw = dist.has(w) ? dist.get(w) : Infinity;
          if (nd < dw - 1e-9) { dist.set(w, nd); Q.push([nd, w]); sigma.set(w, sigma.get(v)); pred.set(w, [v]); }
          else if (Math.abs(nd - dw) < 1e-9) { sigma.set(w, sigma.get(w) + sigma.get(v)); pred.get(w).push(v); }
        }
      }
      const delta = new Map(top.map(a => [a, 0]));
      while (S.length) { const w = S.pop(); for (const v of pred.get(w)) delta.set(v, delta.get(v) + sigma.get(v) / sigma.get(w) * (1 + delta.get(w))); if (w !== s) bc.set(w, bc.get(w) + delta.get(w)); }
    }
    const g = artistGraph();
    return [...bc].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([a]) => {
      const near = nb.get(a).slice().sort((x, y) => y[2] - x[2]).slice(0, 6).map(x => x[0]);
      let pair = null, best = Infinity;
      for (let i = 0; i < near.length; i++) for (let k = i + 1; k < near.length; k++) { const s = g.sim(near[i], near[k]); if (s < best) { best = s; pair = [near[i], near[k]]; } }
      return { a, pair };
    });
  }, false);
}

// ---------------- how things started
/** Context of a play: what came right before it in the same session, and how it started */
function playContext(j) {
  const { seq, sess } = musicSeq(), p = seq[j], prev = j > 0 && sess[j - 1] === sess[j] ? seq[j - 1] : -1, rs = P.rs[p];
  const by = prev >= 0 ? `${trackLink(P.i[prev])} by ${artistLink(P.artist[prev])}` : '';
  if (prev < 0) return { prev, html: rs === REASON.clickrow ? 'You picked it to start listening.' : 'It started a listening session.' };
  if (rs === REASON.clickrow) return { prev, html: `You picked it, right after ${by}.` };
  if (rs === REASON.trackdone) return { prev, html: `It played by itself after ${by}.` };
  if (rs === REASON.fwdbtn) return { prev, html: `It came on when you skipped ${by}.` };
  return { prev, html: `It came right after ${by}.` };
}
/** First counted play of each artist: seq index */
function firstPlayIdx() {
  return memo('firstIdx', () => {
    const { seq } = musicSeq(), a = new Int32Array(D.lib.artists.length).fill(-1);
    for (let j = 0; j < seq.length; j++) { const x = P.artist[seq[j]]; if (a[x] < 0) a[x] = j; }
    return a;
  }, false);
}
function gatewayData() {
  return memo('gateway', () => {
    const st = allTime(), first = firstPlayIdx(), { seq } = musicSeq();
    const favs = topN(st.artists.secs, 1e9, a => st.artists.secs[a] >= 10 * 3600 && first[a] >= 0);
    const led = new Map();
    const rows = favs.map(a => {
      const j = first[a], ctx = playContext(j);
      if (ctx.prev >= 0 && P.artist[ctx.prev] !== a) { const g = P.artist[ctx.prev]; if (!led.has(g)) led.set(g, []); led.get(g).push(a); }
      return { a, j, p: seq[j], ctx };
    });
    const gateways = [...led].filter(([, l]) => l.length >= 2).sort((x, y) => y[1].length - x[1].length || st.artists.secs[y[0]] - st.artists.secs[x[0]]);
    return { rows, gateways };
  }, false);
}

// ---------------- eras: stretches of months with similar top artists
const monthKeyLabel = mk => `${MON[mk % 12]} ${Math.floor(mk / 12)}`;
function erasData() {
  return memo('eras', () => {
    const { seq } = musicSeq(), months = new Map();
    for (const p of seq) { const mk = P.year[p] * 12 + P.mon[p]; let m = months.get(mk); if (!m) months.set(mk, m = new Map()); m.set(P.artist[p], (m.get(P.artist[p]) || 0) + P.s[p]); }
    const unit = m => { const v = new Map(); let s = 0; m.forEach((x, a) => { const r = Math.sqrt(x); v.set(a, r); s += r * r; }); s = Math.sqrt(s) || 1; v.forEach((x, a) => v.set(a, x / s)); return v; };
    const sum = (u, v) => { const o = new Map(u); v.forEach((x, a) => o.set(a, (o.get(a) || 0) + x)); return o; };
    const cos = (u, v) => { let d = 0, nu = 0, nv = 0; const [s, l] = u.size < v.size ? [u, v] : [v, u]; s.forEach((x, a) => { const y = l.get(a); if (y) d += x * y; }); u.forEach(x => { nu += x * x; }); v.forEach(x => { nv += x * x; }); return d / Math.sqrt(nu * nv || 1); };
    const keys = [...months.keys()].sort((a, b) => a - b).filter(mk => { let s = 0; months.get(mk).forEach(x => { s += x; }); return s >= 3 * 3600; });
    if (!keys.length) return [];
    let segs = keys.map(mk => ({ a: mk, b: mk, n: 1, v: unit(months.get(mk)) }));
    const MIN = 3, THRESH = 0.88; // tuned on this history: about one era per 8 to 12 months
    while (segs.length > 1) {
      let bi = -1, bs = -Infinity;
      for (let i = 0; i < segs.length - 1; i++) { const s = cos(segs[i].v, segs[i + 1].v) + (Math.min(segs[i].n, segs[i + 1].n) < MIN ? 1 : 0); if (s > bs) { bs = s; bi = i; } }
      if (bs < THRESH) break;
      const x = segs[bi], y = segs[bi + 1];
      segs.splice(bi, 2, { a: x.a, b: y.b, n: x.n + y.n, v: sum(x.v, y.v) });
    }
    // era boundaries cover the whole timeline: each era runs until the next one starts
    const lastMk = P.year[seq[seq.length - 1]] * 12 + P.mon[seq[seq.length - 1]];
    segs.forEach((s, i) => { s.b = i < segs.length - 1 ? segs[i + 1].a - 1 : lastMk; });
    segs[0].a = P.year[seq[0]] * 12 + P.mon[seq[0]]; // quiet early months belong to the first era
    const total = trackStatsAll().plays, life = allTime().artists.secs, eras = segs.map(s => ({ a: s.a, b: s.b, tr: new Map(), ar: new Map(), secs: 0 }));
    const idx = mk => { let lo = 0, hi = eras.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (eras[m].a <= mk) lo = m; else hi = m - 1; } return lo; };
    for (const p of seq) {
      const e = eras[idx(P.year[p] * 12 + P.mon[p])]; e.secs += P.s[p];
      e.tr.set(P.i[p], (e.tr.get(P.i[p]) || 0) + 1); e.ar.set(P.artist[p], (e.ar.get(P.artist[p]) || 0) + P.s[p]);
    }
    const first = firstSeen('artist');
    return eras.map(e => {
      const songs = [...e.tr].filter(([, c]) => c >= 3).map(([t, c]) => ({ t, n: c, share: c / (total[t] || c), score: c * c / (total[t] || c) })).sort((x, y) => y.score - x.score);
      const artists = [...e.ar].sort((x, y) => y[1] - x[1]);
      const signature = [...e.ar].map(([a, s]) => [a, s * s / (life[a] || s)]).sort((x, y) => y[1] - x[1]);
      const lead = [signature[0][0]]; if (signature[1] && signature[1][1] > signature[0][1] * 0.45) lead.push(signature[1][0]);
      const newFavs = artists.filter(([a]) => first[a] >= Date.UTC(Math.floor(e.a / 12), e.a % 12, 1) / 1000 && first[a] < Date.UTC(Math.floor((e.b + 1) / 12), (e.b + 1) % 12, 1) / 1000 && life[a] >= 3 * 3600).map(([a]) => a);
      return { a: e.a, b: e.b, secs: e.secs, songs, artists, lead, newFavs, months: e.b - e.a + 1 };
    });
  }, false);
}
const eraName = e => `The ${listText(e.lead.map(a => D.lib.artists[a]))} era`;
const eraRange = e => (e.a === e.b ? monthKeyLabel(e.a) : `${monthKeyLabel(e.a)} to ${monthKeyLabel(e.b)}`);

// ---------------- lifecycles: lasting favorites, short obsessions, slow burns
function lifecycles() {
  return memo('life', () => {
    const T = trackTimes(), n = D.lib.tracks.length, lasting = [], burst = [], slow = [];
    for (let t = 0; t < n; t++) {
      const o = T.off[t], c = T.off[t + 1] - o; if (c < 20) continue;
      const ts = T.times.subarray(o, o + c), yc = new Map();
      ts.forEach(x => { const y = yearOf(x); yc.set(y, (yc.get(y) || 0) + 1); });
      const ys = [...yc].filter(([, k]) => k >= 2).map(([y]) => y).sort((a, b) => a - b);
      if (ys.length >= 5) lasting.push({ t, c, years: ys.length, y0: ys[0], y1: ys[ys.length - 1] });
      const m = Math.ceil(c * 0.7); let win = Infinity, at = 0;
      for (let i = 0; i + m - 1 < c; i++) { const w = ts[i + m - 1] - ts[i]; if (w < win) { win = w; at = i; } }
      if (c >= 25 && win <= 42 * 86400) burst.push({ t, c, m, win, start: ts[at] });
      if (c >= 30) {
        const firstT = ts[0], early = ts.filter(x => x < firstT + 90 * 86400).length;
        const bestY = [...yc].sort((a, b) => b[1] - a[1])[0][0];
        if (early <= 3 && bestY - yearOf(firstT) >= 1) slow.push({ t, c, firstT, bestY });
      }
    }
    lasting.sort((a, b) => b.years - a.years || b.c - a.c); burst.sort((a, b) => b.c - a.c); slow.sort((a, b) => b.c - a.c);
    return { lasting, burst, slow };
  }, false);
}

// ---------------- ListenBrainz similar artists
const normName = s => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
function nameIndex() {
  return memo('nameIdx', () => {
    const st = itemStats('all'), m = new Map();
    D.lib.artists.forEach((nm, a) => { const k = normName(nm), cur = m.get(k); if (cur == null || st.artists.secs[a] > st.artists.secs[cur]) m.set(k, a); });
    return m;
  }, false);
}
/** Artists you have never played, ranked by how similar they are to the artists you play most */
function youMightLike() {
  return memo('mightLike', () => {
    const S = D.sim; if (!S || !S.artists) return [];
    const st = allTime(), names = nameIndex(), agg = new Map();
    for (const [aS, v] of Object.entries(S.artists)) {
      const a = +aS, h = st.artists.secs[a] / 3600; if (!(h > 0) || !v.similar.length) continue;
      const w = Math.sqrt(h), max = v.similar[0][2] || 1;
      v.similar.forEach(([nm, mb, sc]) => {
        if (names.has(normName(nm)) || /^\[.*\]$|^various artists$/i.test(nm)) return; // played at some point, or a placeholder like [theatre]
        let o = agg.get(mb); if (!o) agg.set(mb, o = { name: nm, mb, score: 0, from: [] });
        const c = w * sc / max; o.score += c; o.from.push([a, c]);
      });
    }
    return [...agg.values()].filter(o => o.from.length >= 2).sort((x, y) => y.score - x.score).map(o => ({ ...o, from: o.from.sort((x, y) => y[1] - x[1]).map(x => x[0]) }));
  }, false);
}
const spotifySearch = name => `https://open.spotify.com/search/${encodeURIComponent(name)}`;
function newArtistList(items) {
  return portraits(items.map(o => ({ img: D.sim.photos && D.sim.photos[o.mb], name: o.name, nameHtml: `<a href="${esc(spotifySearch(o.name))}" target="_blank" rel="noopener">${esc(o.name)}</a>`, cap: `Similar to ${listText(o.from.slice(0, 3).map(a => artistLink(a)))}` })));
}

// ---------------- playlists: save to Spotify or copy links
const MIX = new Map(); let mixSeq = 0;
function mixTools(tracks, name, description) {
  return mixToolsIds([...new Set(tracks)].map(t => D.lib.tracks[t][3]), name, description);
}
function mixToolsIds(rawIds, name, description) {
  const ids = [...new Set(rawIds.filter(Boolean))];
  if (ids.length < 2) return '';
  const id = 'mix' + (++mixSeq); MIX.set(id, { ids, name, description });
  const canSave = !!D.meta.spotify_client_id;
  return `<div class="toolbar mix-tools" data-mix="${id}">${canSave ? `<button class="btn" type="button" data-mix-act="save">${SPOTIFY_SVG} Save as a Spotify playlist</button>` : ''}<button class="btn ghost" type="button" data-mix-act="copy">Copy ${ids.length} song links</button><span class="mix-msg muted" role="status" aria-live="polite"></span></div>`;
}
const SPOTIFY_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 9.5c3.4-1 7-.7 10 1M7.6 12.8c2.8-.8 5.6-.5 8 .9M8.2 15.9c2.2-.6 4.3-.4 6.1.7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
async function mixAction(btn) {
  const box = btn.closest('[data-mix]'), mix = MIX.get(box.dataset.mix), msg = box.querySelector('.mix-msg');
  if (!mix) return;
  if (btn.dataset.mixAct === 'copy') {
    const text = mix.ids.map(id => `https://open.spotify.com/track/${id}`).join('\n');
    try { await navigator.clipboard.writeText(text); msg.textContent = 'Copied. In the Spotify desktop app, open a playlist and paste.'; }
    catch (e) { msg.textContent = 'Copying is blocked in this browser.'; }
    return;
  }
  btn.disabled = true; msg.textContent = 'Saving to Spotify';
  try { const url = await spotify.save(mix); msg.innerHTML = url ? `Saved. <a href="${esc(url)}" target="_blank" rel="noopener">Open the playlist in Spotify</a>` : ''; }
  catch (e) { msg.textContent = e.message; }
  btn.disabled = false;
}

// Spotify login with PKCE (no client secret), then create a private playlist and add the songs.
// Full-song playback on desktop adds the Web Playback SDK scopes (Spotify Premium only).
const PLAY_SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state';
const spotify = {
  // One redirect URI for everyone: the site root (https://coachw.club/music/, or http://127.0.0.1:8000/ locally).
  // The root page sends the login result back to the person's page saved in lh-spotify-auth.ret.
  redirect: () => location.origin + Lock.BASE,
  token: () => store.get('lh-spotify', null),
  async login(pending) {
    if (location.hostname === 'localhost') throw new Error('Spotify only accepts 127.0.0.1. Open this page at http://127.0.0.1' + (location.port ? ':' + location.port : '') + location.pathname + ' and try again.');
    const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'[b % 66]).join('');
    const verifier = rnd(64), state = rnd(16);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...hash)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    try { sessionStorage.setItem('lh-spotify-auth', JSON.stringify({ verifier, state, pending, hash: location.hash, ret: location.pathname })); } catch (e) { throw new Error('This browser blocks storage, so Spotify login cannot work here.'); }
    const scope = 'playlist-modify-private playlist-modify-public' + ((pending && pending.fullplay) || this.hasScope('streaming') ? ' ' + PLAY_SCOPES : '');
    location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({ response_type: 'code', client_id: D.meta.spotify_client_id, scope, redirect_uri: this.redirect(), code_challenge_method: 'S256', code_challenge: challenge, state });
    return new Promise(() => {}); // the page is leaving
  },
  async tokenRequest(params) {
    const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: D.meta.spotify_client_id, ...params }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('Spotify login failed (' + (j.error_description || j.error || r.status) + ').');
    const old = this.token() || {};
    const tok = { access: j.access_token, refresh: j.refresh_token || old.refresh, exp: Date.now() + (j.expires_in - 60) * 1000, scope: j.scope || old.scope || '' };
    store.set('lh-spotify', tok); return tok;
  },
  async access() {
    let tok = this.token();
    if (tok && tok.exp > Date.now()) return tok.access;
    if (tok && tok.refresh) { try { tok = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: tok.refresh }); return tok.access; } catch (e) { store.set('lh-spotify', null); } }
    return null;
  },
  hasScope: sc => ((spotify.token() || {}).scope || '').split(' ').includes(sc),
  async api(path, body, method = 'POST') {
    const r = await fetch('https://api.spotify.com/v1' + path, { method, headers: { Authorization: 'Bearer ' + await this.access(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.status === 401) { store.set('lh-spotify', null); throw Object.assign(new Error('relogin'), { relogin: true }); }
    if (r.status === 403) throw new Error('Spotify refused. Only accounts the site owner has added to the Spotify app can save playlists from this site.');
    if (!r.ok) throw Object.assign(new Error(`Spotify could not save the playlist (error ${r.status}).`), { status: r.status });
    return r.status === 204 ? {} : r.json().catch(() => ({}));
  },
  async save(mix) {
    if (!(await this.access())) return this.login(mix);
    try {
      const pl = await this.api('/me/playlists', { name: mix.name, description: mix.description || 'Made from my listening history', public: false });
      const uris = mix.ids.map(id => 'spotify:track:' + id);
      for (let i = 0; i < uris.length; i += 100) {
        const chunk = { uris: uris.slice(i, i + 100) };
        try { await this.api(`/playlists/${pl.id}/items`, chunk); }
        catch (e) { if (e.status === 404) await this.api(`/playlists/${pl.id}/tracks`, chunk); else throw e; }
      }
      return (pl.external_urls && pl.external_urls.spotify) || `https://open.spotify.com/playlist/${pl.id}`;
    } catch (e) { if (e.relogin) return this.login(mix); throw e; }
  },
  /** Back from Spotify's login page: finish login, save the waiting playlist, restore the page */
  async finishLogin() {
    const q = new URLSearchParams(location.search); if (!q.has('code') && !q.has('error')) return;
    let saved = null; try { saved = JSON.parse(sessionStorage.getItem('lh-spotify-auth')); if (saved && saved.ret && saved.ret !== location.pathname) saved = null; else sessionStorage.removeItem('lh-spotify-auth'); } catch (e) { /* storage unavailable */ }
    history.replaceState(null, '', location.pathname + ((saved && saved.hash) || location.hash));
    if (!saved || q.get('state') !== saved.state) return toast('Spotify login did not finish. Try again.');
    if (q.has('error')) return toast('Spotify login was cancelled.');
    try {
      await this.tokenRequest({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: this.redirect(), code_verifier: saved.verifier });
      if (saved.pending && saved.pending.fullplay) { FULL.setOn(true); toast('Full songs are on. Press play on any song.', 8000); }
      else if (saved.pending) { toast('Saving to Spotify'); const url = await this.save(saved.pending); toast(`Saved "${esc(saved.pending.name)}". <a href="${esc(url)}" target="_blank" rel="noopener">Open it in Spotify</a>`, 12000); }
    } catch (e) { toast(esc(e.message), 12000); }
  },
};
let toastTimer = null;
function toast(html, ms = 6000) { const t = $('#toast'); t.innerHTML = html; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms); }

// ---------------- additions to the song and artist pages
function lifeNote(ti) {
  const L = lifecycles(), f = (arr) => arr.find(r => r.t === ti);
  const a = f(L.lasting), b = f(L.burst), c = f(L.slow);
  if (a) return ` It's one of your lasting favorites, played in ${a.years} different years.`;
  if (c) return ` It grew on you: you first heard it in ${monthName(c.firstT)} but played it most in ${c.bestY}.`;
  if (b) return ` It was a short obsession: ${b.m} of its ${b.c} plays came within ${durText(b.win)}.`;
  return '';
}
function trackStartBlock(ti) {
  const T = trackTimes(); if (T.off[ti] === T.off[ti + 1]) return '';
  const j = T.at[T.off[ti]], p = musicSeq().seq[j];
  return `<section class="block"><h2>How it started</h2><p class="lead-text">You first played it on ${fmtDate(P.t[p])} at ${fmtTime(P.t[p])}. ${playContext(j).html}</p></section>`;
}
function goesWithBlock(ti) {
  const gw = goesWith(ti, 10); if (!gw.length) return '';
  const name = D.lib.tracks[ti][0];
  return `<section class="block"><h2>Goes with</h2><p class="sub">Songs you often played within a few songs of this one. Rare songs that keep showing up next to it rank higher than your all-time hits.</p>
    ${mixTools([ti].concat(gw.map(g => g.t)), `Goes with ${name}`, `Songs I played next to ${name}, from my listening history.`)}
    ${coverRow(gw.slice(0, 4).map(g => g.t), (t, i) => `Together on ${gw[i].days} days`)}
    <ol class="rank-list">${gw.slice(4).map((g, i) => songRow(g.t, `Together on ${g.days} days, ${yearsText(g.y0, g.y1)}`, i + 5)).join('')}</ol></section>`;
}
function artistStart(ai) {
  const j = firstPlayIdx()[ai]; if (j < 0) return '';
  const p = musicSeq().seq[j];
  return `<p>The first song you played was ${trackLink(P.i[p])}, on ${fmtDate(P.t[p])}. ${playContext(j).html}</p>`;
}
function artistLinksBlock(ai) {
  const g = artistGraph(), st = allTime();
  const near = (g.adj.get(ai) || []).filter(([, c]) => c >= 3).sort((x, y) => y[2] - x[2]).slice(0, 8);
  const sim = D.sim && D.sim.artists && D.sim.artists[ai];
  let simHtml = '';
  if (sim && sim.similar.length) {
    const names = nameIndex(), rows = sim.similar.slice(0, 10).map(([nm, mb]) => {
      const a = names.get(normName(nm));
      if (a != null && st.artists.secs[a] > 0) return `<li>${img(artistUrl(a), nm, 'sm round')}<div class="who"><div><div class="t">${artistLink(a)}</div></div></div><span class="v">${fmtH(st.artists.secs[a])}</span></li>`;
      return `<li>${img(D.sim.photos && D.sim.photos[mb], nm, 'sm round')}<div class="who"><div><div class="t"><a href="${esc(spotifySearch(nm))}" target="_blank" rel="noopener">${esc(nm)}</a></div><div class="a">${a != null ? 'Hidden by your filters' : 'Never played'}</div></div></div><a class="v" href="${esc(spotifySearch(nm))}" target="_blank" rel="noopener">Find on Spotify</a></li>`;
    });
    simHtml = `<section class="block"><h2>Similar artists</h2><p class="sub">From ListenBrainz, an open music database.</p><ol class="rank-list">${rows.join('')}</ol></section>`;
  }
  if (!near.length && !simHtml) return '';
  return `<div class="grid g2">
    ${near.length ? `<section class="block"><h2>Played next to</h2><p class="sub">Artists you often played right before or after ${esc(D.lib.artists[ai])}.</p>${portraits(near.slice(0, 6).map(([b, c]) => ({ a: b, cap: `${fmtInt(c)} sessions together` })), 'three')}</section>` : '<div></div>'}
    ${simHtml}</div>`;
}

// ---------------- Eras page
const EZ = { month: null, shown: { lasting: 8, burst: 8, slow: 8 } };
// Eras and binges: every year January to December. Eras are the big blocks on top, binges (a few weeks
// when a couple of artists took over) hang under the month line. Picking one opens its songs under that year.
function eraYears() {
  return memo('eraYears', () => P.years.filter(y => { const d = calYearData(y); return d && d.secs >= 20 * 3600; }).sort((a, b) => b - a), false);
}
const eraIdx = e => erasData().indexOf(e);
const yearFrac = (y, t) => Math.max(0, Math.min(1, (t - Date.UTC(y, 0, 1) / 1000) / ((Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / 1000)));
/** The binge a date falls in, as [year, index] */
function bingeAt(t) { const y = yearOf(t), d = calYearData(y); if (!d) return null; const i = d.subs.findIndex(x => t >= x.start && t <= x.end); return i < 0 ? null : [y, i]; }

V.eras = ([yS, selS]) => {
  const eras = erasData(), years = eraYears();
  if (!eras.length || !years.length) { view().innerHTML = `<section class="page-intro"><h1>Eras and binges</h1><p>${esc(filterNote())} There is not enough listening to find eras.</p></section>`; return; }
  // older links: #/eras/<month key> opened an era, #/binges/<school year> a school year
  if (yS != null && +yS > 9999) { const e = eras.find(x => x.a <= +yS && +yS <= x.b); if (e) { location.replace(`#/eras/${Math.min(Math.floor(e.b / 12), years[0])}/e${e.a}`); return; } }
  const Y = years.includes(+yS) ? +yS : null;
  let sel = null;
  if (Y != null && /^e\d+$/.test(selS || '')) { const e = eras.find(x => x.a === +selS.slice(1)); if (e) sel = { kind: 'e', e }; }
  if (Y != null && /^b\d+$/.test(selS || '')) { const x = calYearData(Y).subs[+selS.slice(1)]; if (x) sel = { kind: 'b', x, i: +selS.slice(1) }; }
  view().innerHTML = `
    <section class="page-intro"><h1>Eras and binges</h1><p>One row per year, January to December. The tall blocks are eras, months when the same artists ruled. The covers under the line are binges, a few weeks when a couple of artists took over. Pick either to hear its songs.</p></section>
    ${years.map((y, i) => yearRow(y, i, eras, Y === y ? sel : null)).join('')}
    <p class="note ey-note">${eras.length} eras since ${monthKeyLabel(eras[0].a)}. ${esc(filterNote())}</p>
    <section class="block" id="seasons"></section>
    <section class="block" id="life"></section>
    <section class="block" id="month"></section>`;
  seasonGrid(); lifeBlock(); monthBlock();
  view().querySelectorAll('.ey-arts').forEach(b => b.onclick = () => { const open = b.getAttribute('aria-expanded') !== 'true'; b.setAttribute('aria-expanded', String(open)); b.nextElementSibling.hidden = !open; });
  layoutBinges(); fitEraNames(); if (document.fonts) document.fonts.ready.then(() => { layoutBinges(); fitEraNames(); });
  if (sel) { const on = view().querySelector(`#y${Y} .ey-lanes .on`), sc = on && on.closest('.ey-scroll'); if (sc && sc.scrollWidth > sc.clientWidth) sc.scrollLeft = Math.max(0, on.offsetLeft - 16); }
  if (sel) requestAnimationFrame(() => { const row = $('#y' + Y), r = row && row.getBoundingClientRect(); if (r && (r.top < 0 || r.top > innerHeight * 0.5)) jumpTo('y' + Y, false); });
};
function yearRow(y, i, eras, sel) {
  const y0 = y * 12, y1 = y0 + 11, d = calYearData(y);
  const blocks = eras.filter(e => e.b >= y0 && e.a <= y1).map(e => {
    const a = Math.max(e.a, y0), b = Math.min(e.b, y1), x = (a - y0) / 12 * 100, w = (b - a + 1) / 12 * 100, k = eraIdx(e), on = sel && sel.kind === 'e' && sel.e === e;
    const name = listText(e.lead.map(ai => D.lib.artists[ai])), wide = b - a >= 2, cont = e.a < y0 ? `from ${monthKeyLabel(e.a)}` : e.b > y1 ? `to ${monthKeyLabel(e.b)}` : '';
    return `<a class="ey-era${k % 2 ? ' g' : ''}${wide ? '' : ' narrow'}${on ? ' on' : ''}" href="#/eras/${y}/e${e.a}" style="left:${x.toFixed(3)}%;width:${w.toFixed(3)}%" ${on ? 'aria-current="true"' : ''} aria-label="${esc(eraName(e))}, ${esc(eraRange(e))}">
      ${wide ? img(artistUrl(e.lead[0]), name, 'ey-ph') : ''}<span class="ey-et"><b>${esc(name)}</b><small>${wide ? `${esc(eraRange(e))}, ${fmtInt(e.secs / 3600)} hours` : esc(cont)}</small></span></a>`;
  }).join('');
  const subs = (d ? d.subs : []).map((x, k) => { const on = sel && sel.kind === 'b' && sel.i === k, t = x.songs[0] ? x.songs[0].t : null;
    return `<a class="ey-sub${on ? ' on' : ''}" href="#/eras/${y}/b${k}" style="--x:${(yearFrac(y, x.start) * 100).toFixed(3)}%" ${on ? 'aria-current="true"' : ''}>${img(t != null ? trackUrl(t) : artistUrl(x.lead[0]), subName(x), 'ey-cv')}<span><b>${esc(subName(x))}</b><small>${fmtMD(x.start)} to ${fmtMD(x.end)}</small></span></a>`; }).join('');
  return `<section class="ey${i % 2 ? '' : ' band'}" id="y${y}" aria-labelledby="yh${y}">
    <div class="ey-row">
      <h2 class="ey-n" id="yh${y}">${y}</h2>
      <div class="ey-scroll"><div class="ey-lanes">
        <div class="ey-eras">${blocks}</div>
        <div class="ey-rule" aria-hidden="true"></div>
        <div class="ey-ticks" aria-hidden="true">${MON.map(m => `<span>${m}</span>`).join('')}</div>
        <div class="ey-subs">${subs}</div>
      </div></div>
    </div>
    ${sel ? eraOpen(y, sel) : ''}
  </section>`;
}
function eraOpen(y, sel) {
  const close = `<a class="ey-close" href="#/eras/${y}">Close</a>`;
  if (sel.kind === 'e') {
    const e = sel.e, lead = e.songs[0];
    return `<div class="ey-open" id="era-open">
      <div class="ey-oh"><h3>${esc(eraName(e))}</h3>${close}</div>
      <p class="sub">${esc(eraRange(e))}, ${e.months} ${e.months === 1 ? 'month' : 'months'} and ${fmtInt(e.secs / 3600)} hours of music.${lead ? ` The song that defined it was ${trackLink(lead.t)} by ${artistLink(D.lib.tracks[lead.t][1])}.` : ''}</p>
      ${e.songs.length ? `${mixTools(e.songs.slice(0, 30).map(s => s.t), `${eraName(e)} (${yearsText(Math.floor(e.a / 12), Math.floor(e.b / 12))})`, `The songs that defined ${eraRange(e)} in my listening history.`)}
      <div class="ey-songs">${frontis(lead.t, `${fmtInt(lead.n)} plays in this era`)}${toc(e.songs.slice(0, 12).map(s => [s.t, fmtInt(s.n), 'plays']))}</div>` : '<p class="muted">No song was played enough to stand out.</p>'}
      ${artistsFold(e.artists.slice(0, 6), e.newFavs)}
    </div>`;
  }
  const x = sel.x;
  return `<div class="ey-open" id="era-open">
    <div class="ey-oh"><h3>${esc(subName(x))}</h3>${close}</div>
    <p class="sub">${fmtMD(x.start)} to ${fmtMD(x.end)}, ${y}, ${fmtH(x.secs)} of music.${x.songs[0] ? ` The song of this stretch was ${trackLink(x.songs[0].t)}, played ${fmtInt(x.songs[0].n)} times.` : ''}</p>
    ${x.songs.length ? `${mixTools(x.songs.slice(0, 30).map(o => o.t), `${subName(x)}, ${fmtMD(x.start)} to ${fmtMD(x.end)} ${y}`, `My songs from ${fmtMD(x.start)} to ${fmtMD(x.end)}, ${y}.`)}${counters(x.songs.slice(0, 8).map(o => [o.t, o.n]))}` : '<p class="muted">No song was played enough to stand out.</p>'}
    ${artistsFold(x.artists.slice(0, 6), [])}
  </div>`;
}
function artistsFold(list, newFavs) {
  return `<div class="ey-fold"><button type="button" class="ey-arts" aria-expanded="false">${ARROW_SVG}Top artists</button><div hidden>
    ${portraits(list.map(([a, v]) => ({ a, cap: fmtH(v) })), 'three')}
    ${newFavs.length ? `<h4 class="sub-head">New artists you went on to love</h4><p class="muted">${listText(newFavs.slice(0, 6).map(artistLink))}</p>` : ''}</div></div>`;
}
/** Each era name shrinks until it fits its block, whole words first. A block too thin for its photo drops it,
 *  the dates line shrinks before the name gets tiny, and only a word too long even at 10px breaks. */
function fitEraNames() {
  view().querySelectorAll('.ey-et').forEach(et => {
    const b = et.querySelector('b'), sm = et.querySelector('small'), era = et.closest('.ey-era'); if (!b) return;
    b.style.fontSize = ''; if (sm) sm.style.fontSize = ''; b.classList.remove('brk'); era.classList.remove('nophoto');
    if (era.querySelector('.ey-ph') && et.clientWidth < 96) era.classList.add('nophoto');
    const fits = () => et.scrollHeight <= et.clientHeight + 1 && b.scrollWidth <= b.clientWidth + 1;
    const shrink = (lo, hi) => { if (fits()) return true; while (hi - lo > 0.5) { const m = (lo + hi) / 2; b.style.fontSize = m + 'px'; if (fits()) lo = m; else hi = m; } b.style.fontSize = lo + 'px'; return fits(); };
    const max = parseFloat(getComputedStyle(b).fontSize);
    if (shrink(Math.min(13, max), max)) return;
    if (sm) { sm.style.fontSize = '11px'; b.style.fontSize = max + 'px'; if (shrink(Math.min(13, max), max)) return; }
    if (shrink(10, 13)) return;
    b.classList.add('brk');
  });
}
/** Binge names hang under the month line at their start dates; a name that would collide drops a row */
function layoutBinges() {
  view().querySelectorAll('.ey-subs').forEach(box => {
    const W = box.clientWidth, ends = [], gap = 14, rowH = 64;
    box.querySelectorAll('.ey-sub').forEach(l => {
      let x = parseFloat(l.style.getPropertyValue('--x')) / 100 * W; const w = Math.min(l.offsetWidth, 230);
      x = Math.min(x, W - w);
      let r = ends.findIndex(e => e + gap <= x); if (r < 0) { r = ends.length; ends.push(0); }
      ends[r] = x + w; l.style.left = x + 'px'; l.style.top = r * rowH + 'px'; l.style.zIndex = 20 - r; l.style.setProperty('--lead', (r * rowH + 10) + 'px');
    });
    box.style.height = Math.max(1, ends.length) * rowH + 'px';
  });
}
/** Each season's biggest binge song, one school year per row (August to July) */
function seasonGrid() {
  const seasons = bingeData(), el = $('#seasons'); if (!el) return;
  if (!seasons.length) { el.innerHTML = ''; return; }
  const byK = new Map(seasons.map(s => [s.k, s])), sys = [...new Set(seasons.map(s => Math.floor(s.k / 4)))].sort((a, b) => b - a);
  const start = k => { const sy = Math.floor(k / 4), q = k % 4; return [Date.UTC(sy, 7, 1), Date.UTC(sy, 11, 1), Date.UTC(sy + 1, 2, 1), Date.UTC(sy + 1, 5, 1)][q] / 1000; };
  el.innerHTML = `<h2>Biggest binge each season</h2>
    <p class="sub">The one song you couldn't stop playing each season, one school year per row. Pick a cover to see that stretch in its year.</p>
    <div class="binge-grid binge-landing">
      <div class="binge-row head" aria-hidden="true"><span class="binge-year"></span>${SEASONS.map((s, q) => `<span class="binge-season">${s}<small>${SEASON_MONTHS[q]}</small></span>`).join('')}</div>
      ${sys.map(sy => `<div class="binge-row"><span class="binge-year">${syLabel(sy)}</span>${SEASONS.map((_, q) => {
        const s = byK.get(sy * 4 + q); if (!s) return `<span class="binge-cell empty" aria-hidden="true"></span>`;
        const top = s.songs[0], [name, ai] = D.lib.tracks[top.t], at = bingeAt(start(s.k) + 20 * 86400), href = at ? `#/eras/${at[0]}/b${at[1]}` : `#/track/${top.t}`;
        return `<a class="binge-cell" href="${href}" aria-label="${esc(seasonLabel(s.k))}: ${esc(name)} by ${esc(D.lib.artists[ai])}, ${top.n} plays">${img(trackUrl(top.t), name, 'cover')}<span class="t">${esc(name)}</span></a>`;
      }).join('')}</div>`).join('')}
    </div>
    <p class="note">A binge song is one you played at least ${BINGE_MIN} times in a season, ranked by how many of its plays ever happened in that season.</p>`;
}
function lifeBlock() {
  const L = lifecycles(), sh = EZ.shown;
  const col = (key, title, sub, rows, detail, mixName) => `<div><h3 class="sub-head">${title}</h3><p class="sub">${sub}</p>
    ${rows.length ? `${mixTools(rows.slice(0, 40).map(r => r.t), mixName, '')}${toc(rows.slice(0, sh[key]).map(r => [r.t, detail(r), '']))}
    ${rows.length > sh[key] ? `<button class="btn ghost more" data-life="${key}">Show more</button>` : ''}` : '<p class="muted">None with the current filters.</p>'}</div>`;
  $('#life').innerHTML = `<h2>Lasting favorites and short obsessions</h2>
    <p class="sub">Some songs stay with you for years. Others take over for a few weeks and then disappear.</p>
    <div class="grid g2">
      ${col('lasting', 'Lasting favorites', 'Played in at least 5 different years.', L.lasting, r => `${r.years} years, ${yearsText(r.y0, r.y1)}`, 'Lasting favorites')}
      ${col('burst', 'Short obsessions', 'Most of their plays came within 6 weeks.', L.burst, r => `${r.m} of ${r.c} plays in ${durText(r.win)}, ${monthName(r.start)}`, 'Short obsessions')}
    </div>
    ${col('slow', 'Songs that grew on you', 'You heard them early but only started playing them a lot a year or more later.', L.slow, r => `First heard ${monthName(r.firstT)}, most plays in ${r.bestY}`, 'Songs that grew on me')}`;
  $('#life').querySelectorAll('[data-life]').forEach(b => b.onclick = () => { sh[b.dataset.life] += 10; lifeBlock(); });
}
function monthBlock() {
  const { seq } = musicSeq(), lastMk = P.year[seq[seq.length - 1]] * 12 + P.mon[seq[seq.length - 1]], firstMk = P.year[seq[0]] * 12 + P.mon[seq[0]];
  if (EZ.month == null) EZ.month = lastMk - 12;
  EZ.month = Math.max(firstMk, Math.min(lastMk, EZ.month));
  const mk = EZ.month, total = trackStatsAll().plays, first = firstSeen('artist'), life = allTime().artists.secs;
  const tr = new Map(), ar = new Map(), monS = new Map();
  let secs = 0;
  for (const p of seq) {
    const k = P.year[p] * 12 + P.mon[p];
    if (Math.floor(k / 12) === Math.floor(mk / 12)) monS.set(k, (monS.get(k) || 0) + P.s[p]);
    if (k !== mk) continue;
    secs += P.s[p]; tr.set(P.i[p], (tr.get(P.i[p]) || 0) + 1); ar.set(P.artist[p], (ar.get(P.artist[p]) || 0) + P.s[p]);
  }
  const yearAvg = [...monS.values()].reduce((s, v) => s + v, 0) / (monS.size || 1);
  const top = [...tr].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const only = [...tr].filter(([, c]) => c >= 3).map(([t, c]) => [t, c, c * c / (total[t] || c)]).sort((a, b) => b[2] - a[2]).filter(([t]) => !top.slice(0, 3).some(x => x[0] === t)).slice(0, 5);
  const m0 = Date.UTC(Math.floor(mk / 12), mk % 12, 1) / 1000, m1 = Date.UTC(Math.floor((mk + 1) / 12), (mk + 1) % 12, 1) / 1000;
  const newA = [...ar.keys()].filter(a => first[a] >= m0 && first[a] < m1).sort((a, b) => life[b] - life[a]).slice(0, 5);
  const ys = d3.range(Math.floor(firstMk / 12), Math.floor(lastMk / 12) + 1);
  const cmp = !secs ? '' : secs > yearAvg * 1.25 ? `, more than a typical month that year (${fmtInt(yearAvg / 3600)} hours)` : secs < yearAvg * 0.75 ? `, less than a typical month that year (${fmtInt(yearAvg / 3600)} hours)` : ', about a typical month for that year';
  $('#month').innerHTML = `<h2>Pick any month</h2>
    <p class="sub">See what you were playing in any month, and what made it different.</p>
    <div class="toolbar">
      <label><span class="sr-only">Month</span><select id="mSel" class="input select">${MONTH.map((m, i) => `<option value="${i}" ${i === mk % 12 ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label><span class="sr-only">Year</span><select id="ySel" class="input select">${ys.map(y => `<option ${y === Math.floor(mk / 12) ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
      <button class="btn ghost" type="button" id="mPrev" ${mk <= firstMk ? 'disabled' : ''}>Previous month</button>
      <button class="btn ghost" type="button" id="mNext" ${mk >= lastMk ? 'disabled' : ''}>Next month</button>
    </div>
    <h3 class="month-head">${MONTH[mk % 12]} ${Math.floor(mk / 12)}</h3>
    ${secs ? `<p class="sub">${fmtH(secs)} of music${cmp}.</p>
    <div class="grid g2">
      <div><h3 class="sub-head">Played most</h3>${toc(top.map(([t, c]) => [t, c, 'plays']))}</div>
      <div><h3 class="sub-head">Mostly that month</h3>${only.length ? toc(only.map(([t, c]) => [t, `${c} of ${total[t]}`, 'plays ever'])) : '<p class="muted">Nothing stood out.</p>'}
      ${newA.length ? `<h3 class="sub-head">Heard for the first time</h3>${rankList(newA.map(a => ({ url: artistUrl(a), title: D.lib.artists[a], titleHtml: artistLink(a), value: `${fmtH(life[a])} since`, round: true })))}` : ''}</div>
    </div>` : '<p class="muted">No music this month with the current filters.</p>'}`;
  const set = v => { EZ.month = v; monthBlock(); };
  $('#mSel').onchange = () => set(Math.floor(mk / 12) * 12 + +$('#mSel').value);
  $('#ySel').onchange = () => set(+$('#ySel').value * 12 + mk % 12);
  $('#mPrev').onclick = () => set(mk - 1); $('#mNext').onclick = () => set(mk + 1);
}

// ---------------- Connections page
const CX = { from: null, to: null, found: 8, like: 8 };
V.connections = () => {
  const st = allTime(), G = gatewayData();
  const names = topN(st.artists.secs, 3000);
  if (CX.from == null || !(st.artists.secs[CX.from] > 0) || CX.to == null || !(st.artists.secs[CX.to] > 0)) {
    const ys = storyYears(), a = ys.length ? topN(itemStats(ys[0]).artists.secs, 1)[0] : names[0];
    CX.from = a ?? names[0];
    // start with a pair that has artists in between, so the first playlist shows what the tool does
    const pool = names.slice(0, 80).filter(x => x !== CX.from), lens = pool.map(x => (shortestPath(CX.from, x) || []).length);
    const best = Math.max(...lens); CX.to = pool[lens.findIndex(l => l === Math.min(best, 4))] ?? names[1];
  }
  const like = youMightLike(), bridges = bridgeArtists();
  view().innerHTML = `
    <section class="page-intro"><h1>Connections</h1><p>How your artists link up: the songs you played back to back, how you found your favorites, and new artists close to them.</p></section>
    <nav class="jump" aria-label="On this page"><a href="#c-path" data-to="c-path">From one artist to another</a><a href="#c-found" data-to="c-found">How you found them</a><a href="#c-bridge" data-to="c-bridge">Bridges</a>${like.length ? '<a href="#c-new" data-to="c-new">You might like</a>' : ''}</nav>
    <section class="block" id="c-path">
      <h2>From one artist to another</h2>
      <p class="sub">Pick two artists. You get a playlist that travels between them, using songs you really played back to back.</p>
      <form class="pathform" id="pathForm">
        <label><span class="lbl">From</span><input class="input" id="pFrom" list="artistNames" value="${esc(D.lib.artists[CX.from])}" autocomplete="off"></label>
        <label><span class="lbl">To</span><input class="input" id="pTo" list="artistNames" value="${esc(D.lib.artists[CX.to])}" autocomplete="off"></label>
        <button class="btn" type="submit">Make the playlist</button>
        <button class="btn ghost" type="button" id="pRand">Surprise me</button>
      </form>
      <datalist id="artistNames">${names.map(a => `<option value="${esc(D.lib.artists[a])}">`).join('')}</datalist>
      <div id="pathOut" aria-live="polite"></div>
    </section>
    <section class="block" id="c-found">
      <h2>How you found your favorite artists</h2>
      <p class="sub">The first song you played by each artist you went on to hear for 10 hours or more, and what you were playing right before.</p>
      ${portraits(G.rows.slice(0, CX.found).map(r => { const t = P.i[r.p], id = D.lib.tracks[t][3]; return { a: r.a, cap: `First song ${trackLink(t)}, ${MON[dateOf(P.t[r.p]).getUTCMonth()]} ${yearOf(P.t[r.p])}. ${r.ctx.html} ${playBtn('track', id, D.lib.tracks[t][0])}` }; }), 'found')}
      ${G.rows.length > CX.found ? `<button class="btn ghost more" id="foundMore">Show more</button>` : ''}
      ${G.gateways.length ? `<h3 class="sub-head">Artists that led you to others</h3><p class="sub">You were playing these artists right before you first heard several later favorites.</p>
        ${portraits(G.gateways.slice(0, 4).map(([g, l]) => ({ a: g, cap: `Led to ${listText(l.slice(0, 4).map(artistLink))}${l.length > 4 ? ` and ${l.length - 4} more` : ''}` })))}` : ''}
    </section>
    <section class="block" id="c-bridge">
      <h2>Bridge artists</h2>
      <p class="sub">Among your top 150 artists, these sit between groups you rarely play together. They show up most often on the shortest path from one artist to another.</p>
      ${bridges.length ? `<ul class="spans">${bridges.map(({ a, pair }) => `<li>${pair ? `<span class="bank">${img(artistUrl(pair[0]), D.lib.artists[pair[0]], 'round')}<span>${artistLink(pair[0])}</span></span>` : '<span></span>'}
        <span class="bridge">${img(artistUrl(a), D.lib.artists[a], 'round')}<span class="bridge-n">${artistLink(a)}</span></span>
        ${pair ? `<span class="bank">${img(artistUrl(pair[1]), D.lib.artists[pair[1]], 'round')}<span>${artistLink(pair[1])}</span></span>` : '<span></span>'}</li>`).join('')}</ul>` : '<p class="muted">Not enough listening to find bridges.</p>'}
    </section>
    ${like.length ? `<section class="block" id="c-new">
      <h2>You might like</h2>
      <p class="sub">Artists you have never played that are similar to several of your favorites. Similar artists come from ListenBrainz, an open music database, so a few matches may be off.</p>
      ${newArtistList(like.slice(0, CX.like))}
      ${like.length > CX.like ? `<button class="btn ghost more" id="likeMore">Show more</button>` : ''}
    </section>` : ''}`;
  view().querySelectorAll('[data-to]').forEach(a => a.onclick = e => { e.preventDefault(); jumpTo(a.dataset.to); });
  const byName = new Map(); names.slice().reverse().forEach(a => byName.set(D.lib.artists[a].toLowerCase(), a));
  const run = () => {
    const f = byName.get($('#pFrom').value.trim().toLowerCase()), t = byName.get($('#pTo').value.trim().toLowerCase());
    if (f == null || t == null) { $('#pathOut').innerHTML = `<p class="muted">Pick both artists from the list.</p>`; return; }
    CX.from = f; CX.to = t; pathBlock(f, t);
  };
  $('#pathForm').onsubmit = e => { e.preventDefault(); run(); };
  $('#pRand').onclick = () => { const pool = names.slice(0, 120); const f = pool[Math.floor(Math.random() * pool.length)]; let t = f; while (t === f) t = pool[Math.floor(Math.random() * pool.length)]; $('#pFrom').value = D.lib.artists[f]; $('#pTo').value = D.lib.artists[t]; run(); };
  const fm = $('#foundMore'); if (fm) fm.onclick = () => { CX.found += 8; V.connections(); jumpTo('c-found', false); };
  const lm = $('#likeMore'); if (lm) lm.onclick = () => { CX.like += 8; V.connections(); jumpTo('c-new', false); };
  pathBlock(CX.from, CX.to);
};
/** Connections' form: a route map. A gold line runs down the page; each artist is a stop, and the songs that
    carried you from one to the next sit on the line between stops. */
function routeMap(songs) {
  const T = D.lib.tracks; let html = '', prev = -1, stop = 0;
  songs.forEach(s => {
    const [name, ai, , id] = T[s];
    if (ai !== prev) { stop++; html += `<li class="stop">${img(artistUrl(ai), D.lib.artists[ai], 'round stop-art')}<span class="stop-n">${artistLink(ai)}</span></li>`; prev = ai; }
    html += `<li class="leg">${img(trackUrl(s), name, 'sm')}<div class="who"><div><div class="t">${trackLink(s)}</div><div class="a">${esc(D.lib.artists[ai])}</div></div></div>${playBtn('track', id, name + ' by ' + D.lib.artists[ai])}</li>`;
  });
  return `<ol class="route">${html}</ol>`;
}
function pathBlock(f, t) {
  const out = $('#pathOut');
  if (f === t) { out.innerHTML = '<p class="muted">Pick two different artists.</p>'; return; }
  const path = shortestPath(f, t);
  if (!path) { out.innerHTML = `<p class="muted">You never played these two anywhere near each other, so there is no path between them.</p>`; return; }
  const songs = pathSongs(path), A = D.lib.artists;
  out.innerHTML = `<p class="path">${path.map(a => artistLink(a)).join('<span class="arrow" aria-hidden="true"> → </span><span class="sr-only"> then </span>')}</p>
    <p class="sub">${path.length - 2 === 0 ? 'You played these two back to back.' : `${path.length - 2} ${path.length - 2 === 1 ? 'artist' : 'artists'} in between.`} Each pair of songs is one you played back to back.</p>
    ${mixTools(songs, `From ${A[f]} to ${A[t]}`, `A path from ${A[f]} to ${A[t]} through my listening history.`)}
    ${routeMap(songs)}`;
}

// ---------------- What's hidden
V.hidden = () => {
  const rules = D.meta.rules, per = rules.map(() => new Map());
  for (let p = 0; p < P.n; p++) { const x = P.x[p]; if (!x) continue; rules.forEach((r, i) => { if (x >> r.bit & 1) { const key = P.k[p] + ':' + P.i[p]; const o = per[i].get(key) || { p, n: 0, s: 0 }; o.n++; o.s += P.s[p]; per[i].set(key, o); } }); }
  view().innerHTML = `<section class="page-intro"><h1>What's hidden</h1><p>Each filter and the plays it leaves out. Turn filters on or off with What counts at the top.</p></section>` +
    rules.map((r, i) => `<section class="block"><h2>${esc(r.label)}</h2><p class="sub">${F.rules[r.id] && F.personal ? 'Hidden now.' : 'Shown now.'} ${esc(r.description)} ${fmtInt(r.plays)} plays, ${r.hours} hours.</p>
      ${rankList([...per[i].values()].sort((a, b) => b.s - a.s).slice(0, 10).map(o => { const pl = playLabel(o.p); return { url: pl.url, title: pl.title, sub: pl.sub, value: `${fmtInt(o.n)} plays` }; }))}</section>`).join('') +
    GROUPS.filter(g => g.artists.length).map(g => { const idx = artistIndex(), raw = rawArtistSecs(), js = g.artists.map(n => idx.get(n)).filter(j => j != null).sort((a, b) => raw[b] - raw[a]);
      return `<section class="block"><h2>My group: ${esc(g.name)}</h2><p class="sub">${g.on && F.personal ? 'Hidden now.' : 'Shown now.'} Artists you added yourself on this device. ${fmtInt(Math.round(groupHours(g)))} hours.</p>
      ${rankList(js.slice(0, 10).map(j => ({ url: artistUrl(j), title: D.lib.artists[j], titleHtml: artistLink(j), value: fmtH(raw[j]), round: true })))}</section>`; }).join('');
};

// ---------------- Friends: how your listening lines up with everyone else's (data/social.bin, summaries only)
let SOCIAL = null, socialLoading = null;
function loadSocial() {
  if (!socialLoading) socialLoading = Lock.openSocial(PERSON.id).then(d => { SOCIAL = d || { people: [] }; }).catch(e => { socialLoading = null; throw e; });
  return socialLoading;
}
const fold = x => String(x || '').trim().toLowerCase();
const shortDate = d => { const [y, m] = d.split('-'); return `${MON[+m - 1]} ${y}`; };
const myArtistIdx = () => memo('myArtistIdx', () => { const m = new Map(); D.lib.artists.forEach((n, i) => { if (!m.has(fold(n))) m.set(fold(n), i); }); return m; }, false);
const myTrackIdx = () => memo('myTrackIdx', () => { const m = new Map(); D.lib.tracks.forEach((t, i) => { const k = fold(t[0]) + '\u0000' + fold(D.lib.artists[t[1]]); if (!m.has(k)) m.set(k, i); }); return m; }, false);
function friendArtistLink(name) { const i = myArtistIdx().get(fold(name)); return i != null ? artistLink(i) : `<a href="${esc(spotifySearch(name))}" target="_blank" rel="noopener">${esc(name)}</a>`; }
function friendTrackLink(title, artist) { const i = myTrackIdx().get(fold(title) + '\u0000' + fold(artist)); return i != null ? trackLink(i) : esc(title); }
/** Everything two people share, computed once per pair */
function pairStats(me, fr) {
  return memo('pair:' + fr.id, () => {
    const A = new Map(me.artists.map(a => [fold(a[0]), a])), B = new Map(fr.artists.map(a => [fold(a[0]), a]));
    // taste match: cosine similarity of square-rooted hours, so a few giant favorites don't decide everything
    let dot = 0, na = 0, nb = 0;
    for (const [k, a] of A) { const x = Math.sqrt(a[1]); na += x * x; const b = B.get(k); if (b) dot += x * Math.sqrt(b[1]); }
    for (const b of B.values()) nb += b[1];
    const match = na && nb ? dot / Math.sqrt(na * nb) : 0;
    const shared = [...A.keys()].filter(k => B.has(k)).map(k => ({ a: A.get(k), b: B.get(k) })).sort((x, y) => Math.min(y.a[1] / me.hours, y.b[1] / fr.hours) - Math.min(x.a[1] / me.hours, x.b[1] / fr.hours)); // by share of each one's listening, fair to short histories
    const TA = new Map(me.tracks.map(t => [fold(t[0]) + '\u0000' + fold(t[1]), t])), TB = new Map(fr.tracks.map(t => [fold(t[0]) + '\u0000' + fold(t[1]), t]));
    const songs = [...TA.keys()].filter(k => TB.has(k)).map(k => ({ a: TA.get(k), b: TB.get(k) })).sort((x, y) => Math.min(y.a[3], y.b[3]) - Math.min(x.a[3], x.b[3]));
    // only fair races: both first plays come after both histories had been running for 90 days
    const startOK = new Date(Math.max(Date.parse(me.from), Date.parse(fr.from)) + 90 * 864e5).toISOString().slice(0, 10);
    const top = shared.filter(x => x.a[3] >= startOK && x.b[3] >= startOK).slice(0, 60), meFirst = top.filter(x => x.a[3] < x.b[3]), frFirst = top.filter(x => x.b[3] < x.a[3]);
    const mine = new Set(D.lib.artists.map(fold));
    const theirs = fr.artists.filter(a => !mine.has(fold(a[0]))).slice(0, 12);
    return { match, shared, songs, top, meFirst, frFirst, theirs, startOK, mineNow: intoLately(me, fr), theirsNow: intoLately(fr, me) };
  }, false);
}
/** Artists `a` loves lately that `b` isn't playing. "Loves lately", in a's last 6 months: at least 2 h (or 3% of
 * a's recent hours if that is less, never under 30 min) spread over 3+ different weeks, ranked by hours.
 * "Isn't playing": under 30 min in b's own last 6 months. Tagged never really (under 1 h ever) or used to. */
function intoLately(a, b) {
  if (!a.six || !b.six) return null;
  const bar = Math.max(0.5, Math.min(2, a.six.hours * 0.03));
  const bNow = new Map(b.six.artists.map(x => [fold(x[0]), x[1]])), bEver = new Map(b.artists.map(x => [fold(x[0]), x]));
  return a.six.artists.filter(x => x[1] >= bar && x[2] >= 3 && (bNow.get(fold(x[0])) || 0) < 0.5)
    .map(x => { const e = bEver.get(fold(x[0])); return { name: x[0], hours: x[1], weeks: x[2], img: x[3] || (e || [])[5], ever: e && e[1] >= 1 ? e[1] : 0, now: bNow.get(fold(x[0])) || 0 }; }).slice(0, 10);
}
// biggest head start first: how long before the other person `first` played the artist
const byGap = (list, first, other) => [...list].sort((x, y) => (Date.parse(y[other][3]) - Date.parse(y[first][3])) - (Date.parse(x[other][3]) - Date.parse(x[first][3])));
const yearsBetween = (d1, d2) => { const days = Math.abs(new Date(d2) - new Date(d1)) / 864e5; return days >= 365 ? `${(days / 365).toFixed(days >= 3650 ? 0 : 1)} years` : days >= 60 ? `${Math.round(days / 30)} months` : `${Math.round(days)} days`; };

// ---------------- Friends > Everyone: the whole crew side by side (stats from social.py crew_stats)
function everyoneView(me, others, yr) {
  const all = SOCIAL.people, years = [...new Set(all.flatMap(p => Object.keys(p.stats).filter(k => k !== 'all')))].sort().reverse();
  const Y = years.includes(yr) ? yr : 'all', S = p => p.stats[Y], inYear = all.filter(S);
  const isAll = Y === 'all', partial = p => S(p).partial ? '<sup class="ev-part" title="History covers only part of this year">*</sup>' : '';
  const dec = (n, d = 1) => n >= 100 ? fmtInt(n) : n.toFixed(d), pct = x => Math.round(x * 100) + '%';
  const yrs = p => S(p).days / 365.25;
  // each standing: [title, note, value of a person, how to show it, extra line or null]
  const M = [
    ['Hours of music', isAll ? 'Every hour in each history. Longer histories have a head start, so see the per-day boards too.' : 'Music hours that year.', p => S(p).hours, v => fmtInt(v) + ' h'],
    ['Songs a day', 'Plays of 30 seconds or more, divided by the days the history covers.', p => S(p).plays / S(p).days, v => dec(v)],
    ['Hours a day', 'Average music time per day, counting quiet days.', p => S(p).hours / S(p).days, v => dec(v, 2) + ' h'],
    ['Plays', 'Songs played for 30 seconds or more.', p => S(p).plays, v => fmtInt(v)],
    ['Different songs', 'Songs played at least once for 30 seconds or more.', p => S(p).songs, v => fmtInt(v)],
    ['Different artists', 'Artists played at least once.', p => S(p).artists, v => fmtInt(v)],
    isAll ? ['New artists a year', 'Artists heard for the first time, averaged over each history\'s years.', p => S(p).new_artists / Math.max(1, yrs(p)), v => fmtInt(v)]
          : ['New artists', `Artists first heard in ${Y}. A history's first year counts everyone as new.`, p => S(p).new_artists, v => fmtInt(v)],
    isAll ? ['New songs a year', 'Songs heard for the first time, averaged over each history\'s years.', p => S(p).new_songs / Math.max(1, yrs(p)), v => fmtInt(v)]
          : ['New songs', `Songs first heard in ${Y}.`, p => S(p).new_songs, v => fmtInt(v)],
    ['Explorer score', 'New artists found per 100 hours of music. High means always trying someone new.', p => S(p).new_artists / Math.max(1, S(p).hours) * 100, v => dec(v)],
    ['Days with music', 'Share of days with at least one play.', p => S(p).active_days / S(p).days, v => pct(v)],
    ['Longest daily streak', 'Most days in a row with music.', p => S(p).streak, v => fmtInt(v) + ' days'],
    ['Biggest single day', 'The most music in one day.', p => S(p).big_day[1], v => dec(v) + ' h', p => fmtDate(Date.parse(S(p).big_day[0]) / 1000)],
    ['Most plays of one song', 'One song, played over and over.', p => S(p).top_song[2], v => fmtInt(v), p => `${esc(S(p).top_song[0])} <small>${esc(S(p).top_song[1])}</small>`],
    ['Repeat factor', 'Average plays per different song.', p => S(p).plays / S(p).songs, v => dec(v)],
    ['Loyalty', 'Share of music time spent on their top 10 artists.', p => S(p).top10_share, v => pct(v)],
    ['Quickest to skip', 'Share of songs started and stopped within 30 seconds.', p => S(p).skips / (S(p).skips + S(p).plays), v => pct(v)],
    ['Weekend share', 'Share of music time on Saturdays and Sundays. An even week would be 29%.', p => (S(p).dow[5] + S(p).dow[6]) / Math.max(1e-9, S(p).dow.reduce((a, b) => a + b, 0)), v => pct(v)],
    ['Podcast hours', 'Time with podcasts.', p => S(p).pod_hours, v => fmtInt(v) + ' h'],
  ];
  const meCls = p => p.id === PERSON.id ? ' class="me"' : '';
  const board = ([title, note, val, show, extra]) => {
    const rows = inYear.map(p => [p, val(p)]).filter(r => isFinite(r[1])).sort((a, b) => b[1] - a[1]), max = Math.max(1e-9, ...rows.map(r => r[1]));
    return `<article class="ev-board"><h3>${title}</h3><p class="ev-note">${note}</p><ol>${rows.map(([p, v], i) => `<li${meCls(p)}><span class="ev-n">${i + 1}</span><span class="ev-who">${esc(p.id === PERSON.id ? 'You' : p.name)}${partial(p)}${extra ? `<small>${extra(p)}</small>` : ''}</span><span class="ev-v">${show(v)}</span><span class="ev-bar" aria-hidden="true"><i style="width:${(v / max * 100).toFixed(1)}%"></i></span></li>`).join('')}</ol></article>`;
  };
  // each person's share of their own listening by hour and weekday (used by the superlatives)
  const share = arr => { const t = arr.reduce((a, b) => a + b, 0) || 1; return arr.map(v => v / t); };
  const hourSh = new Map(inYear.map(p => [p.id, share(S(p).hour)])), dowSh = new Map(inYear.map(p => [p.id, share(S(p).dow)]));
  const sumR = (a, h0, h1) => { let s = 0; for (let h = h0; h < h1; h++) s += a[h]; return s; };
  // superlatives: who leads which way of listening. Each panel shows a photo from the winner's own music:
  // their top artist for the period (the next one down when that photo is already on the page), or the cover of their most repeated song
  const shown = new Set(), take = u => { shown.add(u); return u; };
  const artistPic = p => { const names = isAll ? p.artists.map(a => a[0]) : (p.year_top[Y] || []).map(a => a[0]); const byName = new Map(p.artists.map(a => [fold(a[0]), a[5]]));
    const pics = names.map(n => byName.get(fold(n))).filter(Boolean); return take(pics.find(u => !shown.has(u)) || pics[0] || null); };
  const songPic = p => { const s = S(p).top_song, t = p.tracks.find(x => fold(x[0]) === fold(s[0]) && fold(x[1]) === fold(s[1])); return t && t[6] && !shown.has(t[6]) ? take(t[6]) : artistPic(p); };
  const lead = (f, hi = true) => { const r = inYear.map(p => [p, f(p)]).sort((a, b) => hi ? b[1] - a[1] : a[1] - b[1])[0]; return r && r[0]; };
  const nm = p => esc(p.id === PERSON.id ? 'You' : p.name);
  const SUP = [
    ['Night owl', p => sumR(hourSh.get(p.id), 0, 4), p => `${pct(sumR(hourSh.get(p.id), 0, 4))} of music between midnight and 4 am`],
    ['Early bird', p => sumR(hourSh.get(p.id), 5, 9), p => `${pct(sumR(hourSh.get(p.id), 5, 9))} between 5 and 9 am`],
    ['Weekend warrior', p => dowSh.get(p.id)[5] + dowSh.get(p.id)[6], p => `${pct(dowSh.get(p.id)[5] + dowSh.get(p.id)[6])} on weekends`],
    ['Never misses a day', p => S(p).active_days / S(p).days, p => `music on ${pct(S(p).active_days / S(p).days)} of days`],
    ['Explorer', p => S(p).new_artists / Math.max(1, S(p).hours), p => `${dec(S(p).new_artists / Math.max(1, S(p).hours) * 100)} new artists per 100 hours`],
    ['Superfan', p => S(p).top10_share, p => `${pct(S(p).top10_share)} of music time on the top 10 artists`],
    ['On repeat', p => S(p).top_song[2], p => `${esc(S(p).top_song[0])}, ${fmtInt(S(p).top_song[2])} plays`],
    ['Marathoner', p => S(p).big_day[1], p => `${dec(S(p).big_day[1])} hours on ${fmtDate(Date.parse(S(p).big_day[0]) / 1000)}`],
  ].map(([t, f, cap], k) => { const p = lead(f); if (!p) return '';
    const pic = t === 'On repeat' ? songPic(p) : artistPic(p);
    return `<li class="sup-panel${k % 3 === 1 ? ' tilt-l' : k % 3 === 2 ? ' tilt-r' : ''}"><figure>${pic ? `<img src="${esc(bigUrl(pic))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<span class="sp-award">${t}</span><span class="sp-name">${nm(p)}</span></figure><p class="sp-cap">${cap(p)}</p></li>`; }).join('');
  const yearTable = isAll ? `<section class="block" id="e-years"><h2>Hours, year by year</h2><p class="sub">Music hours each year. The year's top listener is in red. * means the history covers only part of that year.</p>
    <div class="ev-scroll"><table class="tbl ev-years"><thead><tr><th>Year</th>${all.map(p => `<th class="r">${nm(p)}</th>`).join('')}</tr></thead><tbody>
    ${years.map(y => { const vals = all.map(p => p.stats[y] ? p.stats[y].hours : null), mx = Math.max(...vals.filter(v => v != null));
      return `<tr><td class="rank">${y}</td>${all.map((p, i) => vals[i] == null ? '<td class="r muted">–</td>' : `<td class="r num${vals[i] === mx ? ' top' : ''}">${fmtInt(vals[i])}${p.stats[y].partial ? '*' : ''}</td>`).join('')}</tr>`; }).join('')}
    </tbody></table></div></section>` : '';
  const pick = `<nav class="picker" aria-label="Friend"><a class="on" href="#/friends/all">Everyone</a>${others.map(o => `<a href="#/friends/${esc(o.id)}">${esc(o.name)}</a>`).join('')}</nav>`;
  const yearPick = `<nav class="picker ev-years-pick" aria-label="Year"><a class="${isAll ? 'on' : ''}" href="#/friends/all">All time</a>${years.map(y => `<a class="${y === Y ? 'on' : ''}" href="#/friends/all/${y}">${y}</a>`).join('')}</nav>`;
  view().innerHTML = `
    <section class="page-intro"><h1>Friends</h1><p>All ${all.length} of you, side by side${isAll ? '' : ` in ${Y}`}. Histories start at different times, so the per-day boards are the fairest. Everyone signed in sees these summaries.</p></section>
    ${pick}
    ${yearPick}
    ${inYear.length < all.length ? `<p class="muted">${esc(all.filter(p => !S(p)).map(p => p.name).join(', '))} ${all.length - inYear.length > 1 ? 'have' : 'has'} no history in ${Y}.</p>` : ''}
    <nav class="jump" aria-label="On this page"><a href="#e-sup" data-to="e-sup">Superlatives</a><a href="#e-boards" data-to="e-boards">The standings</a>${isAll ? '<a href="#e-years" data-to="e-years">Year by year</a>' : ''}</nav>
    <section class="block" id="e-sup"><h2>Superlatives</h2><p class="sub">Who leads each way of listening${isAll ? '' : ` in ${Y}`}.</p><ul class="ev-sup">${SUP}</ul></section>
    <section class="block" id="e-boards"><h2>The standings</h2><p class="sub">Everyone ranked on each stat${isAll ? ', over their whole history' : ` for ${Y}`}. * means the history covers only part of the year.</p><div class="ev-boards">${M.map(board).join('')}</div></section>
    ${yearTable}`;
  view().querySelectorAll('[data-to]').forEach(a => a.onclick = e => { e.preventDefault(); jumpTo(a.dataset.to); });
}

V.friends = ([fid, yr]) => {
  if (!SOCIAL) {
    view().innerHTML = `<section class="page-intro"><h1>Friends</h1><p class="muted">Opening your friends' listening</p></section>`;
    loadSocial().then(() => { if (/^#\/friends/.test(location.hash)) route(); })
      .catch(e => { if (/^#\/friends/.test(location.hash)) view().innerHTML = `<section class="page-intro"><h1>Friends</h1><p>${esc(e.message)}</p><p><button class="btn" type="button" onclick="route()">Try again</button></p></section>`; });
    return;
  }
  const me = SOCIAL.people.find(p => p.id === PERSON.id), others = SOCIAL.people.filter(p => p.id !== PERSON.id);
  if (!me || !others.length) {
    view().innerHTML = `<section class="page-intro"><h1>Friends</h1><p>Friends appear here once they join. When someone else's listening history is added, you'll see how your music lines up.</p></section>`;
    return;
  }
  const crew = SOCIAL.people.length > 2 && SOCIAL.people.every(p => p.stats);
  if (crew && (!fid || fid === 'all')) return everyoneView(me, others, yr);
  const fr = others.find(p => p.id === fid) || others[0], P2 = pairStats(me, fr), nm = esc(fr.name);
  const hrs = h => fmtH(h * 3600);
  const pick = others.length > 1 || crew ? `<nav class="picker" aria-label="Friend">${crew ? '<a href="#/friends/all">Everyone</a>' : ''}${others.map(o => `<a class="${o === fr ? 'on' : ''}" href="#/friends/${esc(o.id)}">${esc(o.name)}</a>`).join('')}</nav>` : '';
  const pct = Math.round(P2.match * 100);
  const word = pct >= 60 ? 'Practically the same playlist' : pct >= 40 ? 'Lots in common' : pct >= 20 ? 'Some real overlap' : 'Mostly different worlds';
  // signatures page forms: mirrored bars (you on the left, your friend on the right), a race line, stacked club bars
  const mirror = (rows, unit, nameOf, artOf, round) => { const max = Math.max(1, ...rows.map(r => Math.max(r[0], r[1]))); return `<div class="mirror-head" aria-hidden="true"><span>You</span><span></span><span>${nm}</span></div><ol class="mirror">${rows.map(r => `<li>
      <span class="mv">${unit(r[0])}</span><span class="mb l"><i style="width:${(r[0] / max * 100).toFixed(1)}%"></i></span>
      <span class="mn">${img(artOf(r), '', round ? 'round' : '')}<span class="mt">${nameOf(r)}</span></span>
      <span class="mb r"><i style="width:${(r[1] / max * 100).toFixed(1)}%"></i></span><span class="mv">${unit(r[1])}</span></li>`).join('')}</ol>`; };
  const sharedMirror = mirror(P2.shared.slice(0, 12).map(x => [x.a[1], x.b[1], x]), h => hrs(h), r => friendArtistLink(r[2].a[0]), r => r[2].a[5] || r[2].b[5], true);
  const songMirror = mirror(P2.songs.slice(0, 10).map(x => [x.a[3], x.b[3], x]), n => fmtInt(n), r => `${friendTrackLink(r[2].a[0], r[2].a[1])} <small>${esc(r[2].a[1])}</small> ${playBtn('track', r[2].a[5] || r[2].b[5], r[2].a[0])}`, r => r[2].a[6] || r[2].b[6], false);
  const race = (list, mine) => { if (!list.length) return '<p class="muted">None yet.</p>'; const lo = Date.parse(P2.startOK), hi = Math.max(Date.parse(me.to), Date.parse(fr.to)), x = d => ((Date.parse(d) - lo) / (hi - lo) * 100).toFixed(1);
    return `<ol class="race">${list.slice(0, 6).map(r => { const a = r.a[3], b = r.b[3], first = mine ? a : b, second = mine ? b : a;
      return `<li>${img(r.a[5] || r.b[5], r.a[0], 'sm round')}<div class="who"><div><div class="t">${friendArtistLink(r.a[0])}</div><div class="a">${yearsBetween(a, b)} ahead</div></div></div>
      <span class="track" role="img" aria-label="${mine ? 'You' : esc(fr.name)} first played them in ${shortDate(first)}, ${mine ? esc(fr.name) : 'you'} in ${shortDate(second)}"><span class="gap" style="left:${x(first)}%;width:${(x(second) - x(first)).toFixed(1)}%"></span><b class="first${x(first) < 20 ? ' edge' : ''}" style="left:${x(first)}%"><em>${shortDate(first)}</em></b><b class="second${x(second) > 82 ? ' edge' : ''}" style="left:${x(second)}%"><em>${shortDate(second)}</em></b></span></li>`; }).join('')}</ol>`; };
  const years = [...new Set([...Object.keys(me.year_top), ...Object.keys(fr.year_top)])].sort().reverse();
  const yearHours = (p, y) => Object.entries(p.months).filter(([m]) => m.startsWith(y)).reduce((s, [, h]) => s + h, 0);
  const blend = [];
  P2.songs.slice(0, 30).forEach(x => blend.push(x.a[5] || x.b[5]));
  me.tracks.slice(0, 10).forEach(t => blend.push(t[5])); fr.tracks.slice(0, 10).forEach(t => blend.push(t[5]));
  const lately = (list, other) => !list.length ? '<p class="muted">Nothing right now. Your recent favorites overlap.</p>' : `<ol class="lately">${list.map(x => `<li>${img(x.img, x.name, 'round')}<div class="lt-body"><span class="t">${friendArtistLink(x.name)}</span>
      <span class="lt-h">${hrs(x.hours)} over ${x.weeks} weeks</span><span class="lt-tag">${esc(other)}: ${!x.ever ? 'never really played' : `${hrs(x.ever)} all-time, ${x.now ? 'only ' + hrs(x.now) : 'none'} lately`}</span></div></li>`).join('')}</ol>`;
  // the club: everyone's hours added up
  const club = new Map();
  // fair to short and long histories: each artist's share of a person's own music hours, averaged over everyone
  // (a person who doesn't play the artist counts as 0), so ten years of history don't outvote two
  const N = SOCIAL.people.length, pc = x => (x * 100 >= 10 ? (x * 100).toFixed(0) : (x * 100).toFixed(1)) + '%';
  SOCIAL.people.forEach(p => p.artists.forEach(a => { const k = fold(a[0]); const c = club.get(k) || { name: a[0], img: a[5], score: 0, who: [] }; const sh = a[1] / (p.hours || 1); c.score += sh / N; c.who.push([p.name, a[1], sh]); if (!c.img) c.img = a[5]; club.set(k, c); }));
  const clubTop = [...club.values()].filter(c => c.who.length > 1).sort((a, b) => b.score - a.score).slice(0, 10);

  view().innerHTML = `
    <section class="page-intro"><h1>Friends</h1><p>How your listening lines up with ${SOCIAL.people.length > 2 ? 'everyone else\'s' : nm + '\'s'}. Everyone signed in to this site sees these summaries. Single plays and times stay private to each person.</p></section>
    ${pick}
    <section class="block fr-match">
      <p class="fr-pct num">${pct}<span>%</span></p>
      <div><h2>You and ${nm}</h2><p class="sub">${word}. You share ${fmtInt(P2.shared.length)} artists you've each played for half an hour or more, and ${fmtInt(P2.songs.length)} of your most played songs. The match compares how much time you each gave every artist.</p></div>
    </section>
    <nav class="jump" aria-label="On this page"><a href="#f-art" data-to="f-art">Artists you share</a><a href="#f-songs" data-to="f-songs">Songs you share</a><a href="#f-first" data-to="f-first">Who found them first</a><a href="#f-now" data-to="f-now">${nm} right now</a>${P2.mineNow ? '<a href="#f-lately" data-to="f-lately">Into lately</a>' : ''}<a href="#f-shelf" data-to="f-shelf">From ${nm}'s shelf</a><a href="#f-years" data-to="f-years">Year by year</a>${clubTop.length ? '<a href="#f-club" data-to="f-club">The club</a>' : ''}</nav>
    <section class="block" id="f-art"><h2>Artists you both love</h2><p class="sub">Hours each of you gave them. Sorted by how big a part of each person's listening they are, so the top ones matter to both of you, however long each history is.</p>${P2.shared.length ? sharedMirror : '<p class="muted">No artists in common yet.</p>'}</section>
    <section class="block" id="f-songs"><h2>Songs you both played</h2><p class="sub">Plays each, from each of your 400 most played songs.</p>${P2.songs.length ? songMirror : '<p class="muted">None of your most played songs overlap.</p>'}
      ${mixToolsIds(blend, `${PERSON.name} + ${fr.name}`, `A blend of the songs ${PERSON.name} and ${fr.name} both play, plus each one's favorites`)}</section>
    <section class="block" id="f-first"><h2>Who found them first</h2><p class="sub">Of the ${P2.top.length} artists you share most that you each first played after ${shortDate(P2.startOK)} (when both histories are running), you played ${P2.meFirst.length} first and ${nm} played ${P2.frFirst.length} first.</p>
      <div class="grid g2"><div><h3 class="slab">You were first</h3>${race(byGap(P2.meFirst, 'a', 'b'), true)}</div>
      <div><h3 class="slab">${nm} was first</h3>${race(byGap(P2.frFirst, 'b', 'a'), false)}</div></div></section>
    <section class="block" id="f-now"><h2>${nm}'s current obsession</h2><p class="sub">The last 30 days of ${nm}'s history (up to ${fmtDate(Date.parse(fr.to) / 1000)}).</p>${fr.recent.tracks.length ? `<ul class="now-wall">${fr.recent.tracks.slice(0, 5).map(t => `<li>${t[3] ? `<button class="cover-play" type="button" data-play="track:${esc(t[3])}" aria-label="Play ${esc(t[0])}">${img(t[4], t[0], 'big')}<span class="cover-btn" aria-hidden="true">${PLAY_SVG}</span></button>` : img(t[4], t[0], 'big')}<span class="t">${friendTrackLink(t[0], t[1])}</span><span class="a">${friendArtistLink(t[1])}, ${hrs(t[2])}</span></li>`).join('')}</ul>` : '<p class="muted">Nothing in the last 30 days.</p>'}</section>
    ${P2.mineNow ? `<section class="block" id="f-lately"><h2>Into lately, not shared</h2><p class="sub">Artists one of you has really been playing in the last 6 months (hours spread over at least 3 different weeks) that the other has barely touched in their own last 6 months.</p>
      <div class="grid g2"><div><h3 class="slab">You're into, ${nm} isn't</h3>${lately(P2.mineNow, fr.name)}</div><div><h3 class="slab">${nm}'s into, you aren't</h3>${lately(P2.theirsNow, 'You')}</div></div></section>` : ''}
    <section class="block" id="f-shelf"><h2>From ${nm}'s shelf</h2><p class="sub">${nm}'s favorite artists you've never played.</p>${P2.theirs.length ? portraits(P2.theirs.map(a => ({ img: a[5], name: a[0], nameHtml: `<a href="${esc(spotifySearch(a[0]))}" target="_blank" rel="noopener">${esc(a[0])}</a>`, cap: `${nm}: ${hrs(a[1])}` })), 'three') : '<p class="muted">You\'ve played every one of them.</p>'}</section>
    <section class="block" id="f-years"><h2>Year by year</h2><p class="sub">Hours of music and each year's top artist.</p>
      <table class="tbl fr-years"><thead><tr><th>Year</th><th class="r">You</th><th>Your top artist</th><th class="r">${nm}</th><th>${nm}'s top artist</th></tr></thead><tbody>
      ${years.map(y => { const a = me.year_top[y], b = fr.year_top[y]; return `<tr><td class="rank">${y}</td><td class="r num">${a ? fmtHnum(yearHours(me, y) * 3600) : '–'}</td><td>${a ? friendArtistLink(a[0][0]) : ''}</td><td class="r num">${b ? fmtHnum(yearHours(fr, y) * 3600) : '–'}</td><td>${b ? friendArtistLink(b[0][0]) : ''}</td></tr>`; }).join('')}
      </tbody></table></section>
    ${clubTop.length ? `<section class="block" id="f-club"><h2>The club's top artists</h2><p class="sub">Artists more than one of you play. Each artist is ranked by the share of each person's own listening it got, averaged, so everyone counts the same however many years of history they have. The bar shows each person's share.</p><ol class="club">${clubTop.map((c, i) => `<li><span class="club-n">${i + 1}</span>${img(c.img, c.name, 'sm round')}<div class="club-body"><div class="club-top"><span class="t">${friendArtistLink(c.name)}</span><span class="club-h">${pc(c.score)}<small> of the club</small></span></div>
      <span class="club-bar" style="width:${(c.score / clubTop[0].score * 100).toFixed(1)}%" aria-hidden="true">${c.who.sort((x, y) => y[2] - x[2]).map(([n, h, sh], j) => `<i class="${j % 2 ? 'alt' : ''}" style="flex:${(sh * 1000).toFixed(3)}"></i>`).join('')}</span>
      <span class="club-who">${c.who.map(([n, h, sh], j) => `<span class="${j % 2 ? 'alt' : ''}">${esc(n)} ${pc(sh)} <small>(${fmtH(h * 3600)})</small></span>`).join('')}</span></div></li>`).join('')}</ol></section>` : ''}`;
  view().querySelectorAll('[data-to]').forEach(a => a.onclick = e => { e.preventDefault(); jumpTo(a.dataset.to); });
};
// ---------------- Ask: chat with Claude about your own listening
// The Worker (worker/src/index.js) holds the API key and calls Claude. Claude asks for facts through tools;
// the tools below run here, against this person's data with their filters applied, so only the answers leave
// the device. Each answer is small (lists of at most 50).
const CHAT = { messages: null, busy: false, remaining: null };
const chatKey = () => store.key('chat');
function chatLoad() { if (CHAT.messages) return; try { CHAT.messages = JSON.parse(sessionStorage.getItem(chatKey())) || []; } catch (e) { CHAT.messages = []; } }
function chatSave() { try { sessionStorage.setItem(chatKey(), JSON.stringify(CHAT.messages)); } catch (e) { /* storage full or blocked: keep in memory */ } }
const hrs1 = s => Math.round(s / 360) / 10;
const dstr = t => isFinite(t) ? dateOf(t).toISOString().slice(0, 10) : null;
const songOut = t => ({ song: D.lib.tracks[t][0], artist: D.lib.artists[D.lib.tracks[t][1]] });
function findArtist(name) {
  const q = fold(name), A = D.lib.artists, st = allTime();
  let hits = []; A.forEach((n, i) => { if (fold(n) === q) hits.push(i); });
  if (!hits.length) A.forEach((n, i) => { if (fold(n).includes(q) || q.includes(fold(n)) && fold(n).length > 3) hits.push(i); });
  return hits.sort((x, y) => st.artists.secs[y] - st.artists.secs[x]);
}
function findSong(title, artist) {
  const q = fold(title), qa = artist ? fold(artist) : null, T = D.lib.tracks, st = allTime(); let hits = [];
  const ok = (i, exact) => (exact ? fold(T[i][0]) === q : fold(T[i][0]).includes(q)) && (!qa || fold(D.lib.artists[T[i][1]]).includes(qa));
  T.forEach((_, i) => { if (ok(i, true)) hits.push(i); }); if (!hits.length) T.forEach((_, i) => { if (ok(i, false)) hits.push(i); });
  return hits.sort((x, y) => st.tracks.secs[y] - st.tracks.secs[x]);
}
function monthScope(year, month) { const a = active(), s = new Uint8Array(P.n); for (let p = 0; p < P.n; p++) s[p] = a[p] && P.year[p] === year && P.mon[p] === month - 1 ? 1 : 0; return s; }
const CHAT_TOOLS = {
  overview() {
    const st = allTime(), T = st.totals;
    return { name: SUBJECT || PERSON.name, from: dstr(P.t[0]), to: dstr(lastT()), music_hours: hrs1(T.music), podcast_hours: hrs1(T.pod), audiobook_hours: hrs1(T.book), plays: T.plays, days_with_listening: T.days,
      years: P.years.map(y => ({ year: y, music_hours: hrs1(itemStats(y).totals.music) })),
      top_artists: topN(st.artists.secs, 10).map(a => ({ artist: D.lib.artists[a], hours: hrs1(st.artists.secs[a]) })),
      top_songs: topN(st.tracks.plays, 10).map(t => ({ ...songOut(t), plays: st.tracks.plays[t] })),
      filters_on: F.personal ? D.meta.rules.filter(r => F.rules[r.id]).map(r => r.label).concat(liveGroups().map(g => 'My group: ' + g.name)) : [] };
  },
  top_items({ kind, year, month, by, limit }) {
    limit = Math.max(1, Math.min(50, limit || 10));
    let S;
    if (year && month) {
      const sc = monthScope(year, month), m = new Map(), key = { songs: p => P.i[p], artists: p => P.artist[p], albums: p => P.album[p], podcasts: p => P.show[p] }[kind], k = kind === 'podcasts' ? 1 : 0;
      for (let p = 0; p < P.n; p++) { if (!sc[p] || P.k[p] !== k) continue; const j = key(p); const o = m.get(j) || [0, 0]; o[0] += P.s[p]; if (P.s[p] >= 30) o[1]++; m.set(j, o); }
      S = [...m].sort((x, y) => by === 'plays' ? y[1][1] - x[1][1] : y[1][0] - x[1][0]).slice(0, limit).map(([j, o]) => ({ j, secs: o[0], plays: o[1] }));
    } else {
      const st = itemStats(year ? String(year) : 'all'), o = { songs: st.tracks, artists: st.artists, albums: st.albums, podcasts: st.shows }[kind];
      S = topN(by === 'plays' ? o.plays : o.secs, limit).map(j => ({ j, secs: o.secs[j], plays: o.plays[j] }));
    }
    const L = D.lib, label = j => kind === 'songs' ? songOut(j) : kind === 'artists' ? { artist: L.artists[j] } : kind === 'albums' ? { album: L.albums[j][0], artist: L.artists[L.albums[j][1]] } : { podcast: L.shows[j] };
    return { kind, period: year ? (month ? `${MONTH[month - 1]} ${year}` : String(year)) : 'all time', items: S.map(x => ({ ...label(x.j), hours: hrs1(x.secs), plays: x.plays })) };
  },
  artist({ name, year }) {
    const hits = findArtist(name); if (!hits.length) return { error: `No artist matching "${name}" in this history.` };
    const a = hits[0], st = allTime(), byYear = new Map(), songs = new Map(); let first = Infinity, last = -Infinity; const act = active();
    for (let p = 0; p < P.n; p++) { if (!act[p] || P.k[p] !== 0 || P.artist[p] !== a) continue; const y = P.year[p]; const o = byYear.get(y) || [0, 0]; o[0] += P.s[p]; if (P.s[p] >= 30) o[1]++; byYear.set(y, o); if (!year || y === year) songs.set(P.i[p], (songs.get(P.i[p]) || 0) + (P.s[p] >= 30 ? 1 : 0)); if (P.t[p] < first) first = P.t[p]; if (P.t[p] > last) last = P.t[p]; }
    const rank = topN(st.artists.secs, 100000).indexOf(a) + 1;
    return { artist: D.lib.artists[a], all_time_rank: rank || null, hours: hrs1(st.artists.secs[a]), plays: st.artists.plays[a], first_play: dstr(first), last_play: dstr(last),
      by_year: [...byYear].sort((x, y) => x[0] - y[0]).map(([y, o]) => ({ year: y, hours: hrs1(o[0]), plays: o[1] })),
      top_songs_period: year ? String(year) : 'all time', top_songs: [...songs].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([t, n]) => ({ song: D.lib.tracks[t][0], plays: n })),
      eras_led: erasData().filter(e => e.lead.includes(a)).map(e => ({ era: eraName(e), dates: eraRange(e) })),
      other_matches: hits.slice(1, 4).map(i => D.lib.artists[i]) };
  },
  song({ title, artist }) {
    const hits = findSong(title, artist); if (!hits.length) return { error: `No song matching "${title}" in this history.` };
    const t = hits[0], S = trackStatsAll(), days = new Map(); let first = Infinity; const act = active();
    for (let p = 0; p < P.n; p++) { if (!act[p] || P.k[p] !== 0 || P.i[p] !== t || P.s[p] < 30) continue; days.set(P.day[p], (days.get(P.day[p]) || 0) + 1); if (P.t[p] < first) first = P.t[p]; }
    const big = [...days].sort((x, y) => y[1] - x[1])[0];
    return { ...songOut(t), plays: S.plays[t], first_play: dstr(first), last_play: dstr(S.last[t]), peak_year: S.peakYear[t] || null,
      by_year: P.years.map(y => ({ year: y, plays: S.yr.get(t * 100 + y - 2000) || 0 })).filter(x => x.plays),
      biggest_day: big ? { date: fmtDay(big[0]), plays: big[1] } : null, played_to_the_end: S.started[t] ? Math.round(100 * S.done[t] / S.started[t]) + '%' : null,
      other_matches: hits.slice(1, 4).map(i => songOut(i)) };
  },
  search({ query }) {
    const q = fold(query), st = allTime();
    const artists = []; D.lib.artists.forEach((n, i) => { if (fold(n).includes(q) && st.artists.secs[i] > 0) artists.push(i); });
    const songs = []; D.lib.tracks.forEach((t, i) => { if (fold(t[0]).includes(q) && st.tracks.secs[i] > 0) songs.push(i); });
    return { artists: artists.sort((x, y) => st.artists.secs[y] - st.artists.secs[x]).slice(0, 15).map(a => ({ artist: D.lib.artists[a], hours: hrs1(st.artists.secs[a]) })),
      songs: songs.sort((x, y) => st.tracks.plays[y] - st.tracks.plays[x]).slice(0, 15).map(t => ({ ...songOut(t), plays: st.tracks.plays[t] })) };
  },
  day({ date }) {
    const d = Math.floor(Date.parse(date + 'T00:00:00Z') / 864e5); if (!isFinite(d)) return { error: 'Use a date like 2021-07-04.' };
    const act = active(), rows = (P.byDay.get(d) || []).filter(p => act[p] && P.s[p] >= 30);
    return { date, plays: rows.length, hours: hrs1(rows.reduce((s, p) => s + P.s[p], 0)), list: rows.slice(0, 150).map(p => { const pl = playLabel(p); return { time: fmtTime(P.t[p]), title: pl.title, by: pl.sub }; }), truncated: rows.length > 150 };
  },
  habits({ year }) {
    const sc = scope(year ? String(year) : 'all'), hour = new Float64Array(24), dow = new Float64Array(7), mon = new Float64Array(12);
    for (let p = 0; p < P.n; p++) { if (!sc[p]) continue; hour[P.hour[p]] += P.s[p]; dow[P.dow[p]] += P.s[p]; mon[P.mon[p]] += P.s[p]; }
    return { period: year ? String(year) : 'all time', hours_by_hour_of_day: Array.from(hour, (v, h) => ({ hour: hourLabel(h), hours: hrs1(v) })), hours_by_weekday: Array.from(dow, (v, i) => ({ day: DOW[i], hours: hrs1(v) })), hours_by_month: Array.from(mon, (v, i) => ({ month: MON[i], hours: hrs1(v) })) };
  },
  repeats({ year }) {
    const sc = scope(year ? String(year) : 'all'), runs = []; let cur = null;
    for (let p = 0; p < P.n; p++) { if (!sc[p] || P.k[p] !== 0) continue; if (cur && cur.id === P.i[p]) { cur.n++; cur.end = P.t[p]; } else { if (cur && cur.n >= 5) runs.push(cur); cur = { id: P.i[p], n: 1, t: P.t[p], end: P.t[p] }; } }
    if (cur && cur.n >= 5) runs.push(cur); runs.sort((a, b) => b.n - a.n);
    return { rule: 'A streak breaks when any other song plays, even a quick skip. Podcasts in between do not break it.', period: year ? String(year) : 'all time',
      streaks: runs.slice(0, 12).map(r => ({ ...songOut(r.id), in_a_row: r.n, date: dstr(r.t), from: fmtTime(r.t), to: fmtTime(r.end) })) };
  },
  eras() {
    return { eras: erasData().map(e => ({ era: eraName(e), dates: eraRange(e), hours: hrs1(e.secs), top_artists: e.artists.slice(0, 5).map(([a, x]) => ({ artist: D.lib.artists[a], hours: hrs1(x) })), defining_songs: e.songs.slice(0, 5).map(o => ({ ...songOut(o.t), plays: o.n })) })) };
  },
  binges({ school_year }) {
    const seasons = bingeData();
    if (school_year) return { school_year: syLabel(school_year), seasons: seasons.filter(x => Math.floor(x.k / 4) === school_year).map(x => ({ season: seasonLabel(x.k), binges: x.songs.slice(0, 5).map(o => ({ ...songOut(o.t), plays_that_season: o.n, share_of_all_its_plays: Math.round(o.share * 100) + '%' })) })) };
    const all = []; seasons.forEach(x => x.songs.slice(0, 3).forEach(o => all.push({ ...songOut(o.t), season: seasonLabel(x.k), plays_that_season: o.n, score: o.score })));
    return { biggest_binges: all.sort((a, b) => b.score - a.score).slice(0, 15).map(({ score, ...r }) => r) };
  },
  async friends({ friend }) {
    await loadSocial(); const me = SOCIAL.people.find(p => p.id === PERSON.id), others = SOCIAL.people.filter(p => p.id !== PERSON.id);
    if (!me || !others.length) return { error: 'No friends have joined the site yet.' };
    const pick = friend ? others.filter(o => fold(o.name) === fold(friend)) : others; if (!pick.length) return { error: `No friend named ${friend}. Friends: ${others.map(o => o.name).join(', ')}.` };
    return { friends: pick.map(fr => { const P2 = pairStats(me, fr); return { friend: fr.name, history: `${fr.from} to ${fr.to}`, music_hours: Math.round(fr.hours), taste_match: Math.round(P2.match * 100) + '%', shared_artists: P2.shared.length,
      top_shared_artists: P2.shared.slice(0, 8).map(x => ({ artist: x.a[0], your_hours: x.a[1], their_hours: x.b[1] })), top_shared_songs: P2.songs.slice(0, 6).map(x => ({ song: x.a[0], artist: x.a[1], your_plays: x.a[3], their_plays: x.b[3] })),
      their_top_artists: fr.artists.slice(0, 8).map(a => a[0]), their_last_30_days: fr.recent.tracks.slice(0, 5).map(t => ({ song: t[0], artist: t[1] })),
      you_found_first: P2.meFirst.slice(0, 5).map(x => x.a[0]), they_found_first: P2.frFirst.slice(0, 5).map(x => x.a[0]) }; }) };
  },
};
// A friend's full history (shared with everyone signed in). Loaded once, then the same tools run on it by
// swapping the data the helpers read (D, P, filters, memo cache) and swapping back right after.
const FRIEND_CTX = new Map(); let SUBJECT = null;
function ctxSnap() { return { D: { ...D }, P: { ...P }, F: { ...F }, memo: new Map(memoStore), REASON }; }
function ctxSet(c) {
  for (const k of Object.keys(D)) delete D[k]; Object.assign(D, c.D);
  for (const k of Object.keys(P)) delete P[k]; Object.assign(P, c.P);
  Object.assign(F, c.F); memoStore.clear(); c.memo.forEach((v, k) => memoStore.set(k, v)); REASON = c.REASON;
}
async function friendCtx(id) {
  if (FRIEND_CTX.has(id)) return;
  const b = await Lock.openFriend(id, PERSON.id), mine = ctxSnap();
  try {
    ctxSet({ D: { meta: b.meta, lib: b.library, art: Object.assign({ albums: {}, artists: {}, shows: {}, books: {} }, b.art || {}), sim: b.similar }, P: {}, F: { personal: true, rules: Object.fromEntries(b.meta.rules.map(r => [r.id, r.enabled])), year: 'all' }, memo: new Map(), REASON: {} });
    b.meta.reasons.forEach((r, i) => { REASON[r] = i; });
    decode(b.plays);
    FRIEND_CTX.set(id, ctxSnap());
  } finally { ctxSet(mine); }
}
function withFriend(id, name, fn) {
  const mine = ctxSnap(); ctxSet(FRIEND_CTX.get(id)); SUBJECT = name;
  try { return fn(); } finally { FRIEND_CTX.set(id, ctxSnap()); SUBJECT = null; ctxSet(mine); }
}
let PEOPLE_LIVE = null;
async function friendId(name) {
  if (!PEOPLE_LIVE) PEOPLE_LIVE = ((await Lock.people()).people || []).filter(p => p.status === 'live');
  const f = PEOPLE_LIVE.find(p => fold(p.name) === fold(name) || p.id === fold(name));
  return f ? f : null;
}
const TOOL_STATUS = { overview: 'Reading your big picture', top_items: 'Counting your top plays', artist: 'Looking up an artist', song: 'Looking up a song', search: 'Searching your library', day: 'Opening that day', habits: 'Checking when you listen', eras: 'Reading your eras', repeats: 'Counting your streaks', binges: 'Finding your binges', friends: 'Comparing with friends' };
async function runTool(b) {
  const fn = CHAT_TOOLS[b.name];
  if (!fn || !b.input || typeof b.input !== 'object') return { type: 'tool_result', tool_use_id: b.id, content: 'Unknown tool or bad input.', is_error: true };
  try {
    let res;
    const who = b.input.person, { person, ...input } = b.input;
    if (who && b.name !== 'friends' && fold(who) !== fold(PERSON.name) && fold(who) !== 'me') {
      const f = await friendId(who);
      if (!f) return { type: 'tool_result', tool_use_id: b.id, content: `No friend named ${who} on the site. Friends: ${(PEOPLE_LIVE || []).filter(p => p.id !== PERSON.id).map(p => p.name).join(', ')}.`, is_error: true };
      if (!FRIEND_CTX.has(f.id)) { chatStatus(`Opening ${f.name}'s history`); await friendCtx(f.id); }
      res = withFriend(f.id, f.name, () => fn(input));
      res = { whose_history: f.name, ...res };
    } else res = await fn(input);
    let out = JSON.stringify(res); if (out.length > 24000) out = out.slice(0, 24000) + ' …(cut short)'; return { type: 'tool_result', tool_use_id: b.id, content: out }; }
  catch (e) { console.error(e); return { type: 'tool_result', tool_use_id: b.id, content: 'That lookup failed: ' + e.message, is_error: true }; }
}
/** Small, safe markdown: paragraphs, - lists, 1. lists, **bold**, *italic*. Everything is escaped first. */
function chatMd(text) {
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return text.trim().split(/\n{2,}/).map(block => {
    const lines = block.split('\n');
    if (lines.every(l => /^\s*[-•]\s+/.test(l))) return `<ul>${lines.map(l => `<li>${inline(l.replace(/^\s*[-•]\s+/, ''))}</li>`).join('')}</ul>`;
    if (lines.every(l => /^\s*\d+[.)]\s+/.test(l))) return `<ol>${lines.map(l => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`;
    return `<p>${lines.map(inline).join('<br>')}</p>`;
  }).join('');
}
function chatRender() {
  const box = $('#chatLog'); if (!box) return;
  const turns = []; let cur = null;
  for (const m of CHAT.messages) {
    if ((m.role === 'user' || m.role === 'user-unsent') && typeof m.content === 'string') { cur = { q: m.content, a: [] }; turns.push(cur); }
    else if (m.role === 'assistant' && cur) { for (const b of m.content || []) { if (b.type === 'text' && b.text.trim()) cur.a.push(b.text); } }
    else if (m.role === 'note' && cur) { cur.a.push('\u0000' + m.text); }
  }
  box.innerHTML = turns.map(t => `<li><p class="chat-q">${esc(t.q)}</p><div class="chat-a">${t.a.map(x => x[0] === '\u0000' ? `<p class="chat-err">${esc(x.slice(1))}</p>` : chatMd(x)).join('')}</div></li>`).join('');
}
function chatStatus(text) { const s = $('#chatStatus'); if (s) { s.textContent = text || ''; s.hidden = !text; } }
async function chatSend(question) {
  if (CHAT.busy || !question.trim()) return;
  const url = window.CHAT_URL; if (!url) return;
  CHAT.busy = true; $('#chatGo').disabled = true;
  const proof = await Lock.chatProof(PERSON.id);
  CHAT.messages.push({ role: 'user', content: question.trim().slice(0, 2000) }); chatSave(); chatRender(); chatStatus('Thinking');
  const apiMessages = () => CHAT.messages.filter(m => m.role === 'user' || m.role === 'assistant');
  try {
    for (let round = 0; round < 10; round++) {
      let r, j;
      try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ person: PERSON.id, name: PERSON.name, proof, messages: apiMessages() }) }); j = await r.json().catch(() => ({})); }
      catch (e) { throw new Error('Couldn\'t reach the chat. Check your connection and try again.'); }
      if (!r.ok) { if (j.code === 'cap') { CHAT.remaining = 0; if (j.cap) CHAT.cap = j.cap; } throw Object.assign(new Error(j.error || `The chat had a problem (${r.status}).`), { code: j.code }); }
      if (j.remaining != null) { CHAT.remaining = j.remaining; if (j.cap) CHAT.cap = j.cap; }
      CHAT.messages.push({ role: 'assistant', content: j.content }); chatSave(); chatRender();
      if (j.stop_reason === 'refusal') { CHAT.messages.push({ role: 'note', text: 'Claude couldn\'t answer that one. Try asking another way.' }); break; }
      if (j.stop_reason !== 'tool_use') break;
      const uses = j.content.filter(b => b.type === 'tool_use');
      chatStatus(TOOL_STATUS[uses[0] && uses[0].name] || 'Looking it up');
      CHAT.messages.push({ role: 'user', content: await Promise.all(uses.map(runTool)) });
      if (round === 9) throw new Error('That took too many lookups. Try a narrower question.');
    }
  } catch (e) {
    // drop the unanswered question's half-finished turn so the conversation stays valid to resend
    while (CHAT.messages.length && !(CHAT.messages[CHAT.messages.length - 1].role === 'user' && typeof CHAT.messages[CHAT.messages.length - 1].content === 'string')) CHAT.messages.pop();
    CHAT.messages.push({ role: 'note', text: e.message });
    if (e.code === 'long') { CHAT.messages = [CHAT.messages[CHAT.messages.length - 1]]; }
  }
  // a note after an unanswered question: keep the history valid by removing that question from what's sent next time
  const last = CHAT.messages.filter(m => m.role === 'user' || m.role === 'assistant').pop();
  if (last && last.role === 'user' && typeof last.content === 'string') { const i = CHAT.messages.lastIndexOf(last); CHAT.messages[i] = { role: 'user-unsent', content: last.content }; }
  chatSave(); chatStatus(''); CHAT.busy = false; chatRender(); chatFoot();
  const go = $('#chatGo'); if (go) go.disabled = false;
}
function chatFoot() {
  const f = $('#chatLeft'); if (!f) return;
  if (CHAT.remaining == null) { f.textContent = ''; return; }
  const cap = CHAT.cap || 30;
  f.innerHTML = `<b>${CHAT.remaining}</b> of ${cap} questions left today. Resets at 11:59 pm.`;
  f.classList.toggle('none', CHAT.remaining === 0);
  const go = $('#chatGo'); if (go && !CHAT.busy) go.disabled = CHAT.remaining === 0;
}
async function chatCount() {
  try {
    const r = await fetch(window.CHAT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ person: PERSON.id, proof: await Lock.chatProof(PERSON.id), status: true }) });
    const j = await r.json(); if (r.ok) { CHAT.remaining = j.remaining; CHAT.cap = j.cap; chatFoot(); }
  } catch (e) { /* offline: the count shows after the next answer */ }
}
V.ask = () => {
  chatLoad();
  if (!window.CHAT_URL) { view().innerHTML = `<section class="page-intro"><h1>Ask</h1><p>Chat about your listening is being set up. Check back soon.</p></section>`; return; }
  const ideas = ['What was my song of the summer in 2021?', 'Which artist have I loved the longest?', 'When in the day do I listen the most?', 'Which of my friends has the closest taste to mine?', 'What was I playing on New Year\'s Eve 2019?'];
  view().innerHTML = `<section class="page-intro"><h1>Ask</h1><p>Ask anything about your listening. Claude looks the answer up in your history.</p></section>
    <section class="chat">
      <p class="chat-left" id="chatLeft" role="status"></p>
      <ol class="chat-log" id="chatLog" aria-live="polite"></ol>
      <p class="chat-status" id="chatStatus" role="status" hidden></p>
      <form class="chat-form" id="chatForm">
        <label class="sr-only" for="chatIn">Your question</label>
        <textarea id="chatIn" rows="2" maxlength="2000" placeholder="Ask about your songs, artists, years or friends" enterkeyhint="send"></textarea>
        <button class="btn" id="chatGo" type="submit">Ask</button>
      </form>
      <div class="chat-ideas"><span>Try:</span>${ideas.map(q => `<button type="button" class="btn ghost" data-idea="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      <p class="chat-note">Your questions, and the facts from your and your friends' histories needed to answer them, are sent to Claude by Anthropic. <button type="button" class="btn ghost" id="chatNew">Start over</button></p>
    </section>`;
  chatRender(); chatFoot(); chatCount();
  const inp = $('#chatIn');
  $('#chatForm').onsubmit = e => { e.preventDefault(); const q = inp.value; inp.value = ''; chatSend(q); };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chatForm').requestSubmit(); } });
  view().querySelectorAll('[data-idea]').forEach(b => b.onclick = () => { inp.value = b.dataset.idea; inp.focus(); });
  $('#chatNew').onclick = () => { CHAT.messages = []; chatSave(); chatRender(); };
  if (CHAT.busy) { $('#chatGo').disabled = true; chatStatus('Thinking'); }
};
V.notfound = () => { view().innerHTML = '<section class="page-intro"><h1>This page does not exist</h1><p><a href="#/">Go to your story</a></p></section>'; };

// ================================================================ chrome: router, player, search, filters
// sections in reading order, like one issue: the years, the big shifts, the obsessions, then habits and the crew; Explore is the index at the back
const NAV = [['story', 'Story'], ['eras', 'Eras and binges'], ['rediscover', 'Rediscover'], ['connections', 'Connections'], ['patterns', 'Patterns'], ['friends', 'Friends'], ['ask', 'Ask'], ['explore', 'Explore']];
const CONTENTS_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3 5h3M9 5h12M3 12h3M9 12h12M3 19h3M9 19h12" stroke="currentColor" stroke-width="2.5" stroke-linecap="square"/></svg>';
const ASK_SVG = '<svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true"><path d="M8 10h32v22H22l-9 8v-8H8z" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="miter"/></svg>';
// what each section is, a real count from this person's data, and a photo from their own music
function contentsData() {
  return memo('contents', () => {
    const all = allTime(), years = storyYears(), y1 = years[years.length - 1];
    const safe = f => { try { return f(); } catch (e) { console.error(e); return null; } };
    const eras = safe(erasData) || [];
    const S = trackStatsAll(), cutoff = lastT() - 365 * 86400;
    let forgotten = 0, fTop = -1; for (let t = 0; t < S.plays.length; t++) if (S.plays[t] >= 15 && S.last[t] < cutoff) { forgotten++; if (fTop < 0 || S.plays[t] > S.plays[fTop]) fTop = t; }
    const topA = topN(all.artists.secs, 6);
    const nSongs = all.tracks.secs.filter(v => v > 0).length;
    const rows = {
      story: { d: `One page for every year since ${years[0] || ''}`, n: years.length ? plural(years.length, 'year') : '', pics: [y1 != null && artistUrl(topN(itemStats(y1).artists.secs, 1)[0])] },
      eras: { d: 'The months one sound took over, and the binges inside them', n: eras.length ? plural(eras.length, 'era') : '', pics: [eras.length && artistUrl(eras[eras.length - 1].lead[0])] },
      rediscover: { d: 'Old favorites worth playing again', n: forgotten ? `${fmtInt(forgotten)} forgotten` : '', pics: [fTop >= 0 && trackUrl(fTop)] },
      connections: { d: 'How your artists lead to one another', n: '', pics: topA.slice(1).map(artistUrl) },
      patterns: { d: 'When you listen, and how', n: '', pics: topA.map(artistUrl) },
      friends: { d: 'Your music next to your friends\' music', n: '', pics: topA.slice(2).map(artistUrl) },
      ask: { d: 'Ask anything about your listening', n: '', pics: [] },
      explore: { d: 'Every song and artist, the index at the back', n: plural(nSongs, 'song'), pics: [albumUrl(topN(all.albums.secs, 1, j => !!albumUrl(j))[0])] },
    };
    const shown = new Set();
    NAV.forEach(([r]) => { const x = rows[r]; x.pic = x.pics.find(u => u && !shown.has(u)) || null; if (x.pic) shown.add(x.pic); });
    return rows;
  }, false);
}
const plural = (n, w) => `${fmtInt(n)} ${w}${n === 1 ? '' : 's'}`;
function contentsPic(r, x) { return x.pic ? `<img class="ct-pic" src="${esc(x.pic)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ct-pic ct-blank">${r === 'ask' ? ASK_SVG : ''}</span>`; }
function renderContents(section) {
  const c = contentsData();
  $('#contentsNote').textContent = `Every play from ${monthName(P.t[0])} through ${fmtDate(lastT())}.`;
  $('#contentsBody').innerHTML = NAV.map(([r, l], i) => { const x = c[r], n = r === 'friends' && SOCIAL ? plural(SOCIAL.people.filter(p => p.id !== PERSON.id).length, 'friend') : x.n; return `<li style="--i:${i}"><a href="#/${r}" ${r === section ? 'aria-current="page"' : ''}>${contentsPic(r, x)}<span class="ct-txt"><span class="ct-name">${l}</span><span class="ct-d">${esc(x.d)}</span></span><span class="ct-n">${esc(n)}</span></a></li>`; }).join('');
}
// every section ends by handing off to the next one, so the site reads in order
function renderIssueNext(section) {
  const el = $('#issueNext'), i = NAV.findIndex(n => n[0] === section);
  if (!el) return;
  if (i < 0) { el.hidden = true; el.innerHTML = ''; return; }
  const last = i === NAV.length - 1, [r, l] = NAV[last ? 0 : i + 1];
  let x = null; try { x = contentsData()[r]; } catch (e) { console.error(e); }
  el.hidden = false;
  el.innerHTML = `<a class="in-wrap" href="#/${r}"><span class="in-txt"><span class="in-name">${last ? 'Back to the start: ' : 'Next: '}${l}${ARROW_SVG}</span>${x ? `<span class="in-d">${esc(x.d)}</span>` : ''}</span>${x && x.pic ? `<img class="in-pic" src="${esc(x.pic)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</a>`;
}
const ALIASES = { '': 'story', overview: 'story', wrapped: 'story', library: 'explore', covers: 'explore', trends: 'patterns', habits: 'patterns', sessions: 'patterns', discovery: 'patterns', podcasts: 'patterns', onthisday: 'rediscover', binge: 'eras', binges: 'eras', timeline: 'eras', excluded: 'hidden', era: 'eras', lifecycles: 'eras', paths: 'connections', discover: 'connections' };
// in-app history, so song and artist pages can offer a Back link to the screen you came from
const HIST = [];
let CUR_SECTION = 'story';
function backLink() {
  const prev = HIST[HIST.length - 2];
  const label = !prev ? 'All songs and artists' : 'Back';
  return `<a class="back" href="${prev ? esc(prev) : '#/explore/tracks'}" ${prev ? 'data-back' : ''}><svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M26 16H6M14 8l-8 8 8 8" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="square"/></svg>${label}</a>`;
}
function route() {
  const h = location.hash || '#/story';
  if (HIST.length > 1 && HIST[HIST.length - 2] === h) HIST.pop(); else if (HIST[HIST.length - 1] !== h) HIST.push(h);
  if (HIST.length > 50) HIST.shift();
  if (raceTimer) { clearInterval(raceTimer); raceTimer = null; }
  tip.hide(); closeSearch(); MIX.clear();
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  let name = parts[0] || 'story'; name = ALIASES[name] || name;
  const args = parts.slice(1);
  const fn = V[name] || V.notfound;
  const section = { artist: 'explore', track: 'explore', hidden: 'story' }[name] || name;
  const navEl = $('#nav');
  document.querySelectorAll('#nav a').forEach(a => { const on = a.dataset.r === section; if (on && navEl.scrollWidth > navEl.clientWidth) navEl.scrollLeft = a.offsetLeft - 16; a.classList.toggle('active', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  try { fn(args); markPlaying(); landSheets(); } catch (e) { console.error(e); view().innerHTML = `<section class="page-intro"><h1>This page could not be shown</h1><p>Reload the page to try again.</p><pre class="muted">${esc(e.stack || e)}</pre></section>`; }
  const navName = (NAV.find(n => n[0] === section) || [0, ''])[1];
  CUR_SECTION = section;
  const sn = $('#sectionName'); if (sn) sn.textContent = navName;
  const nextFor = name === section ? section : null; // song, artist and hidden pages are side trips, not chapters
  $('#issueNext').hidden = true;
  setTimeout(() => { if (location.hash === h || (!location.hash && h === '#/story')) renderIssueNext(nextFor); }, 60);
  document.title = `${navName ? navName + ', ' : ''}${PERSON.name} · Listening History`;
  if (!((name === 'story' || name === 'eras') && args[1] != null || (name === 'story' || name === 'eras') && args[0])) window.scrollTo(0, 0);
  view().focus({ preventScroll: true });
}
function invalidate() { memoStore.clear(); }

// docked player
// Uses Spotify's iFrame API so one click on a play button also starts playback in the player.
// If the API hasn't loaded (blocked or slow), falls back to the plain embed, which needs a second click.
const SP = { api: null, ctl: null, pending: null, wantPlay: false, plain: false };
window.onSpotifyIframeApiReady = api => { SP.api = api; if (SP.pending) { const s = SP.pending; SP.pending = null; play(s); } };
/** Mark whatever is playing: its cover lifts and a gold "Now playing" line appears */
function markPlaying() {
  view().querySelectorAll('.playing').forEach(el => el.classList.remove('playing'));
  view().querySelectorAll('.now-playing').forEach(el => el.remove());
  if (!SP.current) return;
  view().querySelectorAll(`[data-play="${CSS.escape(SP.current)}"]`).forEach(b => {
    const host = b.closest('.sl-row, .sup, .cover-row li, .portraits li, .rank-list li, .hero'); if (!host) return;
    host.classList.add('playing');
    const tag = document.createElement('span'); tag.className = 'now-playing'; tag.textContent = 'Now playing';
    (host.querySelector('.sl-txt, .sup-txt, .who > div, figcaption, .meta') || host).appendChild(tag);
  });
}

// Up next: pressing play on a song inside a list queues the rest of that list behind it
const QUEUE_HOST = '[data-queue], ol, ul, .spread-r, .deck';
const idTrack = () => memo('idTrack', () => { const m = new Map(); D.lib.tracks.forEach((t, i) => { if (t[3] && !m.has(t[3])) m.set(t[3], i); }); return m; }, false);
function queueFrom(btn) {
  const spec = btn.dataset.play; if (!/^track:/.test(spec)) return null;
  const host = btn.closest(QUEUE_HOST); if (!host) return null;
  const seen = new Set(), items = [];
  host.querySelectorAll('[data-play^="track:"]').forEach(b => {
    const s = b.dataset.play; if (seen.has(s)) return; seen.add(s);
    items.push({ spec: s, label: (b.getAttribute('aria-label') || '').replace(/^Play /, '').replace(/, [\d,]+ plays$/, '') });
  });
  if (items.length < 2) return null;
  const named = host.closest('[data-queue]'), sec = host.closest('section, .season-col, details');
  const h = sec && sec.querySelector('h2, h3, .slab');
  return { items, at: Math.max(0, items.findIndex(x => x.spec === spec)), name: named ? named.dataset.queue : h ? h.textContent.trim() : '' };
}
function queueSong(item) {
  const i = idTrack().get(item.spec.split(':')[1]);
  return i != null ? `<b>${esc(D.lib.tracks[i][0])}</b> by ${esc(D.lib.artists[D.lib.tracks[i][1]])}` : `<b>${esc(item.label || 'the next song')}</b>`;
}
function renderQueue() {
  const el = $('#playerNext'), q = SP.q; if (!el) return;
  const left = q ? q.items.length - 1 - q.at : 0;
  el.hidden = !left; document.body.classList.toggle('has-queue', !!left);
  if (!left) { el.innerHTML = ''; return; }
  el.title = q.name ? `From ${q.name}` : '';
  el.innerHTML = `<span class="pn-t">Up next: ${queueSong(q.items[q.at + 1])}${left > 1 ? `<span class="pn-more">, then ${left - 1} more</span>` : ''}</span>
    <button class="player-link pn-btn" type="button" id="playerNextBtn">Next<svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true"><path d="M6 16h20M18 8l8 8-8 8" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="square"/></svg></button>`;
  $('#playerNextBtn').onclick = playNext;
}
function playNext() {
  const q = SP.q; if (!q || q.at >= q.items.length - 1) return;
  if (SP.full && FULL.player && FULL.active()) { FULL.player.nextTrack().catch(() => {}); return; } // Spotify already holds the queue
  q.at++; play(q.items[q.at].spec, q);
}
// the embed reports its position; when a song reaches its end, the next one in the queue starts
function onEmbedUpdate(d) {
  if (!d || !d.duration || !SP.q) return;
  const e = SP.endWatch || (SP.endWatch = {});
  if (e.spec !== SP.current) { e.spec = SP.current; e.pos = 0; e.fired = false; }
  if (!d.isPaused && !d.isBuffering && d.position > e.pos) e.pos = d.position;
  const ended = e.pos > 0 && (d.position >= d.duration - 400 || (d.isPaused && e.pos >= d.duration - 2500));
  if (ended && !e.fired) { e.fired = true; setTimeout(() => { if (SP.current === e.spec) playNext(); }, 500); }
}
function startPlaying() { // the player fires 'ready' each time a song finishes loading
  if (!SP.wantPlay || !SP.ctl) return;
  SP.wantPlay = false; SP.ctl.play();
}
function play(spec, q = null) {
  const [type, id] = spec.split(':'); if (!id) return;
  SP.q = q && q.items[q.at] && q.items[q.at].spec === spec ? q : null;
  SP.current = spec; markPlaying(); renderQueue();
  const dock = $('#player');
  dock.hidden = false; document.body.classList.add('has-player');
  $('#playerOpen').href = `https://open.spotify.com/${type}/${encodeURIComponent(id)}`;
  FULL.updateButton();
  if (FULL.active()) {
    const rest = SP.q ? SP.q.items.slice(SP.q.at + 1, SP.q.at + 50).map(x => 'spotify:' + x.spec) : [];
    FULL.play(type, id, rest).catch(e => { toast(esc(e.message), 8000); if (!e.relogin) FULL.setOn(false); embedPlay(spec); });
    return;
  }
  embedPlay(spec);
}
function embedPlay(spec) {
  const [type, id] = spec.split(':');
  if (FULL.player) FULL.player.pause().catch(() => {});
  if (SP.full) { SP.full = false; SP.ctl = null; $('#playerMount').replaceChildren(); }
  const uri = `spotify:${type}:${id}`;
  SP.wantPlay = true;
  if (SP.ctl) { // reuse the player: load the new song, then play once it's ready
    SP.ctl.loadUri(uri);
    setTimeout(startPlaying, 2500); // backup in case no ready event arrives for this load
    return;
  }
  if (SP.api && !SP.plain) {
    const mount = document.createElement('div'); $('#playerMount').replaceChildren(mount);
    SP.api.createController(mount, { uri, width: '100%', height: 80 }, ctl => {
      SP.ctl = ctl;
      ctl.addListener('ready', startPlaying);
      ctl.addListener('playback_update', e => onEmbedUpdate(e && e.data));
    });
    return;
  }
  if (!SP.plain) { // API still loading: wait briefly, then fall back to the plain embed
    SP.pending = spec;
    setTimeout(() => { if (SP.pending === spec && !SP.api) { SP.pending = null; SP.plain = true; play(spec); } }, 2500);
    return;
  }
  $('#playerMount').innerHTML = `<iframe title="Spotify player" src="https://open.spotify.com/embed/${type}/${encodeURIComponent(id)}?utm_source=generator&theme=0" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe>`;
}
function closePlayer() {
  SP.wantPlay = false; SP.pending = null; SP.current = null; SP.q = null; markPlaying(); renderQueue();
  if (FULL.player) FULL.player.pause().catch(() => {});
  if (SP.full) { SP.full = false; $('#playerMount').innerHTML = ''; }
  else if (SP.ctl) SP.ctl.pause(); else $('#playerMount').innerHTML = '';
  $('#player').hidden = true; document.body.classList.remove('has-player');
}

// Full songs on desktop: Spotify's Web Playback SDK makes this page a Spotify device, then the Web API tells it
// what to play. Needs Spotify Premium and the playback scopes; phones keep the embed and "Open in Spotify".
const PAUSE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" width="14" height="14"><path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/></svg>';
const FULL = {
  on: false, player: null, ready: null,
  desktop: () => matchMedia('(hover: hover) and (pointer: fine)').matches && !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent),
  available: () => !!(D && D.meta && D.meta.spotify_client_id) && FULL.desktop(),
  active: () => FULL.on && FULL.available() && spotify.hasScope('streaming'),
  setOn(v) { FULL.on = !!v; store.set('lh-fullplay', FULL.on); FULL.updateButton(); },
  updateButton() {
    const b = $('#playerFull'); if (!b) return;
    b.hidden = !FULL.available();
    b.textContent = FULL.active() ? 'Use previews' : 'Play full songs';
    b.title = FULL.active() ? 'Go back to the short previews' : 'Connect Spotify Premium to play whole songs here';
  },
  fail: (msg, relogin) => Object.assign(new Error(msg), { relogin: !!relogin }),
  start() {
    if (FULL.ready) return FULL.ready;
    FULL.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(FULL.fail('Spotify\'s player did not start, so this plays a preview instead.')), 15000);
      const make = () => {
        const p = new Spotify.Player({ name: 'Listening History', volume: 0.8, getOAuthToken: cb => spotify.access().then(t => cb(t)) });
        p.addListener('ready', ({ device_id }) => { clearTimeout(timer); resolve(device_id); });
        p.addListener('account_error', () => reject(FULL.fail('Full songs need Spotify Premium, so this plays a preview instead.')));
        p.addListener('authentication_error', () => { store.set('lh-spotify', null); reject(FULL.fail('Spotify needs you to connect again. Press Play full songs.')); });
        p.addListener('initialization_error', () => reject(FULL.fail('This browser cannot play full songs, so this plays a preview instead.')));
        p.addListener('player_state_changed', st => FULL.render(st));
        p.connect(); FULL.player = p;
      };
      if (window.Spotify && Spotify.Player) make();
      else {
        window.onSpotifyWebPlaybackSDKReady = make;
        const sc = document.createElement('script'); sc.src = 'https://sdk.scdn.co/spotify-player.js';
        sc.onerror = () => reject(FULL.fail('Spotify\'s player could not load, so this plays a preview instead.'));
        document.head.append(sc);
      }
    });
    FULL.ready.catch(() => { FULL.ready = null; if (FULL.player) { FULL.player.disconnect(); FULL.player = null; } });
    return FULL.ready;
  },
  mount() {
    if (SP.full) return;
    if (SP.ctl) { SP.ctl.pause(); SP.ctl = null; }
    SP.full = true;
    $('#playerMount').innerHTML = `<div class="fp"><span class="art fp-art" id="fpArt" aria-hidden="true"></span><div class="fp-txt"><span class="t" id="fpT">Starting Spotify</span><span class="a" id="fpA">Full song</span></div>
      <button class="play" id="fpToggle" type="button" aria-label="Pause">${PAUSE_SVG}</button></div>`;
    $('#fpToggle').onclick = () => FULL.player && FULL.player.togglePlay();
  },
  render(st) {
    if (!st || !SP.full) return;
    const t = st.track_window && st.track_window.current_track; if (!t) return;
    const im = t.album && t.album.images && t.album.images[0], art = $('#fpArt');
    if (im && art && art.dataset.src !== im.url) { art.dataset.src = im.url; art.outerHTML = `<img class="art fp-art" id="fpArt" data-src="${esc(im.url)}" src="${esc(im.url)}" alt="">`; }
    $('#fpT').textContent = t.name; $('#fpA').textContent = t.artists.map(a => a.name).join(', ');
    // Spotify moves through the queue on its own; follow it so the page and the Up next line stay in step
    const spec = 'track:' + ((t.linked_from && t.linked_from.id) || t.id);
    if (SP.q && spec !== SP.current) { const k = SP.q.items.findIndex(x => x.spec === spec); if (k >= 0) { SP.q.at = k; SP.current = spec; markPlaying(); renderQueue(); } }
    const b = $('#fpToggle'); b.innerHTML = st.paused ? PLAY_SVG : PAUSE_SVG; b.setAttribute('aria-label', st.paused ? 'Play' : 'Pause');
  },
  async play(type, id, rest = []) {
    FULL.mount();
    if (FULL.player) FULL.player.activateElement();
    const device = await FULL.start();
    const uri = `spotify:${type}:${id}`, body = type === 'track' || type === 'episode' ? { uris: [uri, ...rest] } : { context_uri: uri };
    const go = () => spotify.api(`/me/player/play?device_id=${encodeURIComponent(device)}`, body, 'PUT');
    try { await go(); }
    catch (e) {
      if (e.relogin) throw FULL.fail('Spotify needs you to connect again. Press Play full songs.', true);
      if (e.status === 404) { await new Promise(r => setTimeout(r, 1200)); await go(); return; } // the new device can take a moment to register
      if (e.status === 403 || /refused/i.test(e.message)) throw FULL.fail('Spotify refused. Full songs need Spotify Premium, and only accounts added to the site\'s Spotify app can connect.');
      throw FULL.fail('Spotify could not play this song here, so this plays a preview instead.');
    }
  },
  async toggle() {
    if (FULL.active()) { FULL.setOn(false); if (SP.current) play(SP.current, SP.q); return; }
    if (spotify.hasScope('streaming') && await spotify.access()) { FULL.setOn(true); if (SP.current) play(SP.current, SP.q); return; }
    spotify.login({ fullplay: true });
  },
};

// search
let searchIdx = null;
function buildSearch() {
  const st = allTime(), L = D.lib, items = [];
  topN(st.artists.secs, 1e9).forEach(a => items.push({ k: 'artist', j: a, name: L.artists[a], lc: L.artists[a].toLowerCase(), s: st.artists.secs[a] }));
  topN(st.tracks.secs, 1e9).forEach(t => items.push({ k: 'track', j: t, name: L.tracks[t][0], sub: L.artists[L.tracks[t][1]], lc: (L.tracks[t][0] + ' ' + L.artists[L.tracks[t][1]]).toLowerCase(), s: st.tracks.secs[t] }));
  searchIdx = items;
}
function runSearch(q) {
  if (!searchIdx) buildSearch();
  q = q.trim().toLowerCase(); if (q.length < 2) return [];
  const starts = [], has = [];
  for (const it of searchIdx) { const i = it.lc.indexOf(q); if (i === 0 || it.lc.includes(' ' + q)) starts.push(it); else if (i > 0) has.push(it); if (starts.length > 40) break; }
  return starts.concat(has).sort((a, b) => (a.k === b.k ? b.s - a.s : a.k === 'artist' ? -1 : 1)).slice(0, 8);
}
let searchSel = -1;
function renderSearch() {
  const q = $('#search').value, res = runSearch(q), box = $('#searchResults');
  if (!res.length) { box.hidden = q.trim().length < 2; box.innerHTML = q.trim().length >= 2 ? '<p class="empty">No song or artist matches that.</p>' : ''; $('#search').setAttribute('aria-expanded', String(!box.hidden)); return; }
  searchSel = Math.min(searchSel, res.length - 1);
  box.innerHTML = res.map((it, i) => `<a role="option" id="sr${i}" aria-selected="${i === searchSel}" href="#/${it.k}/${it.j}" class="${i === searchSel ? 'sel' : ''}">${img(it.k === 'artist' ? artistUrl(it.j) : trackUrl(it.j), it.name, it.k === 'artist' ? 'sm round' : 'sm')}<span><span class="t">${esc(it.name)}</span><span class="a">${it.k === 'artist' ? 'Artist' : 'Song by ' + esc(it.sub)}</span></span></a>`).join('');
  box.hidden = false; $('#search').setAttribute('aria-expanded', 'true');
  $('#search').setAttribute('aria-activedescendant', searchSel >= 0 ? 'sr' + searchSel : '');
}
function closeSearch() { const b = $('#searchResults'); if (b) { b.hidden = true; $('#search').setAttribute('aria-expanded', 'false'); } }

// filters panel ("What counts")
function renderFilters(focus) {
  const groups = [['genre', 'Leave out these artists'], ['personal', 'Not your own listening']];
  $('#filtersBody').innerHTML = `<label class="switch master"><input type="checkbox" id="personal" ${F.personal ? 'checked' : ''}><span>Use these filters</span></label>
    ${groups.map(([g, title]) => { const rs = D.meta.rules.filter(r => (r.group || 'personal') === g); return rs.length ? `<fieldset ${F.personal ? '' : 'disabled'}><legend>${title}</legend>${rs.map(r => `<label class="rule"><input type="checkbox" data-id="${esc(r.id)}" ${F.rules[r.id] ? 'checked' : ''}><span><span class="t">${esc(r.label)}</span><span class="d">${esc(r.description)} ${fmtInt(r.hours)} hours.</span></span></label>`).join('')}</fieldset>` : ''; }).join('')}
    ${myGroupsHtml()}
    ${tweakHtml()}
    <p class="filters-foot"><a href="#/hidden">See what each filter hides</a><button type="button" class="btn ghost" id="rulesReset">Reset to defaults</button></p>
    <div class="filters-who"><p>This is ${esc(PERSON.name)}'s page. This device remembers the passcode.</p><p><a href="${esc(Lock.BASE)}?switch">Switch person</a><button type="button" class="btn ghost" id="forgetMe">Forget me on this device</button></p></div>`;
  $('#forgetMe').onclick = () => { Lock.forget(PERSON.id); location.href = Lock.BASE + '?switch'; };
  $('#personal').onchange = e => { F.personal = e.target.checked; store.set('lh-personal', F.personal); filtersChanged(); };
  $('#filtersBody').querySelectorAll('[data-id]').forEach(i => i.onchange = () => { F.rules[i.dataset.id] = i.checked; store.set('lh-rules', F.rules); filtersChanged(); });
  $('#rulesReset').onclick = () => { F.personal = true; F.rules = Object.fromEntries(D.meta.rules.map(r => [r.id, r.enabled])); store.set('lh-rules', F.rules); store.set('lh-personal', true); filtersChanged(); };
  bindMyGroups(); bindTweak();
  if (focus) { const el = $('#filtersBody').querySelector(focus); if (el) el.focus(); }
}

// ---- My groups panel
let RAW_ARTIST = null; // all-time seconds per artist with no filters, for ranking suggestions and group sizes
function rawArtistSecs() {
  if (RAW_ARTIST) return RAW_ARTIST;
  const s = new Float64Array(D.lib.artists.length);
  for (let p = 0; p < P.n; p++) if (P.artist[p] >= 0) s[P.artist[p]] += P.s[p];
  return (RAW_ARTIST = s);
}
function groupHours(g) { const idx = artistIndex(), raw = rawArtistSecs(); let t = 0; g.artists.forEach(n => { const j = idx.get(n); if (j != null) t += raw[j]; }); return t / 3600; }
function myGroupsHtml() {
  const cards = GROUPS.map(g => {
    const n = g.artists.length, h = groupHours(g);
    return `<div class="mg" data-g="${esc(g.id)}">
      <label class="rule"><input type="checkbox" data-gon="${esc(g.id)}" ${g.on ? 'checked' : ''} ${n ? '' : 'disabled'}><span><span class="t">${esc(g.name)}</span><span class="d">${n ? `${n} ${n === 1 ? 'artist' : 'artists'}, ${fmtInt(Math.round(h))} hours.` : 'No artists yet. Add some below.'}</span></span></label>
      ${n ? `<ul class="mg-chips">${g.artists.map((a, i) => `<li><span>${esc(a)}</span><button type="button" class="mg-x" data-rm="${i}" aria-label="Take ${esc(a)} out of ${esc(g.name)}">×</button></li>`).join('')}</ul>` : ''}
      <div class="mg-add"><input type="search" data-add="${esc(g.id)}" placeholder="Add an artist" aria-label="Add an artist to ${esc(g.name)}" autocomplete="off" role="combobox" aria-expanded="false" aria-autocomplete="list"><div class="mg-sug" role="listbox" hidden></div></div>
      <button type="button" class="mg-del" data-del="${esc(g.id)}">Delete group</button>
    </div>`;
  }).join('');
  return `<fieldset class="mygroups" ${F.personal ? '' : 'disabled'}><legend>My groups</legend>
    <p class="mg-intro">Hide artists you don't want counted, like a kid's playlist or a roommate's band. This saves on this device only.</p>
    ${cards}
    <form class="mg-new" id="mgNew"><input name="n" maxlength="40" placeholder="Name a new group" aria-label="Name a new group" required><button type="submit" class="btn">Add group</button></form>
  </fieldset>`;
}
function artistSuggest(q, exclude) {
  q = q.trim().toLowerCase(); if (q.length < 2) return [];
  const raw = rawArtistSecs(), A = D.lib.artists, starts = [], has = [];
  for (let j = 0; j < A.length; j++) {
    if (!raw[j] || exclude.has(A[j])) continue;
    const lc = A[j].toLowerCase(), i = lc.indexOf(q);
    if (i === 0 || lc.includes(' ' + q)) starts.push(j); else if (i > 0) has.push(j);
  }
  const by = (a, b) => raw[b] - raw[a];
  return starts.sort(by).concat(has.sort(by)).slice(0, 6);
}
function groupChanged(g, focus) { saveGroups(); if (g && !g.artists.length) g.on = false; searchIdx = null; renderFilters(focus); updateFilterBtn(); route(); }
function bindMyGroups() {
  const body = $('#filtersBody'), byId = id => GROUPS.find(g => g.id === id);
  $('#mgNew').onsubmit = e => {
    e.preventDefault(); const name = e.target.n.value.trim().slice(0, 40); if (!name) return;
    const g = { id: 'g' + Date.now().toString(36), name, on: true, artists: [] };
    GROUPS.push(g); groupChanged(null, `[data-add="${g.id}"]`);
  };
  body.querySelectorAll('[data-gon]').forEach(i => i.onchange = () => { const g = byId(i.dataset.gon); g.on = i.checked; groupChanged(g); });
  body.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { GROUPS = GROUPS.filter(g => g.id !== b.dataset.del); groupChanged(null, '#mgNew input'); });
  body.querySelectorAll('.mg [data-rm]').forEach(b => b.onclick = () => { const g = byId(b.closest('.mg').dataset.g); g.artists.splice(+b.dataset.rm, 1); groupChanged(g, `[data-add="${g.id}"]`); });
  body.querySelectorAll('[data-add]').forEach(inp => {
    const g = byId(inp.dataset.add), box = inp.nextElementSibling; let sel = 0, res = [];
    const add = j => { if (j == null) return; g.artists.push(D.lib.artists[j]); g.on = true; groupChanged(g, `[data-add="${g.id}"]`); };
    const draw = () => {
      res = artistSuggest(inp.value, new Set(g.artists)); sel = Math.min(sel, Math.max(0, res.length - 1));
      box.hidden = !res.length; inp.setAttribute('aria-expanded', String(!!res.length));
      box.innerHTML = res.map((j, i) => `<button type="button" role="option" aria-selected="${i === sel}" data-j="${j}">${img(artistUrl(j), D.lib.artists[j], 'sm round')}<span>${esc(D.lib.artists[j])}</span><span class="h">${rawArtistSecs()[j] < 3600 ? 'under 1 h' : fmtInt(Math.round(rawArtistSecs()[j] / 3600)) + ' h'}</span></button>`).join('');
      box.querySelectorAll('[data-j]').forEach(b => b.onmousedown = e => { e.preventDefault(); add(+b.dataset.j); });
    };
    inp.oninput = () => { sel = 0; draw(); };
    inp.onkeydown = e => {
      if (e.key === 'ArrowDown' && res.length) { e.preventDefault(); sel = (sel + 1) % res.length; draw(); }
      else if (e.key === 'ArrowUp' && res.length) { e.preventDefault(); sel = (sel - 1 + res.length) % res.length; draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); add(res[sel]); }
      else if (e.key === 'Escape' && !box.hidden) { e.stopPropagation(); e.preventDefault(); inp.value = ''; draw(); }
    };
    inp.onblur = () => setTimeout(() => { box.hidden = true; inp.setAttribute('aria-expanded', 'false'); }, 120);
  });
}
// ---- "Ask for a tweak": one text field saved to Firestore (musicTweaks) for Brian to turn into filters.
// The Firebase SDK (pinned) loads only when someone sends a request. Rules allow create only.
const FB_SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
let fbDb = null, tweakDraft = '', tweakState = '';
async function tweakDb() {
  if (fbDb) return fbDb;
  const [{ initializeApp }, fs] = await Promise.all([import(FB_SDK + 'firebase-app.js'), import(FB_SDK + 'firebase-firestore-lite.js')]);
  fbDb = { fs, db: fs.getFirestore(initializeApp(window.TWEAKS, 'tweaks')) };
  return fbDb;
}
function tweakHtml() {
  if (!window.TWEAKS) return '';
  const wait = tweakCooldown();
  const msg = tweakState === 'sent' ? `<p class="tw-msg ok" role="status">Got it. I'll update your filters.<br><br>--Brian</p>`
    : tweakState === 'error' ? `<p class="tw-msg err" role="alert">That didn't send. Check your connection and try again. Your note is still here.</p>` : '';
  return `<section class="tweak" aria-labelledby="twH"><h3 id="twH">Ask for a tweak</h3>
    <p class="mg-intro">Something counted that shouldn't be? Describe it and Brian will add a filter for you.</p>
    <form id="tweakForm"><label class="sr-only" for="tweakText">What should we change?</label>
      <textarea id="tweakText" maxlength="1000" rows="3" placeholder="e.g. hide my kid's Disney playlist, ignore white noise at night">${esc(tweakDraft)}</textarea>
      <div class="tw-row"><button type="submit" class="btn" ${tweakState === 'sending' || wait ? 'disabled' : ''}>${tweakState === 'sending' ? 'Sending' : tweakState === 'error' ? 'Retry' : 'Send to Brian'}</button>${wait && tweakState !== 'sent' ? `<span class="tw-wait">You can send another in a minute.</span>` : ''}</div>
    </form>${msg}</section>`;
}
const tweakCooldown = () => Date.now() - (store.get('lh-tweakAt', 0) || 0) < 60000;
function bindTweak() {
  const f = $('#tweakForm'); if (!f) return;
  const ta = $('#tweakText');
  ta.oninput = () => { tweakDraft = ta.value; if (tweakState === 'sent') { tweakState = ''; } };
  f.onsubmit = async e => {
    e.preventDefault();
    const text = ta.value.trim().slice(0, 1000);
    if (!text || tweakState === 'sending' || tweakCooldown()) return;
    tweakState = 'sending'; renderFilters('#tweakText');
    try {
      const { fs, db } = await tweakDb();
      await fs.addDoc(fs.collection(db, 'musicTweaks'), { person: PERSON.id, text, createdAt: fs.serverTimestamp(), appVersion: String(window.BUILD || '').slice(0, 40), status: 'new' });
      tweakState = 'sent'; tweakDraft = ''; store.set('lh-tweakAt', Date.now());
    } catch (err) { console.warn('tweak', err); tweakState = 'error'; }
    renderFilters(tweakState === 'error' ? '#tweakText' : null);
  };
}
// ---- Back to top: a floating button on long pages, once you're well down them
(function backToTop() {
  const b = document.getElementById('toTop'); if (!b) return;
  let raf = 0;
  const check = () => { raf = 0; const vh = window.innerHeight, long = document.documentElement.scrollHeight > vh * 3; b.hidden = !(long && window.scrollY > vh * 1.2); };
  const queue = () => { if (!raf) raf = requestAnimationFrame(check); };
  window.addEventListener('scroll', queue, { passive: true }); window.addEventListener('resize', queue); window.addEventListener('hashchange', () => setTimeout(check, 50));
  b.onclick = () => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' });
    const v = document.getElementById('view'); if (v) v.focus({ preventScroll: true });
  };
})();
function filtersChanged() { searchIdx = null; renderFilters(); updateFilterBtn(); route(); }
function updateFilterBtn() { const on = filtersOn(); $('#filtersBtn').innerHTML = `<svg class="wc-i" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3 6h18M6 12h12M10 18h4" stroke="currentColor" stroke-width="2.5" stroke-linecap="square"/></svg><span class="wc-t">What counts </span><span class="wc-n">${on ? `(${on} on)` : '(all plays)'}</span>${on ? `<span class="wc-b" aria-hidden="true">${on}</span>` : ''}`; $('#filtersBtn').title = on ? `${on} filters are on` : 'No filters are on'; }

// ---------------- opening the page: passcode, download, errors
function gate(html) { document.body.classList.add('locked'); view().innerHTML = `<section class="gate">${html}</section>`; }
const switchLink = () => `<a class="gate-alt" href="${esc(Lock.BASE)}?switch">Not ${esc(PERSON.name)}? Choose someone else</a>`;
function askPasscode(message) {
  return new Promise(resolve => {
    gate(`<h1>${esc(PERSON.name)}'s listening history</h1><div id="gateForm"></div>${switchLink()}`);
    Lock.prompt($('#gateForm'), PERSON, resolve, { message });
  });
}
function retryScreen(e) {
  return new Promise(resolve => {
    const missing = e && e.code === 'missing';
    gate(missing
      ? `<h1>This page isn't ready yet</h1><p>There's no listening history here for ${esc(PERSON.name)} yet.</p><a class="btn" href="${esc(Lock.BASE)}?switch">Choose someone else</a>`
      : `<h1>Couldn't open the page</h1><p>${esc((e && e.message) || 'Something went wrong.')}</p><button class="btn" type="button" id="gateRetry">Try again</button>${switchLink()}`);
    const b = $('#gateRetry'); if (b) { b.onclick = () => resolve(); b.focus(); }
  });
}
async function unlockAndLoad() {
  const bad = Lock.supported(); if (bad) { gate(`<h1>This browser can't open the page</h1><p>${esc(bad)}</p>`); return false; }
  let message;
  for (;;) {
    try {
      let key = await Lock.validKey(PERSON.id);
      if (!key) { key = await askPasscode(message); message = undefined; }
      gate(`<h1>Opening ${esc(PERSON.name)}'s listening history</h1><div class="gate-bar" role="progressbar" aria-label="Download" aria-valuemin="0" aria-valuemax="100"><span id="gateFill"></span></div><p class="muted" id="gatePct">Downloading</p>`);
      const fill = $('#gateFill'), pctEl = $('#gatePct'), bar = fill.parentNode;
      await load(key, f => {
        if (f == null) { bar.classList.add('busy'); return; }
        fill.style.width = (f * 100).toFixed(0) + '%'; bar.setAttribute('aria-valuenow', (f * 100).toFixed(0));
        pctEl.textContent = f < 1 ? `Downloading ${(f * 100).toFixed(0)}%` : 'Unpacking';
      });
      Lock.setLast(PERSON.id);
      document.body.classList.remove('locked');
      return true;
    } catch (e) {
      console.error(e);
      if (e && e.code === 'key') { message = esc(e.message); continue; }
      await retryScreen(e);
    }
  }
}

async function init() {
  if (!(await unlockAndLoad())) return;
  F.year = 'all';
  $('#nav').innerHTML = `<button id="contentsBtn" class="contents-btn" type="button" aria-haspopup="dialog" aria-controls="contents">${CONTENTS_SVG}<span>Contents</span></button><span id="sectionName" class="section-name"></span>` + NAV.map(([r, l]) => `<a href="#/${r}" data-r="${r}">${l}</a>`).join('');
  const ct = $('#contents');
  $('#contentsBtn').onclick = () => { try { renderContents(CUR_SECTION); } catch (e) { console.error(e); } ct.showModal(); };
  $('#contentsClose').onclick = () => ct.close();
  ct.addEventListener('click', e => { if (e.target.closest('#contentsBody a')) { ct.close(); return; } if (e.target !== ct) return; const r = ct.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) ct.close(); });
  ct.addEventListener('close', () => $('#contentsBtn').focus({ preventScroll: true }));
  updateFilterBtn(); renderFilters();
  const fb = $('#filtersBtn'), panel = $('#filters');
  fb.onclick = () => { panel.showModal(); };
  $('#filtersClose').onclick = () => panel.close();
  panel.addEventListener('click', e => { if (e.target !== panel) return; const r = panel.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) panel.close(); }); // only a click on the dim area outside the window
  panel.addEventListener('close', () => fb.focus());
  // search
  const s = $('#search');
  s.addEventListener('input', debounce(() => { searchSel = -1; renderSearch(); }, 80));
  s.addEventListener('keydown', e => {
    const n = $('#searchResults').querySelectorAll('a').length;
    if (e.key === 'ArrowDown') { e.preventDefault(); searchSel = Math.min(n - 1, searchSel + 1); renderSearch(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); searchSel = Math.max(0, searchSel - 1); renderSearch(); }
    else if (e.key === 'Enter') { const a = $('#searchResults').querySelectorAll('a')[Math.max(0, searchSel)]; if (a) { location.hash = a.getAttribute('href'); s.value = ''; s.blur(); } }
    else if (e.key === 'Escape') { s.value = ''; closeSearch(); s.blur(); }
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('.search')) closeSearch();
    const pb = e.target.closest('[data-play]'); if (pb) { e.preventDefault(); play(pb.dataset.play, queueFrom(pb)); }
    const mb = e.target.closest('[data-mix-act]'); if (mb) { e.preventDefault(); mixAction(mb); }
    const bk = e.target.closest('[data-back]'); if (bk) { e.preventDefault(); history.back(); }
    if (e.target.closest('#searchResults a')) { s.value = ''; closeSearch(); }
  });
  document.addEventListener('keydown', e => { if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); s.focus(); } });
  $('#playerClose').onclick = closePlayer;
  FULL.on = store.get('lh-fullplay', false);
  $('#playerFull').onclick = () => FULL.toggle().catch(e => toast(esc(e.message), 8000));
  $('#themeBtn').onclick = () => {
    const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('lh-theme', document.documentElement.dataset.theme); } catch (e) { /* storage unavailable */ }
  };
  // phones: search hides behind an icon, and the masthead tucks away while you scroll down
  const bar = $('.topbar'), st = $('#searchToggle');
  const setSearching = on => { bar.classList.toggle('searching', on); st.setAttribute('aria-expanded', String(on)); if (on) { bar.classList.remove('tuck'); s.focus(); } };
  st.onclick = () => setSearching(!bar.classList.contains('searching'));
  s.addEventListener('keydown', e => { if (e.key === 'Escape') setSearching(false); });
  s.addEventListener('blur', () => setTimeout(() => { if (!s.value && !bar.contains(document.activeElement)) setSearching(false); }, 150));
  let lastY = scrollY;
  addEventListener('scroll', () => {
    const y = scrollY, dy = y - lastY; if (Math.abs(dy) < 8) return;
    bar.classList.toggle('tuck', dy > 0 && y > bar.offsetHeight && !bar.classList.contains('searching') && $('#searchResults').hidden);
    lastY = y;
  }, { passive: true });
  addEventListener('hashchange', () => bar.classList.remove('tuck'));
  addEventListener('hashchange', route);
  spotify.finishLogin();
  let lastW = innerWidth; addEventListener('resize', debounce(() => { if (Math.abs(innerWidth - lastW) > 40) { lastW = innerWidth; route(); } }, 250));
  route();
}
init();
