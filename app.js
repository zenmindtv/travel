// travel · 我的足迹
// 去过的地方插一面旗，想去的地方记进愿望清单；每个地方都能写备忘和「为什么」。
// 数据：线上存在 Cloudflare D1（functions/api），所有人可看，输入口令才能改；
//       没有后台时（本机打开 / 预览）自动用「本机模式」，存在这台设备的浏览器里。
'use strict';
const VER = 'V2.0';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NOW = new Date();
const THIS_MONTH = NOW.getMonth() + 1;
const isMobile = () => matchMedia('(max-width:760px)').matches;
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { } },
};
let toastT;
function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

/* ---------------- 地点库 ---------------- */
function parseMonths(s) {
  s = String(s || '').trim();
  if (!s) return [];
  if (s === '全年') return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const out = new Set();
  for (const part of s.split(',')) {
    const [a, b] = part.split('-').map(Number);
    if (!a) continue;
    if (!b) { out.add(a); continue; }
    let m = a; for (let i = 0; i < 12; i++) { out.add(m); if (m === b) break; m = m % 12 + 1; }
  }
  return [...out].sort((x, y) => x - y);
}
const PRESET = new Map();
for (const line of (window.PLACES_RAW || '').split('\n')) {
  const p = line.trim().split('|');
  if (p.length < 9) continue;
  const [id, name, prov, lat, lng, type, tags, intro, season] = p;
  PRESET.set(id, { id, name, prov, lat: +lat, lng: +lng, type, tags: tags.split(',').filter(Boolean), intro, best: parseMonths(season) });
}
const PROVS = ['北京', '天津', '河北', '山西', '内蒙古', '辽宁', '吉林', '黑龙江', '上海', '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南', '湖北', '湖南', '广东', '广西', '海南', '重庆', '四川', '贵州', '云南', '西藏', '陕西', '甘肃', '青海', '宁夏', '新疆', '台湾', '香港', '澳门'];

/* ---------------- 数据 ---------------- */
// item: {id, pid?, name, prov, lat, lng, type, status:'been'|'want', visits:['2024-05'], rating, with, why, memo,
//        tags:[], months:[], pri, plan, days, trip, link, created, updated}
let items = new Map();
let mode = 'loading';            // remote | local | offline
let key = LS.get('travel-key', '');
let authed = false;
let pending = LS.get('travel-pending', {}); // id -> item | null（删）
const editable = () => mode === 'local' || (mode === 'remote' && authed);

function view(id) {
  const it = items.get(id), pr = PRESET.get(id) || (it && it.pid && PRESET.get(it.pid));
  if (!it && !pr) return null;
  const v = Object.assign({ id, status: '', visits: [], tags: [], months: [], rating: 0, pri: 0 }, pr ? { name: pr.name, prov: pr.prov, lat: pr.lat, lng: pr.lng, type: pr.type } : {}, it || {});
  v.preset = pr || null;
  v.intro = pr ? pr.intro : '';
  v.best = pr ? pr.best : [];
  v.ptags = pr ? pr.tags : [];
  return v;
}
function allIds() { const s = new Set(PRESET.keys()); for (const k of items.keys()) s.add(k); return [...s]; }
function marked(st) { return [...items.values()].filter(i => !st ? i.status : i.status === st).map(i => view(i.id)); }
function firstVisit(v) { return (v.visits || []).slice().sort()[0] || ''; }
function lastVisit(v) { return (v.visits || []).slice().sort().pop() || ''; }

