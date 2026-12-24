/* zenmind 宋韵 · 配色（和 today 同六套，颜色出处在 home 仓库 dev/skins/）。放在 <head> 里，画面出来之前就套上，不会闪。
   <script src="sy/sy-skin.js" data-key="note-sy" data-fam="fun" data-after=".brand"></script>
   data-fam：fun / app / jn，决定用哪组变量对照（见 sy.css）；data-after：配色按钮放在哪个元素后面（不写就不放按钮）。 */
(function () {
  var me = document.currentScript, d = (me && me.dataset) || {};
  var KEY = d.key || 'zm-sy-skin';
  var SKINS = [['juan', '竹纸', '#e8dfce', 0], ['dai', '黛山', '#1d2631', 1], ['ying', '影青', '#d9ddd3', 0], ['song', '松壑', '#1f2821', 1], ['qiu', '秋山', '#dccfb0', 0], ['tan', '紫檀', '#2a1e20', 1]];
  var root = document.documentElement;
  root.classList.add('sy');
  if (d.fam) root.classList.add('sy-' + d.fam);
  var OLD = { mo: 'song', qi: 'tan' };   // 以前选了建盏、楚漆的，换到接替它的松壑、紫檀
  function find(id) { id = OLD[id] || id; for (var i = 0; i < SKINS.length; i++) if (SKINS[i][0] === id) return i; return 0; }
  function apply(i) {
    var k = SKINS[i]; root.dataset.skin = k[0];
    root.classList.toggle('sy-dark', !!k[3]);
    var m = document.querySelector('meta[name=theme-color]');
    if (m) m.content = k[2];
    return k;
  }
  var cur; try { cur = find(localStorage.getItem(KEY)); } catch (e) { cur = 0; }
  apply(cur);
  window.SY_SKINS = SKINS;
  window.syNextSkin = function () {
    cur = (cur + 1) % SKINS.length; var k = apply(cur);
    try { localStorage.setItem(KEY, k[0]); } catch (e) { }
    try { window.dispatchEvent(new CustomEvent('sy-skin', { detail: k[0] })); } catch (e) { }
    return k;
  };
  if (!d.after) return;
  function mount() {
    var at = document.querySelector(d.after);
    if (!at || document.querySelector('.sy-skin')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'sy-skin'; b.title = '换一套颜色';
    b.innerHTML = '<b></b><svg aria-hidden="true" viewBox="0 0 30 12"><circle cx="6" cy="6" r="5" fill="var(--sy-sheet)"/><circle cx="15" cy="6" r="5" fill="var(--sy-act)"/><circle cx="24" cy="6" r="5" fill="var(--sy-ink)"/></svg>';
    var name = function () { b.firstChild.textContent = SKINS[cur][1]; b.setAttribute('aria-label', '换一套颜色，现在是' + SKINS[cur][1]); };
    name();
    b.onclick = function () { window.syNextSkin(); name(); };
    at.after(b);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
