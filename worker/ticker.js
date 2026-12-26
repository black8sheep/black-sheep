// Private live ticker of daily players for all three games, for the maker only. In Gram Slam a player counts once a day, by dying or by finishing.
// GET /ticker/<KEY>            the page (refreshes itself every minute)
// GET /ticker/<KEY>/day/<DATE> that night's public counts: { bs: {...}, cn: {...}, gs: { n: players, w: those who finished, refs } }
// Only the SHA-256 of the key is kept here, so the public repo doesn't give the page away.
// Everything shown is aggregate counts that /api/scores/<DATE> (Gram Slam: /api/runs/<DATE>) on each site already gives; no player ids.

const KEY_SHA256 = 'c6c458d022d5921d559c82350e68cfd18f8c6e933afcaa43967cc9fe4a3a6ef1';
const ROUTE = /^\/ticker\/([0-9a-f]{32})(\/day\/(\d{4}-\d\d-\d\d))?\/?$/;
const FIRST = '2026-12-03', GS_FIRST = '2026-12-26';
const PRIVATE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' };

async function sha256hex(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

const pick = o => o && typeof o === 'object'
  ? { n: o.n | 0, refs: o.refs || {}, new: o.new | 0, ret: o.ret | 0, back: o.back | 0, kept: o.kept | 0 }
  : null;

export async function tickerRoute(req, env) {
  const m = new URL(req.url).pathname.match(ROUTE);
  if (!m) return null;
  if (req.method !== 'GET' || (await sha256hex(m[1])) !== KEY_SHA256) return new Response('Not found', { status: 404 });
  if (!m[3]) return new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', ...PRIVATE } });
  const d = m[3];
  if (d < FIRST) return new Response('{}', { status: 400, headers: PRIVATE });
  const get = async f => { try { const r = await f(); return r.ok ? pick(await r.json()) : null; } catch (e) { return null; } };
  const runs = async () => { if (d < GS_FIRST) return null; try { const r = await fetch('https://gramslam.org/api/runs/' + d, { headers: { 'user-agent': 'black-sheep-ticker' } }); if (!r.ok) return null; const o = await r.json(); return { n: o.n | 0, w: o.w | 0, refs: o.refs || {} }; } catch (e) { return null; } };
  const [bs, cn, bz, gs] = await Promise.all([
    get(() => env.DAYS.get(env.DAYS.idFromName(d)).fetch(new Request('https://sleepblacksheep.org/api/scores/' + d))),
    get(() => fetch('https://medconstellation.org/api/scores/' + d, { headers: { 'user-agent': 'black-sheep-ticker' } })),
    get(() => env.DAYS.get(env.DAYS.idFromName(d + ':blitz')).fetch(new Request('https://sleepblacksheep.org/api/scores/' + d + '?m=blitz'))),
    runs(),
  ]);
  return new Response(JSON.stringify({ d, bs, cn, bz: bz ? bz.n : 0, gs }), { headers: { 'content-type': 'application/json', ...PRIVATE } });
}

const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
<title>Ticker</title>
<style>
:root{--bg:#0f1115;--card:#181b22;--line:#2a2f3a;--text:#e8eaf0;--muted:#8b92a3;--bs:#f2c14e;--cn:#6ea8ff;--gs:#ff7d9c}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:860px;margin:0 auto;padding:16px}
header{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:12px}
h1{font-size:17px;margin:0;font-weight:600}#upd{color:var(--muted);font-size:13px}
.grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
.name{font-size:13px;color:var(--muted);display:flex;align-items:center;gap:6px}
.dot{width:10px;height:10px;border-radius:50%}
.big{font-size:56px;font-weight:700;line-height:1.05;margin:4px 0 2px;font-variant-numeric:tabular-nums}
.sub{color:var(--muted);font-size:13px}
.split{display:flex;gap:14px;margin-top:10px;font-size:14px;font-variant-numeric:tabular-nums}
.split b{font-size:18px}
.refs{margin-top:10px;font-size:13px}.refs div{display:flex;justify-content:space-between;border-top:1px solid var(--line);padding:4px 0}
.refs span:last-child{font-variant-numeric:tabular-nums}
.chart{margin-top:12px}svg{width:100%;height:auto;display:block}
.legend{display:flex;gap:14px;font-size:13px;color:var(--muted);margin-bottom:6px;flex-wrap:wrap}
.legend span{display:flex;align-items:center;gap:6px}
@media(max-width:560px){.grid{grid-template-columns:1fr}.big{font-size:48px}}
</style></head><body><main>
<header><h1>Daily finishers</h1><div id="upd">Loading…</div></header>
<div class="grid">
 <div class="card" id="c-bs"><div class="name"><i class="dot" style="background:var(--bs)"></i>Black Sheep · today</div><div class="big">–</div><div class="sub"></div><div class="split"></div><div class="refs"></div></div>
 <div class="card" id="c-cn"><div class="name"><i class="dot" style="background:var(--cn)"></i>Constellation · today</div><div class="big">–</div><div class="sub"></div><div class="split"></div><div class="refs"></div></div>
 <div class="card" id="c-gs"><div class="name"><i class="dot" style="background:var(--gs)"></i>Gram Slam · today</div><div class="big">–</div><div class="sub"></div><div class="split"></div><div class="refs"></div></div>
</div>
<div class="card chart"><div class="legend"><span><i class="dot" style="background:var(--bs)"></i>Black Sheep</span><span><i class="dot" style="background:var(--cn)"></i>Constellation</span><span><i class="dot" style="background:var(--gs)"></i>Gram Slam</span><span>Hollow point = today, still counting</span></div><svg id="svg" viewBox="0 0 800 320" role="img" aria-label="Daily finishers by night"></svg></div>
</main>
<script>
const FIRST='${FIRST}', TZ='America/New_York', base=location.pathname.replace(/\\/$/,'');
const days={};
const etDay=t=>new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(t);
function range(){const out=[],end=etDay(new Date());let t=new Date(FIRST+'T12:00:00Z');for(let d=FIRST;d<=end;t=new Date(t.getTime()+864e5),d=t.toISOString().slice(0,10))out.push(d);return out}
async function load(d){try{const r=await fetch(base+'/day/'+d,{cache:'no-store'});if(r.ok)days[d]=await r.json()}catch(e){}}
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const SRC={direct:'Direct visit',share:'Shared result',duel:'Duel invite',room:'Live room invite',group:'Friend group',learn:'Search (past-night pages)',games:'Medical games page',groups:'Group play page',bs:'Black Sheep',cn:'Constellation',cal:'Calendar reminder',push:'Daily reminder',hn:'Hacker News',ph:'Product Hunt',sdn:'Student Doctor Network',x:'X',me:'Your own test',medrare:'Medrare list',adoryvo:'Adoryvo list',diagnosica:'Diagnosica blog',aclp:'ACLP medical students'};
const DIR={alldle:'Alldle',dailydles:'Daily Dles',dlelist:'Dle List',playlin:'Playlin',puzzled:'Puzzled'};
const SUB={psychuk:'PsychiatryDoctorsUK',ns:'NursingStudent',pa:'PAstudent',do:'osteopathic',sp:'SideProject',webgames:'WebGames',trivia:'trivia',medschool:'medicalschool',step2:'Step2',residency:'Residency',msuk:'medicalschooluk',img:'IMGreddit',comlex:'COMLEX',anki:'medicalschoolanki',usmle:'USMLE'};
function srcName(k){
  if(SRC[k])return SRC[k];
  if(/^bsky/.test(k))return 'Bluesky';
  let m=k.match(/^rd-([a-z0-9]+?)(-bs|-cn)?$/);if(m)return SUB[m[1]]?'Reddit r/'+SUB[m[1]]:'Reddit';
  m=k.match(/^dir-([a-z0-9-]+)$/);if(m)return DIR[m[1]]||'Game directory';
  return 'Other link';
}
function card(id,g,yest,bz){
  const el=document.getElementById(id);
  el.querySelector('.big').textContent=g?g.n:'–';
  el.querySelector('.sub').textContent=(yest?'Yesterday '+yest.n:'')+(bz===undefined?'':' · Blitz today '+bz);
  el.querySelector('.split').innerHTML=!g?'':id==='c-gs'?'<div><b>'+(g.n-g.w)+'</b> incomplete</div><div><b>'+g.w+'</b> finished</div>':g?'<div><b>'+g.new+'</b> new</div><div><b>'+g.ret+'</b> returning</div><div><b>'+g.back+'</b> back from yesterday</div>':'';
  const m={};if(g)for(const [k,v] of Object.entries(g.refs)){const n=srcName(k);m[n]=(m[n]||0)+v}
  const refs=Object.entries(m).sort((a,b)=>b[1]-a[1]).slice(0,6);
  el.querySelector('.refs').innerHTML=refs.length?'<div class="sub" style="border:0">Top sources today</div>'+refs.map(([k,v])=>'<div><span>'+esc(k)+'</span><span>'+v+'</span></div>').join(''):'';
}
function chart(ds){
  const lines=[['bs','#f2c14e'],['cn','#6ea8ff'],['gs','#ff7d9c']], val=(d,k)=>days[d]&&days[d][k]?days[d][k].n:null;
  const svg=document.getElementById('svg'),W=Math.round(Math.max(340,Math.min(800,svg.clientWidth||800))),H=Math.round(W<560?W*0.62:320),L=36,R=12,T=14,B=30;svg.setAttribute('viewBox','0 0 '+W+' '+H);
  const max=Math.max(5,...ds.flatMap(d=>lines.map(l=>val(d,l[0])||0)));
  const step=max<=10?2:max<=25?5:max<=60?10:max<=150?25:Math.ceil(max/5/50)*50, top=Math.ceil(max/step)*step;
  const x=i=>L+(ds.length<2?0:i*(W-L-R)/(ds.length-1)), y=v=>T+(H-T-B)*(1-v/top);
  let s='';
  for(let v=0;v<=top;v+=step)s+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="#2a2f3a"/><text x="'+(L-6)+'" y="'+(y(v)+4)+'" fill="#8b92a3" font-size="12" text-anchor="end">'+v+'</text>';
  const maxL=W<560?4:7, every=Math.max(1,Math.ceil((ds.length-1)/(maxL-1)));
  for(let i=ds.length-1;i>=0;i-=every){const d=ds[i],last=i===ds.length-1;s+='<text x="'+x(i)+'" y="'+(H-10)+'" fill="#8b92a3" font-size="12" text-anchor="'+(last?'end':i===0?'start':'middle')+'">'+(last?'Today':(+d.slice(5,7))+'/'+(+d.slice(8)))+'</text>'}
  for(const [k,c] of lines){
    const pts=ds.map((d,i)=>[i,val(d,k)]).filter(p=>p[1]!==null), last=ds.length-1;
    const done=pts.filter(p=>p[0]<last), today=pts.find(p=>p[0]===last);
    if(done.length>1)s+='<polyline fill="none" stroke="'+c+'" stroke-width="2.5" stroke-linejoin="round" points="'+done.map(p=>x(p[0])+','+y(p[1])).join(' ')+'"/>';
    if(today&&done.length){const p=done[done.length-1];s+='<line x1="'+x(p[0])+'" y1="'+y(p[1])+'" x2="'+x(today[0])+'" y2="'+y(today[1])+'" stroke="'+c+'" stroke-width="2" stroke-dasharray="5 5"/>'}
    done.forEach(p=>{s+='<circle cx="'+x(p[0])+'" cy="'+y(p[1])+'" r="3" fill="'+c+'"><title>'+ds[p[0]]+': '+p[1]+'</title></circle>'});
    if(today)s+='<circle cx="'+x(today[0])+'" cy="'+y(today[1])+'" r="5" fill="#0f1115" stroke="'+c+'" stroke-width="2.5"><title>'+ds[last]+' (partial): '+today[1]+'</title></circle><text x="'+(x(today[0])-8)+'" y="'+(y(today[1])-9)+'" fill="'+c+'" font-size="13" font-weight="600" text-anchor="end" stroke="#181b22" stroke-width="4" paint-order="stroke">'+today[1]+'</text>';
  }
  svg.innerHTML=s;
}
let lastFull=0;
async function tick(){
  const ds=range(), today=ds[ds.length-1], yest=ds[ds.length-2];
  const full=Date.now()-lastFull>10*60e3;
  await Promise.all(ds.filter(d=>full||d===today||d===yest||!days[d]).map(load));
  if(full)lastFull=Date.now();
  const t=days[today]||{}, y=days[yest]||{};
  card('c-bs',t.bs,y.bs,t.bz||0);card('c-cn',t.cn,y.cn);card('c-gs',t.gs&&{refs:{},...t.gs},y.gs);chart(ds);
  document.getElementById('upd').textContent='Updated '+new Date().toLocaleTimeString('en-US',{timeZone:TZ,hour:'numeric',minute:'2-digit',second:'2-digit'})+' ET · every minute';
}
tick();setInterval(tick,60e3);
window.addEventListener('resize',()=>chart(range()));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()});
</script></body></html>`;
