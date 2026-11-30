// Four scheduled watch-only briefs, using the current cycle's existing public market data.
// Never changes candidate rules, feed, positions or actual trades.
import { pickTop2 } from '../scoring.mjs';
import { marketState } from '../enrich.mjs';
import { watchDecision } from '../watch-decision.mjs';
import { fmtPrice } from '../format.mjs';
const H=3600000, M=60000;
export const HOURS=Object.freeze([6,12,17,23]);
export const briefingEnabled=env=>String(env?.RADAR_TOP5_BRIEFING??'off').toLowerCase()==='on';
const validSymbol=s=>typeof s==='string'&&/^[A-Z0-9]+USDT$/.test(s);
const price=x=>Number.isFinite(x)&&x>0;
const fresh=(t,now,age)=>Number.isFinite(t)&&t<=now+M&&now-t<=age;
export function briefingSlot(now) {
  if(!Number.isFinite(now))return null;
  const d=new Date(now+9*H), hour=d.getUTCHours();
  return HOURS.includes(hour)?{key:d.toISOString().slice(0,10)+'-'+String(hour).padStart(2,'0'),hour}:null;
}
export function briefingPicks(rows,now) {
  if(!Array.isArray(rows))return [];
  const usable=rows.filter(r=>validSymbol(r?.symbol)&&price(r.price)&&fresh(r.priceAt,now,10*M)&&fresh(r.candleAt,now,15*M)&&
    ['LONG','SHORT'].includes(r.candidate?.dir)&&!r.candidate.mtfConflict&&
    ['1H','4H','15m'].every(tf=>['UP','DOWN','FLAT','SIDEWAYS','RANGE','NEUTRAL'].includes(r.mtf?.[tf]?.dir))&&
    Array.isArray(r.candidate.blockers)&&!r.candidate.blockers.length&&
    price(r.candidate.dist?.level)&&Number.isFinite(r.candidate.score)&&
    Number.isFinite(r.candidate.dist?.atrUnits)&&r.candidate.dist.atrUnits<=2);
  return pickTop2(usable,5);
}
function levels(r){
  const xs=Object.values(r.mtf??{});
  const support=[r.low,r.swingLow,...xs.flatMap(t=>t.support??[])].filter(v=>price(v)&&v<r.price);
  const resistance=[r.high,r.swingHigh,...xs.flatMap(t=>t.resistance??[])].filter(v=>price(v)&&v>r.price);
  return {support:support.length?Math.max(...support):null,resistance:resistance.length?Math.min(...resistance):null};
}
const fmt=x=>price(x)?fmtPrice(x):'미확인';
const num=(x,n=2)=>Number.isFinite(x)?x.toFixed(n):'미확인';
export function buildBriefing(rows,now,slot,previous=[],stats=null,failed=0) {
  const btc=rows.find(r=>r.symbol==='BTCUSDT'&&fresh(r.priceAt,now,10*M)&&fresh(r.candleAt,now,15*M));
  const picks=briefingPicks(rows,now);
  const market=marketState(btc?.mtf);
  const actual=new Date(now+9*H).toISOString().slice(11,16);
  const prior=new Set(previous.map(p=>p.symbol+':'+p.dir));
  const items=picks.map(({row:r,rank})=>{
    const c=r.candidate, d=watchDecision(r), l=levels(r), long=c.dir==='LONG';
    const invalid=long?l.support:l.resistance;
    const reason=[c.parts?.mtf?.note,c.parts?.structure?.note,Number.isFinite(r.volume)?'거래대금 '+num(r.volume)+'배':null,
      Number.isFinite(r.oi15)?'15분 OI '+num(r.oi15)+'%':null,Number.isFinite(r.funding)?'펀딩 '+num(r.funding,4)+'%':null].filter(Boolean).join(' · ');
    return {symbol:r.symbol,dir:c.dir,score:c.score,rank,price:r.price,trigger:d.trigger,reason, support:l.support,resistance:l.resistance,
      invalid,change:prior.has(r.symbol+':'+c.dir)?'유지':'신규'};
  });
  const lines=['RICH300 핵심 관심종목 TOP 5',slot.key.slice(0,10)+' '+String(slot.hour).padStart(2,'0')+':00 KST · 분석 '+actual,
    'BTC 시장 '+market+' · 15분 '+num(btc?.change15)+'%', '정밀 분석 '+rows.length+'종목 / 수집 실패 '+failed+'종목'+(stats?.scan?.eligible?' / 전체 적격 '+stats.scan.eligible+'종목':''),
    '선정 '+items.length+'/5 · 조건점수 55점 이상 · 승률 아님'];
  for(const p of items)lines.push('',p.rank+'. '+p.symbol+' '+p.dir+' · '+Math.round(p.score)+'점 · '+p.change,
    '분석가 '+fmt(p.price),'이유: '+(p.reason||'근거 미확인'),'확인: '+p.trigger,
    '지지 '+fmt(p.support)+' / 저항 '+fmt(p.resistance),
    '관심 해제: '+(price(p.invalid)?'5분봉 '+fmt(p.invalid)+(p.dir==='LONG'?' 하향 이탈':' 상향 돌파'):'구조 재확인 필요')+' 또는 추세 역행');
  if(items.length<5)lines.push('','조건 충족 종목 부족 · 나머지는 채우지 않음');
  const current=new Set(items.map(p=>p.symbol+':'+p.dir));
  const dropped=previous.filter(p=>!current.has(p.symbol+':'+p.dir)).map(p=>p.symbol+' '+p.dir);
  if(dropped.length)lines.push('이전 목록 제외: '+dropped.join(', ')+' (재선정 안 됨)');
  lines.push('','관찰용 · 확정 진입 검토는 별도 알림 · 추격 금지');
  return {text:lines.join('\n'),items};
}
// Expired or disabled lists never affect the existing scanning priority.
export function briefingSymbols(state,now,env) {
  const b=state?.top5Briefing;
  return briefingEnabled(env)&&Number.isFinite(b?.at)&&b.at<=now&&now-b.at<=8*H&&Array.isArray(b.items)
    ?[...new Set(b.items.map(p=>p.symbol).filter(validSymbol))].slice(0,5):[];
}
// Persist an attempted slot before sending. Unknown delivery (timeout/crash) is not
// retried to avoid duplicate alerts; explicit Telegram failures are logged.
export async function sendBriefing({state,snapshot,now,send,save,env,quiet=false,silent=false}) {
  const slot=briefingSlot(now);
  if(!briefingEnabled(env)||!slot||quiet||state.quiet?.hour===Math.floor(now/H))return {skipped:'off-or-not-due'};
  if(state.top5Briefing?.slot===slot.key)return {skipped:'already-attempted'};
  if(!snapshot||!Array.isArray(snapshot.rows)||!snapshot.rows.length||!fresh(snapshot.at,now,15*M))return {skipped:'no-fresh-snapshot'};
  const old=state.top5Briefing, previous=Array.isArray(old?.items)?old.items:[];
  const brief=buildBriefing(snapshot.rows,now,slot,previous,snapshot.stats,snapshot.failures?.length??0);
  state.top5Briefing={slot:slot.key,at:now,items:brief.items,status:silent?'internal-only':'attempted'};
  try{await save(state);}catch{state.top5Briefing=old;return {skipped:'save-failed'};}
  if(silent)return {status:'internal-only',slot:slot.key,selected:brief.items.length};
  try{await send(brief.text);state.top5Briefing.status='sent';}
  catch{state.top5Briefing.status='delivery-unconfirmed';}
  try{await save(state);}catch{return {status:state.top5Briefing.status,save:'failed'};}
  return {status:state.top5Briefing.status,slot:slot.key,selected:brief.items.length};
}
