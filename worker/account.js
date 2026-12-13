// Optional accounts, for players who want their stats on every device and browser.
// Sign-in is Google only for now: the page gets a Google ID token, this script checks its signature and claims,
// and hands back a session token of our own. One Durable Object ("accounts") holds every account:
//   u:<google sub>               -> { e: email, n: first name, made, seen }
//   s:<sha-256 of session token> -> { u: google sub, made }
//   h:<sub>:<game>:<night>       -> { p: night total, r: [[topic, got, of], ...] }
// Both games use it: Constellation (medconstellation.org) calls these routes across origins.
// GOOGLE_CLIENT_ID (a wrangler var) switches sign-in on; without it /api/auth/config says so and pages show no button.

const GAMES = new Set(['bs', 'cn']);
const NIGHT = /^\d{4}-\d\d-\d\d$/;
const SESSION_DAYS = 365;
const ORIGINS = new Set(['https://sleepblacksheep.org', 'https://www.sleepblacksheep.org', 'https://medconstellation.org', 'https://www.medconstellation.org']);

const cors = req => {
  const o = req.headers.get('origin');
  return ORIGINS.has(o) ? { 'access-control-allow-origin': o, 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS', 'access-control-max-age': '86400', vary: 'origin' } : {};
};
const out = (req, o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(req) } });

const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

// Google's signing keys rotate; keep them for an hour in this isolate
let KEYS = null, KEYS_AT = 0;
async function googleKeys() {
  if (KEYS && Date.now() - KEYS_AT < 3600e3) return KEYS;
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!r.ok) throw new Error('keys');
  KEYS = (await r.json()).keys || []; KEYS_AT = Date.now();
  return KEYS;
}
export async function verifyGoogle(token, clientId) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  let head, claims;
  try { head = JSON.parse(new TextDecoder().decode(b64u(parts[0]))); claims = JSON.parse(new TextDecoder().decode(b64u(parts[1]))); } catch (e) { return null; }
  if (head.alg !== 'RS256') return null;
  const jwk = (await googleKeys()).find(k => k.kid === head.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) return null;
  const now = Date.now() / 1000;
  if (claims.aud !== clientId || !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)) return null;
  if (!(claims.exp > now) || claims.iat > now + 300 || !claims.sub || claims.email_verified === false) return null;
  return { sub: String(claims.sub), email: String(claims.email || '').slice(0, 200), name: String(claims.given_name || claims.name || '').replace(/[\u0000-\u001f<>]/g, '').slice(0, 40) };
}

// one night's record from a page: a total and up to 10 items of [topic, got, of]
function cleanNight(v) {
  if (!v || !Array.isArray(v.r)) return null;
  const r = v.r.slice(0, 10).map(x => [String(x && x[0] || 'Other').replace(/[\u0000-\u001f<>]/g, '').slice(0, 40), Math.max(0, Math.min(20, Math.round(+x[1] || 0))), Math.max(1, Math.min(20, Math.round(+x[2] || 1)))]).map(x => [x[0], Math.min(x[1], x[2]), x[2]]);
  const p = Math.max(0, Math.min(10000, Math.round(+v.p || 0)));
  return r.length ? { p, r } : null;
}

export class Accounts {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  async fetch(req) {
    const url = new URL(req.url), st = this.ctx.storage, path = url.pathname;
    let b = {};
    if (req.method === 'POST') { try { b = await req.json(); } catch (e) { return out(req, { error: 'bad body' }, 400); } }
    if (path === '/api/auth/google' && req.method === 'POST') {
      // the outer worker already checked the Google token and passes what it read
      const g = b.g;
      if (!g || !g.sub) return out(req, { error: 'bad sign-in' }, 400);
      const uk = 'u:' + g.sub, u = (await st.get(uk)) || { made: Date.now() };
      u.e = g.email; u.n = g.name; u.seen = Date.now();
      const tok = hex(crypto.getRandomValues(new Uint8Array(32)));
      await st.put({ [uk]: u, ['s:' + await sha(tok)]: { u: g.sub, made: Date.now() } });
      return out(req, { tok, n: u.n, e: u.e });
    }
    // everything else needs a session
    const auth = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!/^[0-9a-f]{64}$/.test(auth)) return out(req, { error: 'signed out' }, 401);
    const sk = 's:' + await sha(auth), s = await st.get(sk);
    if (!s || Date.now() - s.made > SESSION_DAYS * 864e5) { if (s) await st.delete(sk); return out(req, { error: 'signed out' }, 401); }
    const sub = s.u, u = await st.get('u:' + sub);
    if (!u) { await st.delete(sk); return out(req, { error: 'signed out' }, 401); }
    if (path === '/api/auth/logout' && req.method === 'POST') { await st.delete(sk); return out(req, { ok: true }); }
    if (path === '/api/me' && req.method === 'DELETE') {
      // the account, every night it saved and every session it had
      const keys = [...(await st.list({ prefix: 'h:' + sub + ':' })).keys(), 'u:' + sub];
      const sess = await st.list({ prefix: 's:' });
      for (const [k, v] of sess) if (v && v.u === sub) keys.push(k);
      for (let i = 0; i < keys.length; i += 128) await st.delete(keys.slice(i, i + 128));
      return out(req, { ok: true });
    }
    if (path === '/api/me/sync' && (req.method === 'POST' || req.method === 'GET')) {
      // a page sends the nights it has; nights the account already has stay as they are (a night's first play stands);
      // the answer is every night the account has for that game
      const game = req.method === 'GET' ? url.searchParams.get('g') : b.g;
      if (!GAMES.has(game)) return out(req, { error: 'bad game' }, 400);
      const pre = 'h:' + sub + ':' + game + ':', have = await st.list({ prefix: pre });
      if (req.method === 'POST' && b.n && typeof b.n === 'object') {
        const add = {};
        for (const [d, v] of Object.entries(b.n).slice(0, 400)) {
          if (!NIGHT.test(d) || have.has(pre + d)) continue;
          const c = cleanNight(v); if (c) { add[pre + d] = c; have.set(pre + d, c); }
        }
        const ks = Object.keys(add);
        for (let i = 0; i < ks.length; i += 128) await st.put(Object.fromEntries(ks.slice(i, i + 128).map(k => [k, add[k]])));
      }
      const n = {};
      for (const [k, v] of have) n[k.slice(pre.length)] = v;
      return out(req, { n, u: { n: u.n, e: u.e } });
    }
    return out(req, { error: 'not found' }, 404);
  }
}

// routes: /api/auth/config, /api/auth/google, /api/auth/logout, /api/me, /api/me/sync
export async function accountRoute(req, env) {
  const path = new URL(req.url).pathname;
  if (!/^\/api\/(auth\/(config|google|logout)|me(\/sync)?)$/.test(path)) return null;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const cid = env.GOOGLE_CLIENT_ID || '';
  if (path === '/api/auth/config') return out(req, { google: cid });
  if (!env.ACCOUNTS) return out(req, { error: 'accounts off' }, 503);
  const stub = env.ACCOUNTS.get(env.ACCOUNTS.idFromName('accounts'));
  if (path === '/api/auth/google') {
    if (!cid) return out(req, { error: 'sign-in off' }, 503);
    let b; try { b = await req.json(); } catch (e) { return out(req, { error: 'bad body' }, 400); }
    let g = null; try { g = await verifyGoogle(b && b.credential, cid); } catch (e) { return out(req, { error: 'google unreachable' }, 502); }
    if (!g) return out(req, { error: 'sign-in failed' }, 401);
    return stub.fetch(new Request(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify({ g }) }));
  }
  return stub.fetch(req);
}
