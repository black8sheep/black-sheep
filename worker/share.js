// Shared results: /?c=<night> and duel challenges /?vs=<night> open the game on that night, and their link previews say how that
// night went: a title with the score and a picture of the sleep stage reached (icons/share-<mode>-<stage>.png).
// The bytes in ?c= are written by packC in index.html
const T = [0, 30, 140, 260, 400], TB = [0, 30, 500, 1100, 1900], STAGE = ['Wake', 'N1', 'N2', 'N3', 'REM'], FILE = ['wake', 'n1', 'n2', 'n3', 'rem'];
const raw = q => atob(q.replace(/-/g, '+').replace(/_/g, '/'));
const day0 = Date.UTC(2026, 10, 27, 12);

// { d: night, n: its number, bz: Blitz?, p: points, a: answers named } or null for anything malformed
export function sharedNight(q) {
  try {
    const c = q.get('c'), vs = q.get('vs');
    if (q.get('room')) return null;
    if (vs) {
      const o = JSON.parse(decodeURIComponent(escape(raw(vs)))), rows = o.p.length === 1 ? o.p[0].r : [], bz = o.m === 'b';
      const night = { d: o.d, n: Math.round((Date.parse(o.d + 'T12:00:00Z') - day0) / 864e5) + 1 };
      if (rows.length !== 7) return night; // an invitation or a finished match: the night only
      return { ...night, bz, p: rows.reduce((t, r) => t + (+r[bz ? 0 : 1] || 0), 0), a: rows.reduce((t, r) => t + (bz ? r.length - 1 : r[0] >= 0 ? 1 : 0), 0) };
    }
    if (!c || c.length > 1500) return null;
    const b = [...raw(c)].map(x => x.charCodeAt(0)), bz = b[0] === 17 || b[0] === 19, n = b[1] << 8 | b[2];
    if (!(b[0] >= 16 && b[0] <= 19) || !n) return null;
    // 18 and 19: a challenge to one friend, or a finished duel. The preview gives nothing away: only which of the two it is
    if (b[0] > 17) {
      let i = 7, k = 0;
      while (i < b.length) { i += 5 + b[i + 4]; for (let j = 0; j < 7; j++) i += bz ? 3 + b[i + 2] : 2; k++; }
      return i === b.length && (k === 1 || k === 2) ? { d: new Date(day0 + (n - 1) * 864e5).toISOString().slice(0, 10), n, k } : null;
    }
    let i = 11, p = 0, a = 0;
    for (let k = 0; k < 7; k++) {
      if (bz) { p += b[i] << 8 | b[i + 1]; a += b[i + 2]; i += 3 + b[i + 2]; } else { p += b[i + 1]; if (b[i]) a++; i += 2; }
    }
    return i === b.length ? { d: new Date(day0 + (n - 1) * 864e5).toISOString().slice(0, 10), n, bz, p, a } : null;
  } catch (e) { return null; }
}

// the page's og: tags, rewritten for that night. s holds only numbers by now, so nothing from the link reaches the page as text
export function shareTags(og, s, url) {
  if (s.k) {
    const plain = { 'og:title': s.k === 2 ? 'See who slept deeper' : 'You have been challenged', 'og:description': `Black Sheep #${s.n}: ${s.k === 2 ? 'a duel between two sheep.' : 'the same 7 prompts for both of you.'}`, 'og:url': `${url.origin}/?c=${url.searchParams.get('c').replace(/[^\w-]/g, '')}` };
    return og.replace(/(<meta property="(og:[a-z]+)" content=")[^"]*/g, (m, a, k) => plain[k] ? a + plain[k] : m);
  }
  const pts = Math.min(9999, Math.max(0, Math.round(s.p))), t = s.bz ? TB : T;
  let st = 0; while (st < 4 && pts >= t[st + 1]) st++;
  const title = s.bz ? `I named ${s.a} answer${s.a === 1 ? '' : 's'} for ${pts} points in Blitz. Can you beat it?`
    : st ? `I reached ${STAGE[st]} with ${pts} points. Can you ${st === 4 ? 'match that' : 'sleep deeper'}?` : `I stayed awake with ${pts} points. Can you fall asleep?`;
  const key = url.searchParams.get('c') ? 'c' : 'vs', self = `${url.origin}/?${key}=${url.searchParams.get(key).replace(/[^\w-]/g, '')}`;
  const set = { 'og:title': title, 'og:description': `Black Sheep #${s.n}. Play the same 7 psychiatry and neurology prompts, then see who won.`, 'og:url': self,
    'og:image': `https://sleepblacksheep.org/icons/share-${s.bz ? 'blitz' : 'classic'}-${FILE[st]}.png` };
  return og.replace(/(<meta property="(og:[a-z]+)" content=")[^"]*/g, (m, a, k) => set[k] ? a + set[k] : m);
}