function persistLocal() {
  const arr = [...items.values()];
  if (mode === 'local') LS.set('travel-local', arr); else LS.set('travel-cache', arr);
}
async function api(method, path, body) {
  const r = await fetch('/api/' + path, {
    method, cache: 'no-store',
    headers: Object.assign({ 'content-type': 'application/json' }, key ? { authorization: 'Bearer ' + key } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  const ct = r.headers.get('content-type') || '';
  if (!ct.includes('json')) throw Object.assign(new Error('no api'), { noApi: true });
  const d = await r.json();
  if (!r.ok) throw Object.assign(new Error(d.error || r.status), { status: r.status });
  return d;
}
async function flush() {
  if (mode !== 'remote' || !authed) return;
  for (const [id, it] of Object.entries(pending)) {
    try {
      if (it) await api('PUT', 'items/' + encodeURIComponent(id), { data: it });
      else await api('DELETE', 'items/' + encodeURIComponent(id));
      delete pending[id]; LS.set('travel-pending', pending);
    } catch (e) { if (e.status === 401) { authed = false; setMode(); } break; }
  }
  showSaved();
}
const flushSoon = debounce(flush, 700);
function saveItem(it, quiet) {
  it.updated = Date.now();
  if (!it.created) it.created = it.updated;
  items.set(it.id, it);
  persistLocal();
  if (mode === 'remote') { pending[it.id] = it; LS.set('travel-pending', pending); flushSoon(); }
  if (!quiet) refreshSoon();
  showSaved('保存中…');
}
function removeItem(id) {
  items.delete(id);
  persistLocal();
  if (mode === 'remote') { pending[id] = null; LS.set('travel-pending', pending); flushSoon(); }
  refresh();
}
function showSaved(txt) {
  const s = $('#saved'); if (!s) return;
  const waiting = Object.keys(pending).length && mode === 'remote';
  s.textContent = txt || (waiting ? '还没同步上…' : (mode === 'local' ? '已存在这台设备' : '已保存'));
}

async function boot() {
  const cached = LS.get('travel-cache', null);
  if (cached) { items = new Map(cached.map(i => [i.id, i])); }
  try {
    const d = await api('GET', 'items');
    mode = 'remote';
    items = new Map((d.items || []).map(r => [r.id, Object.assign({}, r.data, { id: r.id })]));
    // 还没同步上的改动先盖上去
    for (const [id, it] of Object.entries(pending)) { if (it) items.set(id, it); else items.delete(id); }
    persistLocal();
    if (key) {
      try { await api('POST', 'auth'); authed = true; } catch (e) { if (e.status === 401) { authed = false; key = ''; LS.del('travel-key'); } }
    }
    flush();
  } catch (e) {
    if (e.noApi || !/zenmind\.club$/.test(location.hostname)) {
      mode = 'local';
      items = new Map((LS.get('travel-local', []) || []).map(i => [i.id, i]));
    } else {
      mode = 'offline';
    }
  }
  setMode();
  refresh(); overview();
  const sel = decodeURIComponent(location.hash.slice(1));
  if (sel && view(sel)) select(sel, { fly: true });
}
function setMode() {
  const m = $('#mode'), pen = $('#pen');
  pen.classList.toggle('authed', authed);
  pen.hidden = mode === 'local';
  m.textContent = mode === 'local' ? '本机模式，数据存在这台设备上' : mode === 'offline' ? '连不上网，先看存着的' : authed ? '' : '只读';
    if (current) renderDetail();
}

/* ---------------- 省份 ---------------- */
let GEO = null;
function inRing(x, y, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function provOf(lat, lng) {
  if (!GEO) return '';
  for (const f of GEO.features) {
    const g = f.geometry, polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    for (const p of polys) if (inRing(lng, lat, p[0]) && !p.slice(1).some(h => inRing(lng, lat, h))) return f.properties.name;
  }
  return '';
}
function provStats() {
  const s = {}; for (const p of PROVS) s[p] = { been: 0, want: 0 };
  for (const v of marked()) { const p = v.prov; if (s[p]) s[p][v.status]++; }
  return s;
}

let current = null, clearArm = 0;
/* ---------------- 地球仪 ---------------- */
const cv = $('#globe'), ctx = cv.getContext('2d');
let rot = [118, 8], zoom = 1, col = {}, hits = [], size = 0, raf = 0, moving = false, hiTrip = '';
const KMAX = 40;
function readCol() {
  const m = (a, b, t) => `color-mix(in srgb,${css(a)} ${t}%,${css(b)})`;
  col = { ink: css('--sy-ink'), mut: css('--sy-mut'), zhu: css('--sy-zhu'), qing: css('--sy-qing'), sheet: css('--sy-sheet'), dot: css('--sy-dot'), ring: css('--sy-dot'),
    sea: m('--sy-sheet', '--sy-bg', 60), land: m('--sy-line', '--sy-silk', 42), coast: css('--sy-dot'), grat: m('--sy-line', '--sy-sheet', 62), lit: m('--sy-zhu', '--sy-line', 34), halo: m('--sy-sheet', '--sy-line', 72) };
}
let PROV = null; // 省界，环的方向理顺了，球面上才不会反着填
function setProv(g) {
  PROV = g.features.map(f => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const ok = polys.map(p => { const one = { type: 'Polygon', coordinates: [p[0]] }; return Geo.geoArea(one) > 2 * Math.PI ? [p[0].slice().reverse()] : [p[0]]; });
    return { name: f.properties.name, geo: { type: 'MultiPolygon', coordinates: ok } };
  });
}
const recs = () => zoom >= 2.2 && show.dots ? [...PRESET.values()].filter(p => !items.get(p.id)?.status) : [];
function tripsOf() {
  const t = new Map();
  for (const v of marked()) if (v.trip) { if (!t.has(v.trip)) t.set(v.trip, []); t.get(v.trip).push(v); }
  for (const arr of t.values()) arr.sort((a, b) => (firstVisit(a) || a.plan || '9').localeCompare(firstVisit(b) || b.plan || '9') || (a.created || 0) - (b.created || 0));
  return t;
}
const routesOf = ok => [...tripsOf()].map(([n, a]) => [n, a.filter(ok)]).filter(([, a]) => a.length > 1).map(([n, a]) => ({ pts: a.map(v => [v.lng, v.lat]), plan: a.every(v => v.status === 'want'), hi: n === hiTrip }));
function paint() {
  raf = 0; if (!size) return;
  const d = Math.min(3, devicePixelRatio || 1);
  if (cv.width !== Math.round(size * d)) { cv.width = cv.height = Math.round(size * d); }
  ctx.setTransform(d, 0, 0, d, 0, 0); ctx.clearRect(0, 0, size, size);
  const mk = marked().filter(v => v.lat != null && show[v.status]);
  hits = drawGlobe(ctx, { cx: size / 2, cy: size / 2, R: size / 2 - 7, k: zoom, rot, col, marks: mk, dots: recs(), routes: routesOf(v => show[v.status]), sel: current, prov: PROV, lit: litSet(), font: '14px ' + css('--sy-song'), fast: moving, size: size < 380 ? .85 : 1 });
}
const draw = () => { raf = raf || requestAnimationFrame(paint); };
const litSet = () => { const s = provStats(); return new Set(PROVS.filter(p => s[p].been)); };
function fit() { const w = $('#stage').clientWidth, h = isMobile() ? innerHeight * .52 : $('#stage').clientHeight; size = Math.max(220, Math.floor(Math.min(w, h, 620))); cv.style.width = cv.style.height = size + 'px'; draw(); }
new ResizeObserver(fit).observe($('#stage'));
new MutationObserver(() => setTimeout(() => { readCol(); draw(); }, 30)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-skin'] });
document.fonts && document.fonts.ready.then(() => draw());

const clampLat = v => Math.max(-85, Math.min(85, v));
const wrap = v => ((v + 180) % 360 + 360) % 360 - 180;
let fly = 0;
function flyTo(to, k = zoom) {
  cancelAnimationFrame(fly); const from = rot.slice(), k0 = zoom, ip = Geo.geoInterpolate(from, to), dist = Geo.geoDistance(from, to);
  const done = () => { rot = [wrap(to[0]), clampLat(to[1])]; zoom = k; moving = false; draw(); };
  if (matchMedia('(prefers-reduced-motion:reduce)').matches || document.hidden) return done();
  const ms = 420 + Math.min(700, dist * 420), t0 = performance.now(); moving = true;
  const dip = dist > .5 && Math.max(k, k0) > 2 ? Math.min(1.2, Math.min(k, k0)) : 0; // 远路先退远一点再过去
  const step = now => {
    const t = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - t, 3); if (t >= 1) return done();
    const p = ip(e); rot = [p[0], clampLat(p[1])]; let z = Math.exp(Math.log(k0) + (Math.log(k) - Math.log(k0)) * e);
    if (dip) { const b = 4 * e * (1 - e); z = Math.exp(Math.log(z) * (1 - b) + Math.log(dip) * b); } zoom = z; paint(); fly = requestAnimationFrame(step);
  };
  fly = requestAnimationFrame(step);
}
function overview() { hiTrip = ''; const m = marked(); const c = m.length ? centerOf(m) : [118, 12]; flyTo([c[0], Math.max(-18, Math.min(18, c[1] * .5))], 1); }
let still = 0;
function live() { cancelAnimationFrame(fly); moving = true; draw(); clearTimeout(still); still = setTimeout(() => { moving = false; draw(); }, 160); }
function zoomBy(f) { zoom = Math.max(1, Math.min(KMAX, zoom * f)); live(); }
const inside = (x, y) => Math.hypot(x - size / 2, y - size / 2) < size / 2 - 6;
const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
const geoAt = (x, y) => Geo.geoOrthographic().scale((size / 2 - 8) * zoom).translate([size / 2, size / 2]).rotate([-rot[0], -rot[1]]).invert([x, y]);
function hitAt(x, y) { let b = null, bd = 1e9; for (const h of hits) { const d = Math.hypot(h.x - x, h.y - y) + (h.low ? 6 : 0); if (Math.hypot(h.x - x, h.y - y) < h.r && d < bd) { b = h; bd = d; } } return b; }
const ptr = new Map(); let moved = 0, pinch = 0;
cv.addEventListener('pointerdown', e => { const [x, y] = pos(e); if (!inside(x, y)) return; cv.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [x, y]); if (ptr.size === 1) moved = 0; else moved = 99; pinch = 0; });
cv.addEventListener('pointermove', e => {
  const [x, y] = pos(e), p = ptr.get(e.pointerId);
  if (!p) { const h = inside(x, y) && hitAt(x, y); cv.style.cursor = picking ? 'crosshair' : h ? 'pointer' : inside(x, y) ? 'grab' : 'default'; const v = h && view(h.id); cv.title = v ? v.name + '，' + (v.prov || '') : ''; return; }
  if (ptr.size === 2) {
    p[0] = x; p[1] = y; const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoomBy(d / pinch); pinch = d; return;
  }
  const dx = x - p[0], dy = y - p[1]; moved += Math.hypot(dx, dy); if (moved < 4) return; cv.style.cursor = 'grabbing';
  const f = 57.3 / ((size / 2) * zoom); rot = [wrap(rot[0] - dx * f / Math.max(.35, Math.cos(rot[1] * RAD))), clampLat(rot[1] + dy * f)]; p[0] = x; p[1] = y; live();
});
const up = e => {
  if (!ptr.has(e.pointerId)) return; ptr.delete(e.pointerId); pinch = 0; if (e.type === 'pointercancel' || moved >= 4 || ptr.size) return;
  const [x, y] = pos(e);
  if (picking) { const g = geoAt(x, y); if (g && isFinite(g[0])) { setPicking(false); namePlace(g[1], g[0]); } return; }
  const h = hitAt(x, y); if (h) select(h.id); else if (current) select(null);
};
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { const [x, y] = pos(e); if (!inside(x, y)) return; e.preventDefault(); zoomBy(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * .0045)); }, { passive: false });
cv.addEventListener('dblclick', e => { const [x, y] = pos(e); if (!inside(x, y)) return; const g = geoAt(x, y); if (g && isFinite(g[0])) flyTo(g, Math.min(KMAX, zoom * 2.2)); });
cv.addEventListener('keydown', e => {
  const s = 12 / zoom, m = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key];
  if (m) { e.preventDefault(); rot = [wrap(rot[0] + m[0]), clampLat(rot[1] + m[1])]; live(); } else if (e.key === '+' || e.key === '=') zoomBy(1.4); else if (e.key === '-') zoomBy(1 / 1.4);
});
$('#zin').onclick = () => flyTo(rot, Math.min(KMAX, zoom * 1.8)); $('#zout').onclick = () => flyTo(rot, Math.max(1, zoom / 1.8)); $('#zall').onclick = overview;
let show = Object.assign({ been: true, want: true, dots: true }, LS.get('travel-show', {}));

loadLand(110).then(draw).catch(() => {});
setTimeout(() => loadLand(50).then(draw).catch(() => {}), 600);
fetch('china.geo.json').then(r => r.json()).then(g => { GEO = g; setProv(g); draw(); }).catch(() => {});

/* ---------------- 总数 ---------------- */
const regionOf = v => PROVS.includes(v.prov) ? '中国' : v.prov || '';
const regions = list => [...new Set(list.map(regionOf).filter(Boolean))];
const NUM = '〇一二三四五六七八九十';
const liang = n => n === 2 ? '两' : han(n);
const han = n => n <= 10 ? NUM[n] : n < 20 ? '十' + NUM[n - 10] : n < 100 ? NUM[Math.floor(n / 10)] + '十' + (n % 10 ? NUM[n % 10] : '') : String(n);
function renderInfo() {
  const b = marked('been'), w = marked('want'), r = regions(b).length;
  $('#sum').textContent = !b.length && !w.length ? '还没有旗，也没有愿望' : [b.length ? `去过${liang(b.length)}处${r ? `，走过${liang(r)}${r > 1 ? '个国家和地区' : '个国家'}` : ''}` : '还没插旗', w.length ? `心里还记着${liang(w.length)}处` : ''].filter(Boolean).join('；');
}

