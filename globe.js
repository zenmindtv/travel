// 地球仪：平涂的陆地、细经纬线，一扇圆窗。拖着转，滚轮或两指放大；放大后仍在圆窗里，不会铺满页面。
// 画地图用 d3-geo（lib/geo.min.js），陆地轮廓是 Natural Earth（公有领域），中国省界沿用 china.geo.json。
'use strict';
const RAD = Math.PI / 180;
const FLAG_P = new Path2D('M0 0c4.5-2.2 7.500 2.200 12 0s6-.2 6-.2v11.500s-1.700-2-6 0-7.500-2.200-12 0z');
const land = {}; // {110, 50}
function loadLand(n) {
  return fetch(`lib/land-${n}m.json`).then(r => r.json()).then(t => { land[n] = Geo.feature(t, t.objects.land); });
}
const GRAT = Geo.geoGraticule().step([30, 30])();
// 一团地方的中心：把每个点当成球面上的方向取平均，跨日期线也不会算错
function centerOf(list) {
  let x = 0, y = 0, z = 0;
  for (const v of list) { const a = v.lng * RAD, b = v.lat * RAD; x += Math.cos(b) * Math.cos(a); y += Math.cos(b) * Math.sin(a); z += Math.sin(b); }
  if (Math.hypot(x, y, z) < 1e-6) return [118, 12];
  return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
}
function flagAt(c, x, y, s, col) {
  c.save(); c.translate(x, y); c.scale(s, s); c.lineCap = 'round'; c.lineJoin = 'round';
  c.strokeStyle = col.ink; c.lineWidth = 1.5; c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -24); c.stroke();
  c.translate(.5, -23.5); c.fillStyle = col.zhu; c.fill(FLAG_P); c.restore();
}
// 愿签：一根细绳吊着的小木牌
function tagAt(c, x, y, s, col) {
  c.save(); c.translate(x, y); c.scale(s, s); c.lineCap = 'round'; c.lineJoin = 'round';
  c.fillStyle = col.qing; c.beginPath(); c.arc(0, 0, 1.6, 0, 7); c.fill();
  c.beginPath(); c.moveTo(-5, -6); c.lineTo(-5, -19); c.lineTo(0, -23); c.lineTo(5, -19); c.lineTo(5, -6); c.closePath(); c.fill();
  c.strokeStyle = col.sheet; c.lineWidth = 1.2; c.beginPath(); c.moveTo(0, -17); c.lineTo(0, -10); c.stroke();
  c.strokeStyle = col.qing; c.lineWidth = 1; c.beginPath(); c.moveTo(0, -6); c.lineTo(0, 0); c.stroke();
  c.restore();
}
/* 画一只球。o: {cx, cy, R 圆窗半径, k 放大倍数, rot:[经,纬], col, marks, dots, routes, sel, lit:Set 省, font, fast, labels, size}
   返回画出来的点，供点选：[{id,x,y,r}] */
