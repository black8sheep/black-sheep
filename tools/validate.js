// node tools/validate.js index.html [YYYY-MM-DD days] : checks bank.txt (format, every accepted spelling lands on its own answer,
// every night has 7 prompts, the server and the page agree on the topics line); optionally lists the nights from a date
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'index.html'), 'utf8');
const bank = fs.readFileSync(path.join(__dirname, '..', 'bank.txt'), 'utf8'), worker = fs.readFileSync(path.join(__dirname, '..', 'worker', 'index.js'), 'utf8');
const js = html.slice(html.lastIndexOf('<script>') + 8);
const cut = (a, b) => { const i = js.indexOf(a), j = js.indexOf(b, i); if (i < 0 || j < 0) throw new Error('marker ' + a); return js.slice(i, j); };
// the game's own parser, nightly pick and answer matcher, lifted from the page
const src = cut('function parseBank', 'const pad2') + cut('const dayNum', 'const shiftDay') + 'const NIGHT="";' + cut('function pickDay', 'const BANK=') + cut('const norm=', 'const esc=') + ';module.exports={parseBank,pickDay,match,suggest,norm}';
const m = { exports: {} }; new Function('module', src)(m);
const { parseBank, pickDay, match, suggest, norm } = m.exports;
const TOPICS = new Set([...worker.matchAll(/^ {2}\['([^']+)', \//gm)].map(x => x[1]));
const B = parseBank(bank), seen = new Set(); let bad = 0;
const err = (q, t) => { bad++; console.log('✗', q, '::', t); };
for (const p of B) {
  if (seen.has(norm(p.q))) err(p.q, 'duplicate question'); seen.add(norm(p.q));
  if (!p.pearl) err(p.q, 'no PEARL');
  if (!TOPICS.has(p.topic)) err(p.q, `TOPIC "${p.topic}" is not in worker/index.js`);
  if (p.date && (isNaN(Date.parse(p.date + 'T12:00:00Z')) || new Date(p.date + 'T12:00:00Z').toISOString().slice(0, 10) !== p.date)) err(p.q, 'bad DATE ' + p.date);
  if (p.a.length > 60) err(p.q, 'more than 60 answers (duel links carry at most 60)');
  if (p.a.filter(a => a[3]).length > 2) err(p.q, 'more than 2 gunner answers');
  p.a.forEach(([name, pct, al], i) => {
    if (!(pct >= 0 && pct <= 100)) err(p.q, 'percent of ' + name);
    for (const t of [name, ...al]) {
      const s = suggest(t, p.a), k = s.k < 0 ? -1 : match(s.exact ? t : p.a[s.k][0], p.a);
      if (k !== i) err(p.q, `"${t}" (${name}) lands on ${k < 0 ? 'nothing' : p.a[k][0]}`);
    }
  });
}
for (let k = 0, t = Date.now(); k < 60; k++) {
  const d = new Date(t + k * 864e5).toISOString().slice(0, 10), n = pickDay(B, d);
  if (new Set(n).size !== 7) err(d, `night has ${n.length} prompts`);
  const pinned = B.filter(p => p.date === d).length; if (pinned > 7) err(d, `${pinned} prompts dated for one night`);
}
console.log(`${B.length} prompts, ${B.reduce((t, p) => t + p.a.length, 0)} answers. ${bad} problems.`);
if (process.argv[3]) for (let k = 0, t = Date.parse(process.argv[3] + 'T12:00:00Z'); k < +(process.argv[4] || 1); k++) { const d = new Date(t + k * 864e5).toISOString().slice(0, 10); console.log(d + '\n  ' + pickDay(B, d).map(p => p.q).join('\n  ')); }
process.exit(bad ? 1 : 0);