/* ---------------- 右边：旗、愿望，和旅程 / 时间线 / 统计 ---------------- */
let tab = ['trips', 'time', 'stats'].includes(LS.get('travel-tab', '')) ? LS.get('travel-tab') : 'all';
let filt = { sortB: 'recent', sortW: 'pri', season: false, prov: '' };
const SORT_B = [['recent', '最近去的'], ['rating', '最喜欢的'], ['prov', '按地方']], SORT_W = [['pri', '最想去的'], ['plan', '按计划'], ['added', '刚记下的'], ['prov', '按地方']];
function setTab(t) { tab = t; LS.set('travel-tab', t); if (current) select(null); renderSide(); }
$$('#tabs [data-t]').forEach(b => b.onclick = () => setTab(b.dataset.t));
const ICON_SMALL = { been: '<svg viewBox="0 0 24 28"><use href="#i-flag"/></svg>', want: '<svg viewBox="0 0 24 28"><use href="#i-tag"/></svg>' };
const stars = n => n ? '<span class="stars" aria-label="' + n + ' 颗星">' + '★'.repeat(n) + '</span>' : '';
const hearts = n => n ? '<span class="stars">' + ['有点想', '很想', '一定要去'][n - 1] + '</span>' : '';
function fmtM(s) { if (!s) return ''; const [y, m, d] = s.split('-'); return y + (m ? '.' + +m : '') + (d ? '.' + +d : ''); }
// 目录式的一行：名目在左，点线引到右边
function dirRow(v) {
  const right = v.status === 'been' ? fmtM(lastVisit(v)) || (v.rating ? '★'.repeat(v.rating) : v.prov) : v.plan ? fmtM(v.plan) : v.pri ? ['有点想', '很想', '一定要去'][v.pri - 1] : v.prov;
  const sub = [v.prov !== right && v.prov !== v.name ? v.prov : '', v.why || v.memo || v.intro].filter(Boolean).join('，');
  return `<button type="button" class="dr${v.id === current ? ' sel' : ''}" data-id="${esc(v.id)}"><span class="ln"><b>${esc(v.name)}</b><i></i><em>${esc(right || '')}</em></span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
}
function itemRow(v, extra) {
  const meta = [];
  if (v.status === 'been' && v.rating) meta.push(stars(v.rating));
  if (v.status === 'want' && v.pri) meta.push(hearts(v.pri));
  if (v.trip) meta.push(esc(v.trip));
  const txt = v.why || v.memo || v.intro || '';
  return `<div class="it${v.id === current ? ' sel' : ''}" data-id="${esc(v.id)}" tabindex="0" role="button"><span class="ic">${ICON_SMALL[v.status] || ''}</span><div class="tx"><h5>${esc(v.name)} <small>${esc(v.prov || '')}</small></h5>${txt ? `<p>${esc(txt)}</p>` : ''}${meta.length ? `<div class="meta">${meta.join('<span>·</span>')}</div>` : ''}${extra || ''}</div></div>`;
}
const placeOrder = (a, b) => { const i = v => { const n = PROVS.indexOf(v.prov); return n < 0 ? 99 : n; }; return i(a) - i(b) || (a.prov || '').localeCompare(b.prov || '', 'zh') || a.name.localeCompare(b.name, 'zh'); };
const SORTERS = {
  recent: (a, b) => lastVisit(b).localeCompare(lastVisit(a)) || (b.updated || 0) - (a.updated || 0),
  rating: (a, b) => (b.rating || 0) - (a.rating || 0) || lastVisit(b).localeCompare(lastVisit(a)),
  pri: (a, b) => (b.pri || 0) - (a.pri || 0) || (a.plan || '9').localeCompare(b.plan || '9') || (b.updated || 0) - (a.updated || 0),
  plan: (a, b) => (a.plan || '9').localeCompare(b.plan || '9'), added: (a, b) => (b.created || 0) - (a.created || 0), prov: placeOrder,
};
const seasonOk = v => (v.months.length ? v.months : v.best).includes(THIS_MONTH);
function colHtml(st) {
  const all = marked(st), key = st === 'been' ? filt.sortB : filt.sortW, opts = st === 'been' ? SORT_B : SORT_W;
  let arr = all.slice(); if (st === 'want' && filt.season) arr = arr.filter(seasonOk); arr.sort(SORTERS[key]);
  let rows = '', last = null;
  for (const v of arr) { if (key === 'prov' && v.prov !== last) { last = v.prov; rows += `<div class="grp"><b>${esc(v.prov || '别处')}</b></div>`; } rows += dirRow(v); }
  const none = all.length ? '这个月没有正合适的' : st === 'been' ? '尚无一旗' : '尚无一愿';
  return `<div class="ch"><h2>${ICON_SMALL[st]}${st === 'been' ? '去过' : '愿望清单'}<small>${all.length ? liang(all.length) + '处' : ''}</small></h2>${all.length > 1 ? `<div class="ct">${opts.map(([k, n]) => `<button type="button" data-sort="${st}:${k}"${k === key ? ' aria-pressed="true"' : ''}>${n}</button>`).join('')}${st === 'want' ? `<button type="button" id="fSeason" aria-pressed="${filt.season}">${han(THIS_MONTH)}月正好</button>` : ''}</div>` : ''}</div>
  <div class="cl">${rows || `<p class="none">${none}<small>${all.length ? '' : st === 'been' ? '写下地名，点「插旗」' : '写下地名，点「想去」'}</small></p>`}</div>`;
}
function renderSide() {
  $$('#tabs [data-t]').forEach(b => { b.classList.toggle('on', b.dataset.t === tab); b.setAttribute('aria-selected', b.dataset.t === tab); });
  const two = $('#two'), list = $('#list'); two.hidden = tab !== 'all'; list.hidden = tab === 'all';
  if (tab === 'all') {
    const keep = $$('#two .cl').map(e => e.scrollTop);
    $('#cBeen').innerHTML = colHtml('been'); $('#cWant').innerHTML = colHtml('want');
    $$('#two .cl').forEach((e, i) => e.scrollTop = keep[i] || 0);
    $$('#two [data-sort]').forEach(b => b.onclick = () => { const [s, k] = b.dataset.sort.split(':'); if (s === 'been') filt.sortB = k; else filt.sortW = k; renderSide(); });
    if ($('#fSeason')) $('#fSeason').onclick = () => { filt.season = !filt.season; renderSide(); };
    $$('#two .dr').forEach(b => b.onclick = () => select(b.dataset.id, { fly: true }));
    return;
  }
  if (tab === 'trips') {
    const t = [...tripsOf()];
    if (!t.length) list.innerHTML = '<div class="empty"><b>尚无旅程</b>在几个地方的详情里，填上同一个「旅程」名字，比如「2027 江南」，它们就会按时间连成一条线。</div>';
    else {
      t.sort((a, b) => (firstVisit(b[1][0]) || b[1][0].plan || '').localeCompare(firstVisit(a[1][0]) || a[1][0].plan || ''));
      list.innerHTML = t.map(([name, arr]) => {
        const ds = arr.map(v => firstVisit(v) || v.plan).filter(Boolean).sort(), plan = arr.every(v => v.status === 'want');
        return `<div class="it trip${name === hiTrip ? ' sel' : ''}" data-trip="${esc(name)}" tabindex="0" role="button"><span class="ic">${plan ? ICON_SMALL.want : ICON_SMALL.been}</span><div class="tx"><h5>${esc(name)} <small>${arr.length} 个地方${plan ? '，计划中' : ''}</small></h5><p>${arr.map(v => esc(v.name)).join('，')}</p>${ds.length ? `<div class="meta">${fmtM(ds[0])}${ds.length > 1 && ds[ds.length - 1] !== ds[0] ? ' – ' + fmtM(ds[ds.length - 1]) : ''}</div>` : ''}</div></div>`;
      }).join('');
    }
  } else if (tab === 'time') {
    const ev = [];
    for (const v of marked('been')) { if (v.visits.length) v.visits.forEach(d => ev.push([d, v])); else ev.push(['', v]); }
    for (const v of marked('want')) if (v.plan) ev.push([v.plan, v, 1]);
    if (!ev.length) list.innerHTML = '<div class="empty"><b>时间线还是空的</b>给去过的地方填上「什么时候去的」，这里就按年份排好。</div>';
    else {
      ev.sort((a, b) => (b[0] || '0').localeCompare(a[0] || '0')); let html = '', last = null;
      for (const [d, v, plan] of ev) {
        const y = d ? d.slice(0, 4) : '没记时间';
        if (y !== last) { html += `<div class="grp"><b>${y}</b> ${ev.filter(e => (e[0] ? e[0].slice(0, 4) : '没记时间') === y).length} 处</div>`; last = y; }
        html += itemRow(v, d ? `<div class="meta">${plan ? '计划 ' : ''}${fmtM(d)}</div>` : '');
      }
      list.innerHTML = html;
    }
  } else list.innerHTML = statsHtml();
  $$('#list .it[data-id]').forEach(el => { el.onclick = () => select(el.dataset.id, { fly: true }); el.onkeydown = e => { if (e.key === 'Enter') el.click(); }; });
  $$('#list .it[data-trip]').forEach(el => { el.onkeydown = e => { if (e.key === 'Enter') el.click(); }; el.onclick = () => {
    const name = el.dataset.trip; hiTrip = hiTrip === name ? '' : name; const arr = tripsOf().get(name) || [];
    if (hiTrip && arr.length) { const c = centerOf(arr), far = Math.max(.01, ...arr.map(v => Geo.geoDistance(c, [v.lng, v.lat]))); flyTo(c, Math.max(1, Math.min(14, .75 / Math.sin(Math.min(1.5, far))))); } else draw();
    renderSide();
  }; });
}
function statsHtml() {
  const b = marked('been'), w = marked('want'), st = provStats(), lit = PROVS.filter(p => st[p].been), rs = regions(b);
  const visits = b.reduce((n, v) => n + (v.visits.length || 1), 0);
  const years = {}; b.forEach(v => v.visits.forEach(d => { const y = d.slice(0, 4); years[y] = (years[y] || 0) + 1; }));
  const ys = Object.keys(years).sort().slice(-8), maxY = Math.max(1, ...ys.map(y => years[y]));
  const ext = b.length > 1 ? { 北: b.reduce((a, v) => v.lat > a.lat ? v : a), 南: b.reduce((a, v) => v.lat < a.lat ? v : a) } : null;
  const tagN = {}; b.forEach(v => [...new Set([...(v.tags || []), ...v.ptags])].forEach(t => tagN[t] = (tagN[t] || 0) + 1));
  const topTags = Object.entries(tagN).sort((x, y) => y[1] - x[1]).slice(0, 10), best = b.filter(v => v.rating === 5).map(v => v.name), season = w.filter(seasonOk);
  const count = rs.map(r => [r, b.filter(v => regionOf(v) === r).length]).sort((x, y) => y[1] - x[1]);
  return `<div class="stats"><div class="cards"><div class="card"><b>${b.length}</b><span>去过的地方</span></div><div class="card"><b>${rs.length}</b><span>国家和地区</span></div><div class="card"><b>${visits}</b><span>一共去了几趟</span></div><div class="card"><b>${w.length}</b><span>愿望</span></div></div>
  ${count.length ? `<h6>走过的地方</h6><div class="provs">${count.map(([r, n]) => `<span class="w">${esc(r)} ${n}</span>`).join('')}</div>` : ''}
  ${ys.length ? `<h6>每年去了几处</h6><div class="bars">${ys.map(y => `<div style="height:${years[y] / maxY * 100}%"><span>${years[y]}</span></div>`).join('')}</div><div class="bars-x">${ys.map(y => `<span>${y}</span>`).join('')}</div>` : ''}
  ${lit.length ? `<h6>国内走过 ${lit.length} 个省，共 34 个</h6><div class="provs">${PROVS.map(p => `<span class="${st[p].been ? 'b' : st[p].want ? 'w' : ''}">${p}</span>`).join('')}</div>` : ''}
  ${ext ? `<h6>足迹的尽头</h6><div class="ends">${Object.entries(ext).map(([k, v]) => `<div><small>最${k}</small><br>${esc(v.name)}</div>`).join('')}</div>` : ''}
  ${topTags.length ? `<h6>我最常去</h6><div class="tagcloud">${topTags.map(([t, n]) => `<span>${esc(t)} ${n}</span>`).join('')}</div>` : ''}
  ${best.length ? `<h6>五颗星</h6><p>${best.map(esc).join('、')}</p>` : ''}
  ${season.length ? `<h6>${han(THIS_MONTH)}月正适合去</h6><p>${season.map(v => esc(v.name)).join('、')}</p>` : ''}</div>`;
}

/* ---------------- 详情 ---------------- */
function select(id, o = {}) {
  current = id; clearArm = 0;
  history.replaceState(null, '', id ? '#' + encodeURIComponent(id) : location.pathname);
  draw();
  $$('#list .it[data-id],#two .dr').forEach(el => el.classList.toggle('sel', el.dataset.id === id));
  if (!id) { $('#detail').hidden = true; document.body.classList.remove('has-detail'); renderSide(); return; }
  renderDetail();
  const v = view(id);
  if (v && v.lat != null && o.fly) flyTo([v.lng, v.lat], Math.max(zoom, PROVS.includes(v.prov) ? 3 : 2.2));
  if (isMobile()) $('#detail').scrollTop = 0;
}
function lab(t, sub) { return `<div class="lab">${t}${sub ? ` <small>${sub}</small>` : ''}</div>`; }
function roText(s) { return s ? `<div class="ro">${esc(s)}</div>` : `<div class="ro none">—</div>`; }
function renderDetail() {
  const v = view(current), box = $('#detail');
  if (!v) { select(null); return; }
  const ed = editable(), st = v.status;
  box.hidden = false; document.body.classList.add('has-detail');
  const typeName = v.type === 's' ? '景点' : v.type === 'u' ? '自己加的地点' : '城市';
  const sub = [v.prov, typeName].filter(Boolean).concat(v.ptags.slice(0, 4)).map(esc).join(' · ');
  let h = `<div class="dhead"><button class="ib x" id="dClose" type="button" aria-label="关闭"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg></button>
  <h3>${st ? ICON_SMALL[st].replace('<svg', '<svg width="30" height="30" style="flex:none;overflow:visible"') : ''}${ed && !v.preset ? `<input id="dName" value="${esc(v.name)}" aria-label="地点名字">` : esc(v.name)}</h3>
  <div class="sub">${sub}</div>${v.intro ? `<p class="intro">${esc(v.intro)}</p>` : ''}${v.addr ? `<p class="intro addr">${esc(v.addr)}</p>` : ''}`;
  if (ed) h += `<div class="seg"><button class="been${st === 'been' ? ' on' : ''}" data-s="been" type="button">去过</button><button class="want${st === 'want' ? ' on' : ''}" data-s="want" type="button">想去</button>${st || !v.preset ? `<button class="clr" data-s="" type="button" title="${v.preset ? '取消标记（备忘会一起删掉）' : '删掉这个地点'}" aria-label="取消标记"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg></button>` : ''}</div>`;
  h += `</div><div class="dbody">`;
  const months = (sel, best) => `<div class="months">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(m => `<button type="button" data-m="${m}" class="${sel.includes(m) ? 'on' : ''}${best.includes(m) ? ' best' : ''}${m === THIS_MONTH ? ' now' : ''}"${ed ? '' : ' disabled'}>${m}月</button>`).join('')}</div>`;
  if (!st) {
    h += `<div class="f">${lab('适合去的月份', '红线是推荐')}${months([], v.best)}</div>`;
    h += ed ? `<p class="muted" style="color:var(--muted)">去过就插旗，想去就记进愿望清单，然后可以写备忘和为什么。</p>` : `<p style="color:var(--muted)">还没标记这个地方。</p>`;
  } else {
    const why = st === 'been' ? '为什么去，最难忘的' : '为什么想去';
    if (st === 'been') {
      h += `<div class="f">${lab('什么时候去的', v.visits.length > 1 ? `去过 ${v.visits.length} 次` : '可以记好几次')}<div class="pills" id="dVisits">${v.visits.slice().sort().map(d => `<span class="pill${ed ? '' : ' ro'}">${fmtM(d)}${ed ? `<button type="button" data-d="${d}" aria-label="删掉 ${d}">×</button>` : ''}</span>`).join('') || (ed ? '' : '<span class="ro none">—</span>')}</div>${ed ? `<div class="row" style="margin-top:8px"><input type="month" id="dVisitIn" value="${NOW.toISOString().slice(0, 7)}" aria-label="年月"><button class="btn sm ghost" id="dVisitAdd" type="button">记一次</button></div>` : ''}</div>`;
      h += `<div class="f">${lab('喜欢程度')}<div class="rate" id="dRate">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-n="${n}" aria-label="${n} 颗星"${ed ? '' : ' disabled'}><svg viewBox="0 0 24 24" fill="${n <= v.rating ? 'var(--sy-zhu)' : 'none'}"><use href="#i-star"/></svg></button>`).join('')}</div></div>`;
      h += `<div class="f">${lab('和谁一起')}${ed ? `<input type="text" data-k="with" value="${esc(v.with || '')}" placeholder="一个人 / 家人 / 朋友…">` : roText(v.with)}</div>`;
      h += `<div class="f">${lab(why)}${ed ? `<textarea data-k="why" placeholder="当时为什么去？留下了什么印象？">${esc(v.why || '')}</textarea>` : roText(v.why)}</div>`;
      h += `<div class="f">${lab('备忘', '吃了什么、住哪里、下次再去要注意…')}${ed ? `<textarea class="tall" data-k="memo" placeholder="随手记">${esc(v.memo || '')}</textarea>` : roText(v.memo)}</div>`;
    } else {
      h += `<div class="f">${lab('有多想去')}<div class="rate" id="dPri">${[1, 2, 3].map(n => `<button type="button" data-n="${n}" aria-label="${['有点想', '很想', '一定要去'][n - 1]}"${ed ? '' : ' disabled'} title="${['有点想', '很想', '一定要去'][n - 1]}"><svg viewBox="0 0 24 24" fill="${n <= v.pri ? 'var(--coral)' : 'none'}"><use href="#i-heart"/></svg></button>`).join('')}</div></div>`;
      h += `<div class="f">${lab(why)}${ed ? `<textarea data-k="why" placeholder="是因为一部电影、一本书、一道菜，还是一张照片？">${esc(v.why || '')}</textarea>` : roText(v.why)}</div>`;
      h += `<div class="f">${lab('想什么时候去', '深底是我想的，红线是推荐')}${months(v.months, v.best)}</div>`;
      h += `<div class="f">${lab('计划')}<div class="row">${ed ? `<input type="month" data-k="plan" value="${esc(v.plan || '')}" aria-label="计划出发年月" style="flex:1.3"><input type="number" data-k="days" value="${esc(v.days || '')}" min="0" max="365" placeholder="几天" aria-label="预计几天" style="flex:.7">` : `<div class="ro">${v.plan ? fmtM(v.plan) + ' 出发' : '还没定'}${v.days ? ' · 玩 ' + v.days + ' 天' : ''}</div>`}</div></div>`;
      h += `<div class="f">${lab('备忘、攻略', '想吃的、想看的、要提前订的…')}${ed ? `<textarea class="tall" data-k="memo" placeholder="随手记">${esc(v.memo || '')}</textarea>` : roText(v.memo)}</div>`;
    }
    const trips = [...new Set(marked().map(x => x.trip).filter(Boolean))];
    h += `<div class="f">${lab('旅程', '同一个名字的地方会连成路线')}${ed ? `<input type="text" data-k="trip" list="tripList" value="${esc(v.trip || '')}" placeholder="比如：2027 江南"><datalist id="tripList">${trips.map(t => `<option value="${esc(t)}">`).join('')}</datalist>` : roText(v.trip)}</div>`;
    h += `<div class="f">${lab('我的标签')}<div class="pills" id="dTags">${(v.tags || []).map(t => `<span class="pill${ed ? '' : ' ro'}">${esc(t)}${ed ? `<button type="button" data-t="${esc(t)}" aria-label="删掉标签">×</button>` : ''}</span>`).join('')}</div>${ed ? `<div class="row" style="margin-top:8px"><input type="text" id="dTagIn" placeholder="美食、看海、拍照…回车加上"></div>` : (v.tags || []).length ? '' : '<div class="ro none">—</div>'}</div>`;
    h += `<div class="f">${lab('链接', '攻略、相册、博客文章')}${ed ? `<input type="url" data-k="link" value="${esc(v.link || '')}" placeholder="https://">` : v.link ? `<a href="${esc(v.link)}" target="_blank" rel="noopener" style="color:var(--ink)">${esc(v.link)}</a>` : '<div class="ro none">—</div>'}</div>`;
  }
  h += `</div><div class="dfoot"><button class="chip sm" id="dFly" type="button"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="6"/><path d="M10 1v4M10 15v4M1 10h4M15 10h4"/></svg>在球上看</button><a class="chip sm" href="https://www.google.com/maps/search/?api=1&query=${v.lat},${v.lng}" target="_blank" rel="noopener">街道地图</a>${navigator.share || navigator.clipboard ? `<button class="chip sm" id="dLink" type="button" title="复制这个地方的链接"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 12l4-4M7 9l-2 2a3 3 0 0 0 4 4l2-2M13 11l2-2a3 3 0 0 0-4-4L9 7"/></svg>链接</button>` : ''}<span class="sp"></span><span class="saved" id="saved">${v.updated ? '改于 ' + new Date(v.updated).toLocaleDateString('zh-CN') : ''}</span></div>`;
  box.innerHTML = h;
  bindDetail(v);
}
function curItem() {
  const v = view(current);
  let it = items.get(current);
  if (!it) {
    it = { id: current, pid: v.preset ? v.preset.id : undefined, name: v.name, prov: v.prov, lat: v.lat, lng: v.lng, type: v.type, status: '', visits: [], tags: [], months: [] };
  }
  it = Object.assign({ visits: [], tags: [], months: [] }, it);
  return it;
}
function bindDetail(v) {
  $('#dClose').onclick = () => select(null);
  $('#dFly').onclick = () => select(current, { fly: true });
  if ($('#dLink')) $('#dLink').onclick = async () => {
    const url = location.origin + location.pathname + '#' + encodeURIComponent(current);
    try { if (navigator.share && isMobile()) await navigator.share({ title: v.name, url }); else { await navigator.clipboard.writeText(url); toast('链接复制好了'); } } catch (e) { }
  };
  if (!editable()) return;
  $$('.seg button').forEach(b => b.onclick = () => {
    const s = b.dataset.s;
    if (s === '') {
      if (Date.now() - clearArm > 2500) { clearArm = Date.now(); toast(v.preset ? '再按一次取消标记（备忘也会删掉）' : '再按一次删掉这个地点'); return; }
      removeItem(current); toast(v.preset ? '取消了「' + v.name + '」' : '删掉了'); if (!v.preset) select(null); else renderDetail(); return;
    }
    const it = curItem();
    const was = it.status;
    it.status = was === s && v.preset ? '' : s;
    if (!it.status) { removeItem(current); renderDetail(); return; }
    if (it.status === 'been' && !it.visits.length && it.plan) it.visits = [it.plan];
    saveItem(it); renderDetail();
    toast(DONE[it.status]);
  });
  const save = debounce(it => saveItem(it, true), 500);
  $$('#detail [data-k]').forEach(el => el.addEventListener('input', () => {
    const it = curItem(); const k = el.dataset.k;
    it[k] = el.type === 'number' ? (el.value ? +el.value : '') : el.value;
    items.set(it.id, it); save(it); showSaved('保存中…');
    if (k === 'trip' || k === 'plan') refreshSoon();
  }));
  $$('#detail textarea').forEach(t => { const fit = () => { t.style.height = 'auto'; t.style.height = Math.min(420, t.scrollHeight + 4) + 'px'; }; t.addEventListener('input', fit); requestAnimationFrame(fit); });
  if ($('#dName')) $('#dName').addEventListener('input', debounce(e => { const it = curItem(); it.name = e.target.value.trim() || '未命名'; saveItem(it); }, 500));
  if ($('#dVisitAdd')) $('#dVisitAdd').onclick = () => {
    const d = $('#dVisitIn').value; if (!d) return;
    const it = curItem(); if (!it.visits.includes(d)) it.visits.push(d); saveItem(it); renderDetail();
  };
  $$('#dVisits button').forEach(b => b.onclick = () => { const it = curItem(); it.visits = it.visits.filter(x => x !== b.dataset.d); saveItem(it); renderDetail(); });
  $$('#dRate button').forEach(b => b.onclick = () => { const it = curItem(); const n = +b.dataset.n; it.rating = it.rating === n ? 0 : n; saveItem(it); renderDetail(); });
  $$('#dPri button').forEach(b => b.onclick = () => { const it = curItem(); const n = +b.dataset.n; it.pri = it.pri === n ? 0 : n; saveItem(it); renderDetail(); });
  $$('#detail .months button').forEach(b => b.onclick = () => {
    if (!v.status) return;
    const it = curItem(); const m = +b.dataset.m;
    it.months = it.months.includes(m) ? it.months.filter(x => x !== m) : [...it.months, m].sort((a, c) => a - c);
    saveItem(it); b.classList.toggle('on');
  });
  const tagIn = $('#dTagIn');
  if (tagIn) tagIn.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    const it = curItem();
    tagIn.value.split(/[,，、\s]+/).map(s => s.trim()).filter(Boolean).forEach(t => { if (!it.tags.includes(t)) it.tags.push(t); });
    saveItem(it); renderDetail(); setTimeout(() => $('#dTagIn')?.focus(), 0);
  });
  $$('#dTags button').forEach(b => b.onclick = () => { const it = curItem(); it.tags = it.tags.filter(x => x !== b.dataset.t); saveItem(it); renderDetail(); });
}

