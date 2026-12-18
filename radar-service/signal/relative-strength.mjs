// Forward-only standalone paper research; no existing signal prerequisites or messages.
// Ranking covers the contemporaneous eligible sample, NOT the entire market.
import {H1,H4,atr} from '../opportunity/indicators.mjs';
import {M15,SIG} from './evaluate.mjs';
import {regime} from './regime-research.mjs';
import {structureTargets} from './structure-targets.mjs';
import {normalizePaper,paperStep,paperSummary,PAPER} from './paper.mjs';
import {metrics} from './entry-study.mjs';

export const RS = Object.freeze({minPeers:12,tail:.2,minTurnover:1e6,maxOpen:6,maxExtra:1});
const pos=x=>Number.isFinite(x)&&x>0;
const avg=a=>a.reduce((s,x)=>s+x,0)/a.length;
const symOK=s=>typeof s==='string'&&/^[A-Z0-9]{1,30}USDT$/.test(s);
const side=d=>d==='LONG'?1:d==='SHORT'?-1:0;
const wait=why=>({status:'WAIT',why});
function confirmed(bars,tf,at,n){
 const end=Math.floor(at/tf)*tf;
 const b=(bars??[]).filter(x=>x?.t+tf<=at).slice(-n);
 return b.length===n&&b.every((x,i)=>x.t===end-(n-i)*tf&&[x.o,x.h,x.l,x.c].every(pos)&&x.l<=Math.min(x.o,x.c)&&x.h>=Math.max(x.o,x.c))?b:null;
}
const ret=(b,n)=>Math.log(b.at(-1).c/b.at(-1-n).c);
export function relativeRanks(rows,btc1h,now,scope){
 const btc=confirmed(btc1h,H1,now,73),pool=[];
 if(!btc||!scope?.has('BTCUSDT'))return {asOf:Math.floor(now/H1)*H1,eligible:0,ranked:[],selected:[],reason:'btc-or-scope'};
 const seen=new Set();
 for(const row of rows){
  if(!symOK(row.symbol)||row.symbol==='BTCUSDT'||seen.has(row.symbol)||!scope.has(row.symbol))continue;
  seen.add(row.symbol);
  const h=confirmed(row.c1h,H1,now,73),f=confirmed(row.c4h,H4,now,60);
  if(!h||!f)continue;
  const q=h.slice(-24).map(b=>b.q);
  if(!q.every(x=>Number.isFinite(x)&&x>=0)||q.reduce((a,b)=>a+b,0)<RS.minTurnover)continue;
  const r24=ret(h,24),r72=ret(h,72),e24=r24-ret(btc,24),e72=r72-ret(btc,72);
  const dif=h.slice(1).map((b,i)=>Math.log(b.c/h[i].c)-Math.log(btc[i+1].c/btc[i].c));
  // Volatility-normalized excess log returns, not beta regression or predicted returns.
  const vol=Math.max(.001,Math.sqrt(avg(dif.map(x=>x*x))));
  const score=.5*e24/(vol*Math.sqrt(24))+.5*e72/(vol*Math.sqrt(72));
  if(!Number.isFinite(score))continue;
  pool.push({symbol:row.symbol,score,e24,e72,r24,r72,trend:regime(h,f,now)});
 }
 pool.sort((a,b)=>b.score-a.score||a.symbol.localeCompare(b.symbol));
 const n=pool.length,k=Math.floor(n*RS.tail);
 const ranked=pool.map((x,i)=>({...x,rank:i+1,peers:n}));
 const selected=n<RS.minPeers?[]:ranked.flatMap((x,i)=>{
  const long=i<k&&x.score>pool[k].score&&x.e24>0&&x.e72>0&&x.r24>0&&x.r72>0&&x.trend==='UP';
  const short=i>=n-k&&x.score<pool[n-k-1].score&&x.e24<0&&x.e72<0&&x.r24<0&&x.r72<0&&x.trend==='DOWN';
  return long||short?[{...x,dir:long?'LONG':'SHORT'}]:[];
 });
 return {asOf:Math.floor(now/H1)*H1,eligible:n,ranked,selected,reason:n<RS.minPeers?'small-peer-sample':null};
}
export function evaluateRelative(input,rank,now,{minRR=1.2,validMin=45}={}){
 if(!rank||rank.symbol!==input.symbol||rank.peers<RS.minPeers||!side(rank.dir))return wait('rank');
 const m=confirmed(input.c15,M15,now,36),h=confirmed(input.c1h,H1,now,73),f=confirmed(input.c4h,H4,now,60);
 if(!m||!h||!f)return wait('fresh-data');
 const x=m.at(-1),at=x.t+M15,s=side(rank.dir);
 if(regime(h,f,at)!==(s>0?'UP':'DOWN'))return wait('trend');
 const a=atr(h,14).at(-1);
 if(!pos(a)||now-at>SIG.lateMin*60000)return wait('late');
 // A prior breakout must be followed by an actual retest and a directional close.
 // Freeze the boundary from the twelve candles BEFORE each breakout.
 let setup=null;
 for(let back=1;back<=4;back++){
  const idx=m.length-1-back,b=m[idx],prior=m.slice(idx-12,idx),after=m.slice(idx+1);
  const level=s>0?Math.max(...prior.map(v=>v.h)):Math.min(...prior.map(v=>v.l));
  const q=m.slice(idx-20,idx).map(v=>v.q),base=q.every(v=>Number.isFinite(v)&&v>=0)?avg(q):0;
  const extreme=s>0?x.l:x.h,span=x.h-x.l;
  if(!pos(base)||!(b.q>=1.2*base)||!(x.q>=.8*base))continue;
  if((b.c-level)*s<.05*a||(b.c-b.o)*s<=0)continue;
  if(!after.every(v=>(v.c-level)*s>=-.05*a))continue;
  if((extreme-level)*s<-.2*a||(extreme-level)*s>.25*a||span<=0||(x.c-x.o)*s/span<.35||
     (x.c-level)*s<.05*a||(x.c-level)*s>.65*a||span>1.5*a)continue;
  setup={level,base,after};break;
 }
 if(!setup)return wait('retest-or-volume');
 const {level,base,after}=setup,entry=x.c;
 const stop=(s>0?Math.min(...after.map(v=>v.l)):Math.max(...after.map(v=>v.h)))-s*.25*a;
 const risk=(entry-stop)*s;
 if(!pos(stop)||risk<.5*a||risk>2.5*a)return wait('risk-distance');
 const plan=structureTargets({entry,stop,dir:rank.dir,c15:m,c1h:input.c1h,c4h:input.c4h,now:at,atr1:a,costPct:SIG.costPct});
 const floor=Math.max(1.2,minRR),t1=plan?.t1;
 if(!t1||t1.netPayoff<floor||t1.atrDistance>4)return wait('nearest-structure');
 const t2=plan.t2?.netPayoff>=floor&&plan.t2.atrDistance<=4?plan.t2:null;
 // Start at the first full 15m candle AFTER evaluation, never simulate a fill before observation.
 const start=(Math.floor(now/M15)+1)*M15,expires=at+Math.min(45,validMin)*60000;
 if(start+M15>expires)return wait('no-forward-fill-window');
 return {status:'CANDIDATE',dir:rank.dir,entry,stop,t1,t2,riskAbs:risk,riskAtr:risk/a,volRel:x.q/base,
  score:null,zoneKey:'RS:'+rank.dir+':'+level.toPrecision(8),triggerT:x.t,triggerCloseT:start,validUntil:expires,
  targetModel:'structure-v1',snapshot:{},stopReason:'15m retest extreme plus ATR buffer',
  evidence:['BTC excess 24h and 72h','peer tail + aligned 1H/4H','confirmed 15m retest'],reviewBtcRegime:input.btcRegime??'UNKNOWN'};
}
function eligibleBars(bars,now,scope){
 const out={};
 for(const [symbol,raw] of Object.entries(bars??{})){
  if(!scope?.has(symbol)||!Array.isArray(raw)||!raw.length)continue;
  const b=confirmed(raw,M15,now,Math.min(raw.length,120));
  if(b)out[symbol]=b;
 }
 return out;
}
// Existing positions first, then absent candidates. Never expands live watchlist.
export function dueRelativeSymbols(previous,ranks,bars,now,scope){
 if(!scope?.has('BTCUSDT'))return [];
 const available=eligibleBars(bars,now,scope),open=previous?.book?.open??[];
 const follow=open.filter(t=>scope.has(t.symbol)&&!available[t.symbol]&&now>=t.startT+M15)
    .sort((a,b)=>(a.lastBarT||a.startT)-(b.lastBarT||b.startT)).map(t=>t.symbol);
 const next=ranks.selected.filter(x=>!available[x.symbol]&&!open.some(t=>t.symbol===x.symbol))
    .sort((a,b)=>(previous?.last?.[a.symbol]??0)-(previous?.last?.[b.symbol]??0)||Math.abs(b.score)-Math.abs(a.score)).map(x=>x.symbol);
 return [...new Set([...follow,...(open.length<RS.maxOpen?next:[])])].slice(0,RS.maxExtra);
}
const inc=(obj,key)=>{obj[key]=(obj[key]??0)+1;};
function resultStats(book,now){
 const p=paperSummary(book,now),m=metrics(book,book),w=p.models.wick;
 let equity=0,peak=0,drawdown=0;
 const closed=book.closed.filter(t=>Number.isFinite(t.res?.wick?.net)).sort((a,b)=>(a.reviewBars?.[1]??0)-(b.reviewBars?.[1]??0));
 for(const t of closed){equity+=t.res.wick.net;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,peak-equity);}
 return {...m,profitFactor:w.profitFactor,confidence95:[w.ciLo,w.ciHi],maxClosedDrawdownR:+drawdown.toFixed(4),verdict:m.n<PAPER.minSample?'표본 부족(결론 금지)':p.verdict,
   retainedNetR:+equity.toFixed(4),targetRate:w.target,stopRate:w.stop,unfilled:book.closed.filter(t=>t.res?.wick?.kind==='skipped').length};
}
export function relativeStudyStep(previous,rows,ranks,bars,now,scope,opts={}){
 const state=structuredClone(previous??{v:1,since:now,book:null,last:{},counts:{},slot:null});
 state.book=normalizePaper(state.book);
 const book=state.book,usable=eligibleBars(bars,now,scope),selected=ranks.selected??[],evaluations=[];
 const slot=Math.floor(now/M15);
 if(state.slot!==slot){state.slot=slot;inc(state.counts,'slots');if(ranks.reason)inc(state.counts,ranks.reason);}
 for(const rank of selected){
  if(!scope?.has(rank.symbol)||!usable[rank.symbol])continue;
  const r=rows.find(r=>r.symbol===rank.symbol),c15=usable[rank.symbol];
  if(!r||state.last[rank.symbol]>=slot)continue;
  state.last[rank.symbol]=slot;inc(state.counts,'evaluated');
  const ev=evaluateRelative({...r,c15},rank,now,opts);
  if(ev.status!=='CANDIDATE'){inc(state.counts,ev.why);continue;}
  inc(state.counts,'candidate');
  if(book.open.some(t=>t.symbol===rank.symbol)||book.open.length+evaluations.length>=RS.maxOpen){inc(state.counts,'capacity');continue;}
  evaluations.push({symbol:rank.symbol,ev,a:{status:'independent'},c15});
 }
 const delta=paperStep(book,{evaluations,bars:usable,now});
 state.counts.opened=(state.counts.opened??0)+delta.opened;
 // No invented exit or zero-return when candles could not be obtained.
 book.open=book.open.filter(t=>{if(now-t.startT<=(PAPER.horizon15+4)*M15)return true;book.gaps++;return false;});
 state.last=Object.fromEntries(Object.entries(state.last).filter(([,t])=>slot-t<7*96));
 book.coins=Object.fromEntries(Object.entries(book.coins).filter(([,t])=>now-(t.alertedAt??0)<7*24*H1));
 return {state,summary:{since:state.since,mode:'research-only',coverage:'confirmed eligible hourly sample; 15m coverage limited; no live change',
   peerCount:ranks.eligible,eligibleCandidates:selected.length,rankAsOf:ranks.asOf,rankReason:ranks.reason,
   strongest:ranks.ranked.slice(0,3),weakest:ranks.ranked.slice(-3).reverse(),counts:state.counts,result:resultStats(book,now)}};
}
