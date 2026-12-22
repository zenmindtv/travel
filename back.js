// 从 today.zenmind.club 过来时，左上角的石头变成「今日」，点它回 Today。直接打开这个网站的人看到的和原来一样。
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
    a.style.cssText = 'display:inline-flex;align-items:center;flex:none;gap:7px;min-height:44px;margin:0 ' + (narrow ? 2 : 12) + 'px 0 0;padding:0 ' + (narrow ? 0 : 13) + 'px 0 0;border:0;' + (narrow ? '' : 'border-right:1px solid color-mix(in srgb,currentColor 26%,transparent);') + 'background:none;color:inherit;text-decoration:none;white-space:nowrap;-webkit-tap-highlight-color:transparent;font-size:16px;line-height:1;letter-spacing:.08em;font-weight:400';
    a.style.fontFamily = 'var(--sy-song,' + cs.fontFamily + ')'; a.style.color = cs.color;
    var m = mark.cloneNode(false); m.classList.remove('sy-own'); m.style.borderRadius = '0'; m.setAttribute('aria-hidden', 'true');   // 回今日用 today 的石头，不用这个工具自己的图标 a.appendChild(m); if (!narrow) a.appendChild(document.createTextNode('今日')); // 手机顶栏挤，只留石头
    a.onpointerenter = function (e) { if (e.pointerType === 'mouse') a.style.color = 'var(--sy-zhu,' + cs.color + ')'; };
    a.onpointerleave = function () { a.style.color = cs.color; };
    mark.style.display = 'none'; // 石头挪到「今日」前面，不出现两块
    brand.parentNode.insertBefore(a, brand);
    // 换配色时跟着变
    new MutationObserver(function () { setTimeout(function () { a.style.color = getComputedStyle(brand).color; }, 60); }).observe(document.documentElement, { attributes: true });
  }
  // 找不到顶栏的页面（比如还锁着的日记）：左边缘留一个小签
  var side = null;
  function tab() {
    var a = side = link();
    a.style.cssText = 'position:fixed;left:0;top:50%;z-index:60;padding:12px 4px;margin-top:-36px;writing-mode:vertical-rl;letter-spacing:.2em;font-size:14px;line-height:1.2;background:#ddd2be;color:#23201e;border:1px solid #8f7d65;border-left:0;border-radius:0 3px 3px 0;text-decoration:none';
    a.textContent = '今日'; document.body.appendChild(a);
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
