// Black Sheep live duel rooms, nightly scores and the page itself.
// Static files are served straight from the assets; /api/room/<CODE>, /api/scores/<DATE> and the page itself (/) reach this script.
// The page gets only the prompts for the nights it may show: the full bank (bank.txt) stays on the server, so no one can read
// tomorrow's answers in the page source.
// Each room is one Durable Object: two players connect over WebSockets, the room keeps who joined,
// when the night starts and every answer, and sends the whole state to both players on each change.

const CODE = /^\/api\/room\/([A-HJ-NP-Z2-9]{6})$/;
const clean = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
const pid = s => String(s || '').replace(/[^a-z0-9]/g, '').slice(0, 12);
// a Blitz prompt: [first answer or -1, points, every answer found]
const blitzRow = m => {
  const ks = [...new Set(Array.isArray(m.ks) ? m.ks.slice(0, 60) : [])].filter(k => Number.isInteger(k) && k >= 0 && k < 60);
  return [ks.length ? ks[0] : -1, ks.length && Number.isInteger(m.p) && m.p >= 0 && m.p <= 6000 ? m.p : 0, ks];
};
const COUNTDOWN = 3500;            // ms between pressing start and the first prompt
const KEEP = 2 * 24 * 3600 * 1000; // rooms clear themselves after two days

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env;
    // keep-alive pings are answered without waking the room
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  async fetch(req) {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const url = new URL(req.url);
    const id = pid(url.searchParams.get('id')), name = clean(url.searchParams.get('n')), night = url.searchParams.get('d') || '';
    if (!id) return new Response('Missing player', { status: 400 });

    let room = await this.ctx.storage.get('room');
    const pair = new WebSocketPair(), [client, server] = Object.values(pair);
    if (!room) {
      if (!okDay(night)) return new Response('No such room', { status: 404 });
      room = { night, mode: url.searchParams.get('m') === 'b' ? 'b' : '', host: id, start: 0, players: {}, made: Date.now() };
      await this.ctx.storage.setAlarm(Date.now() + KEEP);
    }
    if (!room.players[id]) {
      if (Object.keys(room.players).length >= 2 || room.start) {
        // full, or already under way: tell this visitor and hang up
        this.ctx.acceptWebSocket(server, ['x']);
        server.send(JSON.stringify({ t: 'full', night: room.night }));
        server.close(4001, 'full');
        return new Response(null, { status: 101, webSocket: client });
      }
      room.players[id] = { n: name, r: [], at: Date.now() };
    } else if (name) room.players[id].n = name;
    await this.ctx.storage.put('room', room);
    this.ctx.acceptWebSocket(server, [id]);
    this.send(room);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.t === 'ping') { ws.send('{"t":"pong"}'); return; }
    const [id] = this.ctx.getTags(ws);
    const room = await this.ctx.storage.get('room');
    if (!room || !room.players[id]) return;
    const me = room.players[id];
    if (m.t === 'ready') {
      // both players have to press start: the night begins for both once the second one does
      if (room.start) return;
      me.ready = m.on !== false;
      const ps = Object.values(room.players);
      if (ps.length === 2 && ps.every(p => p.ready)) room.start = Date.now() + COUNTDOWN;
    } else if (m.t === 'hit') {
      // Blitz: the answers found so far on the prompt in play, so the friend sees the points climb: [prompt, points, answers]
      if (room.mode !== 'b' || !room.start || m.i !== me.r.length || me.r.length >= 7) return;
      const [, p, ks] = blitzRow(m); me.c = [m.i, p, ks.length];
    } else if (m.t === 'ans') {
      if (!room.start || m.i !== me.r.length || me.r.length >= 7) return;
      if (room.mode === 'b') { me.r.push(blitzRow(m)); me.c = null; } else {
      const k = Number.isInteger(m.k) && m.k >= -1 && m.k < 60 ? m.k : -1;
      const p = Number.isInteger(m.p) && m.p >= 0 && m.p <= 100 ? m.p : 0;
      me.r.push([k, k < 0 ? 0 : p]);
      }
    } else if (m.t === 'name') {
      me.n = clean(m.n);
    } else return;
    await this.ctx.storage.put('room', room);
    this.send(room);
  }

  async webSocketClose(ws) {
    try { ws.close(1000, 'bye'); } catch (e) {}
    const room = await this.ctx.storage.get('room');
    if (room) this.send(room, ws);
  }
  async webSocketError(ws) { return this.webSocketClose(ws); }

  // every socket gets the room as seen by its own player: no ids go out, only "you" and "host" flags
  send(room, gone) {
    const socks = this.ctx.getWebSockets().filter(w => w !== gone && w.readyState === 1);
    const on = new Set(socks.map(w => this.ctx.getTags(w)[0]));
    for (const w of socks) {
      const me = this.ctx.getTags(w)[0];
      if (!room.players[me]) continue;
      const players = Object.entries(room.players).sort((a, b) => a[1].at - b[1].at)
        .map(([i, p]) => ({ n: p.n, r: p.r, c: p.c || null, on: on.has(i), ready: !!p.ready, you: i === me, host: i === room.host }));
      try { w.send(JSON.stringify({ t: 'state', now: Date.now(), night: room.night, mode: room.mode || '', start: room.start, players })); } catch (e) {}
    }
  }

  async alarm() { await this.ctx.storage.deleteAll(); }
}

