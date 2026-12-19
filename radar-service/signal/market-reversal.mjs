// Market-wide rebound watch + isolated forward study. No actual orders or live trade candidates.
// Uses already-collected OKX data for explicitly verified Binance USDT perpetual symbols.
import { quarters } from './shock.mjs';
import { atr } from '../opportunity/indicators.mjs';
import { structureTargets } from './structure-targets.mjs';
const M=60000,F=5*M,Q=15*M,H=60*M;
const pos=x=>Number.isFinite(x)&&x>0;
const avg=a=>a.reduce((s,v)=>s+v,0)/a.length;
const high=a=>Math.max(...a.map(b=>b.h)), low=a=>Math.min(...a.map(b=>b.l));
const valid=b=>b&&[b.o,b.h,b.l,b.c].every(pos)&&b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c)&&Number.isFinite(b.q)&&b.q>=0;
const symbolOf=x=>String(x?.instId??'').replace(/-USDT-SWAP$/,'USDT');
export const REVERSAL=Object.freeze({minPeers:50,minCoverage:.7,priorDown:.65,reboundUp:.60,minFlip:.25,holdUp:.55,watchMs:45*M,cooldown:H,maxOpen:8});
function fresh(raw,tf,now,n){
 const end=Math.floor(now/tf)*tf;
 const b=(raw??[]).filter(x=>x?.t+tf<=now).slice(-n);
 return b.length===n&&b.every((x,i)=>valid(x)&&x.t===end-(n-i)*tf)?b:[];
}
function reference(history,at,age){
 return history.filter(p=>Math.abs(at-p.at-age)<=4*M).sort((a,b)=>Math.abs(at-a.at-age)-Math.abs(at-b.at-age))[0];
}
export function reboundBreadth(history,current,scope){
 const mid=reference(history,current.at,Q),old=reference(history,current.at,2*Q);
 if(!mid||!old||!(old.at<mid.at&&mid.at<current.at))return null;
 const ids=Object.keys(current.prices).filter(s=>scope.has(s)&&pos(mid.prices[s])&&pos(old.prices[s]));
 if(ids.length<REVERSAL.minPeers||ids.length/Object.keys(current.prices).length<REVERSAL.minCoverage)return null;
 const fraction=(a,b,sign)=>ids.filter(s=>sign*(b.prices[s]-a.prices[s])>0).length/ids.length;
 const priorUp=fraction(old,mid,1),priorDown=fraction(old,mid,-1),up=fraction(mid,current,1);
 return {n:ids.length,priorUp,priorDown,up,flip:up-priorUp,priorMinutes:Math.round((mid.at-old.at)/M),recentMinutes:Math.round((current.at-mid.at)/M)};
}
export function btcEarly(chart,now){
 const b=fresh(chart?.['5m'],F,now,21);
 if(!b.length)return null;
 const x=b.at(-1),p=b.at(-2),v=avg(b.slice(0,-1).map(z=>z.q));
 if(!pos(v))return null;
 const vol=x.q/v;
 return {confirmed:x.c>p.h&&x.c>x.o&&vol>=1.2,vol,change:(x.c/x.o-1)*100,closeTime:x.t+F};
}
function evaluateCandidate(symbol,chart,now,watch, breadth){
 const m=quarters(chart?.['5m']??[],now);
 if(!m.length)return {why:'15m-unavailable'};
 const x=m.at(-1),closeT=x.t+Q;
 if(closeT<=watch.observedAt||closeT>watch.expiresAt||now-closeT>10*M)return {why:'not-after-watch'};
 if(!breadth||breadth.up<REVERSAL.holdUp)return {why:'breadth-faded'};
 const h=fresh(chart['1H'],H,now,24),f=fresh(chart['4H'],4*H,now,24);
 if(!h.length||!f.length)return {why:'structure-data'};
 const a=atr(h,14).at(-1);
 const level=high(m.slice(-4,-1)), base=avg(m.slice(0,-1).map(z=>z.q)), range=x.h-x.l;
 if(!pos(a)||!pos(base)||!pos(range))return {why:'data'};
 if(x.c<=level||x.c<=x.o||x.q/base<1.2||(x.c-x.o)/range<.4||(x.h-x.c)/range>.35)return {why:'breakout-or-volume'};
 if(x.c-level>.6*a||range>1.25*a)return {why:'extended'};
 const stop=low(m.slice(-4))-.1*a,entry=x.c,risk=entry-stop;
 if(!pos(stop)||risk<.3*a||risk>2*a)return {why:'risk-distance'};
 const targets=structureTargets({entry,stop,dir:'LONG',c15:m,c1h:chart['1H'],c4h:chart.zone4H??chart['4H'],now,atr1:a,costPct:.15});
 if(!targets?.t1||targets.t1.netPayoff<1.2||targets.t1.atrDistance>4)return {why:'nearest-structure'};
 const start=(Math.floor(now/Q)+1)*Q,validUntil=closeT+45*M;
 if(start+Q>validUntil)return {why:'no-forward-window'};
 const t=targets.t1;
 return {candidate:{symbol,entry,stop,target:t.price,targetSource:t.source,rr:t.netPayoff,volume:x.q/base,triggerClose:closeT,start,next:start,validUntil,stage:'paper'}};
}
export {evaluateCandidate};
// Conservative limit order after observation; same-bar stop first; target only after fill bar.
function follow(p,chart,now){
 const raw=chart?.['15m']??[];
 for(const b of raw){
  if(b.t<p.next||b.t+Q>now)continue;
  if(b.t!==p.next||!valid(b))return {kind:'gap'};
  p.next+=Q;
  const newFill=!p.filled;
  if(newFill){
   if(b.t+Q>p.validUntil)return {kind:'unfilled'};
   if(b.l>p.entry){if(b.h>=p.target)return {kind:'unfilled'};continue;}
   // A gap below invalidation is not a valid entry.
   if(b.o<=p.stop)return {kind:'unfilled'};
   p.filled=true;
  }
  const stopped=b.l<=p.stop, hit=!newFill&&b.h>=p.target,timeout=p.next>=p.start+48*H;
  if(stopped||hit||timeout){
   const exit=stopped?Math.min(b.o,p.stop):hit?p.target:b.c,risk=p.entry-p.stop;
   const gross=(exit-p.entry)/risk;
   return {kind:stopped?'stop':hit?'target':'time',net:(gross-.0015*p.entry/risk),stress:gross-.003*p.entry/risk};
  }
 }
 if(!p.filled&&now>=p.validUntil+Q)return {kind:'gap'};
 if(now>p.start+49*H)return {kind:'gap'};
 return null;
}
const inc=(x,k)=>{x[k]=(x[k]??0)+1;};
function paperSummary(s){
 const a=s.closed.filter(x=>Number.isFinite(x.net)),wins=a.filter(x=>x.net>0).length;
 return {open:s.open.length,retained:a.length,wins,winRate:a.length?wins/a.length:null,meanNetR:a.length?avg(a.map(x=>x.net)):null,meanStressR:a.length?avg(a.map(x=>x.stress)):null,counts:s.counts};
}
export function reversalStep(previous,snapshot,now,scope){
 if(!scope?.has('BTCUSDT')||!scope?.has('ETHUSDT'))return {state:previous,summary:{skipped:'binance-scope'}};
 const t=snapshot?.marketAt??snapshot?.at;
 if(!Number.isFinite(t)||now<t||now-t>10*M||!snapshot?.charts)return {state:previous,summary:{skipped:'stale-market'}};
 const state=structuredClone(previous??{v:1,history:[],watch:null,lastWatch:0,open:[],closed:[],counts:{},lastSlot:{}});
 if(state.history.at(-1)?.at>=t)return {state:previous,summary:{skipped:'duplicate-snapshot'}};
 const current={at:t,prices:Object.fromEntries((snapshot.market??[]).filter(x=>scope.has(symbolOf(x))&&pos(x.last)).map(x=>[symbolOf(x),x.last]))};
 const history=state.history.filter(p=>t-p.at<=40*M&&t>p.at);
 const breadth=reboundBreadth(history,current,scope);
 state.history=[...history,current].slice(-12);
 const btc=btcEarly(snapshot.charts.BTCUSDT,now);
 let detected=false;
 if(state.watch&&(now>state.watch.expiresAt||(breadth&&breadth.up<.5)))state.watch=null;
 // Prior selloff and broad breadth flip over matched cohort; a fresh CLOSED BTC 5m confirms.
 if(!state.watch&&(!state.lastWatch||now-state.lastWatch>=REVERSAL.cooldown)&&breadth&&
    breadth.priorDown>=REVERSAL.priorDown&&breadth.up>=REVERSAL.reboundUp&&breadth.flip>=REVERSAL.minFlip&&btc?.confirmed){
  state.watch={observedAt:now,expiresAt:now+REVERSAL.watchMs,breadth,btc,delivery:'not-requested'};
  state.lastWatch=now;inc(state.counts,'watches');detected=true;
 }
 const candidates=[];
 state.open=state.open.filter(p=>{
  if(!scope.has(p.symbol)){inc(state.counts,'scope-gap');return false;}
  const result=follow(p,snapshot.charts[p.symbol],now);
  if(!result)return true;
  inc(state.counts,result.kind);
  if(Number.isFinite(result.net))state.closed.push({...result,symbol:p.symbol,triggerClose:p.triggerClose});
  return false;
 });
 state.closed=state.closed.slice(-150);
 const slot=Math.floor(now/Q);
 if(state.watch)for(const [symbol,chart] of Object.entries(snapshot.charts)){
  if(!scope.has(symbol)||symbol==='BTCUSDT'||state.lastSlot[symbol]===slot)continue;
  if(!chart?.['5m']?.length||!chart?.['1H']?.length||!chart?.['4H']?.length)continue;
  const evaluation=evaluateCandidate(symbol,chart,now,state.watch,breadth);
  if(evaluation.why==='not-after-watch'||evaluation.why==='15m-unavailable')continue;
  state.lastSlot[symbol]=slot;
  if(!evaluation.candidate){inc(state.counts,evaluation.why);continue;}
  if(state.open.some(p=>p.symbol===symbol)||state.open.length>=REVERSAL.maxOpen){inc(state.counts,'capacity');continue;}
  const c=evaluation.candidate;state.open.push(c);candidates.push(c);inc(state.counts,'candidates');
 }
 state.lastSlot=Object.fromEntries(Object.entries(state.lastSlot).filter(([,v])=>slot-v<288));
 return {state,detected,summary:{mode:'watch+paper-only',breadth,btc,watch:state.watch,precise:Object.keys(snapshot.charts).filter(s=>scope.has(s)).length,candidates,paper:paperSummary(state)}};
}
// Observe only, one photo per market episode; no text fallback, no live order/entry suggestion.
export function watchSvg(w){
 const pct=v=>Math.round(v*100);
 const b=w.breadth,green='#3ddc97',red='#f66b75',bar=(y,v,color)=>`<rect x="84" y="${y}" width="912" height="48" rx="14" fill="#263244"/><rect x="84" y="${y}" width="${912*v}" height="48" rx="14" fill="${color}"/>`;
 return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1380" viewBox="0 0 1080 1380"><rect width="1080" height="1380" fill="#111827"/><g font-family="Noto Sans KR" fill="#f8fafc"><text x="84" y="104" font-size="33" font-weight="bold">COIN RADAR</text><text x="84" y="208" font-size="59" font-weight="bold">MARKET REBOUND</text><text x="84" y="276" font-size="36" fill="${green}">EARLY WATCH · NOT AN ENTRY</text><text x="84" y="380" font-size="32">Matched market sample: ${b.n}</text><text x="84" y="465" font-size="34">Prior decline breadth · ${pct(b.priorDown)}%</text>${bar(495,b.priorDown,red)}<text x="84" y="622" font-size="34">Current rising breadth · ${pct(b.up)}%</text>${bar(652,b.up,green)}<text x="84" y="772" font-size="32">Rise-share shift: +${pct(b.flip)} pp</text><text x="84" y="866" font-size="32">BTC confirmed 5m volume: ${w.btc.vol.toFixed(2)}x</text><text x="84" y="932" font-size="32">BTC 5m move: +${w.btc.change.toFixed(2)}%</text><path d="M84 990 H996" stroke="#334155"/><text x="84" y="1065" font-size="34">NEXT: 15m close + structure + volume</text><text x="84" y="1132" font-size="31">45m observation / no chase / paper only</text><text x="84" y="1225" font-size="27" fill="#9ca3af">Matched snapshots · eligible Binance contracts</text><text x="84" y="1274" font-size="27" fill="#9ca3af">OKX reference prices · unvalidated hypothesis</text></g></svg>`;
}
export async function runMarketReversal({state,snapshot,scope,now,save,render,sendPhoto,muted=false,mode='on'}){
 if(!['on','paper'].includes(mode))return {skipped:'off'};
 const r=reversalStep(state.marketReversal,snapshot,now,scope);
 if(r.state===state.marketReversal||r.summary.skipped)return r.summary;
 state.marketReversal=r.state;
 if(r.detected)r.state.watch.delivery=mode==='on'&&!muted&&render&&sendPhoto?'reserved':'suppressed';
 await save(state);
 if(r.detected&&r.state.watch.delivery==='reserved'){
  try{
   const w=r.state.watch,b=w.breadth;
   const png=await render(watchSvg(w),1080);
   await sendPhoto(png,`시장 동반 반등 선행 관찰 · 진입 추천 아님\n동일 표본 ${b.n}개 · 하락 ${Math.round(b.priorDown*100)}% → 상승 ${Math.round(b.up*100)}%\nBTC 5분 확정봉 거래대금 ${w.btc.vol.toFixed(2)}배 · 15분봉 구조 확인 대기\n미검증 연구, 추격 금지 · 45분 관찰`);
   w.delivery='sent';
  }catch{r.state.watch.delivery='unconfirmed';}
  await save(state);
 }
 return r.summary;
}
