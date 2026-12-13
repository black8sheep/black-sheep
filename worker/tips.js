// Tips: Buy Me a Coffee tells us about each tip through a webhook, and both games tell us when someone presses a tip link.
// One Durable Object (TIPS, name "all") keeps, per day (New York date): how many tips, the amount per currency, refunds,
// and where each tip most likely came from (the last tip-link press in the 45 minutes before it: game, button, ref tag).
// No supporter names, emails or notes are ever stored.
// Routes:
//   POST /api/tips/hook          Buy Me a Coffee webhook (needs the secret BMC_WEBHOOK_SECRET; checks x-signature-sha256)
//   POST /api/tips/click         a tip-link press, sent by both games as {g, p, r, id}
//   GET  /api/tips/<YYYY-MM-DD>  one day: tips, amounts, sources, link presses, and test events (not counted as tips)
//   GET  /api/tips               every day so far, with totals

const DAY_RE = /^\d{4}-\d\d-\d\d$/;
const MATCH_MS = 45 * 60 * 1000;
const ORIGINS = new Set(['https://sleepblacksheep.org', 'https://www.sleepblacksheep.org', 'https://medconstellation.org', 'https://www.medconstellation.org']);
const tag = (s, n = 20) => String(s || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, n);
const nyDay = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
const json = (o, s = 200, extra = {}) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } });
const money = x => Math.round(Number(x) * 100) / 100;

async function hmacHex(secret, body) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, body));
  return { hex: [...sig].map(b => b.toString(16).padStart(2, '0')).join(''), b64: btoa(String.fromCharCode(...sig)) };
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export class Tips {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }

  async day(d) { return (await this.ctx.storage.get('d:' + d)) || { n: 0, amount: {}, coffees: 0, refunds: 0, refunded: {}, src: {}, tips: [], clicks: {}, test: 0 }; }

  async fetch(req) {
    const url = new URL(req.url), path = url.pathname.replace(/\/+$/, '') || '/', st = this.ctx.storage;

    if (path === '/api/tips/click' && req.method === 'POST') {
      let b; try { b = JSON.parse(await req.text()); } catch (e) { return json({ error: 'bad body' }, 400); }
      const g = tag(b && b.g, 4), p = tag(b && b.p, 12), r = tag(b && b.r) || 'direct', id = tag(b && b.id, 12);
      if (!['bs', 'cn'].includes(g) || !p) return json({ error: 'bad click' }, 400);
      const now = Date.now(), d = nyDay(now), day = await this.day(d), k = g + '/' + p;
      const total = Object.values(day.clicks).reduce((a, c) => a + c, 0);
      if (total < 5000) day.clicks[k] = (day.clicks[k] || 0) + 1;
      const recent = ((await st.get('recent')) || []).filter(c => now - c.t < MATCH_MS);
      recent.push({ t: now, g, p, r, id });
      await st.put({ ['d:' + d]: day, recent: recent.slice(-300) });
      return json({ ok: true });
    }

    if (path === '/api/tips/hook' && req.method === 'POST') {
      // the last delivery's outcome (no body, no secret) is kept so a failed setup can be diagnosed from GET /api/tips
      const note = async (status, why) => { await st.put('lastHook', { time: new Date().toISOString(), status, why }); return json({ error: why }, status); };
      const secret = String(this.env.BMC_WEBHOOK_SECRET || '').trim();
      if (!secret) return note(503, 'secret not set');
      const raw = new Uint8Array(await req.arrayBuffer());
      const got = (req.headers.get('x-signature-sha256') || req.headers.get('x-bmc-signature') || '').trim().replace(/^sha256=/i, ''), want = await hmacHex(secret, raw);
      if (!got) return note(401, 'no signature header');
      if (!(same(got.toLowerCase(), want.hex) || same(got, want.b64))) return note(401, 'signature mismatch');
      let ev; try { ev = JSON.parse(new TextDecoder().decode(raw)); } catch (e) { return json({ error: 'bad body' }, 400); }
      const eid = String(ev.event_id || (ev.data && ev.data.id) || ''), type = String(ev.type || '');
      if (eid && await st.get('e:' + eid)) return json({ ok: true, dup: true });
      const data = ev.data || {}, t = (Number(data.created_at || ev.created) || Date.now() / 1000) * 1000, d = nyDay(t), day = await this.day(d);
      const live = ev.live_mode !== false && ev.live_mode !== 'false';
      const cur = tag(data.currency, 3).toUpperCase() || 'USD', amt = money(data.amount ?? data.total_amount_charged ?? 0);
      if (!live) day.test++;
      else if (/\.refunded$/.test(type)) { day.refunds++; day.refunded[cur] = money((day.refunded[cur] || 0) + amt); }
      else if (/\.(created|started)$/.test(type)) {
        // where it came from: the latest tip-link press in the 45 minutes before the tip that no earlier tip claimed
        const recent = (await st.get('recent')) || [];
        let hit = -1; for (let i = recent.length - 1; i >= 0; i--) if (!recent[i].used && recent[i].t <= t + 60000 && t - recent[i].t < MATCH_MS) { hit = i; break; }
        const c = hit >= 0 ? recent[hit] : null; if (c) { c.used = 1; await st.put('recent', recent); }
        const src = c ? c.g + '/' + c.p + '/' + c.r : 'unknown';
        day.n++; day.amount[cur] = money((day.amount[cur] || 0) + amt); day.coffees += Number(data.coffee_count) || 0;
        day.src[src] = (day.src[src] || 0) + 1;
        if (day.tips.length < 200) day.tips.push({ time: new Date(t).toISOString(), kind: type.split('.')[0], amount: amt, currency: cur, game: c ? c.g : null, button: c ? c.p : null, ref: c ? c.r : null });
      }
      await st.put({ ['d:' + d]: day, ['e:' + (eid || crypto.randomUUID())]: 1, lastHook: { time: new Date().toISOString(), status: 200, why: (live ? 'ok ' : 'test ') + type + ' for ' + d } });
      return json({ ok: true });
    }

    if (req.method !== 'GET') { await st.put('lastHook', { time: new Date().toISOString(), status: 405, why: req.method + ' to ' + path.slice(0, 60) }); return json({ error: 'method' }, 405); }
    const m = path.match(/^\/api\/tips\/(\d{4}-\d\d-\d\d)$/);
    if (m && DAY_RE.test(m[1])) { const day = await this.day(m[1]); return json({ date: m[1], ...day }); }
    if (path === '/api/tips') {
      const all = await st.list({ prefix: 'd:' }), days = {}, total = { n: 0, amount: {}, refunds: 0 };
      for (const [k, v] of all) {
        days[k.slice(2)] = { n: v.n, amount: v.amount, refunds: v.refunds, src: v.src, clicks: v.clicks };
        total.n += v.n; total.refunds += v.refunds;
        for (const [c, a] of Object.entries(v.amount)) total.amount[c] = money((total.amount[c] || 0) + a);
      }
      return json({ total, days, lastHook: (await st.get('lastHook')) || null });
    }
    return json({ error: 'not found' }, 404);
  }
}

export async function tipsRoute(req, env) {
  const path = new URL(req.url).pathname;
  if (path !== '/api/tips' && !path.startsWith('/api/tips/')) return null;
  const o = req.headers.get('origin') || '';
  const cors = ORIGINS.has(o) ? { 'access-control-allow-origin': o, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin' } : {};
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const res = await env.TIPS.get(env.TIPS.idFromName('all')).fetch(req);
  const h = new Headers(res.headers); for (const [k, v] of Object.entries(cors)) h.set(k, v);
  return new Response(res.body, { status: res.status, headers: h });
}