// Nightly scores for the ranking. One Durable Object per night keeps a histogram of total points
// (one slot per point, 0 to 700) and the id of everyone counted, so each player counts once: their first finished night.
const SCORES = /^\/api\/scores\/(\d{4}-\d\d-\d\d)$/;
// one earlier night's prompts, for its review in the Sleep log (the page itself holds only tonight's)
const NIGHTQ = /^\/api\/night\/(\d{4}-\d\d-\d\d)$/;
const MAXPTS = 700;
const KEEP_SCORES = 60 * 24 * 3600 * 1000;
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

import { tickerRoute } from './ticker.js';
import { learnRoute } from './learn.js';
import { blueskyCron } from './bluesky.js'; // two Bluesky posts a day
import { threadsCron } from './threads.js'; // and two on Threads
import { DUEL, duelStore } from './duel.js';
import { sharedNight, shareTags, isGroup, groupTags } from './share.js';
import { Seen, dayInternal, countReturning, returningFields } from './returning.js';
export { Seen };

const exact = h => Object.fromEntries(h.map((c, i) => [i * 10, c]).filter(x => x[1]));
export class Day {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }

  async fetch(req) {
    const { pathname: path, searchParams: q } = new URL(req.url), blitz = q.get('m') === 'blitz';
    if (DUEL.test(path)) return duelStore(this.ctx.storage, path, req);
    if (!path.startsWith('/api/')) return dayInternal(this.ctx.storage, path, req); // only other Durable Objects reach these
    const night = (path.match(SCORES) || [])[1];
    let h, hx, me, mx, mine, at = q.has('s') ? Number(q.get('s')) : NaN; // at: the score of the player who asks
    if (req.method === 'POST') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400); }
      h = await this.ctx.storage.get('h'); // read after the body has arrived: two players finishing together must not overwrite each other's count
      const id = pid(b && b.id), s = Math.round(Number(b && b.s));
      if (!id || !Number.isFinite(s) || s < 0 || s > MAXPTS) return json({ error: 'bad score' }, 400);
      const key = 'p:' + id, x = blitz && Number.isInteger(b.x) && Math.min(MAXPTS, Math.round(b.x / 10)) === s ? b.x : s * 10; at = blitz ? x : s; mine = b.a;
      me = await this.ctx.storage.get(key);
      if (me === undefined) {
        me = s;
        if (!h) { h = new Array(MAXPTS + 1).fill(0); await this.ctx.storage.setAlarm(Date.now() + KEEP_SCORES); }
        if (blitz) { hx = (await this.ctx.storage.get('hx')) || exact(h); hx[x] = (hx[x] || 0) + 1; await this.ctx.storage.put({ hx, ['x:' + id]: x }); }
        h[s]++;
        // which link brought this player (first tag they arrived with); capped at 50 tags a night
        const r = String((b && b.r) || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 20) || 'direct';
        const refs = (await this.ctx.storage.get('refs')) || {};
        if (refs[r] !== undefined || Object.keys(refs).length < 50) refs[r] = (refs[r] || 0) + 1;
        await this.ctx.storage.put({ h, refs, [key]: s });
        if (night && !blitz) await countReturning(this.env, this.ctx.storage, id, night);
      }
      if (blitz) mx = (await this.ctx.storage.get('x:' + id)) ?? me * 10;
      // a signed-in player who shows their name sends their public tag (worker/account.js of Black Sheep turns it into a name)
      if (/^[0-9a-f]{32}$/.test(b.a)) await this.ctx.storage.put('a:' + id, { r: b.a, s: blitz ? mx : me });
    } else if (req.method !== 'GET') return json({ error: 'method' }, 405);
    else h = await this.ctx.storage.get('h');
    h = h || [];
    // who: the players of this night who show their name (never the asker), by their public tag: the best few and those closest to score `at`
    let who = [...(await this.ctx.storage.list({ prefix: 'a:' })).values()].filter((x, i, l) => x.r !== mine && l.findIndex(y => y.r === x.r) === i).sort((a, b) => b.s - a.s);
    if (at >= 0) who = [...who.slice(0, 5), ...who.slice(5).sort((a, b) => Math.abs(a.s - at) - Math.abs(b.s - at))];
    who = who.slice(0, 100).map(x => ({ s: x.s, a: x.r }));
    const refs = (await this.ctx.storage.get('refs')) || {};
    const n = h.reduce((a, c) => a + c, 0);
    // new vs returning players (counted since the first kept night, see worker/returning.js)
    // Blitz: h counts points in tens (worker/ticker.js reads it), hx the exact totals the ranking shows: { points: players }
    if (blitz) return json({ n, h, refs, me, hx: hx || (await this.ctx.storage.get('hx')) || exact(h), mx, who });
    // me: the score this player is counted with tonight (their first), so the page can leave it out of "everyone else"
    return json({ n, h, refs, me, who, ...(await returningFields(this.env, this.ctx.storage, n)) });
  }

  async alarm() { await this.ctx.storage.deleteAll(); }
}