function drawGlobe(c, o) {
  const { cx, cy, R, k, col } = o, hits = [];
  const pr = Geo.geoOrthographic().scale((R - 1) * k).translate([cx, cy]).rotate([-o.rot[0], -o.rot[1]]).clipAngle(90).precision(o.fast ? 1 : .4)
    .clipExtent([[cx - R, cy - R], [cx + R, cy + R]]);
  const path = Geo.geoPath(pr, c);
  c.save(); c.beginPath(); c.arc(cx, cy, R, 0, 7); c.clip();
  c.fillStyle = col.sea; c.fillRect(cx - R, cy - R, R * 2, R * 2);
  c.beginPath(); path(GRAT); c.strokeStyle = col.grat; c.lineWidth = .8; c.stroke();
  const L = (!o.fast && k > 1.2 && land[50]) || land[110];
  if (L) { c.beginPath(); path(L); c.fillStyle = col.land; c.fill(); c.strokeStyle = col.coast; c.lineWidth = 1; c.lineJoin = 'round'; c.stroke(); }
  if (o.prov) {
    for (const f of o.prov) if (o.lit.has(f.name)) { c.beginPath(); path(f.geo); c.fillStyle = col.lit; c.fill(); }
    if (k > 2.2 && !o.fast) { c.beginPath(); for (const f of o.prov) path(f.geo); c.strokeStyle = col.grat; c.lineWidth = .9; c.stroke(); }
  }
  const at = v => { const p = [v.lng, v.lat]; if (Geo.geoDistance(p, o.rot) > 88 * RAD) return null; const q = pr(p); return q && Math.hypot(q[0] - cx, q[1] - cy) < R - 3 ? q : null; };
  // 旅程：沿着球面连成虚线
  c.lineCap = 'round';
  for (const r of o.routes || []) {
    c.beginPath(); path({ type: 'LineString', coordinates: r.pts });
    c.setLineDash([1.5, 6]); c.lineWidth = r.hi ? 3 : 1.8; c.strokeStyle = r.hi ? col.zhu : r.plan ? col.qing : col.ink; c.stroke(); c.setLineDash([]);
  }
  for (const v of o.dots || []) { const p = at(v); if (!p) continue; c.beginPath(); c.arc(p[0], p[1], 2.4, 0, 7); c.fillStyle = col.dot; c.fill(); hits.push({ id: v.id, x: p[0], y: p[1], r: 9, low: 1 }); }
  c.restore();
  // 圆窗的边：子母线
  c.strokeStyle = col.ring; c.lineWidth = 1.6; c.beginPath(); c.arc(cx, cy, R, 0, 7); c.stroke();
  c.lineWidth = .8; c.beginPath(); c.arc(cx, cy, R + 5, 0, 7); c.stroke();
  // 旗和愿签：南边的压在北边的上面，选中的最上
  const s = o.size || 1, pts = [];
  for (const v of o.marks || []) { const p = at(v); if (p) pts.push([v, p]); }
  pts.sort((a, b) => (a[0].id === o.sel) - (b[0].id === o.sel) || a[1][1] - b[1][1]);
  for (const [v, p] of pts) {
    const on = v.id === o.sel, z = s * (on ? 1.3 : 1);
    if (on) { c.beginPath(); c.arc(p[0], p[1], 7, 0, 7); c.strokeStyle = v.status === 'been' ? col.zhu : col.qing; c.lineWidth = 1.4; c.stroke(); }
    (v.status === 'been' ? flagAt : tagAt)(c, p[0], p[1], z, col);
    hits.push({ id: v.id, x: p[0] + (v.status === 'been' ? 6 * z : 0), y: p[1] - 13 * z, r: 16 });
  }
  if (o.labels === false) return hits;
  // 名字：放得下才写，不叠字
  c.font = o.font; c.textBaseline = 'middle'; const used = pts.map(([v, p]) => [p[0] - 5, p[1] - 24 * s, p[0] + (v.status === 'been' ? 19 : 6) * s, p[1]]);
  const own = used.length, lab = (v, p, dot) => {
    const w = c.measureText(v.name).width, h = (o.lh || 16);
    const xs = dot ? [[p[0] + 6, p[1]]] : v.status === 'been' ? [[p[0] + 21 * s, p[1] - 17 * s], [p[0] - w - 5, p[1] - 14 * s], [p[0] - w / 2, p[1] + 10 * s]] : [[p[0] + 9 * s, p[1] - 13 * s], [p[0] - w - 9 * s, p[1] - 13 * s], [p[0] - w / 2, p[1] + 10 * s]];
    for (const [x, y] of xs) {
      const b = [x - 2, y - h / 2, x + w + 2, y + h / 2];
      if ([[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].some(q => Math.hypot(q[0] - cx, q[1] - cy) > R - 2)) continue;
      if (used.some(u => b[0] < u[2] && b[2] > u[0] && b[1] < u[3] && b[3] > u[1])) continue;
      used.push(b); c.lineWidth = 3.500; c.lineJoin = 'round'; c.strokeStyle = col.halo; c.strokeText(v.name, x, y); c.fillStyle = dot ? col.mut : col.ink; c.fillText(v.name, x, y); return;
    }
  };
  for (let i = pts.length - 1; i >= 0; i--) lab(pts[i][0], pts[i][1]);
  if (!o.fast && k > 5) for (const v of o.dots || []) { const p = at(v); if (p) lab(v, p, 1); }
  return hits;
}
