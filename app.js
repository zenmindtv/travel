// travel · 我的中国足迹
// 去过的地方插一面旗，想去的地方放一架飞机；每个地方都能写备忘和「为什么」。
// 数据：线上存在 Cloudflare D1（functions/api），所有人可看，输入口令才能改；
//       没有后台时（本机打开 / 预览）自动用「本机模式」，存在这台设备的浏览器里。
'use strict';
const VER = 'V1.0';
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

/* ---------------- 皮肤 ---------------- */
const SKINS = ['paper', 'forest', 'snow', 'dusk', 'ink'];
const SKIN_NAME = { paper: '原版纸色', forest: '森林夜色', snow: '情书雪白', dusk: '黄昏紫金', ink: '墨色朱砂' };
$('#logo').onclick = () => {
  const cur = document.documentElement.dataset.skin || 'forest';
  const k = SKINS[(SKINS.indexOf(cur) + 1) % SKINS.length];
  if (k === 'forest') delete document.documentElement.dataset.skin; else document.documentElement.dataset.skin = k;
  try { localStorage.setItem('travel-skin', k); } catch (e) { }
  toast('换成「' + SKIN_NAME[k] + '」');
};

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
  refresh();
  const sel = decodeURIComponent(location.hash.slice(1));
  if (sel && view(sel)) select(sel, { fly: true });
}
function setMode() {
  const m = $('#mode'), pen = $('#pen');
  pen.classList.toggle('authed', authed);
  pen.hidden = mode === 'local';
  m.textContent = mode === 'local' ? '本机模式 · 数据存在这台设备上' : mode === 'offline' ? '连不上网，先看存着的' : authed ? '可以编辑 · 自动保存' : '只读 · 点右上角 ✎ 输入口令编辑';
  $('#addHere').hidden = !editable();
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

/* ---------------- 地图 ---------------- */
const CHINA = L.latLngBounds([17.5, 73], [53.8, 135.2]);
const map = L.map('map', { zoomControl: false, minZoom: 2, maxZoom: 18, zoomSnap: .25, attributionControl: true, worldCopyJump: false });
map.attributionControl.setPrefix('');
L.control.zoom({ position: 'bottomright', zoomInTitle: '放大', zoomOutTitle: '缩小' }).addTo(map);
function fitChina(anim) {
  const m = isMobile();
  map.fitBounds(CHINA, { paddingTopLeft: [m ? 4 : (sideOpen() ? 390 : 30), m ? 70 : 90], paddingBottomRight: [m ? 4 : 30, m ? (sideH() + 20) : 70], animate: !!anim });
}
const sideOpen = () => !$('#side').classList.contains('fold');
const sideH = () => isMobile() ? ($('#side').classList.contains('fold') ? 58 : $('#side').offsetHeight || innerHeight * .42) : 0;
fitChina();

const TILES = {
  road: () => L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', { subdomains: '1234', maxZoom: 18, attribution: '底图 © 高德地图' }),
  sat: () => L.layerGroup([
    L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}', { subdomains: '1234', maxZoom: 18, attribution: '底图 © 高德地图' }),
    L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}', { subdomains: '1234', maxZoom: 18 }),
  ]),
};
let base = LS.get('travel-base', 'paper'), tileLayer = null;
function setBase(b) {
  base = b; LS.set('travel-base', b);
  if (tileLayer) { map.removeLayer(tileLayer); tileLayer = null; }
  if (TILES[b]) { tileLayer = TILES[b](); tileLayer.addTo(map); if (tileLayer.bringToBack) tileLayer.bringToBack(); }
  document.body.dataset.base = b;
  $$('#base button').forEach(x => x.classList.toggle('on', x.dataset.b === b));
  styleProvs();
  provNames && (b === 'paper' ? provNames.addTo(map) : provNames.remove());
}
$$('#base button').forEach(b => b.onclick = () => setBase(b.dataset.b));

let provLayer = null, provNames = null;
const provPane = map.createPane('provs'); provPane.style.zIndex = 350;
const routePane = map.createPane('routes'); routePane.style.zIndex = 420;
function styleProvs() {
  if (!provLayer) return;
  const st = provStats(), paper = base === 'paper';
  provLayer.eachLayer(l => {
    const n = l.feature.properties.name, s = st[n] || { been: 0, want: 0 };
    const el = l.getElement(); if (!el) return;
    el.setAttribute('class', 'pv leaflet-interactive' + (s.been ? ' b' : s.want ? ' w' : '') + (paper ? ' paper' : ''));
  });
}
const provCss = document.createElement('style');
provCss.textContent = `
.pv{fill:transparent;stroke:var(--ink);stroke-width:1;stroke-opacity:.35;transition:fill .4s,fill-opacity .4s}
.pv.paper{fill:var(--land);fill-opacity:1;stroke-opacity:.7;stroke-width:1.3}
.pv.b{fill:var(--coral);fill-opacity:.3}
.pv.paper.b{fill:color-mix(in srgb,var(--coral) 42%,var(--land))}
.pv.w{fill:var(--sky);fill-opacity:.14}
.pv.paper.w{fill:color-mix(in srgb,var(--sky) 20%,var(--land))}
.pv:hover{fill-opacity:.5;stroke-opacity:1;stroke-width:2}
.pv.paper:hover{fill:color-mix(in srgb,var(--yellow) 35%,var(--land))}
.rt{stroke:var(--ink);stroke-width:2.5;fill:none;stroke-linecap:round;stroke-dasharray:2 9}
.rt.plan{stroke:var(--sky);stroke-dasharray:8 8}
.rt.hi{stroke:var(--coral);stroke-width:4}
body[data-base=sat] .leaflet-tile-pane{filter:none}
#map.z-lo .leaflet-tooltip.lbl.city{display:none}
`;
document.head.appendChild(provCss);

fetch('china.geo.json').then(r => r.json()).then(g => {
  GEO = g;
  provLayer = L.geoJSON(g, {
    pane: 'provs', style: () => ({ weight: 1, fillOpacity: 1 }), interactive: true,
    onEachFeature: (f, l) => {
      l.on('mouseover', () => {
        const s = provStats()[f.properties.name] || { been: 0, want: 0 };
        l.bindTooltip(`<b>${esc(f.properties.name)}</b> <small>· 去过 ${s.been} · 想去 ${s.want}</small>`, { className: 'tip', sticky: true, direction: 'top', offset: [0, -8] }).openTooltip();
      });
      l.on('click', () => { if (picking) return; setProvFilter(f.properties.name); });
    },
  }).addTo(map);
  provNames = L.layerGroup(g.features.filter(f => !['香港', '澳门'].includes(f.properties.name)).map(f => L.marker([f.properties.cp[1], f.properties.cp[0]], { interactive: false, pane: 'provs', icon: L.divIcon({ className: 'prov-name', html: esc(f.properties.name), iconSize: [60, 14], iconAnchor: [30, 7] }) })));
  setBase(base);
  styleProvs();
}).catch(() => setBase(base));

function zoomClass() {
  const z = map.getZoom(), el = $('#map');
  el.classList.toggle('z-lo', z < 5);
  el.classList.toggle('z-mid', z >= 5 && z < 6.5);
  el.classList.toggle('z-hi', z >= 7.5);
}
map.on('zoomend', zoomClass); zoomClass();

