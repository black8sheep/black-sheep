// Two Bluesky posts a day from @sleepblacksheep.bsky.social, sent by the hourly job: Black Sheep at 1 PM New York time, Constellation at 7 PM.
// It runs only when the secret BSKY_APP_PASSWORD is set in Cloudflare (a Bluesky app password, never the account password).
// Each game first works through its posts in QUEUE, then posts something from last night.
// Nothing is stored here. The account's own recent posts say what has gone out, so a slot is never posted twice.
import { headingOf, slugOf } from './learn.js';

const HANDLE = 'sleepblacksheep.bsky.social', API = 'https://bsky.social/xrpc/';
export const BS = 'https://sleepblacksheep.org', CN = 'https://medconstellation.org';
// New York time. The first hour is the post's time; the later ones are tries for when that failed. n keeps the two posts' keys apart
const SLOTS = [{ site: BS, from: 13, to: 18, n: 7n }, { site: CN, from: 19, to: 22, n: 8n }];
const START = { day: '2026-12-25', site: CN, from: 16, to: 18, n: 9n }; // one extra post on the first day, to start things off

// The voice of every post: the third year med student who made the games to help him and his friends learn, talking to classmates. Plain
// sentences, no slogans, and nothing claimed that he hasn't said himself.
// posts written by hand; each game sends its own, in this order. Only until LASTQ: the lists of recent posts reach back a few weeks, and
// after that these would look unposted and go out again
const LASTQ = '2027-01-15';
const QUEUE = [
  [CN, '/', "Third year med student here. I made a game that's helped me and my friends learn. Every constellation is a syndrome, and you light its stars by naming the classic features. It's free, with five new ones a night. Tell me what you think!", ['MedSky', 'MedEd'], 'Constellation', 'Name the classic features of five syndromes a night.'],
  [BS, '/', "I'm a third year med student and I made a neurology and psychiatry game that's helped me and my friends learn. The rarer your answer, the deeper your sheep sleeps. It's free and new every night. I'd love to hear what you think.", ['MedSky', 'MedEd'], 'Black Sheep', 'Seven neurology and psychiatry prompts a night.'],
  [CN, 'charge-syndrome', 'Be honest, can you still get all six letters of CHARGE syndrome without looking?', ['MedSky', 'MedEd'], 'CHARGE syndrome', 'What each letter stands for, and a teaching pearl.'],
  [BS, 'name-a-drug-habit-change-or-medical-condition-that-raises-serum-clozapine-levels', 'We all learn that stopping smoking raises clozapine levels. What else does? I have 14 more on my list.', ['MedSky', 'PsychSky'], 'What raises clozapine levels', '15 accepted answers and a teaching pearl.'],
  [CN, 'parinaud-syndrome', 'Parinaud syndrome has four classic eye findings. How many can you get without looking it up?', ['MedSky', 'NeuroSky'], 'Parinaud syndrome', 'The four classic findings and a teaching pearl.'],
  [BS, 'causes-of-a-unilateral-dilated-pupil-mydriasis-in-one-eye', "One dilated pupil, and it isn't a third nerve palsy. What's your next thought? Two of the answers on my list are plants.", ['MedSky', 'NeuroSky'], 'Causes of a unilateral dilated pupil', '16 accepted answers and a teaching pearl.'],
  [BS, 'psychiatric-or-medical-causes-of-catatonia', "What's a cause of catatonia that isn't schizophrenia or a mood disorder? I have 12 on my list, tell me if I'm missing one.", ['MedSky', 'PsychSky'], 'Causes of catatonia', '15 accepted answers and a teaching pearl.'],
  [BS, '/groups', "If you have a small group coming up, I made a way for everyone to play the same seven psych and neuro questions on their own phones and see who wins. It's free and nobody needs an account.", ['MedSky', 'MedEd', 'MedEdSky'], 'Play with your group', 'How to play one round with a class, team or call room.', 'share-groups'],
  [CN, '/groups', "Morning report warm-up idea: I set up my game so a whole group can play the same five syndromes on their own phones and compare scores at the end. It's free and nobody needs an account.", ['MedSky', 'MedEd', 'MedEdSky'], 'Play with your group', 'How to play one round with a class, team or call room.', 'share-groups'],
];
// never made into a quiz post
const SKIP = /suicid|self-harm|violen|abus|neglect|brain death|overdose|anorexia|bulimia|purging|assault|stillbirth|miscarriage/i;
const PSYCH = /^(Medical ethics|Psychosocial|Adverse effects of drugs|Psychotherapy|Normal processes|Sleep|Substance|Childhood|Eating|Personality|Somatic|Psychotic|Mood|Anxiety)/;