/* ---------------- 刷新 ---------------- */
function refresh() { renderInfo(); renderSide(); draw(); }
const refreshSoon = debounce(refresh, 120);

/* ---------------- 写下地名或地址 ---------------- */
// 先查自带的地点库，马上出结果；库里没有的，按回车到 OpenStreetMap 找，世界各地的地址都行。
const ask = $('#ask'), sug = $('#sug');
let found = [];     // 眼下列出来的候选
const DONE = { been: '旗已插上', want: '记进愿望清单' };
function regionFrom(a, lat, lng) {
  const cc = (a.country_code || '').toLowerCase(), names = Object.values(a).map(String);
  if (cc === 'tw') return '台湾'; if (cc === 'hk') return '香港'; if (cc === 'mo') return '澳门';
  if (cc === 'cn' || cc === '') { const p = PROVS.find(p => names.some(n => n.startsWith(p))) || provOf(lat, lng); if (p) return p; }
  return String(a.country || '').split(/[;/]/)[0].trim();
}
function shortName(x) { return x.name || (x.address && [x.address.house_number, x.address.road].filter(Boolean).join(' ')) || String(x.display_name || '').split(',')[0]; }
const tidy = s => String(s || '').replace(/;[^,]*/g, '');
const NOMI = 'https://nominatim.openstreetmap.org/';
async function lookup(q) {
  // 直接贴坐标，或者贴 Google 地图的长链接，也认得
  const m = q.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || q.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,，\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) return [await reverse(+m[1], +m[2])];
  const tries = [q, q.replace(/^\s*(?:unit|apt|shop|level|suite)?\s*[\w-]+\s*\/\s*/i, ''), q.replace(/[（(].*?[)）]/g, ' ').replace(/\d+\s*(?:号|室|楼|层|栋|幢|单元).*$/, '')];
  for (const s of [...new Set(tries.map(t => t.trim()).filter(Boolean))]) {
    let r = null; try { r = await fetch(NOMI + 'search?format=jsonv2&addressdetails=1&limit=6&accept-language=zh-CN,zh,en&q=' + encodeURIComponent(s)); } catch (e) { }
    if (!r || !r.ok) return photon(q);
    const d = await r.json();
    if (d.length) return d.map(x => ({ name: x.category === 'highway' && /\d/.test(q) ? q.split(/[,，]/)[0].trim().slice(0, 40) : shortName(x), prov: regionFrom(x.address || {}, +x.lat, +x.lon), lat: +x.lat, lng: +x.lon, addr: tidy(x.display_name) }));
    await new Promise(f => setTimeout(f, 1050)); // 对方规定一秒最多一次
  }
  return [];
}
// 备用：第一家连不上时换 Photon（同样是 OpenStreetMap 的数据，国家名是英文，这里翻成中文）
async function photon(q) {
  const r = await fetch('https://photon.komoot.io/api/?limit=6&q=' + encodeURIComponent(q)); if (!r.ok) throw new Error('busy');
  let zh = null; try { zh = new Intl.DisplayNames(['zh-CN'], { type: 'region' }); } catch (e) { }
  return ((await r.json()).features || []).map(f => {
    const a = f.properties || {}, [lng, lat] = f.geometry.coordinates, cc = (a.countrycode || '').toLowerCase(), street = [a.housenumber, a.street].filter(Boolean).join(' ');
    let country = a.country || ''; try { if (zh && cc) country = zh.of(cc.toUpperCase()); } catch (e) { }
    return { name: a.name || street, prov: regionFrom({ state: a.state, city: a.city, country, country_code: cc }, lat, lng), lat, lng, addr: [a.name, street, a.district, a.city, a.state, country].filter((x, i, l) => x && l.indexOf(x) === i).join(', ') };
  });
}
async function reverse(lat, lng) {
  try {
    const x = await (await fetch(NOMI + `reverse?format=jsonv2&zoom=12&accept-language=zh-CN,zh,en&lat=${lat}&lon=${lng}`)).json();
    if (x && !x.error) return { name: shortName(x), prov: regionFrom(x.address || {}, lat, lng), lat, lng, addr: tidy(x.display_name) };
  } catch (e) { }
  return { name: '', prov: provOf(lat, lng), lat, lng, addr: '' };
}
// 没输过口令就先问口令，输对了接着做
let after = null;
function allow(fn) { if (editable()) return fn(); if (mode !== 'remote') return toast('连不上网，现在不能改'); after = fn; askKey(); }
function put(p, st) {
  // 同一个地方（库里的，或离得很近又同名的）不重复插
  let id = p.id || [...items.values()].find(i => i.name === p.name && Math.abs(i.lat - p.lat) < .02 && Math.abs(i.lng - p.lng) < .02)?.id;
  const old = id && items.get(id), pre = id && PRESET.get(id);
  if (old && old.status === st) return id;
  let it = old ? Object.assign({}, old) : null;
  if (!it) { id = id || 'u' + Date.now().toString(36) + Math.floor(Math.random() * 36).toString(36); it = { id, pid: pre ? id : undefined, name: p.name, prov: p.prov, lat: +(+p.lat).toFixed(4), lng: +(+p.lng).toFixed(4), type: pre ? pre.type : 'u', visits: [], tags: [], months: [] }; if (p.addr) it.addr = p.addr; }
  it.status = st; if (st === 'been' && !(it.visits || []).length && it.plan) it.visits = [it.plan];
  saveItem(it, true); return id;
}
function choose(p, st) {
  allow(() => {
    const was = p.id && items.get(p.id)?.status; if (was === st) { toast(`「${p.name}」${st === 'been' ? '已经插过旗了' : '已经在愿望清单里'}`); clearAsk(); return select(p.id, { fly: true }); }
    const id = put(p, st); clearAsk(); if (tab !== 'all') { tab = 'all'; } select(null); refresh(); flyTo([p.lng, p.lat], Math.max(zoom, 1.6)); current = null;
    const el = $(`#two [data-id="${CSS.escape(id)}"]`); if (el) { el.classList.add('new'); el.scrollIntoView({ block: 'nearest' }); }
    toast(`「${p.name}」${DONE[st]}`);
  });
}
function clearAsk() { ask.value = ''; grow(); sug.hidden = true; found = []; }
function grow() { ask.style.height = 'auto'; ask.style.height = Math.min(140, ask.scrollHeight) + 'px'; $('#askGo').textContent = lines().length > 1 ? '一起找' : '找'; }
const lines = () => ask.value.split('\n').map(s => s.trim()).filter(Boolean);
function showFound(note) {
  sug.hidden = false;
  sug.innerHTML = found.map((p, i) => { const st = p.id && items.get(p.id)?.status; return `<div class="sg" data-i="${i}"><button type="button" class="see" title="在球上看看"><b>${esc(p.name || '没有名字的地方')}</b><small>${esc(p.addr || [p.prov, p.intro].filter(Boolean).join('，'))}</small></button><span class="two"><button type="button" class="fl" data-s="been"${st === 'been' ? ' aria-pressed="true"' : ''}>${st === 'been' ? '已插旗' : '插旗'}</button><button type="button" class="wi" data-s="want"${st === 'want' ? ' aria-pressed="true"' : ''}>${st === 'want' ? '已记下' : '想去'}</button></span></div>`; }).join('') + (note ? `<p class="sn">${note}</p>` : '');
  $$('#sug .sg').forEach(el => { const p = found[+el.dataset.i]; $('.see', el).onclick = () => flyTo([p.lng, p.lat], Math.max(zoom, 3)); $$('[data-s]', el).forEach(b => b.onclick = () => p.name ? choose(p, b.dataset.s) : namePlace(p.lat, p.lng)); });
}
function localFind(s) {
  s = s.toLowerCase(); const score = v => { const n = v.name.toLowerCase(); return n === s ? 5 : n.startsWith(s) ? 4 : n.includes(s) ? 3 : (v.prov || '').startsWith(s) ? 2 : (v.tags || []).concat(v.ptags || []).some(t => t.includes(s)) ? 1 : 0; };
  return allIds().map(view).filter(Boolean).map(v => [score(v), v]).filter(x => x[0]).sort((a, b) => b[0] - a[0] || !!b[1].status - !!a[1].status).slice(0, 5).map(x => x[1]);
}
ask.addEventListener('input', () => {
  grow(); const l = lines(); if (!l.length) { sug.hidden = true; found = []; return; }
  if (l.length > 1) { sug.hidden = false; sug.innerHTML = `<p class="sn">一共 ${l.length} 行，每行一个地方。点「一起找」。</p>`; return; }
  found = localFind(l[0]); showFound('按回车，到网上找这个地址');
});
ask.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } if (e.key === 'Escape') { e.stopPropagation(); clearAsk(); ask.blur(); } });
$('#askGo').onclick = () => go();
let turn = 0;
async function go() {
  const l = lines(); if (!l.length) return ask.focus(); if (l.length > 1) return many(l);
  const my = ++turn, q = l[0]; sug.hidden = false; sug.innerHTML = '<p class="sn"><span class="sy-yuan"></span>寻访中……</p>';
  try {
    const net = await lookup(q); if (my !== turn) return;
    const lib = localFind(q).filter(v => v.name.toLowerCase() === q.toLowerCase());
    found = lib.concat(net.filter(n => !lib.some(v => Math.abs(v.lat - n.lat) < .3 && Math.abs(v.lng - n.lng) < .3 && v.name === n.name))).slice(0, 6);
    showFound(found.length ? '' : '没找到。换个写法，加上城市或国家名再试；或者 <button type="button" id="toPick">自己在球上点</button>'); if ($('#toPick')) $('#toPick').onclick = () => { sug.hidden = true; setPicking(true); };
    if (found[0]) flyTo([found[0].lng, found[0].lat], Math.max(zoom, 2));
  } catch (e) { if (my === turn) { found = localFind(q); showFound('网上暂时查不到，稍后再试'); } }
}
// 一次贴很多行：一行一个地方，挨个找
async function many(l) {
  if (l.length > 40) toast('一次最多四十行，后面的下回再贴');
  const my = ++turn, rows = l.slice(0, 40).map(q => ({ q, p: null, s: 'wait', on: true }));
  overlay(`<h3>一起记下 ${XBTN}</h3><p class="muted" id="mTip">网上查一条要一秒多，请稍等。</p><div id="mList"></div><div class="row mrow"><button class="btn" id="mBeen" type="button" disabled>都插旗</button><button class="btn ghost" id="mWant" type="button" disabled>都记进愿望</button></div>`, 'many');
  const paintRows = () => { if (!$('#mList')) return; $('#mList').innerHTML = rows.map((r, i) => `<label class="mr ${r.s}"><input type="checkbox" data-i="${i}"${r.p && r.on ? ' checked' : ''}${r.p ? '' : ' disabled'}><span><b>${esc(r.q)}</b><small>${r.p ? esc(r.p.name + (r.p.addr ? '，' + r.p.addr : r.p.prov ? '，' + r.p.prov : '')) : r.s === 'no' ? '没找到' : r.s === 'err' ? '没查成' : '……'}</small></span></label>`).join(''); $$('#mList input').forEach(b => b.onchange = () => { rows[+b.dataset.i].on = b.checked; }); };
  paintRows();
  for (const r of rows) {
    if (my !== turn || !$('#mList')) return;
    const hit = localFind(r.q).find(v => v.name === r.q);
    if (hit) { r.p = hit; r.s = 'ok'; } else { try { r.p = (await lookup(r.q))[0] || null; if (r.p && !r.p.name) r.p.name = r.q; r.s = r.p ? 'ok' : 'no'; } catch (e) { r.s = 'err'; } await new Promise(f => setTimeout(f, 1050)); }
    paintRows();
  }
  if (!$('#mTip')) return; const n = rows.filter(r => r.p).length;
  $('#mTip').textContent = n === rows.length ? '都找到了。看看对不对，不要的把勾去掉。' : `找到 ${n} 个，还有 ${rows.length - n} 个没找到，可以改个写法再单独找。`;
  const save = st => allowKeep(() => { const ps = rows.filter(r => r.p && r.on); ps.forEach(r => put(r.p, st)); closeOverlay(); clearAsk(); tab = 'all'; refresh(); overview(); toast(`${ps.length} 处，${DONE[st]}`); });
  $('#mBeen').disabled = $('#mWant').disabled = !n; $('#mBeen').onclick = () => save('been'); $('#mWant').onclick = () => save('want');
}
const allowKeep = fn => allow(fn);

