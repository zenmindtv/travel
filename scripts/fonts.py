#!/usr/bin/env python3
"""重新切站酷快乐体（在仓库根目录运行：python3 -I scripts/fonts.py）

为什么这样切：
- 界面上的字（按钮、提示、空墙文案……）单独做成一个小文件 ui-*.woff2（约 40KB），打开页面只下它和 ASCII 那块；
- 其余 6000 多个字仍按字频分段（scripts/src/bands.json），每段再切成 ≤80 字的小块（约 10KB），
  纸条上写了哪个字才下载哪一小块，不再一次拉下 50–75KB 的大块；
- 文件名带内容指纹，Cloudflare 上可以放心长期缓存（见 _headers）。
改了页面、app.js 或 places.js 里的文字以后重跑一次，界面字就会自动跟上。
需要：pip install fonttools brotli
"""
import glob, hashlib, json, os, re, sys
from fontTools.ttLib import TTFont
from fontTools import subset
from fontTools.merge import Merger

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'scripts', 'src')
OUT = os.path.join(ROOT, 'fonts', 'kuaile')
FULL = os.path.join(SRC, 'kuaile-full.woff2')
BANDS = os.path.join(SRC, 'bands.json')
PIECE = 80

def prepare_source():
    """第一次运行：把旧的 21 块 k*.woff2 合成一个完整字体，并记下字频分段。"""
    if os.path.exists(FULL) and os.path.exists(BANDS):
        return
    os.makedirs(SRC, exist_ok=True)
    parts, bands = [], []
    for f in sorted(glob.glob(os.path.join(OUT, 'k0*.woff2'))):
        t = TTFont(f)
        bands.append(sorted(t.getBestCmap().keys()))
        t.flavor = None
        p = f'/tmp/_kl_{os.path.basename(f)}.ttf'
        t.save(p); parts.append(p)
    if not parts:
        sys.exit('找不到源字体')
    m = Merger().merge(parts)
    m.flavor = 'woff2'
    m.save(FULL)
    json.dump(bands, open(BANDS, 'w'))

def ui_chars():
    # 界面、脚本和地点库里出现的字都放进 ui 那一块，打开页面一次就够
    s = ''.join(open(os.path.join(ROOT, f), encoding='utf-8').read() for f in ('index.html', 'app.js', 'places.js'))
    s = re.sub(r'/\*[\s\S]*?\*/', '', s)
    s = re.sub(r'<!--[\s\S]*?-->', '', s)
    s = re.sub(r'(^|[\s;{}])//[^\n]*', r'\1', s)
    s += '0123456789年月日 · 条' + '，。、：；？！“”‘’（）《》【】…—～'
    return {ord(c) for c in s if ord(c) > 0x7e}

def cut(cps, name):
    f = TTFont(FULL, recalcTimestamp=False)  # 不改时间戳：内容不变，文件名就不变
    o = subset.Options()
    o.flavor = 'woff2'; o.layout_features = ['*']; o.notdef_outline = True
    o.drop_tables += ['DSIG']
    s = subset.Subsetter(o); s.populate(unicodes=cps); s.subset(f)
    tmp = os.path.join(OUT, '_tmp.woff2')
    f.flavor = 'woff2'; f.save(tmp)
    h = hashlib.sha1(open(tmp, 'rb').read()).hexdigest()[:8]
    fn = f'{name}-{h}.woff2'
    os.replace(tmp, os.path.join(OUT, fn))
    return fn

def ranges(cps):
    cps = sorted(cps); out = []; i = 0
    while i < len(cps):
        j = i
        while j + 1 < len(cps) and cps[j + 1] == cps[j] + 1: j += 1
        out.append(f'U+{cps[i]:X}' if i == j else f'U+{cps[i]:X}-{cps[j]:X}')
        i = j + 1
    return ','.join(out)

def main():
    prepare_source()
    have = set(TTFont(FULL).getBestCmap().keys())
    bands = json.load(open(BANDS))
    ui = ui_chars() & have
    for f in glob.glob(os.path.join(OUT, '*.woff2')):
        os.remove(f)
    faces = []
    # 0 段：ASCII 和常用标点（数字、英文、日期都在这里）
    b0 = set(bands[0])
    faces.append((cut(sorted(b0), 'a'), sorted(b0)))
    ui -= b0
    n = 0
    for band in bands[1:]:
        rest = [c for c in band if c not in ui and c not in b0]
        for k in range(0, len(rest), PIECE):
            piece = rest[k:k + PIECE]
            faces.append((cut(piece, f's{n:03d}'), piece)); n += 1
    uifile = cut(sorted(ui), 'ui')
    faces.append((uifile, sorted(ui)))
    css = ['/* 站酷快乐体 ZCOOL KuaiLe（SIL OFL 开源可商用）。由 scripts/fonts.py 生成，不要手改。',
           '   ui-*：界面上的字；a-*：ASCII 与常用标点；s***：其余汉字按字频切成小块，用到哪块下哪块。 */']
    for fn, cps in faces:
        css.append('@font-face{font-family:"KuaiLe";src:url(%s) format("woff2");font-display:swap;unicode-range:%s}' % (fn, ranges(cps)))
    open(os.path.join(OUT, 'kuaile.css'), 'w', encoding='utf-8').write('\n'.join(css) + '\n')
    # 预加载界面字体
    p = os.path.join(ROOT, 'index.html')
    h = open(p, encoding='utf-8').read()
    tag = '<link rel="preload" href="fonts/kuaile/%s" as="font" type="font/woff2" crossorigin><link rel="preload" href="fonts/kuaile/%s" as="font" type="font/woff2" crossorigin><!--font-preload-->' % (uifile, faces[0][0])
    h2 = re.sub(r'(<link rel="preload"[^\n]*?)?<!--font-preload-->', tag, h, count=1)
    open(p, 'w', encoding='utf-8').write(h2)
    tot = sum(os.path.getsize(os.path.join(OUT, f)) for f, _ in faces)
    print(f'{len(faces)} 个文件，共 {tot // 1024}KB；界面字 {len(ui)} 个 → {uifile} {os.path.getsize(os.path.join(OUT, uifile)) // 1024}KB')

main()
