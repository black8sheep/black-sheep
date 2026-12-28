// Optional accounts, for players who want their stats on every device and browser.
// Sign-in is Google only for now: the page gets a Google ID token, this script checks its signature and claims,
// and hands back a session token of our own. One Durable Object ("accounts") holds every account:
//   u:<google sub>               -> { e: email, n: first name, pn: player name (the player's own choice, used in both games), made, seen, pr: public tag, only while they show it }
//   r:<public tag>               -> google sub; a night's scores keep the tag, so turning the name off hides it everywhere at once
//   s:<sha-256 of session token> -> { u: google sub, made }
//   h:<sub>:<game>:<night>       -> { p: night total, r: [[topic, got, of], ...] }
//   i:<sub>:<game>              -> [player ID of each browser signed in here, first one first], so a player's own links are theirs on all of them
//   p:<sub>:<game>:<endpoint id> -> { e: push endpoint, hr: local hour, tz: time zone, last: local date last sent }
//   a:<game>:<endpoint id>     -> the same, for a browser that is not signed in (keyed only by its push address)
//   g:<sub>:<game>             -> { v: version, at, d: the saved progress of a game that is not nightly (Gram Slam), as that game wrote it }
//   vapid                        -> { pub: raw public key (base64url), jwk: private key } made on first use
// All the games use it: Constellation (medconstellation.org) and Gram Slam (gramslam.org) call these routes across origins.
// They share one Google client, so it is one account for all three games.
// GOOGLE_CLIENT_ID (a wrangler var) switches sign-in on; without it /api/auth/config says so and pages show no button.

const GAMES = new Set(['bs', 'cn']);
const SAVES = new Set(['gs']), SAVE_MAX = 60000; // games that keep one saved run instead of nights
const NIGHT = /^\d{4}-\d\d-\d\d$/;
const SESSION_DAYS = 365;
const ORIGINS = new Set(['https://sleepblacksheep.org', 'https://www.sleepblacksheep.org', 'https://medconstellation.org', 'https://www.medconstellation.org', 'https://gramslam.org', 'https://www.gramslam.org']);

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
async function googleKeys(kid) {
  // a key we haven't seen means Google has rotated: fetch again, at most once a minute
  if (KEYS && Date.now() - KEYS_AT < (KEYS.some(k => k.kid === kid) ? 3600e3 : 60e3)) return KEYS;
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!r.ok) throw new Error('keys');
  KEYS = (await r.json()).keys || []; KEYS_AT = Date.now();
  return KEYS;
}
export async function verifyGoogle(token, clientIds) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  let head, claims;
  try { head = JSON.parse(new TextDecoder().decode(b64u(parts[0]))); claims = JSON.parse(new TextDecoder().decode(b64u(parts[1]))); } catch (e) { return null; }
  if (head.alg !== 'RS256') return null;
  const jwk = (await googleKeys(head.kid)).find(k => k.kid === head.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) return null;
  const now = Date.now() / 1000;
  if (!clientIds.includes(claims.aud) || !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)) return null;
  if (!(claims.exp > now) || claims.iat > now + 300 || !claims.sub || claims.email_verified === false) return null;
  return { sub: String(claims.sub), email: String(claims.email || '').slice(0, 200), name: String(claims.given_name || claims.name || '').replace(/[\u0000-\u001f<>]/g, '').slice(0, 40) };
}

// ---------- daily reminder: web push with no payload, so nothing needs encrypting; each game's sw.js shows a fixed note ----------
// the only cost is a signed VAPID header. The contact Apple and Google ask for is the games' pen-name inbox.
const VAPID_SUB = 'mailto:blacksheepgames@proton.me';
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[\w-]+\.notify\.windows\.com$/, /^([\w-]+\.)*push\.apple\.com$/];
const pushOk = e => { try { const u = new URL(e); return u.protocol === 'https:' && e.length < 1000 && PUSH_HOSTS.some(r => r.test(u.hostname)); } catch (x) { return false; } };
const b64e = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const zoneOk = tz => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch (e) { return false; } };
// the player's local date and hour right now
function localNow(tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { d: `${p.year}-${p.month}-${p.day}`, h: +p.hour };
}