/* 图标 */
const FLAG = '<svg viewBox="0 0 32 40" width="26" height="33"><use href="#i-flag"/></svg>';
const PLANE = '<svg viewBox="0 0 40 40" width="30" height="30"><use href="#i-plane"/></svg>';
const icons = {
  been: () => L.divIcon({ className: 'pin flag', html: FLAG, iconSize: [26, 33], iconAnchor: [6, 31] }),
  want: () => L.divIcon({ className: 'pin plane', html: PLANE, iconSize: [30, 30], iconAnchor: [15, 15] }),
  c: () => L.divIcon({ className: 'dot c', html: '<i></i>', iconSize: [12, 12], iconAnchor: [6, 6] }),
  s: () => L.divIcon({ className: 'dot s', html: '<i></i>', iconSize: [11, 11], iconAnchor: [5.5, 5.5] }),
};
let show = Object.assign({ been: true, want: true, dots: true }, LS.get('travel-show', {}));
const markers = new Map();
let markerLayer = L.layerGroup().addTo(map), routeLayer = L.layerGroup().addTo(map);
let justDropped = null;
function renderMarkers() {
  markerLayer.clearLayers(); markers.clear();
  for (const id of allIds()) {
    const v = view(id); if (!v || v.lat == null) continue;
    let icon, cls;
    if (v.status === 'been' || v.status === 'want') {
      if (!show[v.status]) continue;
      icon = icons[v.status](); cls = 'lbl mk';
    } else {
      if (!show.dots || !v.preset) continue;
      icon = icons[v.type === 's' ? 's' : 'c'](); cls = 'lbl ' + (v.type === 's' ? 'scenic' : 'city');
    }
    const m = L.marker([v.lat, v.lng], { icon, title: v.name, riseOnHover: true, zIndexOffset: v.status ? 500 : 0, keyboard: true });
    m.bindTooltip(esc(v.name), { permanent: true, direction: 'right', className: cls, offset: v.status === 'been' ? [16, -17] : v.status === 'want' ? [12, 0] : [5, 0], interactive: false });
    m.on('click', () => { if (!picking) select(id); });
    m.addTo(markerLayer); markers.set(id, m);
  }
  highlightMarker();
  if (justDropped) { const el = markers.get(justDropped)?.getElement(); el && el.classList.add('drop'); justDropped = null; }
  renderRoutes();
}
function highlightMarker() {
  for (const [id, m] of markers) { const el = m.getElement(); el && el.classList.toggle('sel', id === current); }
}
let hiTrip = '';
function tripsOf() {
  const t = new Map();
  for (const v of marked()) if (v.trip) { if (!t.has(v.trip)) t.set(v.trip, []); t.get(v.trip).push(v); }
  for (const arr of t.values()) arr.sort((a, b) => (firstVisit(a) || a.plan || '9').localeCompare(firstVisit(b) || b.plan || '9') || (a.created || 0) - (b.created || 0));
  return t;
}
function renderRoutes() {
  routeLayer.clearLayers();
  for (const [name, arr] of tripsOf()) {
    if (arr.length < 2) continue;
    const plan = arr.every(v => v.status === 'want');
    L.polyline(arr.map(v => [v.lat, v.lng]), { pane: 'routes', className: 'rt route' + (plan ? ' plan' : '') + (name === hiTrip ? ' hi' : ''), interactive: false, smoothFactor: 1 }).addTo(routeLayer);
  }
}

/* ---------------- 顶栏数字 ---------------- */
function renderInfo() {
  const b = marked('been'), w = marked('want');
  const st = provStats(), lit = PROVS.filter(p => st[p].been).length;
  $('#info').innerHTML = `<span title="去过 ${b.length} 个地方"><svg viewBox="0 0 32 40"><use href="#i-flag"/></svg><i class="w"> 去过</i> <b>${b.length}</b><i class="w"> 个地方</i></span><span class="sep"></span><span class="opt">点亮 <b>${lit}</b>/34 省</span><span class="sep extra"></span><span class="extra" title="想去 ${w.length} 个地方"><svg viewBox="0 0 40 40"><use href="#i-plane"/></svg><i class="w"> 想去</i> <b>${w.length}</b></span>`;
  $('#nBeen').textContent = b.length; $('#nWant').textContent = w.length;
}

/* ---------------- 左边清单 ---------------- */
let tab = LS.get('travel-tab', 'been');
let filt = { prov: '', sortB: 'recent', sortW: 'pri', season: false, q: '' };
function setProvFilter(p) {
  filt.prov = filt.prov === p ? '' : p;
  if (!['been', 'want'].includes(tab)) setTab(marked('been').some(v => v.prov === p) || !marked('want').some(v => v.prov === p) ? 'been' : 'want');
  else renderSide();
  if (isMobile() && $('#side').classList.contains('fold')) sheet('half');
  toast(filt.prov ? '只看「' + p + '」' : '看全部省份');
}
function setTab(t) {
  tab = t; LS.set('travel-tab', t);
  $$('#tabs [data-t]').forEach(b => { b.classList.toggle('on', b.dataset.t === t); b.setAttribute('aria-selected', b.dataset.t === t); });
  renderSide();
}
$$('#tabs [data-t]').forEach(b => b.onclick = () => { setTab(b.dataset.t); if (isMobile() && $('#side').classList.contains('fold')) sheet('half'); });