/* ---------------- 自己在球上点 ---------------- */
let picking = false;
function setPicking(on) { picking = on; $('#pickTip').hidden = !on; }
$('#pickCancel').onclick = () => setPicking(false);
async function namePlace(lat, lng) {
  const p = await reverse(lat, lng);
  overlay(`<h3>这里叫什么 ${XBTN}</h3><p class="muted">${esc(p.addr || p.prov || '海上，或者没有名字的地方')}</p><input id="pName" type="text" value="${esc(p.name)}" placeholder="写个名字" class="fld"><div class="row mrow"><button class="btn" data-s="been" type="button">插旗</button><button class="btn ghost" data-s="want" type="button">想去</button></div>`);
  const inp = $('#pName'); inp.focus(); inp.select();
  $$('#ov [data-s]').forEach(b => b.onclick = () => { const n = inp.value.trim(); if (!n) return inp.focus(); closeOverlay(); choose(Object.assign({}, p, { name: n }), b.dataset.s); });
}
document.addEventListener('pointerdown', e => { if (!sug.hidden && !e.target.closest('#askBox') && !e.target.closest('#stage')) sug.hidden = true; });
ask.addEventListener('focus', () => { if (found.length && ask.value.trim()) sug.hidden = false; });

/* ---------------- 弹层 ---------------- */
function overlay(html, cls) {
  closeOverlay();
  const ov = document.createElement('div'); ov.className = 'ov'; ov.id = 'ov';
  ov.innerHTML = `<div class="box ${cls || ''}" role="dialog" aria-modal="true">${html}</div>`;
  ov.onclick = e => { if (e.target === ov) closeOverlay(); };
  document.body.appendChild(ov);
  $$('.ov .x').forEach(x => x.onclick = closeOverlay);
  return ov;
}
function closeOverlay() { $('#ov')?.remove(); }
const XBTN = '<button class="ib x" type="button" aria-label="关闭"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg></button>';
/* ---------------- 掷骰子 ---------------- */
function dice() {
  const btn = $('#dice'); btn.classList.remove('roll'); void btn.offsetWidth; btn.classList.add('roll');
  let pool = marked('want'), msg = '下一站：';
  if (filt.season) pool = pool.filter(v => (v.months.length ? v.months : v.best).includes(THIS_MONTH));
  if (!pool.length) { pool = [...PRESET.values()].filter(p => !items.has(p.id)).map(p => view(p.id)); msg = '还没想好？试试 '; }
  if (!pool.length) { toast('全都去过啦'); return; }
  const w = pool.map(v => 1 + (v.pri || 0) * 2), tot = w.reduce((a, b) => a + b, 0);
  let r = Math.random() * tot, pick = pool[0];
  for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) { pick = pool[i]; break; } }
  if (pool.length > 1 && pick.id === current) pick = pool[(pool.indexOf(pick) + 1) % pool.length];
  setTimeout(() => { select(pick.id, { fly: true }); toast(msg + pick.name + '？'); }, 450);
}
$('#dice').onclick = dice;

