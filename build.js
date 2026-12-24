// 发布时由 Cloudflare 自动运行：把网站文件放进 dist/。后台在 functions/（Cloudflare 自动识别，不用放进 dist）。
// 不需要手动运行，也不需要修改。
const fs = require('fs');
const OUT = 'dist';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const f of ['index.html', 'app.js', 'places.js', 'globe.js', 'china.geo.json', 'sw.js', 'back.js', '_headers', 'robots.txt', 'sitemap.xml', 'og.jpg', 'icon.svg', 'apple-touch-icon.png', 'favicon-32.png']) fs.copyFileSync(f, `${OUT}/${f}`);
fs.cpSync('.well-known', `${OUT}/.well-known`, { recursive: true });
fs.cpSync('fonts', `${OUT}/fonts`, { recursive: true });
fs.cpSync('sy', `${OUT}/sy`, { recursive: true });
fs.cpSync('lib', `${OUT}/lib`, { recursive: true });
console.log('完成 → dist/');
