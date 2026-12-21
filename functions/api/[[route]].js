// travel 的后台（Cloudflare Pages Functions + D1）。
//   GET    /api/items        所有人可看：全部标记过的地点
//   PUT    /api/items/:id    要口令：新建或修改一个地点 {data}
//   DELETE /api/items/:id    要口令：删除（软删除，数据库里还在）
//   POST   /api/auth         要口令：只检查口令对不对
// 口令放在 Cloudflare 项目的机密 TRAVEL_KEY；想给两个人各一个口令，用英文逗号隔开，比如 "abc,xyz"。
// 数据库绑定名 DB。表第一次用到时自动建好。

const MAX = 20000; // 一个地点的数据最多 2 万字

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function same(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map(s => crypto.subtle.digest('SHA-256', enc.encode(String(s || '')))));
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0;
}

async function authed(request, env) {
  const key = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.TRAVEL_KEY || !key) return false;
  let ok = false;
  for (const k of String(env.TRAVEL_KEY).split(',').map(s => s.trim()).filter(Boolean)) if (await same(key, k)) ok = true;
  return ok;
}

let ready = false;
async function setup(db) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, data TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)').run();
  ready = true;
}

export async function onRequest({ request, env, params }) {
  const [what, rawId] = [].concat(params.route || []);
  const m = request.method;
  if (!env.DB) return json({ error: '数据库没有绑定' }, 500);
  await setup(env.DB);

  if (what === 'items' && !rawId && m === 'GET') {
    const r = await env.DB.prepare('SELECT id, data, updated FROM items WHERE deleted = 0 ORDER BY updated DESC').all();
    return json({ items: (r.results || []).map(x => ({ id: x.id, updated: x.updated, data: JSON.parse(x.data) })) });
  }

  if (m === 'GET') return json({ error: 'not found' }, 404);
  if (!(await authed(request, env))) return json({ error: '口令不对' }, 401);
  if (what === 'auth' && m === 'POST') return json({ ok: true });

  const id = decodeURIComponent(rawId || '');
  if (what === 'items' && /^[\w-]{1,40}$/.test(id)) {
    if (m === 'PUT') {
      let d;
      try { d = (await request.json()).data; } catch { d = null; }
      if (!d || typeof d !== 'object' || !['been', 'want'].includes(d.status)) return json({ error: '数据不对' }, 400);
      d.id = id;
      const s = JSON.stringify(d);
      if (s.length > MAX) return json({ error: '内容太长' }, 400);
      const now = Date.now();
      await env.DB.prepare('INSERT INTO items (id, data, created, updated, deleted) VALUES (?, ?, ?, ?, 0) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated = excluded.updated, deleted = 0').bind(id, s, now, now).run();
      return json({ ok: true, updated: now });
    }
    if (m === 'DELETE') {
      await env.DB.prepare('UPDATE items SET deleted = 1, updated = ? WHERE id = ?').bind(Date.now(), id).run();
      return json({ ok: true });
    }
  }
  return json({ error: 'not found' }, 404);
}