const ICON_SMALL = { been: '<svg viewBox="0 0 32 40"><use href="#i-flag"/></svg>', want: '<svg viewBox="0 0 40 40"><use href="#i-plane"/></svg>' };
const stars = n => n ? '<span class="stars">' + '★'.repeat(n) + '</span>' : '';
const hearts = n => n ? '<span style="color:var(--coral)">' + '♥'.repeat(n) + '</span>' : '';
function fmtM(s) { if (!s) return ''; const [y, m, d] = s.split('-'); return y + (m ? '.' + +m : '') + (d ? '.' + +d : ''); }
function itemRow(v, extra) {
  const sub = [v.prov, v.type === 's' ? '景点' : v.type === 'u' ? '自己加的' : ''].filter(Boolean).join(' · ');
  const meta = [];
  if (v.status === 'been') { const lv = lastVisit(v); if (lv) meta.push(fmtM(lv) + (v.visits.length > 1 ? ` · 去过 ${v.visits.length} 次` : '')); if (v.rating) meta.push(stars(v.rating)); }
  if (v.status === 'want') { if (v.pri) meta.push(hearts(v.pri)); if (v.plan) meta.push('计划 ' + fmtM(v.plan)); const ms = v.months && v.months.length ? v.months : v.best; if (ms.includes(THIS_MONTH)) meta.push('<span class="st">现在正好</span>'); }
  if (v.trip) meta.push('🧭 ' + esc(v.trip));
  const txt = v.why || v.memo || v.intro || '';
  return `<div class="it${v.id === current ? ' sel' : ''}" data-id="${esc(v.id)}" tabindex="0" role="button"><span class="ic">${ICON_SMALL[v.status] || ''}</span><div class="tx"><h5>${esc(v.name)} <small>${esc(sub)}</small></h5>${txt ? `<p>${esc(txt)}</p>` : ''}${meta.length ? `<div class="meta">${meta.join('<span>·</span>')}</div>` : ''}${extra || ''}</div></div>`;
}
const EMPTY_ART = `<svg viewBox="0 0 200 110" aria-hidden="true"><path d="M20 80c20-30 40 10 60-15s35-35 55-10 30 5 45-5" fill="none" stroke="var(--ink)" stroke-width="2.5" stroke-dasharray="3 9" stroke-linecap="round"/><g transform="translate(14 46)"><use href="#i-flag" width="30" height="38"/></g><g transform="translate(160 22)"><use href="#i-plane" width="34" height="34"/></g><circle cx="100" cy="58" r="5" fill="var(--yellow)" stroke="var(--ink)" stroke-width="2"/></svg>`;
function provSelect(list) {
  const counts = {}; list.forEach(v => counts[v.prov] = (counts[v.prov] || 0) + 1);
  return `<select id="fProv" aria-label="按省份看"><option value="">全部省份</option>${PROVS.filter(p => counts[p] || p === filt.prov).map(p => `<option value="${p}"${p === filt.prov ? ' selected' : ''}>${p} ${counts[p] || 0}</option>`).join('')}</select>`;
}
function renderSide() {
  const tools = $('#tools'), list = $('#list');
  tools.hidden = false;
  if (tab === 'been' || tab === 'want') {
    let arr = marked(tab);
    const all = arr;
    if (filt.prov) arr = arr.filter(v => v.prov === filt.prov);
    if (tab === 'want' && filt.season) arr = arr.filter(v => (v.months.length ? v.months : v.best).includes(THIS_MONTH));
    const sortKey = tab === 'been' ? filt.sortB : filt.sortW;
    const sorters = {
      recent: (a, b) => lastVisit(b).localeCompare(lastVisit(a)) || (b.updated || 0) - (a.updated || 0),
      rating: (a, b) => (b.rating || 0) - (a.rating || 0) || lastVisit(b).localeCompare(lastVisit(a)),
      pri: (a, b) => (b.pri || 0) - (a.pri || 0) || (a.plan || '9').localeCompare(b.plan || '9') || (b.updated || 0) - (a.updated || 0),
      plan: (a, b) => (a.plan || '9').localeCompare(b.plan || '9'),
      prov: (a, b) => PROVS.indexOf(a.prov) - PROVS.indexOf(b.prov) || a.name.localeCompare(b.name, 'zh'),
      name: (a, b) => a.name.localeCompare(b.name, 'zh'),
      added: (a, b) => (b.created || 0) - (a.created || 0),
    };
    arr.sort(sorters[sortKey] || sorters.added);
    const opts = tab === 'been' ? [['recent', '最近去的'], ['rating', '最喜欢的'], ['prov', '按省份'], ['name', '按名字']] : [['pri', '最想去的'], ['plan', '按计划时间'], ['added', '最近加的'], ['prov', '按省份']];
    tools.innerHTML = `<select id="fSort" aria-label="排序">${opts.map(([k, n]) => `<option value="${k}"${k === sortKey ? ' selected' : ''}>${n}</option>`).join('')}</select>${provSelect(all)}${tab === 'want' ? `<button class="chip sm${filt.season ? ' on' : ''}" id="fSeason" type="button" title="只看这个月适合去的">${THIS_MONTH} 月正好</button>` : ''}`;
    $('#fSort').onchange = e => { if (tab === 'been') filt.sortB = e.target.value; else filt.sortW = e.target.value; renderSide(); };
    $('#fProv').onchange = e => { filt.prov = e.target.value; renderSide(); };
    if ($('#fSeason')) $('#fSeason').onclick = () => { filt.season = !filt.season; renderSide(); };
    if (!arr.length) {
      list.innerHTML = `<div class="empty">${EMPTY_ART}<b>${all.length ? '这里没有' : tab === 'been' ? '还没插旗' : '还没有想去的地方'}</b>${all.length ? '换个筛选看看' : (editable() ? `点地图上的小圆点，或者 <span class="kbd">/</span> 找地方，选「${tab === 'been' ? '去过' : '想去'}」。` : '主人还没开始标记。')}</div>`;
    } else if (sortKey === 'prov') {
      let html = '', last = '';
      for (const v of arr) { if (v.prov !== last) { html += `<div class="grp"><b>${esc(v.prov || '其他')}</b></div>`; last = v.prov; } html += itemRow(v); }
      list.innerHTML = html;
    } else list.innerHTML = arr.map(v => itemRow(v)).join('');
  } else if (tab === 'trips') {
    tools.hidden = true;
    const t = [...tripsOf()];
    if (!t.length) { list.innerHTML = `<div class="empty">${EMPTY_ART}<b>还没有旅程</b>在地点详情里给几个地方填上同一个「旅程」名字（比如「2027 江南」），它们就会按时间连成一条虚线路线。</div>`; return bindList(); }
    t.sort((a, b) => (firstVisit(b[1][0]) || b[1][0].plan || '').localeCompare(firstVisit(a[1][0]) || a[1][0].plan || ''));
    list.innerHTML = t.map(([name, arr]) => {
      const ds = arr.map(v => firstVisit(v) || v.plan).filter(Boolean).sort();
      const plan = arr.every(v => v.status === 'want');
      return `<div class="it trip${name === hiTrip ? ' sel' : ''}" data-trip="${esc(name)}" tabindex="0" role="button"><span class="ic">${plan ? ICON_SMALL.want : ICON_SMALL.been}</span><div class="tx"><h5>${esc(name)} <small>${arr.length} 个地方${plan ? ' · 计划中' : ''}</small></h5><p>${arr.map(v => esc(v.name)).join(' → ')}</p>${ds.length ? `<div class="meta">${fmtM(ds[0])}${ds.length > 1 && ds[ds.length - 1] !== ds[0] ? ' – ' + fmtM(ds[ds.length - 1]) : ''}</div>` : ''}</div></div>`;
    }).join('');
  } else if (tab === 'time') {
    tools.hidden = true;
    const ev = [];
    for (const v of marked('been')) { if (v.visits.length) v.visits.forEach(d => ev.push([d, v])); else ev.push(['', v]); }
    for (const v of marked('want')) if (v.plan) ev.push([v.plan, v, 1]);
    if (!ev.length) { list.innerHTML = `<div class="empty">${EMPTY_ART}<b>时间线还是空的</b>给去过的地方填上「什么时候去的」，这里就按年份排好。</div>`; return bindList(); }
    ev.sort((a, b) => (b[0] || '0').localeCompare(a[0] || '0'));
    let html = '', last = null;
    for (const [d, v, plan] of ev) {
      const y = d ? d.slice(0, 4) : '没记时间';
      if (y !== last) { const n = ev.filter(e => (e[0] ? e[0].slice(0, 4) : '没记时间') === y).length; html += `<div class="grp"><b>${y}</b> ${n} 处</div>`; last = y; }
      html += itemRow(v, d ? `<div class="meta">${plan ? '✈️ 计划 ' : ''}${fmtM(d)}</div>` : '');
    }
    list.innerHTML = html;
  } else if (tab === 'stats') {
    tools.hidden = true;
    list.innerHTML = statsHtml();
  }
  bindList();
}
function bindList() {
  $$('#list .it[data-id]').forEach(el => { el.onclick = () => select(el.dataset.id, { fly: true }); el.onkeydown = e => { if (e.key === 'Enter') el.click(); }; });
  $$('#list .it[data-trip]').forEach(el => el.onclick = () => {
    const name = el.dataset.trip; hiTrip = hiTrip === name ? '' : name;
    const arr = tripsOf().get(name) || [];
    if (hiTrip && arr.length) map.flyToBounds(L.latLngBounds(arr.map(v => [v.lat, v.lng])).pad(.3), { paddingTopLeft: [isMobile() ? 0 : 380, 80], paddingBottomRight: [0, isMobile() ? sideH() : 60], maxZoom: 9, duration: .8 });
    renderRoutes(); renderSide();
  });
}
function statsHtml() {
  const b = marked('been'), w = marked('want');
  const st = provStats(), lit = PROVS.filter(p => st[p].been);
  const pct = lit.length / 34, R = 44, C = 2 * Math.PI * R;
  const visits = b.reduce((n, v) => n + (v.visits.length || 1), 0);
  const years = {}; b.forEach(v => v.visits.forEach(d => { const y = d.slice(0, 4); years[y] = (years[y] || 0) + 1; }));
  const ys = Object.keys(years).sort().slice(-8), maxY = Math.max(1, ...ys.map(y => years[y]));
  const ext = b.length ? {
    北: b.reduce((a, v) => v.lat > a.lat ? v : a), 南: b.reduce((a, v) => v.lat < a.lat ? v : a),
    东: b.reduce((a, v) => v.lng > a.lng ? v : a), 西: b.reduce((a, v) => v.lng < a.lng ? v : a),
  } : null;
  const tagN = {}; b.forEach(v => [...new Set([...(v.tags || []), ...v.ptags])].forEach(t => tagN[t] = (tagN[t] || 0) + 1));
  const topTags = Object.entries(tagN).sort((x, y) => y[1] - x[1]).slice(0, 10);
  const cities = b.filter(v => v.type === 'c').length, scenic = b.filter(v => v.type === 's').length;
  const best = b.filter(v => v.rating === 5).map(v => v.name);
  const season = w.filter(v => (v.months.length ? v.months : v.best).includes(THIS_MONTH));
  return `<div class="stats">
  <div class="ring"><svg viewBox="0 0 110 110"><circle cx="55" cy="55" r="${R}" fill="none" stroke="color-mix(in srgb,var(--ink) 12%,transparent)" stroke-width="13"/><circle cx="55" cy="55" r="${R}" fill="none" stroke="var(--coral)" stroke-width="13" stroke-linecap="round" stroke-dasharray="${C * pct} ${C}" transform="rotate(-90 55 55)"/><circle cx="55" cy="55" r="${R + 6.5}" fill="none" stroke="var(--ink)" stroke-width="2"/><circle cx="55" cy="55" r="${R - 6.5}" fill="none" stroke="var(--ink)" stroke-width="2"/></svg><div><div class="big">${lit.length}<small style="font-size:18px"> / 34</small></div><div class="sm">点亮的省级地区 · ${Math.round(pct * 100)}%</div></div></div>
  <div class="cards"><div class="card"><b>${b.length}</b><span>去过的地方</span></div><div class="card"><b>${w.length}</b><span>想去的地方</span></div><div class="card"><b>${cities}<small style="font-size:15px"> / ${scenic}</small></b><span>城市 / 景点</span></div><div class="card"><b>${visits}</b><span>一共去了几趟</span></div></div>
  ${ys.length ? `<h6>每年去了几处</h6><div class="bars">${ys.map(y => `<div style="height:${years[y] / maxY * 100}%"><span>${years[y]}</span></div>`).join('')}</div><div class="bars-x">${ys.map(y => `<span>${y.slice(2)}</span>`).join('')}</div>` : ''}
  <h6>省份 <small style="color:var(--muted);font-size:13px">红 = 去过 · 蓝 = 想去</small></h6><div class="provs">${PROVS.map(p => `<span class="${st[p].been ? 'b' : st[p].want ? 'w' : ''}">${p}</span>`).join('')}</div>
  ${ext ? `<h6>足迹的四个尽头</h6><div class="ends">${Object.entries(ext).map(([k, v]) => `<div><small>最${k}</small><br>${esc(v.name)}</div>`).join('')}</div>` : ''}
  ${topTags.length ? `<h6>我最常去</h6><div class="tagcloud">${topTags.map(([t, n]) => `<span style="font-size:${13 + Math.min(n, 6)}px">${esc(t)} ${n}</span>`).join('')}</div>` : ''}
  ${best.length ? `<h6>五颗星</h6><p style="margin:0 6px">${best.map(esc).join('、')}</p>` : ''}
  ${season.length ? `<h6>${THIS_MONTH} 月正适合去</h6><p style="margin:0 6px">${season.map(v => esc(v.name)).join('、')}</p>` : ''}
  </div>`;
}