// one night's record from a page: a total and up to 10 items of [topic, got, of]
function cleanNight(v) {
  if (!v || !Array.isArray(v.r)) return null;
  const r = v.r.slice(0, 10).map(x => [String(x && x[0] || 'Other').replace(/[\u0000-\u001f<>]/g, '').slice(0, 40), Math.max(0, Math.min(20, Math.round(+x[1] || 0))), Math.max(1, Math.min(20, Math.round(+x[2] || 1)))]).map(x => [x[0], Math.min(x[1], x[2]), x[2]]);
  const p = Math.max(0, Math.min(10000, Math.round(+v.p || 0)));
  // a night with no topics is one played before stats existed: its points still count
  const a = cleanAns(v.a);
  return a ? { p, r, a } : { p, r };
}
// the player's own answers that night, so the review can show them on any device:
// h = prompt-set hash, r = [[answer index or star mask, points or star count], ...], t = typed text not in the bank (Black Sheep)
const ansNum = x => { x = Math.round(+x); return Number.isFinite(x) ? Math.max(-1, Math.min(1e6, x)) : 0; };
const ansPairs = r => Array.isArray(r) ? r.slice(0, 10).map(x => Array.isArray(x) ? [ansNum(x[0]), ansNum(x[1])] : [0, 0]) : [];
const ansText = (x, n) => String(x || '').replace(/[\u0000-\u001f<>]/g, '').slice(0, n);
// d = duels that night: k = friend or room, n = their name, m = my answers, o = theirs, s = 1 when theirs fit these prompts
function cleanAns(a) {
  if (!a || typeof a !== 'object') return null;
  const o = { h: String(a.h || '').replace(/[^a-z0-9]/g, '').slice(0, 16) };
  if (Array.isArray(a.q) && a.q.length) o.q = a.q.slice(0, 10).map(x => String(x || '').replace(/[^a-z0-9]/g, '').slice(0, 16));
  const r = ansPairs(a.r);
  if (r.length) { o.r = r; if (Array.isArray(a.t) && a.t.some(Boolean)) o.t = a.t.slice(0, 10).map(x => ansText(x, 60)); }
  const d = (Array.isArray(a.d) ? a.d.slice(0, 40) : []).map(e => e && typeof e === 'object' ? { k: String(e.k || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 16), n: ansText(e.n, 20), m: ansPairs(e.m), o: ansPairs(e.o), s: e.s ? 1 : 0 } : null).filter(e => e && e.k && e.m.length && e.o.length);
  if (d.length) o.d = d;
  return o.r || o.d ? o : null;
}
// two copies of a night's answers: the first solo play stays, duels add up by key
function mergeAns(x, y) {
  if (!x) return y; if (!y) return x;
  const o = { ...x };
  if (!(o.r && o.r.length) && y.r && y.r.length) { o.r = y.r; if (y.t) o.t = y.t; else delete o.t; o.h = y.h; if (y.q) o.q = y.q; }
  if (!o.q && y.q && y.h === o.h) o.q = y.q;
  const d = [...(o.d || [])]; for (const e of y.d || []) if (!d.some(f => f.k === e.k)) d.push(e);
  if (d.length) o.d = d.slice(0, 40);
  return o;
}

// A player name can be public, so the plainly offensive ones are refused. The list is rot13 to keep it out of sight. ANY: refused
// anywhere in the name. WORD: only as a word of its own, because each sits inside real names (Akshita, Nazir, Siriporn) or words
const rot = w => w.replace(/[a-z]/g, c => String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97)), stretch = w => [...rot(w)].map(c => c + '+').join('');
const ANY = new RegExp('shpx phag avttre avttn snttbg ovgpu juber fyhg chffl cravf uvgyre ergneq genaal nffubyr qvyqb jrgonpx oybjwbo zbgureshpxre ohyyfuvg fuvgurnq'.split(' ').map(stretch).join('|'));
const WORD = new RegExp('^(' + 'fuvg nff phz pbpx gvgf snt encr encvfg anmv cbea jnax wvmm puvax tbbx fcvp nabalzbhf lbh nqzva'.split(' ').map(stretch).join('|') + ')$');
export function nameOk(n) {
  const t = n.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[013457@$!]/g, c => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' })[c]);
  const all = t.replace(/[^a-z]/g, '');
  return !ANY.test(all) && !WORD.test(all) && !t.split(/[^a-z]+/).some(w => WORD.test(w));
}