/* ---------------- 口令 ---------------- */
$('#pen').onclick = () => askKey();
function askKey() {
  if (authed) {
    overlay(`<h3>已经可以编辑 ${XBTN}</h3><p>这台设备记住了口令。改动会自动保存到线上。</p><p class="muted">想退出：</p><button class="btn ghost" id="logout" type="button">在这台设备上退出</button>`);
    $('#logout').onclick = () => { key = ''; authed = false; LS.del('travel-key'); closeOverlay(); setMode(); renderSide(); toast('退出了，现在是只读'); };
    return;
  }
  overlay(`<h3>输入口令 ${XBTN}</h3><p class="muted">所有人都能看；输入口令后这台设备就能编辑（只要输一次）。</p><input id="key" type="password" autocomplete="current-password" placeholder="口令"><button class="btn" id="keyOk" type="button">好</button>`);
  const k = $('#key'); k.focus();
  const go = async () => {
    key = k.value.trim(); if (!key) return;
    try { await api('POST', 'auth'); authed = true; LS.set('travel-key', key); closeOverlay(); setMode(); renderSide(); flush(); toast('可以编辑了'); const f = after; after = null; if (f) f(); }
    catch (e) { authed = false; key = ''; toast(e.status === 401 ? '口令不对' : e.status === 429 ? '口令试错次数太多，请 15 分钟后再试' : '连不上，稍后再试'); k.select(); }
  };
  $('#keyOk').onclick = go; k.onkeydown = e => { if (e.key === 'Enter') go(); };
}

