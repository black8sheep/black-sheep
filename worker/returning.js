// Returning players. One Durable Object ("all") keeps, for each random player ID, the nights it finished (last 60 days),
// so each night's Day can count how many of its players are returning (finished any earlier night) and how many also
// finished the night before. Only counts go out in /api/scores; IDs never leave the server.
// Counts reach back to the first night the score store kept (FIRST): the first time they're needed, this object reads
// every kept night's IDs once and fills in each night's counts.

const FIRST = '2026-12-03';
const KEEP_DAYS = 60;
const DAY = 864e5;
const isoDay = t => new Date(t).toISOString().slice(0, 10);
const shift = (d, k) => isoDay(new Date(d + 'T12:00:00Z').getTime() + k * DAY);
const json = o => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
const call = (stub, path, body) => stub.fetch('https://do' + path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());

export const seenStub = env => env.SEEN.get(env.SEEN.idFromName('all'));
export const dayStub = (env, d) => env.DAYS.get(env.DAYS.idFromName(d));
export { call as internalCall };

export class Seen {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (!(await this.ctx.storage.get('filled'))) await this.ctx.blockConcurrencyWhile(() => this.fill());
    if (path === '/fill') return json({ ok: 1 });
    if (path === '/mark') {
      // a player finished night d for the first time: record it, and say whether they're returning and were here the night before
      const { id, d } = await req.json();
      const key = 's:' + id, nights = (await this.ctx.storage.get(key)) || [];
      const ret = nights.some(x => x < d), prev = nights.includes(shift(d, -1));
      if (!nights.includes(d)) nights.push(d);
      await this.ctx.storage.put(key, nights.sort());
      return json({ ret, prev });
    }
    return json({ error: 'path' });
  }

  // once: read every kept night's IDs, record them, and give each night its counts
  async fill() {
    const today = isoDay(Date.now()), start = [FIRST, shift(today, -KEEP_DAYS)].sort()[1], ids = {}, by = {};
    for (let d = start; d <= shift(today, 1); d = shift(d, 1)) {
      by[d] = (await call(dayStub(this.env, d), '/ids')).ids || [];
      for (const id of by[d]) (ids[id] = ids[id] || []).push(d);
    }
    const put = {};
    for (const [id, nights] of Object.entries(ids)) put['s:' + id] = nights;
    const keys = Object.keys(put);
    for (let i = 0; i < keys.length; i += 128) await this.ctx.storage.put(Object.fromEntries(keys.slice(i, i + 128).map(k => [k, put[k]])));
    for (const [d, list] of Object.entries(by)) {
      if (!list.length) continue;
      const before = new Set(by[shift(d, -1)] || []), after = new Set(by[shift(d, 1)] || []);
      await call(dayStub(this.env, d), '/set', {
        ret: list.filter(id => ids[id][0] < d),
        back: list.filter(id => before.has(id)),
        kept: list.filter(id => after.has(id)),
        all: list
      });
    }
    await this.ctx.storage.put('filled', 1);
    await this.ctx.storage.setAlarm(Date.now() + DAY);
  }

  // daily: forget nights older than 60 days, and IDs with none left
  async alarm() {
    const old = shift(isoDay(Date.now()), -KEEP_DAYS), drop = [], put = {};
    for (const [k, nights] of await this.ctx.storage.list({ prefix: 's:' })) {
      const keep = nights.filter(x => x >= old);
      if (!keep.length) drop.push(k); else if (keep.length < nights.length) put[k] = keep;
    }
    for (let i = 0; i < drop.length; i += 128) await this.ctx.storage.delete(drop.slice(i, i + 128));
    const keys = Object.keys(put);
    for (let i = 0; i < keys.length; i += 128) await this.ctx.storage.put(Object.fromEntries(keys.slice(i, i + 128).map(k => [k, put[k]])));
    await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}

// Day's side, used inside Day.fetch for the internal paths (/ids, /set, /kept) and after a new player is counted.
// rv = { ret, back, kept }: returning players, players who also finished the night before, players who came back the next night.
// Flags c:<id> and k:<id> make sure no player is counted twice in rv, whichever of the fill and a live finish gets there first.
export async function dayInternal(storage, path, req) {
  if (path === '/ids') {
    const ids = [...(await storage.list({ prefix: 'p:' })).keys()].map(k => k.slice(2));
    return json({ ids });
  }
  const b = await req.json();
  if (path === '/set') {
    const put = { rv: { ret: b.ret.length, back: b.back.length, kept: b.kept.length } };
    for (const id of b.all) put['c:' + id] = 1;
    for (const id of b.kept) put['k:' + id] = 1;
    const keys = Object.keys(put);
    for (let i = 0; i < keys.length; i += 128) await storage.put(Object.fromEntries(keys.slice(i, i + 128).map(k => [k, put[k]])));
    return json({ ok: 1 });
  }
  if (path === '/kept') {
    // a player of this night came back the next night
    const k = 'k:' + b.id;
    if (!(await storage.get(k))) { const rv = (await storage.get('rv')) || { ret: 0, back: 0, kept: 0 }; rv.kept++; await storage.put({ rv, [k]: 1 }); }
    return json({ ok: 1 });
  }
  return json({ error: 'path' });
}

// after a new player is counted on night d: ask Seen whether they're returning, then count them once
export async function countReturning(env, storage, id, d) {
  try {
    const r = await call(seenStub(env), '/mark', { id, d });
    const c = 'c:' + id;
    if (await storage.get(c)) return;
    const rv = (await storage.get('rv')) || { ret: 0, back: 0, kept: 0 };
    if (r.ret) rv.ret++;
    if (r.prev) rv.back++;
    await storage.put({ rv, [c]: 1 });
    if (r.prev) await call(dayStub(env, shift(d, -1)), '/kept', { id });
  } catch (e) {}
}

// the counts that go out with a night's scores (only counts, no IDs)
export async function returningFields(env, storage, n) {
  let rv = await storage.get('rv');
  if (!rv && n) { try { await call(seenStub(env), '/fill'); } catch (e) {} rv = await storage.get('rv'); }
  rv = rv || { ret: 0, back: 0, kept: 0 };
  return { new: Math.max(0, n - rv.ret), ret: rv.ret, back: rv.back, kept: rv.kept, since: FIRST };
}