// Retired: no route reaches friend groups any more. The class stays only because deleting it would erase its stored data.
// Friend groups: one Durable Object per group code. Each night keeps the name and total of everyone in the group who
// finished, so the group sees one another's nights. No ids go out; a reader's own row comes back flagged "you".
const KEEP_GROUP_NIGHTS = 21;
export class Group {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  async fetch(req) {
    const url = new URL(req.url);
    if (req.method === 'POST') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400); }
      const id = pid(b && b.id), n = clean(b && b.n), s = Math.round(Number(b && b.s)), d = String((b && b.d) || '');
      if (!id || !DAY_RE.test(d) || !nearToday(d) || !Number.isFinite(s) || s < 0 || s > MAXPTS) return json({ error: 'bad entry' }, 400);
      const key = 'n:' + d, night = (await this.ctx.storage.get(key)) || {};
      if (!night[id] && Object.keys(night).length >= 60) return json({ error: 'group full' }, 400);
      night[id] = [n || 'A sheep', night[id] ? night[id][1] : s, night[id] ? night[id][2] : Date.now()]; // first score of the night stands; the name can change
      await this.ctx.storage.put(key, night);
      // drop nights older than three weeks
      const old = isoDay(Date.now() - KEEP_GROUP_NIGHTS * 864e5), keys = await this.ctx.storage.list({ prefix: 'n:', end: 'n:' + old });
      if (keys.size) await this.ctx.storage.delete([...keys.keys()]);
    } else if (req.method !== 'GET') return json({ error: 'method' }, 405);
    const me = pid(url.searchParams.get('id')), d = url.searchParams.get('d') || isoDay(Date.now());
    if (!DAY_RE.test(d)) return json({ error: 'bad night' }, 400);
    const prev = isoDay(new Date(d + 'T12:00:00Z') - 864e5);
    const rows = async k => Object.entries((await this.ctx.storage.get('n:' + k)) || {})
      .map(([i, [n, s, at]]) => ({ n, s, at, you: i === me })).sort((a, b) => b.s - a.s || a.at - b.at).map(({ at, ...r }) => r);
    return json({ d, m: await rows(d), prev: (await rows(prev)).slice(0, 1) });
  }
}