/* ---------------- 更多：导出 / 导入 / 说明 ---------------- */
$('#more').onclick = e => {
  const old = $('.menu'); if (old) { old.remove(); return; }
  const m = document.createElement('div'); m.className = 'menu'; m.setAttribute('role', 'menu');
  m.innerHTML = `<button data-a="md" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 3h9l3 3v11H4z"/><path d="M7 9h6M7 12h6M7 15h4"/></svg>导出备忘（Markdown）</button><button data-a="json" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3v9M6 8.5l4 4 4-4M4 16h12"/></svg>备份全部（JSON）</button>${editable() ? `<button data-a="import" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13V4M6 7.5l4-4 4 4M4 16h12"/></svg>从备份导入</button>` : ''}<button data-a="dots" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="4"/></svg>推荐的地点：${show.dots ? '显示' : '不显示'}</button><hr><button data-a="help" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="7.5"/><path d="M7.8 7.8a2.3 2.3 0 1 1 3 2.2c-.6.3-.8.7-.8 1.3M10 14.2v.1"/></svg>使用说明</button>`;
  document.body.appendChild(m);
  const r = e.currentTarget.getBoundingClientRect();
  m.style.top = (r.bottom + 10) + 'px'; m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + 'px';
  setTimeout(() => document.addEventListener('click', function off(ev) { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('click', off); } }), 0);
  m.onclick = ev => {
    const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return; m.remove();
    if (a === 'md') exportMd(); if (a === 'json') exportJson(); if (a === 'import') $('#importFile').click(); if (a === 'help') help();
    if (a === 'dots') { show.dots = !show.dots; LS.set('travel-show', show); draw(); toast(show.dots ? '放大后会看到推荐的地点' : '推荐的地点收起来了'); }
  };
};
function download(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
const stamp = () => NOW.toISOString().slice(0, 10).replace(/-/g, '');
function exportJson() {
  download(`travel-备份-${stamp()}.json`, new Blob([JSON.stringify({ app: 'travel.zenmind.club', version: 1, exported: new Date().toISOString(), items: [...items.values()] }, null, 2)], { type: 'application/json' }));
  toast('备份下载好了');
}
function exportMd() {
  const b = marked('been').sort((x, y) => lastVisit(y).localeCompare(lastVisit(x))), w = marked('want').sort((x, y) => (y.pri || 0) - (x.pri || 0));
  const block = v => {
    const L = [`### ${v.name}${v.prov ? `（${v.prov}）` : ''}`];
    if (v.visits.length) L.push(`- 去的时间：${v.visits.slice().sort().map(fmtM).join('、')}`);
    if (v.rating) L.push(`- 喜欢：${'★'.repeat(v.rating)}`);
    if (v.pri) L.push(`- 多想去：${'♥'.repeat(v.pri)}`);
    if (v.plan) L.push(`- 计划：${fmtM(v.plan)}${v.days ? `，${v.days} 天` : ''}`);
    if (v.with) L.push(`- 和谁：${v.with}`);
    if (v.trip) L.push(`- 旅程：${v.trip}`);
    if (v.tags && v.tags.length) L.push(`- 标签：${v.tags.join('、')}`);
    if (v.addr) L.push(`- 地址：${v.addr}`);
    if (v.link) L.push(`- 链接：${v.link}`);
    if (v.why) L.push('', (v.status === 'been' ? '**为什么去**' : '**为什么想去**'), '', v.why);
    if (v.memo) L.push('', '**备忘**', '', v.memo);
    return L.join('\n');
  };
  const md = `# 我的足迹\n\n导出于 ${new Date().toLocaleDateString('zh-CN')} · 去过 ${b.length} 个地方 · ${regions(b).length} 个国家和地区 · 愿望 ${w.length} 个\n\n## 去过\n\n${b.map(block).join('\n\n') || '（还没有）'}\n\n## 愿望清单\n\n${w.map(block).join('\n\n') || '（还没有）'}\n`;
  download(`travel-足迹-${stamp()}.md`, new Blob([md], { type: 'text/markdown' }));
  toast('Markdown 下载好了');
}
$('#importFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    const arr = Array.isArray(d) ? d : d.items;
    if (!Array.isArray(arr)) throw 0;
    let n = 0;
    for (const it of arr) {
      if (!it || !it.id || !it.status) continue;
      const cur = items.get(it.id);
      if (cur && (cur.updated || 0) >= (it.updated || 0)) continue;
      items.set(it.id, it); n++;
      if (mode === 'remote') pending[it.id] = it;
    }
    LS.set('travel-pending', pending); persistLocal(); flush(); refresh();
    toast(n ? `导入了 ${n} 个地方` : '没有新的内容');
  } catch (err) { toast('这个文件读不懂'); }
};
function help() {
  overlay(`<h3>怎么用 ${XBTN}</h3><div class="help">
  <h4>记一个地方</h4><ul><li>在上面的框里写地名或地址，世界各地都行，中文英文都行。常去的地方马上就出来；没有的，按回车到网上找。</li><li>找到后点「插旗」（去过）或「想去」（愿望清单）。</li><li>一次可以贴很多行，每行一个地方。也可以贴坐标，或 Google 地图的长链接。</li><li>实在找不到，就自己在球上点。</li></ul>
  <h4>地球仪</h4><ul><li>拖着转，滚轮或两指放大，双击靠近一处。「全貌」回到整个球。</li><li>去过的省会淡淡染上朱砂色。放大以后，会看到一些推荐的地点。</li></ul>
  <h4>每个地方都能写</h4><ul><li>点名字，写为什么去、和谁、什么时候去的（可以记好几次）、备忘和链接。</li><li>几个地方填同一个「旅程」名字，球上就把它们连成一条线。</li></ul>
  <h4>掷，海报</h4><ul><li>「掷」从愿望里随机抽下一站，越想去的越容易抽到。</li><li>「海报」生成一张足迹图，可以下载或分享。</li></ul>
  <h4>谁能改</h4><ul><li>所有人都能看；输过口令的设备才能改，改动自动保存。</li></ul>
  <h4>快捷键</h4><p><span class="kbd">/</span> 写地名　<span class="kbd">D</span> 掷　<span class="kbd">Esc</span> 关闭</p>
  <p class="muted" style="margin-top:14px">travel ${VER}。陆地轮廓来自 Natural Earth，中国省界来自开源 GeoJSON，找地址用 <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>。</p></div>`);
}

