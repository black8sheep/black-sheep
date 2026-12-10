// Black Sheep live 1v1 rooms.
// Static files are served straight from the assets; only /api/room/<CODE> and /api/scores/<DATE> reach this script.
// Each room is one Durable Object: two players connect over WebSockets, the room keeps who joined,
// when the night starts and every answer, and sends the whole state to both players on each change.

const CODE = /^\/api\/room\/([A-HJ-NP-Z2-9]{6})$/;
const clean = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
const pid = s => String(s || '').replace(/[^a-z0-9]/g, '').slice(0, 12);
const COUNTDOWN = 3500;            // ms between pressing start and the first prompt
const KEEP = 2 * 24 * 3600 * 1000; // rooms clear themselves after two days

export class Room {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }

  async fetch(req) {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const url = new URL(req.url);
    const id = pid(url.searchParams.get('id')), name = clean(url.searchParams.get('n')), night = url.searchParams.get('d') || '';
    if (!id) return new Response('Missing player', { status: 400 });

    let room = await this.ctx.storage.get('room');
    const pair = new WebSocketPair(), [client, server] = Object.values(pair);
    if (!room) {
      if (!/^\d{4}-\d\d-\d\d$/.test(night)) return new Response('No such room', { status: 404 });
      room = { night, host: id, start: 0, players: {}, made: Date.now() };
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
    } else if (m.t === 'ans') {
      if (!room.start || m.i !== me.r.length || me.r.length >= 7) return;
      const k = Number.isInteger(m.k) && m.k >= -1 && m.k < 60 ? m.k : -1;
      const p = Number.isInteger(m.p) && m.p >= 0 && m.p <= 100 ? m.p : 0;
      me.r.push([k, k < 0 ? 0 : p]);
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
        .map(([i, p]) => ({ n: p.n, r: p.r, on: on.has(i), ready: !!p.ready, you: i === me, host: i === room.host }));
      try { w.send(JSON.stringify({ t: 'state', now: Date.now(), night: room.night, start: room.start, players })); } catch (e) {}
    }
  }

  async alarm() { await this.ctx.storage.deleteAll(); }
}

// Nightly scores for the percentile curve. One Durable Object per night keeps a histogram of total points
// (one slot per point, 0 to 700) and the id of everyone counted, so each player counts once: their first finished night.
const SCORES = /^\/api\/scores\/(\d{4}-\d\d-\d\d)$/;
const MAXPTS = 700;
const KEEP_SCORES = 60 * 24 * 3600 * 1000;
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export class Day {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }

  async fetch(req) {
    let h = await this.ctx.storage.get('h');
    if (req.method === 'POST') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400); }
      const id = pid(b && b.id), s = Math.round(Number(b && b.s));
      if (!id || !Number.isFinite(s) || s < 0 || s > MAXPTS) return json({ error: 'bad score' }, 400);
      const key = 'p:' + id;
      if ((await this.ctx.storage.get(key)) === undefined) {
        if (!h) { h = new Array(MAXPTS + 1).fill(0); await this.ctx.storage.setAlarm(Date.now() + KEEP_SCORES); }
        h[s]++;
        // which link brought this player (first tag they arrived with); capped at 50 tags a night
        const r = String((b && b.r) || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 20) || 'direct';
        const refs = (await this.ctx.storage.get('refs')) || {};
        if (refs[r] !== undefined || Object.keys(refs).length < 50) refs[r] = (refs[r] || 0) + 1;
        await this.ctx.storage.put({ h, refs, [key]: s });
      }
    } else if (req.method !== 'GET') return json({ error: 'method' }, 405);
    h = h || [];
    const refs = (await this.ctx.storage.get('refs')) || {};
    return json({ n: h.reduce((a, c) => a + c, 0), h, refs });
  }

  async alarm() { await this.ctx.storage.deleteAll(); }
}

// a score can only go into tonight's (or a neighbouring night's, across time zones) histogram
const nearToday = d => Math.abs(new Date(d + 'T12:00:00Z') - Date.now()) < 2 * 24 * 3600 * 1000;

export default {
  async fetch(req, env) {
    const m = new URL(req.url).pathname.match(CODE);
    if (m) return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
    const sc = new URL(req.url).pathname.match(SCORES);
    if (sc) {
      if (req.method === 'POST' && !nearToday(sc[1])) return json({ error: 'not tonight' }, 400);
      return env.DAYS.get(env.DAYS.idFromName(sc[1])).fetch(req);
    }
    return env.ASSETS.fetch(req);
  }
};