export class Accounts {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  async fetch(req) {
    const url = new URL(req.url), st = this.ctx.storage, path = url.pathname;
    let b = {};
    if (req.method === 'POST') { try { b = await req.json(); } catch (e) { return out(req, { error: 'bad body' }, 400); } }
    if (path === '/api/push/key') return out(req, { k: (await this.vapid()).pub });
    if (path === '/api/auth/count') {
      // how many accounts exist and the day each was made; nothing that names anyone
      const days = {}; let n = 0;
      for (const [, u] of await st.list({ prefix: 'u:' })) { n++; const d = new Date(u.made || 0).toISOString().slice(0, 10); days[d] = (days[d] || 0) + 1; }
      const play = {};
      for (const k of (await st.list({ prefix: 'h:' })).keys()) { const [, sub, game] = k.split(':'); (play[game] = play[game] || new Set()).add(sub); }
      const games = {}; for (const g in play) games[g] = play[g].size;
      return out(req, { n, days, games });
    }
    if (path === '/internal/push-run' && req.method === 'POST') return out(req, await this.pushRun(Math.max(0, b.skip | 0)));
    if (path === '/api/push/anon' && req.method === 'POST') {
      // a signed-out browser's reminder: on (or a new hour), off, or done (it finished tonight, so skip today's).
      // The push address is the only key, and only the browser that holds it knows it.
      if (!GAMES.has(b.g) || !pushOk(b.e)) return out(req, { error: 'bad reminder' }, 400);
      const k = 'a:' + b.g + ':' + (await sha(b.e)).slice(0, 16);
      if (!b.on) { await st.delete(k); return out(req, { ok: true, on: false }); }
      const hr = Math.round(+b.hr), tz = String(b.tz || 'UTC').slice(0, 60);
      if (!(hr >= 0 && hr <= 23) || !zoneOk(tz)) return out(req, { error: 'bad time' }, 400);
      const old = await st.get(k), today = localNow(tz).d;
      await st.put(k, { e: b.e, hr, tz, last: b.done === true ? today : old && old.hr === hr ? old.last : '' });
      return out(req, { ok: true, on: true });
    }
    if (path === '/api/auth/google' && req.method === 'POST') {
      // the outer worker already checked the Google token and passes what it read
      const g = b.g;
      if (!g || !g.sub) return out(req, { error: 'bad sign-in' }, 400);
      const uk = 'u:' + g.sub, u = (await st.get(uk)) || { made: Date.now() };
      u.e = g.email; u.n = g.name; u.seen = Date.now();
      const tok = hex(crypto.getRandomValues(new Uint8Array(32)));
      await st.put({ [uk]: u, ['s:' + await sha(tok)]: { u: g.sub, made: Date.now() } });
      return out(req, { tok, n: u.n, e: u.e, pn: u.pn || '', pr: u.pr || '' });
    }
    if (path === '/api/names') {
      // the player names behind up to 100 public tags (asked by the score servers); a tag exists only while its player shows their name
      const names = {}, tags = (url.searchParams.get('r') || '').split(',').filter(r => /^[0-9a-f]{32}$/.test(r)).slice(0, 100);
      const subs = await st.get(tags.map(r => 'r:' + r)), us = await st.get([...subs.values()].map(x => 'u:' + x));
      for (const r of tags) { const u = us.get('u:' + subs.get('r:' + r)); if (u && u.pr === r && u.pn) names[r] = u.pn; }
      return out(req, { names });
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
      const keys = [...(await st.list({ prefix: 'h:' + sub + ':' })).keys(), ...(await st.list({ prefix: 'p:' + sub + ':' })).keys(), ...(await st.list({ prefix: 'i:' + sub + ':' })).keys(), ...(await st.list({ prefix: 'g:' + sub + ':' })).keys(), 'u:' + sub, ...(u.pr ? ['r:' + u.pr] : [])];
      const sess = await st.list({ prefix: 's:' });
      for (const [k, v] of sess) if (v && v.u === sub) keys.push(k);
      for (let i = 0; i < keys.length; i += 128) await st.delete(keys.slice(i, i + 128));
      return out(req, { ok: true });
    }
    if (path === '/api/me/name' && req.method === 'POST') {
      // the player's own name; without one there is nothing to show, so an empty name also turns the public one off
      const n = String(b.n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
      if (n && !nameOk(n)) return out(req, { error: 'name' }, 400);
      const first = !u.pn;
      // a first player name is public unless this player has turned it off; names chosen before this stay as they were
      if (n && first && !u.hide && !u.pr) { u.pr = hex(crypto.getRandomValues(new Uint8Array(16))); await st.put('r:' + u.pr, sub); }
      if (n) u.pn = n; else { delete u.pn; if (u.pr) { await st.delete('r:' + u.pr); delete u.pr; } }
      await st.put('u:' + sub, u);
      return out(req, { pn: u.pn || '', pr: u.pr || '' });
    }
    if (path === '/api/me/public' && req.method === 'POST') {
      // show or hide this player's name in the nightly ranking, in both games
      if (b.on && !u.pn) return out(req, { error: 'no name' }, 400);
      if (b.on) delete u.hide; else u.hide = 1; // remembered, so a new name never turns it back on
      if (b.on && !u.pr) { u.pr = hex(crypto.getRandomValues(new Uint8Array(16))); await st.put({ ['u:' + sub]: u, ['r:' + u.pr]: sub }); }
      else {
        if (!b.on && u.pr) { await st.delete('r:' + u.pr); delete u.pr; }
        await st.put('u:' + sub, u);
      }
      return out(req, { pr: u.pr || '' });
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
          // a night's first full record stands; a points-only night gives way to a full one from another browser
          const old = have.get(pre + d);
          if (!NIGHT.test(d)) continue;
          // answers and duels can catch up later on a night the account already has
          if (old && v) { const a = cleanAns(v.a); if (a) { const m = mergeAns(old.a, a); if (JSON.stringify(m) !== JSON.stringify(old.a)) { const c = { ...old, a: m }; add[pre + d] = c; have.set(pre + d, c); } } }
          const cur = have.get(pre + d);
          if (cur && (cur.r.length || !(v && Array.isArray(v.r) && v.r.length))) continue;
          const c = cleanNight(v); if (c) { if (cur && cur.a) c.a = mergeAns(c.a, cur.a); add[pre + d] = c; have.set(pre + d, c); }
        }
        const ks = Object.keys(add);
        for (let i = 0; i < ks.length; i += 128) await st.put(Object.fromEntries(ks.slice(i, i + 128).map(k => [k, add[k]])));
      }
      const ik = 'i:' + sub + ':' + game, ids = (await st.get(ik)) || [];
      if (typeof b.i === 'string' && /^[a-z0-9]{4,12}$/.test(b.i) && !ids.includes(b.i)) {
        if (ids.length >= 12) ids.splice(1, 1); // the first stays: it is the one new links carry
        ids.push(b.i); await st.put(ik, ids);
      }
      const n = {};
      for (const [k, v] of have) n[k.slice(pre.length)] = v;
      return out(req, { n, i: ids, u: { n: u.n, e: u.e, pn: u.pn || '', pr: u.pr || '' } });
    }
    if (path === '/api/me/save' && (req.method === 'POST' || req.method === 'GET')) {
      // one saved run per game. A page says which version it last saw; if another device has saved since, nothing is written
      // and the newer copy comes back, so the page can sort it out
      const game = req.method === 'GET' ? url.searchParams.get('g') : b.g;
      if (!SAVES.has(game)) return out(req, { error: 'bad game' }, 400);
      const k = 'g:' + sub + ':' + game, old = (await st.get(k)) || { v: 0, at: 0, d: null }, who = { n: u.n, e: u.e, pn: u.pn || '', pr: u.pr || '' };
      if (req.method === 'GET') return out(req, { ...old, u: who });
      if (!b.d || typeof b.d !== 'object' || Array.isArray(b.d) || JSON.stringify(b.d).length > SAVE_MAX) return out(req, { error: 'bad save' }, 400);
      if (Math.round(+b.v || 0) !== old.v) return out(req, { ...old, u: who, error: 'newer' }, 409);
      const now = { v: old.v + 1, at: Date.now(), d: b.d }; await st.put(k, now);
      return out(req, { v: now.v, at: now.at, u: who });
    }
    if (path === '/api/me/push' && req.method === 'POST') {
      // turn this device's reminder on (or change its hour) or off; up to 5 devices per game
      if (!GAMES.has(b.g) || !pushOk(b.e)) return out(req, { error: 'bad reminder' }, 400);
      const pre = 'p:' + sub + ':' + b.g + ':', k = pre + (await sha(b.e)).slice(0, 16);
      if (!b.on) { await st.delete(k); return out(req, { ok: true, on: false }); }
      const hr = Math.round(+b.hr), tz = String(b.tz || 'UTC').slice(0, 60);
      if (!(hr >= 0 && hr <= 23) || !zoneOk(tz)) return out(req, { error: 'bad time' }, 400);
      const have = await st.list({ prefix: pre });
      if (!have.has(k) && have.size >= 5) await st.delete([...have.keys()][0]);
      const old = have.get(k);
      await st.put(k, { e: b.e, hr, tz, last: b.done === true ? localNow(tz).d : old && old.hr === hr ? old.last : '' }); // done: finished tonight, in either mode
      return out(req, { ok: true, on: true });
    }
    return out(req, { error: 'not found' }, 404);
  }

  async vapid() {
    let v = await this.ctx.storage.get('vapid');
    if (!v) {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      v = { pub: b64e(await crypto.subtle.exportKey('raw', kp.publicKey)), jwk: await crypto.subtle.exportKey('jwk', kp.privateKey) };
      await this.ctx.storage.put('vapid', v);
    }
    return v;
  }

  // every hour (cron): remind each device whose chosen hour it is, once a day, unless that player already played today
  async pushRun(skip = 0) {
    const st = this.ctx.storage, v = await this.vapid(), subs = new Map([...await st.list({ prefix: 'p:' }), ...await st.list({ prefix: 'a:' })]);
    const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const jwts = {}, now = Math.floor(Date.now() / 1000), stats = { due: 0, sent: 0, gone: 0, failed: 0, left: 0 };
    const jwt = async aud => {
      if (jwts[aud]) return jwts[aud];
      const enc = o => b64e(new TextEncoder().encode(JSON.stringify(o)));
      const body = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud, exp: now + 12 * 3600, sub: VAPID_SUB });
      return (jwts[aud] = body + '.' + b64e(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(body))));
    };
    const due = [];
    for (const [k, p] of subs) {
      const [kind, sub, game] = k.split(':'), t = localNow(p.tz);
      if (t.h !== p.hr || p.last === t.d) continue;
      // signed in: skip if the account saved tonight; signed out: the browser set last when it finished
      if (kind === 'p' && await st.get('h:' + sub + ':' + game + ':' + t.d)) continue;
      due.push([k, p, t.d]);
    }
    stats.due = due.length;
    // one run may make about 50 outside requests, so pushCron calls again for the rest; skip = the ones that already failed this hour
    const batch = due.slice(skip, skip + 45);
    stats.left = Math.max(0, due.length - skip - batch.length);
    for (const [k, p, d] of batch) {
      try {
        const r = await fetch(p.e, { method: 'POST', headers: { authorization: `vapid t=${await jwt(new URL(p.e).origin)}, k=${v.pub}`, ttl: '14400', urgency: 'normal', 'content-length': '0' } });
        if (r.status === 404 || r.status === 410) { await st.delete(k); stats.gone++; }
        else if (r.ok) { p.last = d; await st.put(k, p); stats.sent++; }
        else stats.failed++;
      } catch (e) { stats.failed++; }
    }
    return stats;
  }
}