/* ---------------- 足迹海报 ---------------- */
$('#share').onclick = openPoster;
let posterTitle = LS.get('travel-poster-title', '我的足迹').replace('我的中国足迹', '我的足迹'), posterWhat = 'both';
function openPoster() {
  overlay(`<h3>足迹海报 ${XBTN}</h3><div class="pv"><canvas id="pc" width="1080" height="1440"></canvas><div class="opts"><label>标题<input type="text" id="ptitle" value="${esc(posterTitle)}" maxlength="16"></label><div class="row"><button class="chip sm" data-w="both" type="button">去过 + 想去</button><button class="chip sm" data-w="been" type="button">只放去过</button><button class="chip sm" data-w="want" type="button">只放想去</button></div><p class="muted">颜色跟着现在的配色走。</p><div class="row"><button class="btn" id="pdl" type="button"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3v9M6 8.5l4 4 4-4M4 16h12"/></svg>下载 PNG</button>${navigator.canShare ? '<button class="btn ghost" id="pshare" type="button">分享</button>' : ''}</div></div></div>`, 'wide');
  $('.ov .box').id = 'posterBox';
  const redraw = () => drawPoster($('#pc'));
  $('#ptitle').oninput = debounce(e => { posterTitle = e.target.value || '我的足迹'; LS.set('travel-poster-title', posterTitle); redraw(); }, 250);
  $$('#posterBox [data-w]').forEach(b => { b.classList.toggle('on', b.dataset.w === posterWhat); b.onclick = () => { posterWhat = b.dataset.w; $$('#posterBox [data-w]').forEach(x => x.classList.toggle('on', x === b)); redraw(); }; });
  $('#pdl').onclick = () => $('#pc').toBlob(b => { download(`travel-海报-${stamp()}.png`, b); toast('海报下载好了'); }, 'image/png');
  if ($('#pshare')) $('#pshare').onclick = () => $('#pc').toBlob(async b => {
    const file = new File([b], `travel-${stamp()}.png`, { type: 'image/png' });
    try { if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: posterTitle }); else download(file.name, b); } catch (e) { }
  }, 'image/png');
  redraw();
}
async function drawPoster(cv) {
  const W = 1080, H = 1440, c = cv.getContext('2d');
  const pc = { bg: css('--bg'), paper: css('--paper'), ink: css('--ink'), muted: css('--muted'), coral: css('--coral'), sky: css('--sky'), yellow: css('--yellow'), land: css('--land'), dot: css('--dot'), hard: css('--hard') };
  const b = marked('been'), w = marked('want'), rs = regions(b);
  const showB = posterWhat !== 'want', showW = posterWhat !== 'been';
  const F = '"EB Garamond","Zhuque","FangSong","STFangsong","Noto Serif SC",serif';   // 宋韵：和界面同一种字
  const recentB = b.slice().sort((x, y) => lastVisit(y).localeCompare(lastVisit(x))).slice(0, 10);
  const topW = w.slice().sort((x, y) => (y.pri || 0) - (x.pri || 0)).slice(0, 10);
  const stat1 = `去过 ${b.length} 个地方 · ${rs.length} 个国家和地区`, stat2 = `心里还记着 ${w.length} 处`;
  const allText = posterTitle + stat1 + stat2 + '去过想去最近去过愿望travel.zenmind.club0123456789' + recentB.concat(topW).map(v => v.name).join('') + PROVS.join('');
  try { await Promise.race([document.fonts.load(`64px ${F}`, allText), new Promise(r => setTimeout(r, 3000))]); } catch (e) { }
  c.clearRect(0, 0, W, H);
  c.fillStyle = pc.bg; c.fillRect(0, 0, W, H);
  c.fillStyle = pc.dot; for (let y = 11; y < H; y += 24) for (let x = 11; x < W; x += 24) { c.beginPath(); c.arc(x, y, 1.6, 0, 7); c.fill(); }
  // 纸卡
  const card = (x, y, w2, h2, r, fill) => { c.fillStyle = fill; rr(c, x, y, w2, h2, r); c.fill(); c.lineWidth = 2; c.strokeStyle = pc.muted; c.stroke(); };
  card(48, 48, W - 96, H - 96, 6, pc.paper);
  // 标题
  c.fillStyle = col.ink; c.textBaseline = 'alphabetic';
  c.font = `86px ${F}`; c.fillText(posterTitle, 96, 172);
  c.font = `36px ${F}`; c.fillStyle = col.ink; c.fillText(showB ? stat1 : stat2, 98, 236);
  if (showB && showW) { c.fillStyle = pc.muted; c.font = `30px ${F}`; c.fillText(stat2, 98, 284); }
  // 地球仪
  const list = (showB ? b : []).concat(showW ? w : []);
  readCol(); if (!land[50]) try { await loadLand(50); } catch (e) { }
  drawGlobe(c, { cx: W / 2, cy: 690, R: 356, k: 1, rot: list.length ? (q => [q[0], Math.max(-18, Math.min(18, q[1] * .5))])(centerOf(list)) : rot, col, marks: list, dots: [], routes: routesOf(v => list.includes(v) || list.some(x => x.id === v.id)), prov: PROV, lit: litSet(), font: `23px ${F}`, lh: 26, size: 1.7 });
  c.textBaseline = 'alphabetic';
  const drawFlag = (x, y) => flagAt(c, x - 6, y + 12, 1.5, col), drawPlane = (x, y) => tagAt(c, x, y + 22, 1.4, col);
  // 两列清单
  const ly = 1112;
  const col2 = (x, title, list, icon) => {
    c.font = `34px ${F}`; c.fillStyle = col.ink; icon(x + 16, ly - 2); c.fillText(title, x + 46, ly + 8);
    c.font = `28px ${F}`; c.fillStyle = col.ink;
    let yy = ly + 58, line = '';
    const names = list.map(v => v.name);
    const maxW = (showB && showW ? 430 : 880);
    const lines = [];
    for (const nm of names) { const t = line ? line + ' · ' + nm : nm; if (c.measureText(t).width > maxW) { lines.push(line); line = nm; } else line = t; }
    if (line) lines.push(line);
    lines.slice(0, 4).forEach(l => { c.fillText(l, x + 4, yy); yy += 44; });
    if (!names.length) { c.fillStyle = pc.muted; c.fillText('还没有', x + 4, yy); }
  };
  if (showB && showW) { col2(96, '最近去过', recentB, (x, y) => drawFlag(x, y + 12, .75)); col2(570, '愿望清单', topW, (x, y) => drawPlane(x, y - 2, .7)); }
  else if (showB) col2(96, '最近去过', recentB, (x, y) => drawFlag(x, y + 12, .75));
  else col2(96, '愿望清单', topW, (x, y) => drawPlane(x, y - 2, .7));
  c.font = `24px ${F}`; c.fillStyle = pc.muted; c.textAlign = 'right';
  c.fillText('travel.zenmind.club　' + new Date().toLocaleDateString('zh-CN'), W - 96, H - 82);
  c.textAlign = 'left';
}
function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
/* ---------------- 键盘 ---------------- */
document.addEventListener('keydown', e => {
  const tag = (e.target.tagName || '').toLowerCase();
  if (e.key === 'Escape') { if ($('#ov')) closeOverlay(); else if ($('.menu')) $('.menu').remove(); else if (picking) setPicking(false); else if (current) select(null); return; }
  if (['input', 'textarea', 'select'].includes(tag) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === '/' || e.key === 'f') { e.preventDefault(); ask.focus(); } else if (e.key === 'd' || e.key === 'D') dice();
});
addEventListener('online', flush);
if ('serviceWorker' in navigator && /zenmind\.club$/.test(location.hostname)) navigator.serviceWorker.register('sw.js').catch(() => { });

readCol(); refresh(); fit(); boot();