// the date and hour in New York, worked out by hand (Intl is slow to start): summer time runs from the second Sunday of March to the first of November
export const nyTime = t => {
  t = typeof t === 'number' ? t : Date.parse(t);
  const y = new Date(t).getUTCFullYear(), sunday = (m, n) => Date.UTC(y, m, 1 + (7 - new Date(Date.UTC(y, m, 1)).getUTCDay()) % 7 + 7 * (n - 1));
  const s = new Date(t - (t >= sunday(2, 2) + 7 * 36e5 && t < sunday(10, 1) + 6 * 36e5 ? 4 : 5) * 36e5).toISOString();
  return { day: s.slice(0, 10), hour: +s.slice(11, 13) };
};
const dayBefore = d => new Date(Date.parse(d + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
// a post's record key is a timestamp in Bluesky's base 32. Noon UTC of the day and the slot's number give every slot one key, so a second try cannot double-post
export const dayKey = (d, slot = 7n) => { let n = (BigInt(Date.parse(d + 'T12:00:00Z')) * 1000n << 10n) | slot, s = ''; for (let i = 0; i < 13; i++) { s = '234567abcdefghijklmnopqrstuvwxyz'[Number(n & 31n)] + s; n >>= 5n; } return s; };
const plain = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// ways of asking, one a day in turn, so that two days running never read alike. q is the question, n the number of answers or features
const turn = (list, night) => list[Math.floor(Date.parse(night) / 864e5) % list.length];
const ASK_BS = [
  (q, n) => `${q} This was in my game last night. I have ${n} answers on my list, tell me if I'm missing one.`,
  (q, n, f) => `Anyone on ${f} right now? ${q} There are ${n} answers on my list.`,
  (q, n) => `Quick one while you're procrastinating. ${q} I have ${n} on my list.`,
  (q, n) => `${q} First one that comes to mind, no looking it up. I have ${n} on my list.`,
  (q, n) => `This was one of last night's questions. ${q} There are ${n} answers I'd take. What would you have said?`,
  (q, n, f) => `${f === 'psych' ? 'Psych' : 'Neuro'} question for your study break. ${q} I count ${n} good answers.`,
  (q, n) => `${q} The first couple are easy, but there are ${n} on my list. How far can you get?`,
];
const ASK_CN = [
  (s, n) => `${s}. I'm looking for ${n} classic features. How many can you get without looking it up?`,
  (s, n) => `Okay, ${s}. There are ${n} classic features. Which one do you always forget?`,
  (s, n, w) => `${s} was in my game ${w}. It has ${n} classic features. How many can you get?`,
  (s, n) => `Pop quiz for whoever is studying tonight: ${s}. I'm looking for ${n} features.`,
  (s, n) => `${s}. If someone asked you on rounds tomorrow, could you name all ${n} classic features?`,
  (s, n) => `${s}. ${n} classic features, no looking it up. How many did you get?`,
];

// last night's Black Sheep: the shortest question, or the next shortest once the rotation comes round again. Skips links already posted
function fromSheep(night, used, game) {
  const ps = game.pick(night).filter(p => !SKIP.test(p.q)).map(p => ({ p, s: slugOf(headingOf(p.q)) })).filter(x => !used(x.s)).sort((a, b) => a.p.q.length - b.p.q.length), x = ps[0];
  if (!x) return null;
  const n = x.p.a.length, psych = PSYCH.test(x.p.topic);
  return [BS, x.s, turn(ASK_BS, night)(x.p.q.replace(/[.?]?$/, m => m || '.'), n, psych ? 'psych' : 'neuro'), ['MedSky', psych ? 'PsychSky' : 'NeuroSky'], headingOf(x.p.q), `${n} accepted answers and a teaching pearl.`];
}
// last night's Constellation, read from its sitemap (each page carries its night) and the page's own description. When last
// night brought nothing new, the latest one not posted yet
async function fromStars(night, used) {
  const map = await (await fetch(CN + '/sitemap.xml')).text();
  const all = [...map.matchAll(/<loc>[^<]*\/learn\/([a-z0-9-]+)<\/loc><lastmod>(\d{4}-\d\d-\d\d)</g)].map(m => ({ s: m[1], d: m[2] })).filter(x => x.d <= night && !used(x.s) && !SKIP.test(x.s.replace(/-/g, ' '))).sort((x, y) => (x.d < y.d ? 1 : x.d > y.d ? -1 : 0));
  let best = null;
  for (const { s, d } of all.slice(0, 12)) {
    if (best && best.d !== d) break; // a whole night looked at
    const m = (await (await fetch(`${CN}/learn/${s}`)).text()).match(/<meta name="description" content="The (\d+) classic features of (.+?): /);
    if (m && !SKIP.test(m[2]) && (!best || Math.abs(m[1] - 5) < Math.abs(best.n - 5))) best = { n: +m[1], name: plain(m[2]), s, d }; // about five features makes the best question
  }
  return best && [CN, best.s, turn(ASK_CN, night)(best.name, best.n, best.d === night ? 'last night' : 'a while back'), ['MedSky', 'MedEd'], best.name, `The ${best.n} classic features and a teaching pearl.`];
}

// a page's address on its site: a past prompt's own part of the address, or a whole path
export const at = s => (s[0] === '/' ? s : '/learn/' + s);

export async function choose(site, day, links, game) {
  const used = s => links.some(u => u.includes(at(s) + '?') || u.endsWith(at(s))), night = dayBefore(day);
  return (day <= LASTQ && QUEUE.find(x => x[0] === site && !links.some(u => u.split('?')[0] === x[0] + at(x[1])))) || (site === CN ? fromStars(night, used) : fromSheep(night, used, game));
}
// the hashtags students, residents and educators follow, after the post's own topic; as many as fit in Bluesky's 300 characters
const PLUS = { PsychSky: ['Psychiatry'], NeuroSky: ['Neurology'] }, ALL = ['MedEd', 'MedStudent', 'USMLE', 'MedSchool', 'DailyGame'];
function withTags(text, own) {
  const out = [];
  for (const t of new Set([...own, ...own.flatMap(x => PLUS[x] || []), ...ALL])) if ([...`${text}\n\n${[...out, t].map(x => '#' + x).join(' ')}`].length <= 300) out.push(t);
  return out;
}

export function record([site, slug, text, own, title, about], thumb, now) {
  const tags = withTags(text, own);
  const body = `${text}\n\n${tags.map(t => '#' + t).join(' ')}`, bytes = s => new TextEncoder().encode(s).length;
  return { $type: 'app.bsky.feed.post', text: body, createdAt: new Date(now).toISOString(), langs: ['en'],
    facets: tags.map((t, k) => { const i = bytes(`${text}\n\n${tags.slice(0, k).map(x => '#' + x + ' ').join('')}`); return { index: { byteStart: i, byteEnd: i + bytes('#' + t) }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: t }] }; }),
    embed: { $type: 'app.bsky.embed.external', external: { uri: `${site}${at(slug)}?ref=bsky`, title: `${title} | ${site === CN ? 'Constellation' : 'Black Sheep'}`, description: about, ...(thumb ? { thumb } : {}) } } };
}

// game: { pick(night) }, handed over by index.js
export async function blueskyCron(env, now, game) {
  const t = nyTime(now), slot = t.day === START.day && t.hour >= START.from && t.hour <= START.to ? START : SLOTS.find(x => t.hour >= x.from && t.hour <= x.to);
  if (!env.BSKY_APP_PASSWORD || !slot) return 'off';
  let jwt = '';
  const call = async (name, { body, get, type } = {}) => {
    const r = await fetch(API + name + (get ? '?' + new URLSearchParams(get) : ''), { method: get ? 'GET' : 'POST', headers: { ...(jwt ? { authorization: 'Bearer ' + jwt } : {}), ...(get ? {} : { 'content-type': type || 'application/json' }) }, body: get ? undefined : type ? body : JSON.stringify(body) });
    if (!r.ok) throw new Error(`${name} ${r.status} ${(await r.text()).slice(0, 160)}`);
    return r.json();
  };
  const me = await call('com.atproto.server.createSession', { body: { identifier: HANDLE, password: env.BSKY_APP_PASSWORD } }); jwt = me.accessJwt;
  const mine = (await call('com.atproto.repo.listRecords', { get: { repo: me.did, collection: 'app.bsky.feed.post', limit: 100 } })).records.map(r => ({ ...r.value, key: String(r.uri).split('/').pop() })).filter(v => !v.reply);
  const keys = SLOTS.map(x => dayKey(t.day, x.n)), key = dayKey(t.day, slot.n);
  if (mine.some(v => v.key === key)) return 'already posted';
  if (slot !== START && mine.slice(0, 10).some(v => !keys.includes(v.key) && nyTime(v.createdAt).day === t.day)) return 'posted by hand today';
  const c = await choose(slot.site, t.day, mine.map(v => v.embed?.external?.uri || ''), game);
  if (!c) return 'nothing to post';
  let thumb = null;
  try {
    const pic = `${c[0]}/icons/${c[6] || 'share-card'}.png`, img = c[0] === BS ? await env.ASSETS.fetch(new Request(pic)) : await fetch(pic);
    if (img.ok) thumb = (await call('com.atproto.repo.uploadBlob', { body: await img.arrayBuffer(), type: 'image/png' })).blob;
  } catch (e) { console.log('bluesky picture', String(e)); } // the post still goes out, without the picture
  await call('com.atproto.repo.createRecord', { body: { repo: me.did, collection: 'app.bsky.feed.post', rkey: key, record: record(c, thumb, now) } });
  // no "bot" label on the profile (Bluesky recommends one but doesn't require it): take off the one added on the first day
  const p = await call('com.atproto.repo.getRecord', { get: { repo: me.did, collection: 'app.bsky.actor.profile', rkey: 'self' } }), had = p.value.labels?.values || [];
  if (had.some(l => l.val === 'bot')) await call('com.atproto.repo.putRecord', { body: { repo: me.did, collection: 'app.bsky.actor.profile', rkey: 'self', swapRecord: p.cid, record: { ...p.value, labels: { $type: 'com.atproto.label.defs#selfLabels', values: had.filter(l => l.val !== 'bot') } } } });
  return 'posted ' + c[1];
}
