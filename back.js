// 从 today.zenmind.club 过来时，左上角多一个「‹ 今日」，点它回 Today。直接打开这个网站的人看到的和原来一样。
// 九个工具用的是同一个文件；要改就一起改（源文件在 today 仓库 scripts/back.js）。
(function () {
  var T = 'https://today.zenmind.club/', on = document.referrer.indexOf(T) === 0;
  try { if (on) sessionStorage.setItem('from-today', '1'); else on = sessionStorage.getItem('from-today') === '1'; } catch (e) { }
  if (!on || window.top !== window) return;
  function link() {
    var a = document.createElement('a');
    a.href = T; a.title = '回到 Today'; a.setAttribute('aria-label', '回到 Today'); a.setAttribute('data-from-today', '');
    return a;
  }
  function crumb(mark, brand) {
    var a = link(), narrow = matchMedia('(max-width:560px)').matches, cs = getComputedStyle(brand);
    a.style.cssText = 'display:inline-flex;align-items:center;flex:none;box-sizing:border-box;gap:' + (narrow ? 4 : 7) + 'px;height:' + (narrow ? 40 : 38) + 'px;margin:0 ' + (narrow ? 4 : 14) + 'px 0 0;padding:0 ' + (narrow ? 5 : 11) + 'px 0 ' + (narrow ? 5 : 9) + 'px;border:1px solid var(--sy-dot,currentColor);border-radius:3px;background:var(--sy-silk,transparent);text-decoration:none;white-space:nowrap;-webkit-tap-highlight-color:transparent;font-size:' + (narrow ? 15 : 16) + 'px;line-height:1;letter-spacing:' + (narrow ? 0 : '.08em') + ';font-weight:400';
    a.style.fontFamily = 'var(--sy-song,' + cs.fontFamily + ')';
    // 颜色不写死：没有宋韵颜色的页面用顶栏自己的
    function tint(h) { a.style.color = h ? 'var(--sy-zhu,' + cs.color + ')' : 'var(--sy-ink,' + cs.color + ')'; }
    tint();
    // 左箭头 + 今日的石头 + 「今日」
    a.innerHTML = '<svg width="8" height="14" viewBox="0 0 8 14" aria-hidden="true" style="flex:none;display:block"><path d="M7 1L1 7l6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (!narrow) {
      var m = mark.cloneNode(false); m.classList.remove('sy-own'); m.removeAttribute('id'); m.style.borderRadius = '0'; m.setAttribute('aria-hidden', 'true');
      a.appendChild(m);
    }
    a.appendChild(document.createTextNode('今日'));
    a.onpointerenter = function (e) { if (e.pointerType === 'mouse') tint(1); };
    a.onpointerleave = function () { tint(); };
    if (narrow) mark.style.display = 'none'; // 手机顶栏挤，这个工具自己的图标先收起来
    brand.parentNode.insertBefore(a, brand);
    // 换配色时跟着变
    new MutationObserver(function () { setTimeout(function () { tint(); }, 60); }).observe(document.documentElement, { attributes: true });
  }
  // 找不到顶栏的页面（比如还锁着的日记）：左边缘留一个小签
  var side = null;
  function tab() {
    var a = side = link();
    a.style.cssText = 'position:fixed;left:0;top:50%;z-index:60;padding:12px 4px;margin-top:-44px;writing-mode:vertical-rl;letter-spacing:.2em;font-size:14px;line-height:1.2;background:#ddd2be;color:#23201e;border:1px solid #8f7d65;border-left:0;border-radius:0 3px 3px 0;text-decoration:none';
    a.textContent = '回今日'; document.body.appendChild(a);
  }
  function find() {
    var ms = document.querySelectorAll('.sy-mark');
    for (var i = 0; i < ms.length; i++) {
      var r = ms[i].getBoundingClientRect(), b = ms[i].closest('.brand,.logo,button,a') || ms[i].parentNode;
      if (r.width && r.top < 130 && r.left < innerWidth * .62) { if (side) side.remove(); crumb(ms[i], b); return true; }
    }
    return false;
  }
  // 要登录的工具，登录后才有顶栏：隔一会儿看一眼，出现了就换上
  function add() {
    if (find()) return;
    var n = 0, t = setInterval(function () { if (find()) return clearInterval(t); if (++n === 2) tab(); }, 700);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
})();