// players leave here with a name only where they chose to show it; tags never leave the servers
async function named(res, names) {
  const o = await res.json(), tags = (o.who || []).map(x => x.a); let n = {};
  if (tags.length) try { n = (await (await names('/api/names?r=' + tags.join(','))).json()).names || {}; } catch (e) {}
  if (o.who) o.who = o.who.filter(x => n[x.a]).map(x => ({ s: x.s, n: n[x.a] }));
  return json(o, res.status);
}

// a score can only go into tonight's (or a neighbouring night's, across time zones) histogram
const nearToday = d => Math.abs(new Date(d + 'T12:00:00Z') - Date.now()) < 2 * 24 * 3600 * 1000;

import BANK_TXT from '../bank.txt';
import { Accounts, accountRoute, pushCron } from './account.js';
export { Accounts };

// ---- the question bank: the same parsing and nightly pick as the game (index.html parseBank / pickDay) ----
function parseBank(txt) {
  const out = []; let cur = null;
  for (const raw of txt.split('\n')) {
    const line = raw.trim(); if (!line || line[0] === '#') continue;
    const m = line.match(/^(Q|ID|CASE|PEARL|DATE|TOPIC)\s*:\s*(.*)$/i);
    if (m) { const k = m[1].toUpperCase(); if (k === 'Q') { cur = { q: m[2], id: m[2], pearl: '', date: '', topic: '', a: [] }; out.push(cur); } else if (cur && k !== 'CASE') cur[{ ID: 'id', PEARL: 'pearl', DATE: 'date', TOPIC: 'topic' }[k]] = m[2]; continue; }
    if (line[0] === '-' && cur) { const [n, p] = line.slice(1).split('|').map(x => (x || '').trim()); if (n && parseFloat(p) >= 0) cur.a.push(line); }
  }
  return out.filter(p => p.q && p.a.length > 1).map(p => (p.topic = TOPICS.has(p.topic) ? p.topic : guessTopic(p.q), p));
}
// each prompt's topic, for players' accuracy-by-topic stats. The bank gives it on a TOPIC line; a prompt without a valid one
// gets the closest topic from words in its question, so a new prompt never breaks the stats
const TOPIC_WORDS = [
  ['Medical ethics & law', /confidential|consent|capacity|boundar|duty to|ethic|legal|involuntary/i],
  ['Psychosocial disorders & behaviors', /suicide|violence|abuse|neglect|cultural|grief|bereave/i],
  ['Adverse effects of drugs', /side effect|adverse effect|toxicity|serotonin syndrome|neuroleptic malignant|overdose|interacts|monitor/i],
  ['Psychotherapy', /psychotherap|talk therapy|cognitive distortion|yalom|family therapy|acceptance and commitment/i],
  ['Normal processes & stress', /defense mechanism|conditioning|learning theory|stress response/i],
  ['Sleep disorders', /sleep|insomnia|narcolep|parasomnia|restless legs|circadian/i],
  ['Substance use disorders', /alcohol|opioid|cocaine|cannabis|stimulant intox|withdrawal|intoxication|substance|smoking|nicotine|inhalant|hallucinogen|drug screen|motivational interview/i],
  ['Childhood-onset disorders', /child|adolescen|adhd|autism|enuresis|intellectual|pediatric|infant/i],
  ['Eating & impulse control disorders', /anorexia|bulimia|eating|binge|\bpica\b|refeeding|impulse|gambling|kleptomania/i],
  ['Personality disorders', /personality|dialectical|dbt\b/i],
  ['Somatic symptom & related disorders', /somatic|dissociat|conversion|functional neurologic|illness anxiety/i],
  ['Psychotic disorders', /psychos|psychotic|schizo|delusion|hallucinat|catatoni|antipsychotic|agitation/i],
  ['Mood disorders', /depress|mania|manic|bipolar|mood|ect\b|electroconvulsive|neuromodulation/i],
  ['Anxiety disorders', /anxiety|panic|phobia|obsessive|ocd|ptsd|trauma|hoarding|benzodiazepine|exposure/i],
  ['Global cerebral dysfunction', /delirium|coma|brain death|encephalopathy/i],
  ['Degenerative & amnestic disorders', /dementia|cognitive impairment|alzheimer|neurocognitive|amnes/i],
  ['Cerebrovascular disease', /stroke|tia\b|thromboly|cerebral artery|carotid|aneurysm|hemorrhage|infarct/i],
  ['Seizures & paroxysmal disorders', /seizure|epilep|status epilepticus|antiseizure|syncope/i],
  ['Trauma & increased ICP', /intracranial pressure|intracranial hypertension|pseudotumor|herniation|skull fracture|head injury|traumatic brain|concussion/i],
  ['Headache & neurologic pain', /headache|migraine|neuralgia|pain/i],
  ['Drug effects on the nervous system', /levodopa|dopamine agonist|caused by antipsychotics/i],
  ['Movement disorders', /parkinson|tremor|chorea|dystonia|tic\b|tics\b|myoclonus|ataxia|movement|tourette|habit reversal/i],
  ['Cranial & peripheral nerve disorders', /neuropathy|guillain|nerve palsy|foot drop|radiculopathy|entrapment|cranial nerve/i],
  ['Neuromuscular disorders', /myasthenia|als\b|amyotrophic|myopathy|muscular|flaccid|lambert/i],
  ['Spine & spinal cord disorders', /myelopathy|spinal cord|cauda equina|spine/i],
  ['Infections, immune & inflammatory', /multiple sclerosis|demyelinat|meningitis|encephalitis|hiv|infection|csf/i],
  ['Neoplasms', /tumor|paraneoplastic|glioma|metasta/i],
  ['Congenital disorders', /neurocutaneous|congenital|phakomatos/i],
  ['Eye & ear', /pupil|visual field|horner|vertigo|nystagmus|gaze|hearing|optic/i],
];
const TOPICS = new Set(TOPIC_WORDS.map(t => t[0]));
const guessTopic = q => (TOPIC_WORDS.find(([, re]) => re.test(q)) || ['Other'])[0];
const BANK = parseBank(BANK_TXT);
const dayNum = d => Math.max(1, Math.round((new Date(d + 'T12:00') - new Date('2026-11-27T12:00')) / 864e5) + 1);
const strHash = s => { let x = 2166136261; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619); return x >>> 0; };
// the bank in rotation order, sorted once: sorting it for every page view cost most of the free plan's processor time per visit
const ORDER = BANK.map(p => [strHash(p.id), p]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
// themed nights: these seven, whatever the rotation or a DATE line says. They stay in the rotation the rest of the year.
// World Sleep Day (19 March 2027) is listed on worldsleepday.org as an all-sleep night, so keep it
const THEMED = {
  '2027-03-19': ['Name a cause of excessive daytime sleepiness (hypersomnolence).', 'Name a component of cognitive behavioral therapy for insomnia (CBT-I).',
    'Name a parasomnia (NREM or REM).', 'Name a treatment for narcolepsy.', 'Name a prescription medication used to treat insomnia.',
    'Name a condition, medication or substance that can cause or worsen restless legs syndrome.', 'Name a medication or safety measure used to manage REM sleep behavior disorder.'],
};
function pickDay(day) {
  const pinned = THEMED[day] ? THEMED[day].map(q => BANK.find(p => p.q === q)).filter(Boolean) : BANK.filter(p => p.date === day), pool = ORDER.filter(p => !p.date || p.date < day);
  const out = pinned.slice(0, 7), start = pool.length ? ((dayNum(day) - 1) * 7) % pool.length : 0;
  for (let i = 0; out.length < 7 && i < pool.length; i++) { const p = pool[(start + i) % pool.length]; if (!out.includes(p)) out.push(p); }
  return out;
}
const isoDay = t => new Date(t).toISOString().slice(0, 10);
const DAY_RE = /^\d{4}-\d\d-\d\d$/;
// a real calendar date, so a link with 2026-11-99 in it can't break the page
const okDay = d => { if (typeof d !== 'string' || !DAY_RE.test(d)) return false; const t = Date.parse(d + 'T12:00:00Z'); return !isNaN(t) && isoDay(t) === d; };
// the nights this page may show: today anywhere on Earth (UTC-12 to UTC+14 spans yesterday to tomorrow in UTC), plus an
// earlier night the link asks for (an archive night, a duel challenge or a live room). Never a night that has not begun anywhere
function nightsFor(url) {
  const now = Date.now(), last = isoDay(now + 864e5), set = new Set([isoDay(now - 864e5), isoDay(now), last]);
  const s = sharedNight(url.searchParams), d = s ? s.d : url.searchParams.get('d') || '';
  if (okDay(d) && d >= '2026-11-27' && d <= last) set.add(d);
  return [...set].sort();
}
// each night's 7 prompts, written in the bank format with that night's date, in the order the game shows them
const NIGHTS = new Map(); // a night's text never changes while this version runs, so it is written once
function nightText(n) {
  let t = NIGHTS.get(n);
  if (t === undefined) { t = pickDay(n).map(p => `Q: ${p.q}\n${p.id === p.q ? '' : `ID: ${p.id}\n`}TOPIC: ${p.topic}\nPEARL: ${p.pearl}\nDATE: ${n}\n${p.a.join('\n')}`).join('\n\n'); NIGHTS.set(n, t); }
  return t;
}
const nightBank = nights => nights.map(nightText).join('\n\n');
const BANK_TAG = '<script type="text/plain" id="bank">';

// The page's HTML around the bank block, kept as bytes: each visit asks the assets only whether the file changed, and the
// night's text is dropped into the gap, so nothing re-reads 300 KB of HTML per visit
let SHELL = null;
const enc = new TextEncoder();
async function page(req, env) {
  const url = new URL(req.url);
  const res = await env.ASSETS.fetch(new Request(new URL('/', url), SHELL && SHELL.etag ? { headers: { 'if-none-match': SHELL.etag } } : {}));
  let sh = SHELL;
  if (res.status !== 304 || !sh) {
    if (!res.ok || !(res.headers.get('content-type') || '').includes('text/html')) return res;
    const gcid = String(env.GOOGLE_CLIENT_ID || '').replace(/[^\w.-]/g, '');
    const html = (await res.text()).replace('<meta name="gcid" content="">', `<meta name="gcid" content="${gcid}">`), a = html.indexOf(BANK_TAG);
    if (a < 0) return new Response(html, res);
    const h = new Headers(res.headers); h.set('cache-control', 'no-store'); h.delete('etag'); h.delete('content-length');
    const top = html.slice(0, a + BANK_TAG.length) + '\n', o0 = top.indexOf('<meta property="og:'), o1 = top.indexOf('>', top.indexOf('<meta property="og:image"')) + 1;
    sh = SHELL = { etag: res.headers.get('etag'), head: enc.encode(top), og: top.slice(o0, o1), o0: enc.encode(top.slice(0, o0)).length, o1: enc.encode(top.slice(0, o1)).length, tail: enc.encode('\n' + html.slice(html.indexOf('</script>', a))), h };
  }
  if (req.method === 'HEAD') return new Response(null, { status: 200, headers: sh.h });
  // a shared result or a challenge gets a preview card of its own
  const night = sharedNight(url.searchParams), own = night && night.p !== undefined;
  const grp = !night && isGroup(url.searchParams);
  const parts = own || grp ? [sh.head.subarray(0, sh.o0), enc.encode(grp ? groupTags(sh.og, url) : shareTags(sh.og, night, url)), sh.head.subarray(sh.o1)] : [sh.head];
  parts.push(enc.encode(nightBank(nightsFor(url))), sh.tail);
  const out = new Uint8Array(parts.reduce((t, x) => t + x.length, 0)); let at = 0;
  for (const x of parts) { out.set(x, at); at += x.length; }
  return new Response(out, { status: 200, headers: sh.h });
}

export default {
  async fetch(req, env) {
    const tk = await tickerRoute(req, env);
    if (tk) return tk;
    const acct = await accountRoute(req, env);
    if (acct) return acct;
    const lr = learnRoute(req, pickDay, '2026-11-27', isoDay); // pages of past nights, and the sitemap
    if (lr) return lr;
    const m = new URL(req.url).pathname.match(CODE);
    if (m) return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
    const du = new URL(req.url).pathname.match(DUEL); // a finished challenge, kept for the friend who sent it
    if (du) {
      if (!okDay(du[1]) || du[1] < '2026-11-27' || du[1] > isoDay(Date.now() + 864e5)) return json({ error: 'bad night' }, 400);
      return env.DAYS.get(env.DAYS.idFromName('duel:' + du.slice(1).join(':'))).fetch(req);
    }
    const sc = new URL(req.url).pathname.match(SCORES);
    if (sc) {
      if (!okDay(sc[1])) return json({ error: 'bad night' }, 400);
      if (req.method === 'POST' && !nearToday(sc[1])) return json({ error: 'not tonight' }, 400);
      // Blitz has a curve of its own (points in tens), kept apart from Classic's
      const blitz = new URL(req.url).searchParams.get('m') === 'blitz';
      return named(await env.DAYS.get(env.DAYS.idFromName(sc[1] + (blitz ? ':blitz' : ''))).fetch(req), q => env.ACCOUNTS.get(env.ACCOUNTS.idFromName('accounts')).fetch('https://accounts' + q));
    }
    const path = new URL(req.url).pathname;
    const nq = path.match(NIGHTQ);
    if (nq) {
      const d = nq[1];
      if (!okDay(d) || d < '2026-11-27' || d > isoDay(Date.now() + 864e5)) return new Response('', { status: 404 });
      return new Response(nightBank([d]), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300' } });
    }
    if ((path === '/' || path === '/index.html' || /^\/(privacy|terms)\/?$/.test(path)) && (req.method === 'GET' || req.method === 'HEAD')) return page(req, env);
    return env.ASSETS.fetch(req);
  },
  async scheduled(ev, env, ctx) {
    const hourly = ev.cron === '0 * * * *'; // the other trigger is for the first Threads post only
    if (hourly) ctx.waitUntil(pushCron(env));
    if (hourly) ctx.waitUntil(blueskyCron(env, ev.scheduledTime, { pick: pickDay }).then(r => r === 'off' || console.log('bluesky', r), e => console.log('bluesky failed', String(e))));
    ctx.waitUntil(threadsCron(env, ev.scheduledTime, { pick: pickDay }).then(r => r === 'off' || console.log('threads', r), e => console.log('threads failed', String(e))));
  }
};