// the hourly cron in wrangler.jsonc calls this
export async function pushCron(env) {
  if (!env.ACCOUNTS) return;
  const stub = env.ACCOUNTS.get(env.ACCOUNTS.idFromName('accounts'));
  let skip = 0;
  for (let i = 0; i < 20; i++) {
    const r = await (await stub.fetch(new Request('https://accounts/internal/push-run', { method: 'POST', body: JSON.stringify({ skip }) }))).json();
    console.log('reminders', JSON.stringify(r));
    skip += r.failed || 0;
    if (!r.left) break;
  }
}

// routes: /api/auth/config, /api/auth/count, /api/auth/google, /api/auth/logout, /api/me, /api/me/sync, /api/me/push, /api/push/key, /api/push/anon
export async function accountRoute(req, env) {
  const path = new URL(req.url).pathname;
  if (!/^\/api\/(auth\/(config|google|logout|count)|me(\/sync|\/save|\/push|\/public|\/name)?|names|push\/(key|anon))$/.test(path)) return null;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const cid = env.GOOGLE_CLIENT_ID || '';
  if (path === '/api/auth/config') return out(req, { google: cid });
  if (!env.ACCOUNTS) return out(req, { error: 'accounts off' }, 503);
  const stub = env.ACCOUNTS.get(env.ACCOUNTS.idFromName('accounts'));
  if (path === '/api/auth/google') {
    if (!cid) return out(req, { error: 'sign-in off' }, 503);
    let b; try { b = await req.json(); } catch (e) { return out(req, { error: 'bad body' }, 400); }
    let g = null; try { g = await verifyGoogle(b && b.credential, [cid]); } catch (e) { return out(req, { error: 'google unreachable' }, 502); }
    if (!g) return out(req, { error: 'sign-in failed' }, 401);
    return stub.fetch(new Request(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify({ g }) }));
  }
  return stub.fetch(req);
}
