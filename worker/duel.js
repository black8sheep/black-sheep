// Finished challenges: when someone plays a friend's challenge link, their result is kept here, so the friend who sent the
// link sees the comparison the next time they open it. The key is the sender's one-night scrambled ID (nightId in the game).
// Lives in the DAYS namespace under its own object name; each challenge deletes itself 60 days after its first result.
// GET  /api/duel/<night>/<c or b>/<key>  -> { p: [{ i, n, r }] }, newest first
// POST the same path { i, n, r }         -> the first result of each player stands; only the name can change
export const DUEL = /^\/api\/duel\/(\d{4}-\d\d-\d\d)\/([cb])\/([a-z0-9]{1,8})$/;
// a group round (/?g= in the game) keeps its ranking here too, under a key of exactly 8 letters, which a scrambled ID never has: room for a whole class
const KEEP = 60 * 24 * 3600 * 1000, MOST = 40, CLASS = 200, MAXBODY = 4000;
const int = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const clean = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);

// 7 prompts. Classic (c): [answer or -1, points]. Blitz (b): [points, answers...]
const okRows = (r, kind) => Array.isArray(r) && r.length === 7 && r.every(a => Array.isArray(a) && (kind === 'c' ? a.length === 2 && int(a[0], -1, 59) && int(a[1], 0, 100) : a.length >= 1 && a.length <= 61 && int(a[0], 0, 6000) && a.slice(1).every(k => int(k, 0, 59))));

export async function duelStore(storage, path, req) {
  const [, , kind, key] = path.match(DUEL);
  if (req.method === 'POST') {
    const t = await req.text(); if (t.length > MAXBODY) return json({ error: 'too long' }, 400);
    let b; try { b = JSON.parse(t); } catch (e) { return json({ error: 'bad body' }, 400); }
    const i = String((b && b.i) || ''), n = clean(b && b.n), r = b && b.r;
    if (!/^[a-z0-9]{1,8}$/.test(i) || !okRows(r, kind)) return json({ error: 'bad result' }, 400);
    const p = (await storage.get('duel')) || [], old = p.find(x => x.i === i);
    if (old) { if (!n || n === old.n) return json({ ok: 1 }); old.n = n; }
    else { if (p.length >= (key.length === 8 ? CLASS : MOST)) return json({ error: 'full' }, 400); if (!p.length) await storage.setAlarm(Date.now() + KEEP); p.unshift({ i, n, r }); }
    await storage.put('duel', p);
    return json({ ok: 1 });
  }
  if (req.method !== 'GET') return json({ error: 'method' }, 405);
  return json({ p: (await storage.get('duel')) || [] });
}