/* 收起 / 展开（手机上是底部抽屉） */
function sheet(state) {
  const s = $('#side');
  s.classList.toggle('fold', state === 'fold');
  s.classList.toggle('full', state === 'full');
  document.body.classList.toggle('side-fold', state === 'fold');
  document.body.classList.toggle('side-full', state === 'full');
  $('#sideOpen').hidden = isMobile() || state !== 'fold';
  LS.set('travel-side', state);
}
$('#foldSide').onclick = () => sheet('fold');
$('#sideOpen').onclick = () => sheet('half');
(() => {
  const g = $('#grip'), s = $('#side');
  let y0 = null, h0 = 0, moved = false;
  g.addEventListener('pointerdown', e => { y0 = e.clientY; h0 = s.offsetHeight; moved = false; g.setPointerCapture(e.pointerId); s.style.transition = 'none'; });
  g.addEventListener('pointermove', e => { if (y0 == null) return; const dy = y0 - e.clientY; if (Math.abs(dy) > 4) moved = true; s.style.height = Math.max(58, Math.min(innerHeight - 70, h0 + dy)) + 'px'; });
  g.addEventListener('pointerup', e => {
    if (y0 == null) return; s.style.transition = ''; const h = s.offsetHeight; s.style.height = ''; y0 = null;
    if (!moved) { sheet(s.classList.contains('fold') ? 'half' : s.classList.contains('full') ? 'fold' : 'full'); return; }
    sheet(h < innerHeight * .25 ? 'fold' : h > innerHeight * .65 ? 'full' : 'half');
  });
})();
sheet(LS.get('travel-side', isMobile() ? 'half' : 'half') === 'fold' ? 'fold' : 'half');

