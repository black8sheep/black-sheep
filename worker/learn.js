// Pages made from past nights, so search engines can bring in students:
//   /learn                 every past prompt, grouped by topic
//   /learn/<slug>          one prompt: its accepted answers and pearl
//   /daily-medical-games   daily medical games compared, ours and other people's (GAMES below; check the facts again before changing CHECKED)
//   /sitemap.xml           the home page and all of these
// Everything is built from bank.txt on request. A prompt appears only once its first night is over everywhere on Earth,
// so nothing here gives away tonight or an upcoming night, and new pages add themselves.

const SITE = 'https://sleepblacksheep.org';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slugOf = s => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90).replace(/-+$/, '');

// "Name a risk factor for delirium." reads as "Risk factors for delirium". Only wording that turns plural cleanly is changed;
// anything else keeps the question's own words, which always read correctly
const STOP = /\s(?:of|for|used|that|in|to|with|on|from|recognized|taught|ordered|against|caused|seen|associated|you|which|by|is|are)\b|\s\(|[.;:]/;
const NOUNS = new Set('cause medication sign symptom factor effect finding feature technique component situation condition complication concept treatment type trigger measure strategy test substance syndrome indication mechanism antidepressant infection defect intervention mimic therapy drug agent disorder disease skill mutation deficit abnormality variant pattern principle distortion consequence comorbidity contraindication psychotherapy myopathy specifier flag parameter'.split(' '));
const ADJ = new Set('psychiatric medical lab clinical imaging motor neurologic toxic metabolic genetic infectious supportive nonpharmacologic acute hallucinogen sensory csf mri dietary core'.split(' '));
const plural = w => /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' : w + 's';
export function headingOf(q) {
  const own = q.trim().replace(/\.$/, ''), r = own.replace(/^Name (?:an?|one) /, '');
  if (r === own) return own;
  const m = r.match(STOP), cut = m ? m.index : r.length, rest = r.slice(cut);
  if (/\b(?:that|which) (?!can\b|should\b)|\bits\b|\((?:an?|not) |\bmonitor in a\b/.test(rest)) return own;
  let ok = false;
  const lead = r.slice(0, cut).split(/(, | or | and )/).map((c, i) => {
    if (i % 2) return c;
    const w = c.split(' ').pop(), l = w.toLowerCase();
    if (NOUNS.has(l)) { ok = true; return c.slice(0, c.length - w.length) + plural(w); }
    if (ADJ.has(l)) { ok = false; return c; }
    return null;
  });
  if (!ok || lead.includes(null)) return own;
  const h = lead.join('') + rest;
  return h[0].toUpperCase() + h.slice(1);
}

const CSS = `:root{--bg:#141d30;--card:#1c2740;--line:#33415f;--ink:#edf1f8;--mute:#a9b6cf;--gold:#f0c674}*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:400 17px/1.6 "Atkinson Hyperlegible",system-ui,sans-serif}
@font-face{font-family:"Atkinson Hyperlegible";src:url(/fonts/atkinson-400.woff2) format("woff2");font-weight:400;font-display:swap}@font-face{font-family:"Atkinson Hyperlegible";src:url(/fonts/atkinson-700.woff2) format("woff2");font-weight:700;font-display:swap}@font-face{font-family:"Pixelify Sans";src:url(/fonts/pixelify-sans-600.woff2) format("woff2");font-weight:600;font-display:swap}
main{max-width:720px;margin:0 auto;padding:20px 18px 48px}a{color:var(--gold)}nav{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-bottom:26px}nav a{text-decoration:none}.logo{font:600 21px "Pixelify Sans",sans-serif;letter-spacing:.04em}
h1{font-size:clamp(26px,5vw,36px);line-height:1.2;margin:0 0 8px}h2{font-size:20px;margin:30px 0 8px;color:var(--gold)}.sub{color:var(--mute);margin:0 0 20px}
ol,ul{margin:0;padding-left:26px}li{margin:4px 0}.pearl{background:var(--card);border-left:4px solid var(--gold);padding:12px 16px;margin:0}
.play{display:inline-block;background:var(--gold);color:#1a2233;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:10px;margin:8px 0}.box{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin:30px 0}.box p{margin:0 0 8px}
table{width:100%;border-collapse:collapse;margin:0 0 8px}th,td{text-align:left;vertical-align:top;padding:10px 12px 10px 0;border-bottom:1px solid var(--line);line-height:1.4}th{color:var(--mute);font-weight:400;font-size:14px}th:last-child,td:last-child{padding-right:0}.own{display:block;color:var(--mute);font-size:13px}.gl{list-style:none;padding:0}.gl li{margin:12px 0}.note{color:var(--mute);font-size:15px;margin-top:30px}.play+.play{margin-left:10px}@media(max-width:520px){table{font-size:15.5px}.play+.play{margin-left:0}}
footer{border-top:1px solid var(--line);margin-top:36px;padding-top:14px;color:var(--mute);font-size:14px}`;
const page = ({ title, desc, path, body, ld }) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${SITE}${path}"><link rel="icon" href="/favicon.ico?v=4"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${SITE}${path}"><meta property="og:type" content="article"><meta property="og:image" content="${SITE}/icons/share-1200x630.png"><meta name="twitter:card" content="summary_large_image">${ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>` : ''}<style>${CSS}</style></head><body><main><nav><a class="logo" href="/?ref=learn">BLACK SHEEP</a><a href="/learn">All past prompts</a></nav>${body}<footer>From Black Sheep, a free daily psychiatry and neurology trivia game. For study only, not medical advice.</footer></main></body></html>`;
const html = (s, status = 200) => new Response(s, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': status === 200 ? 'public, max-age=3600' : 'no-store' } });

const answersOf = p => p.a.map(l => l.slice(1).split('|').map(x => (x || '').trim())).map(([n, pct, , fl]) => ({ n, pct: parseFloat(pct), g: /^gunner$/i.test(fl || '') })).sort((a, b) => b.pct - a.pct);
const PLAY = `<div class="box"><p>Seven new prompts every night. The rarer your answer, the deeper the sheep sleeps.</p><a class="play" href="/?ref=learn">Play tonight's Black Sheep</a></div>`;

// daily medical games compared: name, link, ours?, one day's round, what it covers, what sets it apart
const CHECKED = '2026-12-25', GAMES = [
  ['Games like MedRare and Krillion', 'Krillion is a general trivia game: any correct answer scores, and answers that fewer people give score more. These four do the same with medicine.', [
    ['Black Sheep', '/?ref=games', 1, '7 prompts, 25 seconds each', 'Psychiatry and neurology', 'Rarer answers send a sheep deeper into sleep. In Blitz mode you name as many answers as you can. You can duel a friend, and past nights are free to replay.'],
    ['MedRare', 'https://medrare.io/', 0, '7 questions, 30 seconds each', 'General medicine', 'An answer earns 10 to 100 points, depending on how few people give it. There is a live two-player mode. Older days come with its paid plan.'],
    ['notahorse', 'https://notahorse.org/', 0, '5 prompts, 25 seconds each', 'General medicine', 'The shortest of the four. Rarer answers carry your pony further up a mountain. There is also a two-player mode.'],
    ['Zebra', 'https://www.playzebra.io/', 0, '7 prompts, 30 seconds each', 'General medicine', 'Answers earn carrots, and your total buys an animal, from a mule up to a zebra.'],
  ]],
  ['Games like Doctordle', 'These give you a case and ask for the diagnosis.', [
    ['Doctordle', 'https://doctordle.org/', 0, '1 case, up to 6 clues', 'General medicine', 'The case starts with one line, and each wrong guess adds another.'],
    ['DSMdle', 'https://dsmdle.net/', 0, '1 case, up to 5 clues', 'Psychiatry', 'The answer is always a DSM-5 diagnosis. It also has an archive and practice cases.'],
    ['Radiordle', 'https://www.radiordle.org/', 0, '1 image, 5 guesses', 'Radiology', 'You name the diagnosis from a medical image. Past cases are in its archive.'],
  ]],
  ['The other way around', 'Here you get the condition and name what goes with it.', [
    ['Constellation', 'https://medconstellation.org/?ref=games', 1, '5 conditions, on a timer', 'General medicine', 'Each star is a classic feature of the condition. Every one you name lights up and adds time. You can duel a friend, and past nights are free to replay.'],
  ]],
];
const PICKS = [['Psychiatry or neurology', 'Black Sheep for recall, DSMdle for cases'], ['A bit of everything', 'MedRare, notahorse or Zebra'], ['Working out a diagnosis', 'Doctordle'], ['Reading images', 'Radiordle'], ['Remembering what goes with a condition', 'Constellation']];
function gamesPage(path) {
  const all = GAMES.flatMap(g => g[2]), a = g => `<a href="${esc(g[1])}">${esc(g[0])}</a>`;
  return html(page({ title: 'Daily medical games like MedRare, Krillion and Doctordle', desc: `${all.length} free daily medical games compared: how a round works, what each one covers and which to try first.`, path,
    ld: { '@context': 'https://schema.org', '@type': 'ItemList', name: 'Daily medical games', numberOfItems: all.length, itemListElement: all.map((g, i) => ({ '@type': 'ListItem', position: i + 1, name: g[0], url: new URL(g[1], SITE).origin + '/' })) },
    body: `<h1>Daily medical games, compared</h1><p class="sub">Eight games with a free round every day. We make two of them, Black Sheep and Constellation.</p>
<table><thead><tr><th>Game</th><th>Each day</th><th>Covers</th></tr></thead><tbody>${all.map(g => `<tr><td>${a(g)}${g[2] ? '<span class="own">Ours</span>' : ''}</td><td>${esc(g[3])}</td><td>${esc(g[4])}</td></tr>`).join('')}</tbody></table>
${GAMES.map(([h, intro, gs]) => `<h2>${esc(h)}</h2><p>${esc(intro)}</p><ul class="gl">${gs.map(g => `<li><b>${a(g)}</b>${g[2] ? ' (ours)' : ''}. ${esc(g[5])}</li>`).join('')}</ul>`).join('')}
<h2>Which one to try first</h2><ul>${PICKS.map(([k, v]) => `<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join('')}</ul>
<div class="box"><p>Both of ours are free, with a new round every night.</p><a class="play" href="/?ref=games">Play Black Sheep</a><a class="play" href="https://medconstellation.org/?ref=games">Play Constellation</a></div>
<p class="note">Details checked ${new Date(CHECKED + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}. We have no connection to the games we didn't make. Names belong to their owners.</p>` }));
}

// one entry per past prompt, oldest first; worked out again only when another night ends
let MADE = null;
function entries(pick, first, isoDay) {
  const upto = isoDay(Date.now() - 36 * 3600e3); // the last night that is over even at UTC-12
  if (MADE && MADE.upto === upto) return MADE;
  const list = [], by = new Map(), seen = new Set();
  for (let d = first; d <= upto; d = isoDay(Date.parse(d + 'T12:00:00Z') + 864e5)) for (const p of pick(d)) {
    if (seen.has(p.q)) continue; seen.add(p.q);
    let s = slugOf(headingOf(p.q)); while (by.has(s)) s += '-2';
    const e = { p, slug: s, h: headingOf(p.q), d }; by.set(s, e); list.push(e);
  }
  return (MADE = { upto, list, by });
}

export function learnRoute(req, pick, first, isoDay) {
  const path = new URL(req.url).pathname.replace(/(.)\/$/, '$1');
  if (path !== '/sitemap.xml' && path !== '/learn' && path !== '/daily-medical-games' && !path.startsWith('/learn/')) return null;
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('', { status: 405 });
  if (path === '/daily-medical-games') return gamesPage(path);
  const { list, by } = entries(pick, first, isoDay);
  if (path === '/sitemap.xml') {
    const u = (loc, mod) => `  <url><loc>${SITE}${loc}</loc>${mod ? `<lastmod>${mod}</lastmod>` : ''}</url>`;
    return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[u('/'), u('/learn'), u('/daily-medical-games', CHECKED), ...list.map(e => u('/learn/' + e.slug, e.d))].join('\n')}\n</urlset>\n`, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
  }
  if (path === '/learn') {
    const g = new Map(); for (const e of list) (g.get(e.p.topic) || g.set(e.p.topic, []).get(e.p.topic)).push(e);
    return html(page({ title: 'Psychiatry and neurology lists for the shelf and wards | Black Sheep', desc: `${list.length} free psychiatry and neurology lists with teaching pearls, from past nights of Black Sheep.`, path,
      body: `<h1>Psychiatry and neurology, one list at a time</h1><p class="sub">${list.length} prompts from past nights, each with its accepted answers and a teaching pearl. More are added every day.</p>${[...g].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([t, es]) => `<h2>${esc(t)}</h2><ul>${es.map(e => `<li><a href="/learn/${e.slug}">${esc(e.h)}</a></li>`).join('')}</ul>`).join('')}${PLAY}<p>Want more to play? See <a href="/daily-medical-games">daily medical games, compared</a>.</p>` }));
  }
  const e = by.get(path.slice(7));
  if (!e) return html(page({ title: 'Not found | Black Sheep', desc: '', path: '/learn', body: `<h1>That page isn't here</h1><p><a href="/learn">See every past prompt</a></p>${PLAY}` }), 404);
  const as = answersOf(e.p), rel = list.filter(x => x !== e && x.p.topic === e.p.topic).slice(0, 6);
  return html(page({ title: `${e.h} | Black Sheep`, desc: `${as.length} answers, including ${as.slice(0, 3).map(a => a.n).join(', ')}. With a teaching pearl.`.slice(0, 300), path,
    ld: { '@context': 'https://schema.org', '@type': 'LearningResource', name: e.h, url: SITE + path, learningResourceType: 'Study list', isAccessibleForFree: true, inLanguage: 'en', about: e.p.topic, datePublished: e.d, publisher: { '@type': 'Organization', name: 'Black Sheep', url: SITE } },
    body: `<h1>${esc(e.h)}</h1><p class="sub">${esc(e.p.topic)}. ${as.length} accepted answers, roughly from most to least commonly named.</p><ol>${as.map(a => `<li>${esc(a.n)}</li>`).join('')}</ol><h2>Teaching pearl</h2><p class="pearl">${esc(e.p.pearl)}</p>${PLAY}${rel.length ? `<h2>More in ${esc(e.p.topic)}</h2><ul>${rel.map(x => `<li><a href="/learn/${x.slug}">${esc(x.h)}</a></li>`).join('')}</ul>` : ''}` }));
}
