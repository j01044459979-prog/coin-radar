// Diagnostic-only: observations after a losing hypothetical wick/TP1 outcome.
// Never changes entries, stops, exits, alerts or position ledgers. No future candles enter a decision.
import {M15} from './evaluate.mjs';
import {PAPER} from './paper.mjs';
import {H1} from '../opportunity/indicators.mjs';

const HORIZONS=[4,16,96], MAX_AGE=120*M15, MAX_PENDING=150, MAX_DONE=260, MAX_SEEN=2500;
const symOK=s=>typeof s==='string'&&/^[A-Z0-9]{1,30}USDT$/.test(s);
const pos=n=>Number.isFinite(n)&&n>0;
const round=n=>Number(n.toFixed(4));
const fresh=now=>({v:1,since:Math.floor(now/M15)*M15,pending:[],done:[],seen:{},overflow:0});
const side=d=>d==='LONG'?1:d==='SHORT'?-1:0;
function books(paper){
 const a=[['primary',paper],['independent',paper?.independent],['relative-strength',paper?.relativeStrengthStudy?.book]];
 for(const [n,b] of Object.entries(paper?.regimeStudy?.books??{}))a.push(['regime:'+n,b]);
 for(const [n,b] of Object.entries(paper?.entryStudy?.books??{}))a.push(['entry-study:'+n,b]);
 return a.filter(([,b])=>b);
}
function toLoss(source,t,open){
 const m=open?t.m?.wick:t.res?.wick, s=side(t.dir);
 if(t.riskModel!=='entry-price-v2'||!m||!s||!symOK(t.symbol)||typeof t.id!=='string'||(open&&!m.done)||!['stop','time','target'].includes(m.kind))return null;
 const entry=open?m.entry:t.entry,stop=t.stop,target=t.t1;
 if(![entry,stop,target].every(pos)||(entry-stop)*s<=0||(target-entry)*s<=0)return null;
 const risk=(entry-stop)*s;
 const net=open?((m.exit-entry)*s-entry*PAPER.costBps/10000)/m.risk:m.net;
 if(!(Number.isFinite(net)&&net<0))return null;
 const exit=open?m.exitClose:t.reviewBars?.[1]*M15,fill=open?m.fillBar:Number.isFinite(t.reviewBars?.[0])?t.reviewBars[0]*M15:null;
 if(!Number.isFinite(exit)||exit<=0||exit%M15!==0)return null;
 const fastStop=m.kind==='stop'&&Number.isFinite(fill)&&fill<exit?exit-fill<=H1:null;
 const targetR=(target-entry)*s/risk;
 // MFE includes the whole exit candle: cannot infer whether its high preceded a stop.
 const progress=Number.isFinite(m.mfe)?m.mfe/targetR:null;
 return {id:source+':'+t.id,source,strategy:t.strategy??'legacy',symbol:t.symbol,dir:t.dir,entry,stop,target,exit,
   fill:Number.isFinite(fill)?fill:null,net:round(net),kind:m.kind,fastStop,preExitProgress:Number.isFinite(progress)?round(progress):null,
   btcRegime:t.reviewBtcRegime??'UNKNOWN',btcAlign:t.btcAlign??null,btcAtExit:null,h:[null,null,null]};
}
function btcExit(btc,at,dir){
 const end=Math.floor(at/H1)*H1;
 const last=btc?.find(x=>x.t===end-H1),prev=btc?.find(x=>x.t===end-2*H1);
 if(!pos(last?.c)||!pos(prev?.c))return null;
 const pct=(last.c/prev.c-1)*100;
 return {pct:round(pct),against:pct*side(dir)<0};
}
function pathReview(r,bars,barsN,now){
 const end=r.exit+barsN*M15;
 if(end>now)return null;
 const b=(bars??[]).filter(x=>x.t>=r.exit&&x.t<end);
 if(b.length!==barsN||!b.every((x,i)=>x.t===r.exit+i*M15&&x.t+M15<=now&&
   [x.o,x.h,x.l,x.c].every(pos)&&x.l<=Math.min(x.o,x.c)&&x.h>=Math.max(x.o,x.c)))return null;
 const s=side(r.dir),risk=(r.entry-r.stop)*s;
 const favorable=Math.max(...b.map(x=>s>0?x.h:-x.l))-s*r.entry;
 const adverse=s*r.entry-Math.min(...b.map(x=>s>0?x.l:-x.h));
 return {status:'ok',entryRecovered:favorable>=0,targetReached:favorable>=s*(r.target-r.entry),
   favorableR:round(favorable/risk),adverseR:round(adverse/risk),endR:round((b.at(-1).c-r.entry)*s/risk)};
}
const contains=(r,i,status)=>r.h[i]?.status===status;
function summaryGroup(rows){
 const stops=rows.filter(r=>r.kind==='stop'), quick=stops.filter(r=>r.fastStop!==null);
 const progress=rows.filter(r=>r.preExitProgress!==null), market=rows.filter(r=>r.btcRegime==='UP'||r.btcRegime==='DOWN');
 return {losses:rows.length,stops:stops.length,fastStop:quick.filter(r=>r.fastStop).length,fastStopKnown:quick.length,
   nearTarget:progress.filter(r=>r.preExitProgress>=.8&&r.preExitProgress<1).length,
   exitCandleSequenceAmbiguous:progress.filter(r=>r.kind==='stop'&&r.preExitProgress>=1).length,progressKnown:progress.length,
   btcEntryAgainst:market.filter(r=>(r.btcRegime==='UP'?1:-1)!==side(r.dir)).length,btcEntryTrendKnown:market.length,
   btcExitAgainst:rows.filter(r=>r.btcAtExit?.against).length,btcExitKnown:rows.filter(r=>r.btcAtExit!==null).length,
   windows:Object.fromEntries(HORIZONS.map((n,i)=>{
    const ok=rows.filter(r=>contains(r,i,'ok')),st=stops.filter(r=>contains(r,i,'ok'));
    return [n*M15/H1+'h',{known:ok.length,missing:rows.filter(r=>contains(r,i,'missing')).length,
      waiting:rows.length-ok.length-rows.filter(r=>contains(r,i,'missing')).length,
      recovered:ok.filter(r=>r.h[i].entryRecovered).length,targetAfterLoss:ok.filter(r=>r.h[i].targetReached).length,
      stopKnown:st.length,stopThenTarget:st.filter(r=>r.h[i].targetReached).length,
      stillAdverse:ok.filter(r=>r.h[i].endR<0).length}];
   }))};
}
function groupSummary(rows){
 const map=new Map();
 for(const r of rows){
   const k=r.source+':'+r.strategy; if(!map.has(k))map.set(k,[]);map.get(k).push(r);
 }
 return Object.fromEntries([...map].map(([k,rs])=>[k,summaryGroup(rs)]));
}
// Loss-only patterns cannot estimate whether a filter improves win probability.
// Report comparable retained, timestamped closes (including wins and flat results), separately by source.
function cohort(paper,since,now,scope){
 const groups={};
 for(const [source,b] of books(paper))for(const t of b.closed??[]){
   const end=t.reviewBars?.[1]*M15,w=t.res?.wick;
   if(!scope?.has(t.symbol)||t.riskModel!=='entry-price-v2'||!Number.isFinite(end)||end<since||end>now||!Number.isFinite(w?.net))continue;
   const key=source+':'+(t.strategy??'legacy'),g=groups[key]??={n:0,wins:0,losses:0,flat:0,net:0,byDirection:{},byBtcRegime:{}};
   const add=x=>{x.n++;x.wins+=Number(w.net>0);x.losses+=Number(w.net<0);x.flat+=Number(w.net===0);x.net+=w.net;};
   add(g);
   add(g.byDirection[t.dir]??={n:0,wins:0,losses:0,flat:0,net:0});
   add(g.byBtcRegime[t.reviewBtcRegime??'UNKNOWN']??={n:0,wins:0,losses:0,flat:0,net:0});
 }
 const finish=o=>{o.meanNetR=round(o.net/o.n);delete o.net;};
 for(const v of Object.values(groups)){finish(v);for(const x of [...Object.values(v.byDirection),...Object.values(v.byBtcRegime)])finish(x);}
 return groups;
}
function sameSlot(rows){
 // Count distinct symbols, not strategy variants or repeated trades, only primary/independent.
 const groups=new Map();
 for(const r of rows.filter(x=>x.kind==='stop'&&['primary','independent'].includes(x.source))){
  const k=r.exit+':'+r.dir;if(!groups.has(k))groups.set(k,new Set());groups.get(k).add(r.symbol);
 }
 return {multiSymbolSlots:[...groups.values()].filter(s=>s.size>=2).length,maxSymbolsOneDirection:Math.max(0,...[...groups.values()].map(s=>s.size))};
}
export function failureReviewStep(previous,paper,bars,btc1h,now,scope){
 const state=previous?.v===1?structuredClone(previous):fresh(now);
 for(const [source,b] of books(paper)){
   for(const [list,open] of [[b.open??[],true],[b.closed??[],false]]){
    for(const t of list){
     const r=toLoss(source,t,open);
     if(!r||r.exit<state.since||r.exit>now||now-r.exit>=MAX_AGE||Object.hasOwn(state.seen,r.id)||!scope?.has(r.symbol))continue;
     state.seen[r.id]=r.exit;
     if(state.pending.length>=MAX_PENDING){state.overflow++;continue;}
     state.pending.push(r);
    }
   }
 }
 const still=[];
 for(const r of state.pending){
   if(r.btcAtExit===null)r.btcAtExit=btcExit(btc1h,r.exit,r.dir);
   for(let i=0;i<HORIZONS.length;i++)if(!r.h[i]){
     // Missing data is never a loss/no-recovery; pending may be retried until the 30h candle window expires.
     r.h[i]=(scope?.has(r.symbol)?pathReview(r,bars[r.symbol],HORIZONS[i],now):null)??(now-r.exit>=MAX_AGE?{status:'missing'}:null);
   }
   if(r.h.every(Boolean))state.done.push(r);else still.push(r);
 }
 state.pending=still;
 state.done=state.done.sort((a,b)=>a.exit-b.exit).slice(-MAX_DONE);
 // Keep dedup tombstones for the whole retrievable window; older outcomes are never re-enrolled.
 state.seen=Object.fromEntries(Object.entries(state.seen).filter(([,t])=>now-t<7*24*H1).sort((a,b)=>b[1]-a[1]).slice(0,MAX_SEEN));
 const all=[...state.done,...state.pending];
 return {state,summary:{since:state.since,mode:'hypotheses-only',coverage:'new eligible hypothetical losses; wick exit candle boundary; no causal proof; no execution change',
   pending:still.length,completed:state.done.length,overflow:state.overflow,byBookStrategy:groupSummary(all),retainedClosedCohort:cohort(paper,state.since,now,scope),sameSlot: sameSlot(all),
   recent:all.sort((a,b)=>b.exit-a.exit).slice(0,5).map(r=>({source:r.source,strategy:r.strategy,symbol:r.symbol,dir:r.dir,exit:r.exit,kind:r.kind,fastStop:r.fastStop,btcRegime:r.btcRegime,h:r.h}))}};
}
// At most one extra symbol per normal completed cycle, earliest mature 24h first.
// This is not added to the live watchlist; no new research if scope is unverified.
export function dueReviewSymbols(state,now,scope,already={},limit=1){
 const sorted=(state?.pending??[]).filter(r=>scope?.has(r.symbol)&&!already[r.symbol]&&now-r.exit<MAX_AGE&&
   HORIZONS.some((n,i)=>!r.h[i]&&now>=r.exit+n*M15)).sort((a,b)=>a.exit-b.exit);
 return [...new Set(sorted.map(r=>r.symbol))].slice(0,limit);
}