/* ---------------- 详情 ---------------- */
let current = null, clearArm = 0;
function select(id, o = {}) {
  current = id; clearArm = 0;
  history.replaceState(null, '', id ? '#' + encodeURIComponent(id) : location.pathname);
  highlightMarker();
  $$('#list .it[data-id]').forEach(el => el.classList.toggle('sel', el.dataset.id === id));
  if (!id) { $('#detail').hidden = true; document.body.classList.remove('has-detail'); return; }
  renderDetail();
  const v = view(id);
  if (v && v.lat != null) {
    // 地点要落在「没被清单和详情挡住」的那块地图中间
    const size = map.getSize();
    const want = isMobile() ? L.point(size.x / 2, Math.max(110, (size.y - Math.min(size.y * .86, size.y - 70)) / 2 + 40)) : L.point(((sideOpen() ? 380 : 0) + size.x - 430) / 2, size.y / 2 + 20);
    const pt = map.latLngToContainerPoint([v.lat, v.lng]);
    const visible = pt.x > want.x - 220 && pt.x < want.x + 220 && pt.y > 90 && pt.y < (isMobile() ? size.y * .3 : size.y - 60);
    if (o.fly || !visible) {
      const z = o.fly ? Math.max(map.getZoom(), v.type === 's' ? 8 : 7) : map.getZoom();
      const c = map.project([v.lat, v.lng], z).subtract(want.subtract(size.divideBy(2)));
      map.flyTo(map.unproject(c, z), z, { duration: o.fly ? .9 : .5 });
    }
  }
}
function lab(t, sub) { return `<div class="lab">${t}${sub ? ` <small>${sub}</small>` : ''}</div>`; }
function roText(s) { return s ? `<div class="ro">${esc(s)}</div>` : `<div class="ro none">—</div>`; }
function renderDetail() {
  const v = view(current), box = $('#detail');
  if (!v) { select(null); return; }
  const ed = editable(), st = v.status;
  box.hidden = false; document.body.classList.add('has-detail');
  const typeName = v.type === 's' ? '景点' : v.type === 'u' ? '自己加的地点' : '城市';
  const sub = [v.prov || '未知省份', typeName].concat(v.ptags.slice(0, 4)).map(esc).join(' · ');
  let h = `<div class="dhead"><button class="ib x" id="dClose" type="button" aria-label="关闭"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg></button>
  <h3>${st ? ICON_SMALL[st].replace('<svg', '<svg width="30" height="30" style="flex:none;overflow:visible"') : ''}${ed && !v.preset ? `<input id="dName" value="${esc(v.name)}" aria-label="地点名字">` : esc(v.name)}</h3>
  <div class="sub">${sub}</div>${v.intro ? `<p class="intro">${esc(v.intro)}</p>` : ''}`;
  if (ed) h += `<div class="seg"><button class="been${st === 'been' ? ' on' : ''}" data-s="been" type="button"><svg viewBox="0 0 32 40"><use href="#i-flag"/></svg>去过</button><button class="want${st === 'want' ? ' on' : ''}" data-s="want" type="button"><svg viewBox="0 0 40 40"><use href="#i-plane"/></svg>想去</button>${st || !v.preset ? `<button class="clr" data-s="" type="button" title="${v.preset ? '取消标记（备忘会一起删掉）' : '删掉这个地点'}" aria-label="取消标记"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg></button>` : ''}</div>`;
  h += `</div><div class="dbody">`;
  const months = (sel, best) => `<div class="months">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(m => `<button type="button" data-m="${m}" class="${sel.includes(m) ? 'on' : ''}${best.includes(m) ? ' best' : ''}${m === THIS_MONTH ? ' now' : ''}"${ed ? '' : ' disabled'}>${m}月</button>`).join('')}</div>`;
  if (!st) {
    h += `<div class="f">${lab('适合去的月份', '红线 = 推荐')}${months([], v.best)}</div>`;
    h += ed ? `<p class="muted" style="color:var(--muted)">去过就插旗，想去就放飞机。标记后可以写备忘和为什么。</p>` : `<p style="color:var(--muted)">还没标记这个地方。</p>`;
  } else {
    const why = st === 'been' ? '为什么去 · 最难忘的' : '为什么想去';
    if (st === 'been') {
      h += `<div class="f">${lab('什么时候去的', v.visits.length > 1 ? `去过 ${v.visits.length} 次` : '可以记好几次')}<div class="pills" id="dVisits">${v.visits.slice().sort().map(d => `<span class="pill${ed ? '' : ' ro'}">${fmtM(d)}${ed ? `<button type="button" data-d="${d}" aria-label="删掉 ${d}">×</button>` : ''}</span>`).join('') || (ed ? '' : '<span class="ro none">—</span>')}</div>${ed ? `<div class="row" style="margin-top:8px"><input type="month" id="dVisitIn" value="${NOW.toISOString().slice(0, 7)}" aria-label="年月"><button class="btn sm ghost" id="dVisitAdd" type="button">记一次</button></div>` : ''}</div>`;
      h += `<div class="f">${lab('喜欢程度')}<div class="rate" id="dRate">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-n="${n}" aria-label="${n} 颗星"${ed ? '' : ' disabled'}><svg viewBox="0 0 24 24" fill="${n <= v.rating ? 'var(--yellow)' : 'none'}"><use href="#i-star"/></svg></button>`).join('')}</div></div>`;
      h += `<div class="f">${lab('和谁一起')}${ed ? `<input type="text" data-k="with" value="${esc(v.with || '')}" placeholder="一个人 / 家人 / 朋友…">` : roText(v.with)}</div>`;
      h += `<div class="f">${lab(why)}${ed ? `<textarea data-k="why" placeholder="当时为什么去？留下了什么印象？">${esc(v.why || '')}</textarea>` : roText(v.why)}</div>`;
      h += `<div class="f">${lab('备忘', '吃了什么、住哪里、下次再去要注意…')}${ed ? `<textarea class="tall" data-k="memo" placeholder="随手记">${esc(v.memo || '')}</textarea>` : roText(v.memo)}</div>`;
    } else {
      h += `<div class="f">${lab('有多想去')}<div class="rate" id="dPri">${[1, 2, 3].map(n => `<button type="button" data-n="${n}" aria-label="${['有点想', '很想', '一定要去'][n - 1]}"${ed ? '' : ' disabled'} title="${['有点想', '很想', '一定要去'][n - 1]}"><svg viewBox="0 0 24 24" fill="${n <= v.pri ? 'var(--coral)' : 'none'}"><use href="#i-heart"/></svg></button>`).join('')}</div></div>`;
      h += `<div class="f">${lab(why)}${ed ? `<textarea data-k="why" placeholder="是因为一部电影、一本书、一道菜，还是一张照片？">${esc(v.why || '')}</textarea>` : roText(v.why)}</div>`;
      h += `<div class="f">${lab('想什么时候去', '黄底 = 我想的 · 红线 = 推荐')}${months(v.months, v.best)}</div>`;
      h += `<div class="f">${lab('计划')}<div class="row">${ed ? `<input type="month" data-k="plan" value="${esc(v.plan || '')}" aria-label="计划出发年月" style="flex:1.3"><input type="number" data-k="days" value="${esc(v.days || '')}" min="0" max="365" placeholder="几天" aria-label="预计几天" style="flex:.7">` : `<div class="ro">${v.plan ? fmtM(v.plan) + ' 出发' : '还没定'}${v.days ? ' · 玩 ' + v.days + ' 天' : ''}</div>`}</div></div>`;
      h += `<div class="f">${lab('备忘 · 攻略', '想吃的、想看的、要提前订的…')}${ed ? `<textarea class="tall" data-k="memo" placeholder="随手记">${esc(v.memo || '')}</textarea>` : roText(v.memo)}</div>`;
    }
    const trips = [...new Set(marked().map(x => x.trip).filter(Boolean))];
    h += `<div class="f">${lab('旅程', '同一个名字的地方会连成路线')}${ed ? `<input type="text" data-k="trip" list="tripList" value="${esc(v.trip || '')}" placeholder="比如：2027 江南"><datalist id="tripList">${trips.map(t => `<option value="${esc(t)}">`).join('')}</datalist>` : roText(v.trip)}</div>`;
    h += `<div class="f">${lab('我的标签')}<div class="pills" id="dTags">${(v.tags || []).map(t => `<span class="pill${ed ? '' : ' ro'}">${esc(t)}${ed ? `<button type="button" data-t="${esc(t)}" aria-label="删掉标签">×</button>` : ''}</span>`).join('')}</div>${ed ? `<div class="row" style="margin-top:8px"><input type="text" id="dTagIn" placeholder="美食、看海、拍照…回车加上"></div>` : (v.tags || []).length ? '' : '<div class="ro none">—</div>'}</div>`;
    h += `<div class="f">${lab('链接', '攻略、相册、博客文章')}${ed ? `<input type="url" data-k="link" value="${esc(v.link || '')}" placeholder="https://">` : v.link ? `<a href="${esc(v.link)}" target="_blank" rel="noopener" style="color:var(--ink)">${esc(v.link)}</a>` : '<div class="ro none">—</div>'}</div>`;
  }
  h += `</div><div class="dfoot"><button class="chip sm" id="dFly" type="button"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="6"/><path d="M10 1v4M10 15v4M1 10h4M15 10h4"/></svg>在地图上看</button>${navigator.share || navigator.clipboard ? `<button class="chip sm" id="dLink" type="button" title="复制这个地方的链接"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 12l4-4M7 9l-2 2a3 3 0 0 0 4 4l2-2M13 11l2-2a3 3 0 0 0-4-4L9 7"/></svg>链接</button>` : ''}<span class="sp"></span><span class="saved" id="saved">${v.updated ? '改于 ' + new Date(v.updated).toLocaleDateString('zh-CN') : ''}</span></div>`;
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
    justDropped = current;
    saveItem(it); renderDetail();
    toast(it.status === 'been' ? '🚩 插上旗了' : '✈️ 加到想去');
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
function refresh() { renderMarkers(); styleProvs(); renderInfo(); renderSide(); if (current && view(current)) { highlightMarker(); } }
const refreshSoon = debounce(refresh, 120);

/* 图例开关 */
$$('#legend [data-l]').forEach(b => {
  b.classList.toggle('on', !!show[b.dataset.l]);
  b.onclick = () => { show[b.dataset.l] = !show[b.dataset.l]; b.classList.toggle('on'); LS.set('travel-show', show); renderMarkers(); };
});

/* ---------------- 自己加地点 ---------------- */
let picking = false;
function setPicking(on) {
  picking = on; $('#map').classList.toggle('picking', on); $('#pickTip').hidden = !on; $('#addHere').classList.toggle('on', on);
  if (on && isMobile()) sheet('fold');
}
$('#addHere').onclick = () => setPicking(!picking);
$('#pickCancel').onclick = () => setPicking(false);
map.on('click', e => {
  if (!picking) return;
  setPicking(false);
  addCustom(e.latlng.lat, e.latlng.lng, '');
});
function addCustom(lat, lng, name, status = 'want') {
  const html = `<div class="pop"><h4>加一个地方</h4><p>${esc(provOf(lat, lng) || '不在中国境内也可以')}</p><input id="pName" type="text" value="${esc(name)}" placeholder="这里叫什么？" style="width:100%;height:40px;border:2px solid var(--ink);border-radius:10px;padding:0 10px;background:transparent;font:16px var(--fun);color:var(--ink);margin-bottom:10px"><div class="row"><button class="btn sm flag" data-s="been" type="button">🚩 去过</button><button class="btn sm plane" data-s="want" type="button">✈️ 想去</button></div></div>`;
  const pop = L.popup({ minWidth: 230, autoPan: true, autoPanPaddingTopLeft: [10, 90] }).setLatLng([lat, lng]).setContent(html).openOn(map);
  setTimeout(() => {
    const inp = $('#pName'); if (!inp) return; inp.focus();
    $$('.pop [data-s]').forEach(b => b.onclick = () => {
      const nm = inp.value.trim(); if (!nm) { inp.focus(); toast('先写个名字'); return; }
      const id = 'u' + Date.now().toString(36);
      const it = { id, name: nm, prov: provOf(lat, lng), lat: +lat.toFixed(4), lng: +lng.toFixed(4), type: 'u', status: b.dataset.s, visits: [], tags: [], months: [] };
      justDropped = id; saveItem(it); map.closePopup(pop); refresh(); select(id);
      toast(b.dataset.s === 'been' ? '🚩 插上旗了' : '✈️ 加到想去');
    });
    inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('.pop [data-s="' + status + '"]').click(); };
  }, 50);
}

/* ---------------- 找地方 ---------------- */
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
function openSearch() {
  overlay(`<h3>找地方 ${XBTN}</h3><input id="q" type="search" placeholder="城市、景点、省份、标签…" autocomplete="off" enterkeyhint="search"><div id="qres"></div>`);
  const q = $('#q'); q.focus();
  const run = () => {
    const s = q.value.trim().toLowerCase();
    const res = $('#qres');
    if (!s) {
      const recent = marked().sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, 6);
      res.innerHTML = recent.length ? '<div class="grp">最近改过的</div>' + recent.map(v => itemRow(v)).join('') : `<p class="muted">地点库里有 ${PRESET.size} 个主要城市和景点。找不到的，可以「在网上找」或者在地图上点「加地点」。</p>`;
    } else {
      const hit = allIds().map(view).filter(v => v && (v.name.toLowerCase().includes(s) || (v.prov || '').includes(s) || v.ptags.concat(v.tags || []).some(t => t.includes(s)) || (v.intro || '').includes(s) || (v.trip || '').toLowerCase().includes(s)));
      const score = v => (v.name.toLowerCase().startsWith(s) ? 4 : v.name.toLowerCase().includes(s) ? 3 : (v.prov || '').includes(s) ? 2 : v.ptags.concat(v.tags || []).some(t => t.includes(s)) ? 1 : 0) + (v.status ? .5 : 0);
      hit.sort((a, b) => score(b) - score(a));
      res.innerHTML = hit.slice(0, 40).map(v => itemRow(v)).join('') + (editable() ? `<button class="btn ghost web" id="qWeb" type="button">在网上找「${esc(q.value.trim())}」</button>` : '') + (!hit.length && !editable() ? '<p class="muted">没找到。</p>' : '');
      if ($('#qWeb')) $('#qWeb').onclick = () => webSearch(q.value.trim());
    }
    $$('#qres .it[data-id]').forEach(el => el.onclick = () => { closeOverlay(); select(el.dataset.id, { fly: true }); });
  };
  q.addEventListener('input', debounce(run, 120));
  q.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { const f = $('#qres .it[data-id]'); if (f) f.click(); else if ($('#qWeb')) $('#qWeb').click(); } });
  run();
}
async function webSearch(s) {
  const res = $('#qres'); res.innerHTML = '<p class="muted">找找看…</p>';
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=8&accept-language=zh-CN&countrycodes=cn,hk,mo,tw&q=' + encodeURIComponent(s));
    const d = await r.json();
    if (!d.length) { res.innerHTML = '<p class="muted">网上也没找到。可以关掉这里，在地图上点「加地点」自己放。</p>'; return; }
    res.innerHTML = '<div class="grp">网上找到的（OpenStreetMap）</div>' + d.map((x, i) => `<div class="it" data-w="${i}" tabindex="0" role="button"><span class="ic">📍</span><div class="tx"><h5>${esc(x.name || x.display_name.split(',')[0])}</h5><p>${esc(x.display_name)}</p></div></div>`).join('');
    $$('#qres [data-w]').forEach(el => el.onclick = () => {
      const x = d[+el.dataset.w]; closeOverlay();
      const lat = +x.lat, lng = +x.lon;
      map.flyTo([lat, lng], 10, { duration: .8 });
      setTimeout(() => addCustom(lat, lng, x.name || x.display_name.split(',')[0]), 850);
    });
  } catch (e) { res.innerHTML = '<p class="muted">网上搜索连不上，稍后再试。</p>'; }
}
$('#search').onclick = openSearch;

/* ---------------- 掷骰子 ---------------- */
function dice() {
  const btn = $('#dice'); btn.classList.remove('roll'); void btn.offsetWidth; btn.classList.add('roll');
  let pool = marked('want'), msg = '下一站：';
  if (filt.season) pool = pool.filter(v => (v.months.length ? v.months : v.best).includes(THIS_MONTH));
  if (!pool.length) { pool = [...PRESET.values()].filter(p => !items.has(p.id)).map(p => view(p.id)); msg = '还没想好？试试 '; }
  if (!pool.length) { toast('全都去过啦 🎉'); return; }
  const w = pool.map(v => 1 + (v.pri || 0) * 2), tot = w.reduce((a, b) => a + b, 0);
  let r = Math.random() * tot, pick = pool[0];
  for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) { pick = pool[i]; break; } }
  if (pool.length > 1 && pick.id === current) pick = pool[(pool.indexOf(pick) + 1) % pool.length];
  setTimeout(() => { select(pick.id, { fly: true }); toast(msg + pick.name + '？'); }, 450);
}
$('#dice').onclick = dice;

/* ---------------- 口令 ---------------- */
$('#pen').onclick = () => {
  if (authed) {
    overlay(`<h3>已经可以编辑 ${XBTN}</h3><p>这台设备记住了口令。改动会自动保存到线上。</p><p class="muted">想退出：</p><button class="btn ghost" id="logout" type="button">在这台设备上退出</button>`);
    $('#logout').onclick = () => { key = ''; authed = false; LS.del('travel-key'); closeOverlay(); setMode(); renderSide(); toast('退出了，现在是只读'); };
    return;
  }
  overlay(`<h3>输入口令 ${XBTN}</h3><p class="muted">所有人都能看；输入口令后这台设备就能编辑（只要输一次）。</p><input id="key" type="password" autocomplete="current-password" placeholder="口令"><button class="btn" id="keyOk" type="button">好</button>`);
  const k = $('#key'); k.focus();
  const go = async () => {
    key = k.value.trim(); if (!key) return;
    try { await api('POST', 'auth'); authed = true; LS.set('travel-key', key); closeOverlay(); setMode(); renderSide(); flush(); toast('可以编辑了'); }
    catch (e) { authed = false; key = ''; toast(e.status === 401 ? '口令不对' : e.status === 429 ? '口令试错次数太多，请 15 分钟后再试' : '连不上，稍后再试'); k.select(); }
  };
  $('#keyOk').onclick = go; k.onkeydown = e => { if (e.key === 'Enter') go(); };
};

/* ---------------- 更多：导出 / 导入 / 说明 ---------------- */
$('#more').onclick = e => {
  const old = $('.menu'); if (old) { old.remove(); return; }
  const m = document.createElement('div'); m.className = 'menu'; m.setAttribute('role', 'menu');
  m.innerHTML = `<button data-a="md" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 3h9l3 3v11H4z"/><path d="M7 9h6M7 12h6M7 15h4"/></svg>导出备忘（Markdown）</button><button data-a="json" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3v9M6 8.5l4 4 4-4M4 16h12"/></svg>备份全部（JSON）</button>${editable() ? `<button data-a="import" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13V4M6 7.5l4-4 4 4M4 16h12"/></svg>从备份导入</button>` : ''}<button data-a="base" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M2.5 5.5l5-2 5 2 5-2v11l-5 2-5-2-5 2z"/><path d="M7.5 3.5v11M12.5 5.5v11"/></svg>底图：${{ paper: '纸面', road: '街道', sat: '卫星' }[base]}（点一下换）</button><button data-a="fit" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 7V3h4M17 7V3h-4M3 13v4h4M17 13v4h-4"/></svg>看全国</button><hr><button data-a="help" role="menuitem"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="7.5"/><path d="M7.8 7.8a2.3 2.3 0 1 1 3 2.2c-.6.3-.8.7-.8 1.3M10 14.2v.1"/></svg>使用说明</button>`;
  document.body.appendChild(m);
  const r = e.currentTarget.getBoundingClientRect();
  m.style.top = (r.bottom + 10) + 'px'; m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + 'px';
  setTimeout(() => document.addEventListener('click', function off(ev) { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('click', off); } }), 0);
  m.onclick = ev => {
    const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return; m.remove();
    if (a === 'md') exportMd(); if (a === 'json') exportJson(); if (a === 'import') $('#importFile').click(); if (a === 'help') help();
    if (a === 'fit') { select(null); fitChina(true); }
    if (a === 'base') { const order = ['paper', 'road', 'sat'], nb = order[(order.indexOf(base) + 1) % 3]; setBase(nb); toast('底图：' + { paper: '纸面', road: '高德街道', sat: '高德卫星' }[nb]); }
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
    if (v.link) L.push(`- 链接：${v.link}`);
    if (v.why) L.push('', (v.status === 'been' ? '**为什么去**' : '**为什么想去**'), '', v.why);
    if (v.memo) L.push('', '**备忘**', '', v.memo);
    return L.join('\n');
  };
  const st = provStats(), lit = PROVS.filter(p => st[p].been).length;
  const md = `# 我的中国足迹\n\n导出于 ${new Date().toLocaleDateString('zh-CN')} · 去过 ${b.length} 个地方 · 点亮 ${lit}/34 个省级地区 · 想去 ${w.length} 个\n\n## 🚩 去过\n\n${b.map(block).join('\n\n') || '（还没有）'}\n\n## ✈️ 想去\n\n${w.map(block).join('\n\n') || '（还没有）'}\n`;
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
  <h4>🚩 去过 · ✈️ 想去</h4><ul><li>地图上的小圆点是主要城市，小菱形是景点。点一下，选「去过」插旗，选「想去」放飞机。</li><li>每个地方都能写：为什么去 / 为什么想去、备忘、和谁、几颗星、什么时候去的（可以记好几次）。</li><li>地点库里没有的：右上角「找地方」→「在网上找」，或者底部「加地点」，在地图上点一下。</li></ul>
  <h4>旅程路线</h4><ul><li>几个地方填同一个「旅程」名字，就按时间连成虚线。去过的是黑色虚线，计划中的是蓝色虚线。</li></ul>
  <h4>省份点亮</h4><ul><li>去过的省份变红，只想去的省份变浅蓝。点省份可以只看这个省。</li></ul>
  <h4>骰子 · 海报</h4><ul><li>🎲 从「想去」里随机抽一个下一站（越想去的越容易抽到）。打开「${THIS_MONTH} 月正好」后只在当季的里面抽。</li><li>🖼 生成一张足迹海报，可以下载或分享。</li></ul>
  <h4>谁能改</h4><ul><li>所有人都能看；点 ✎ 输入口令后，这台设备就能编辑，改动自动保存。</li><li>「更多」里可以导出 Markdown 备忘和 JSON 备份。</li></ul>
  <h4>快捷键</h4><p><span class="kbd">/</span> 找地方　<span class="kbd">D</span> 掷骰子　<span class="kbd">Esc</span> 关闭</p>
  <p class="muted" style="margin-top:14px">travel ${VER} · 地图边界数据来自开源 GeoJSON，街道和卫星底图来自高德，网上搜索来自 OpenStreetMap。</p></div>`);
}

/* ---------------- 足迹海报 ---------------- */
$('#share').onclick = openPoster;
let posterTitle = LS.get('travel-poster-title', '我的中国足迹'), posterWhat = 'both';
function openPoster() {
  overlay(`<h3>足迹海报 ${XBTN}</h3><div class="pv"><canvas id="pc" width="1080" height="1440"></canvas><div class="opts"><label>标题<input type="text" id="ptitle" value="${esc(posterTitle)}" maxlength="16"></label><div class="row"><button class="chip sm" data-w="both" type="button">去过 + 想去</button><button class="chip sm" data-w="been" type="button">只放去过</button><button class="chip sm" data-w="want" type="button">只放想去</button></div><p class="muted">颜色跟着现在的皮肤走，点左上角 travel 可以换。</p><div class="row"><button class="btn" id="pdl" type="button"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3v9M6 8.5l4 4 4-4M4 16h12"/></svg>下载 PNG</button>${navigator.canShare ? '<button class="btn ghost" id="pshare" type="button">分享</button>' : ''}</div></div></div>`, 'wide');
  $('.ov .box').id = 'posterBox';
  const redraw = () => drawPoster($('#pc'));
  $('#ptitle').oninput = debounce(e => { posterTitle = e.target.value || '我的中国足迹'; LS.set('travel-poster-title', posterTitle); redraw(); }, 250);
  $$('#posterBox [data-w]').forEach(b => { b.classList.toggle('on', b.dataset.w === posterWhat); b.onclick = () => { posterWhat = b.dataset.w; $$('#posterBox [data-w]').forEach(x => x.classList.toggle('on', x === b)); redraw(); }; });
  $('#pdl').onclick = () => $('#pc').toBlob(b => { download(`travel-海报-${stamp()}.png`, b); toast('海报下载好了'); }, 'image/png');
  if ($('#pshare')) $('#pshare').onclick = () => $('#pc').toBlob(async b => {
    const file = new File([b], `travel-${stamp()}.png`, { type: 'image/png' });
    try { if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: posterTitle }); else download(file.name, b); } catch (e) { }
  }, 'image/png');
  redraw();
}
const FLAG_P = new Path2D('M8 5c5-2.6 9 2.6 14 0s7-.2 7-.2v14s-2-2.4-7 0-9-2.6-14 0z');
const PLANE_P = new Path2D('M20 3c1.8 0 2.8 2 2.8 4.5v8.3l12 7v3.4l-12-3.6v7.6l3.8 3v2.6L20 34.4l-6.6 1.4v-2.6l3.8-3v-7.6L5.2 26.2v-3.4l12-7V7.5C17.2 5 18.2 3 20 3z');
async function drawPoster(cv) {
  const W = 1080, H = 1440, c = cv.getContext('2d');
  const col = { bg: css('--bg'), paper: css('--paper'), ink: css('--ink'), muted: css('--muted'), coral: css('--coral'), sky: css('--sky'), yellow: css('--yellow'), land: css('--land'), dot: css('--dot'), hard: css('--hard') };
  const b = marked('been'), w = marked('want'), st = provStats();
  const showB = posterWhat !== 'want', showW = posterWhat !== 'been';
  const lit = PROVS.filter(p => st[p].been).length;
  const F = '"KuaiLe","ZCOOL KuaiLe","PingFang SC","Microsoft YaHei",sans-serif';
  const recentB = b.slice().sort((x, y) => lastVisit(y).localeCompare(lastVisit(x))).slice(0, 10);
  const topW = w.slice().sort((x, y) => (y.pri || 0) - (x.pri || 0)).slice(0, 10);
  const stat1 = `去过 ${b.length} 个地方 · 点亮 ${lit} / 34 个省`, stat2 = `还想去 ${w.length} 个地方`;
  const allText = posterTitle + stat1 + stat2 + '去过想去最近去过下一站travel.zenmind.club0123456789' + recentB.concat(topW).map(v => v.name).join('') + PROVS.join('');
  try { await Promise.race([document.fonts.load(`64px ${F}`, allText), new Promise(r => setTimeout(r, 3000))]); } catch (e) { }
  c.clearRect(0, 0, W, H);
  c.fillStyle = col.bg; c.fillRect(0, 0, W, H);
  c.fillStyle = col.dot; for (let y = 11; y < H; y += 24) for (let x = 11; x < W; x += 24) { c.beginPath(); c.arc(x, y, 1.6, 0, 7); c.fill(); }
  // 纸卡
  const card = (x, y, w2, h2, r, fill) => { c.fillStyle = col.hard; rr(c, x + 7, y + 8, w2, h2, r); c.fill(); c.fillStyle = fill; rr(c, x, y, w2, h2, r); c.fill(); c.lineWidth = 4; c.strokeStyle = col.ink; c.stroke(); };
  card(48, 48, W - 96, H - 96, 36, col.paper);
  // 标题
  c.fillStyle = col.ink; c.textBaseline = 'alphabetic';
  c.font = `86px ${F}`; c.fillText(posterTitle, 96, 172);
  c.font = `36px ${F}`; c.fillStyle = col.ink; c.fillText(showB ? stat1 : stat2, 98, 236);
  if (showB && showW) { c.fillStyle = col.muted; c.font = `30px ${F}`; c.fillText(stat2, 98, 284); }
  // 地图
  const mx = 80, my = 310, mw = W - 160, mh = 760;
  const merc = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const lo0 = 73, lo1 = 135.2, la0 = merc(17.5), la1 = merc(53.8);
  const sc = Math.min(mw / (lo1 - lo0), mh / ((la1 - la0) * 180 / Math.PI));
  const ox = mx + (mw - (lo1 - lo0) * sc) / 2, oy = my + (mh - (la1 - la0) * 180 / Math.PI * sc) / 2;
  const P = (lng, lat) => [ox + (lng - lo0) * sc, oy + (la1 - merc(lat)) * 180 / Math.PI * sc];
  if (GEO) {
    for (const f of GEO.features) {
      const n = f.properties.name, s = st[n] || { been: 0, want: 0 };
      const g = f.geometry, polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      c.beginPath();
      for (const p of polys) for (const ring of p) ring.forEach(([lng, lat], i) => { const [x, y] = P(lng, lat); i ? c.lineTo(x, y) : c.moveTo(x, y); });
      c.fillStyle = showB && s.been ? mix(col.coral, col.land, .55) : showW && s.want ? mix(col.sky, col.land, .3) : col.land;
      c.fill('evenodd'); c.lineJoin = 'round'; c.lineWidth = 1.6; c.strokeStyle = col.ink; c.stroke();
    }
  }
  // 路线
  c.save(); c.setLineDash([3, 12]); c.lineCap = 'round'; c.lineWidth = 3; c.strokeStyle = col.ink;
  for (const arr of tripsOf().values()) { const a = arr.filter(v => (v.status === 'been' && showB) || (v.status === 'want' && showW)); if (a.length < 2) continue; c.beginPath(); a.forEach((v, i) => { const [x, y] = P(v.lng, v.lat); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.stroke(); }
  c.restore();
  // 图钉
  const drawFlag = (x, y, s = .9) => { c.save(); c.translate(x - 7 * s, y - 38 * s); c.scale(s, s); c.lineCap = 'round'; c.lineWidth = 3; c.strokeStyle = col.ink; c.beginPath(); c.moveTo(7, 38); c.lineTo(7, 4); c.stroke(); c.fillStyle = col.coral; c.fill(FLAG_P); c.lineWidth = 2.4; c.lineJoin = 'round'; c.stroke(FLAG_P); c.restore(); };
  const drawPlane = (x, y, s = .75) => { c.save(); c.translate(x, y); c.rotate(40 * Math.PI / 180); c.scale(s, s); c.translate(-20, -20); c.fillStyle = col.sky; c.fill(PLANE_P); c.lineWidth = 2.4; c.lineJoin = 'round'; c.strokeStyle = col.ink; c.stroke(PLANE_P); c.restore(); };
  if (showW) w.forEach(v => { const [x, y] = P(v.lng, v.lat); drawPlane(x, y); });
  if (showB) b.slice().sort((x, y) => y.lat - x.lat).forEach(v => { const [x, y] = P(v.lng, v.lat); drawFlag(x, y); });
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
    if (!names.length) { c.fillStyle = col.muted; c.fillText('还没有', x + 4, yy); }
  };
  if (showB && showW) { col2(96, '最近去过', recentB, (x, y) => drawFlag(x, y + 12, .75)); col2(570, '下一站', topW, (x, y) => drawPlane(x, y - 2, .7)); }
  else if (showB) col2(96, '最近去过', recentB, (x, y) => drawFlag(x, y + 12, .75));
  else col2(96, '下一站', topW, (x, y) => drawPlane(x, y - 2, .7));
  c.font = `24px ${F}`; c.fillStyle = col.muted; c.textAlign = 'right';
  c.fillText('travel.zenmind.club · ' + new Date().toLocaleDateString('zh-CN'), W - 96, H - 82);
  c.textAlign = 'left';
}
function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
function mix(a, b, t) {
  const p = s => { const cv = document.createElement('canvas').getContext('2d'); cv.fillStyle = s; const v = cv.fillStyle; if (v[0] === '#') return [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16)); return v.match(/[\d.]+/g).slice(0, 3).map(Number); };
  const x = p(a), y = p(b); return `rgb(${x.map((v, i) => Math.round(v * t + y[i] * (1 - t))).join(',')})`;
}

/* ---------------- 键盘 ---------------- */
document.addEventListener('keydown', e => {
  const tag = (e.target.tagName || '').toLowerCase();
  if (e.key === 'Escape') { if ($('#ov')) closeOverlay(); else if ($('.menu')) $('.menu').remove(); else if (picking) setPicking(false); else if (current) select(null); return; }
  if (['input', 'textarea', 'select'].includes(tag) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === '/' || e.key === 'f') { e.preventDefault(); openSearch(); }
  else if (e.key === 'd' || e.key === 'D') dice();
});
addEventListener('online', flush);
addEventListener('resize', debounce(() => { sheet(LS.get('travel-side', 'half')); }, 200));
if ('serviceWorker' in navigator && /zenmind\.club$/.test(location.hostname)) navigator.serviceWorker.register('sw.js').catch(() => { });

refresh();
requestAnimationFrame(() => fitChina());
boot();
