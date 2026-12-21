// Forward-only Hull/MACD research, separate from the fixed-2R TEN-STUDY.
// Existing 4H trigger, 15m confirmation, nearest structure, no extra API or alerts.
import { rules } from './ten-rules.mjs';
import { H1,H4,atr,ema } from '../opportunity/indicators.mjs';
import { M15,SIG } from './evaluate.mjs';
import { structureTargets } from './structure-targets.mjs';
import { normalizePaper,paperStep,paperSummary,PAPER } from './paper.mjs';
import { metrics } from './entry-study.mjs';
const NAMES=['Hull','MACD'],MAX_OPEN=6;
const pos=x=>Number.isFinite(x)&&x>0;
function closed(raw,tf,at,n){
  const end=Math.floor(at/tf)*tf,b=(raw??[]).filter(x=>x?.t+tf<=at).slice(-n);
  return b.length===n&&b.every((x,i)=>x.t===end-(n-i)*tf&&[x.o,x.h,x.l,x.c].every(pos)&&x.l<=Math.min(x.o,x.c)&&x.h>=Math.max(x.o,x.c))?b:null;
}
const wait=why=>({status:'WAIT',why});
export function crossCandidate(input,signal,name,now,{minRR=1.2,validMin=45}={}){
  const side=signal?.signals?.[name],{c15,c1h,c4h}=input;
  if(!NAMES.includes(name)||![1,-1].includes(side))return wait('no-4h-cross');
  const m=closed(c15,M15,now,24),h=closed(c1h,H1,now,60);
  if(!m||!h)return wait('missing-confirmed-data');
  const x=m.at(-1),at=x.t+M15;
  if(!Number.isFinite(signal.at)||at<signal.at+M15||at>signal.at+H4||now-at>SIG.lateMin*60000)return wait('cross-window');
  const ma=ema(h.map(b=>b.c),20).at(-1),a=atr(h,14).at(-1);
  if(!pos(a)||!pos(ma)||(h.at(-1).c-ma)*side<=0)return wait('hour-direction');
  // The 15m trigger breaks the prior eight bars' edge, with no chasing.
  const prior=m.slice(-9,-1),level=side>0?Math.max(...prior.map(b=>b.h)):Math.min(...prior.map(b=>b.l));
  const dist=(x.c-level)*side,span=x.h-x.l,q=m.slice(-21,-1).map(b=>b.q);
  const avg=q.every(v=>Number.isFinite(v)&&v>=0)?q.reduce((a,b)=>a+b,0)/q.length:0;
  if(!(span>0&&dist>=.02*a&&dist<=.5*a&&span<=1.5*a&&(x.c-x.o)*side/span>=.35&&avg>0&&x.q>=1.2*avg))return wait('breakout-volume-chase');
  const stop=(side>0?Math.min(...m.slice(-5).map(b=>b.l)):Math.max(...m.slice(-5).map(b=>b.h)))-side*.1*a;
  const risk=(x.c-stop)*side,entry=x.c,dir=side>0?'LONG':'SHORT';
  if(!pos(stop)||risk<.5*a||risk>2.5*a)return wait('risk-distance');
  const target=structureTargets({entry,stop,dir,c15,c1h,c4h,now:at,atr1:a,costPct:SIG.costPct});
  const min=Math.max(1.2,minRR),t1=target?.t1;
  if(!t1||t1.netPayoff<min||t1.atrDistance>4)return wait('nearest-structure');
  const t2=target.t2?.netPayoff>=min&&target.t2.atrDistance<=4?target.t2:null;
  // No simulation of fills before observation. Only a full future candle before expiry.
  const start=(Math.floor(now/M15)+1)*M15,validUntil=at+Math.min(validMin,45)*60000;
  if(start+M15>validUntil)return wait('no-forward-window');
  return {status:'CANDIDATE',dir,entry,stop,t1,t2,riskAbs:risk,riskAtr:risk/a,
    volRel:x.q/avg,score:null,targetModel:'structure-v1',zoneKey:name+':'+signal.at,
    triggerT:x.t,triggerCloseT:start,validUntil,snapshot:{},stopReason:'15m confirmed local extreme plus ATR buffer'};
}
const inc=(o,k)=>{o[k]=(o[k]??0)+1;};
export function crossStudyStep(previous,rows,bars,now,scope,opts={}){
  const state=structuredClone(previous??{v:1,since:now,books:{},seen:{},counts:{}});
  const groups=Object.fromEntries(NAMES.map(k=>[k,[]])),signalBars={};
  let eligible=0,evaluated=0;
  // Track only existing confirmed eligible 15m bars; no new symbols or data requests.
  for(const [sym,raw] of Object.entries(bars??{})){
    if(!scope?.has(sym)||!Array.isArray(raw)||!raw.length)continue;
    const b=closed(raw,M15,now,Math.min(raw.length,120));
    if(b)signalBars[sym]=b;
  }
  for(const row of rows){
    if(!scope?.has(row.symbol)||!row.c1h||!row.c4h)continue;
    eligible++;
    if(!signalBars[row.symbol])continue;
    const c15=signalBars[row.symbol],t=c15.at(-1).t;
    if(state.seen[row.symbol]>=t)continue;
    state.seen[row.symbol]=t;evaluated++;
    const d=rules(row.c4h,now);
    for(const name of NAMES){
      const count=state.counts[name]??={};
      const ev=crossCandidate({...row,c15},d,name,now,opts);
      inc(count,ev.status==='CANDIDATE'?'candidate':ev.why);
      if(ev.status==='CANDIDATE')groups[name].push({symbol:row.symbol,c15,ev,a:{status:'independent'}});
    }
  }
  state.seen=Object.fromEntries(Object.entries(state.seen).filter(([,t])=>now-t<7*24*H1));
  const results={};
  for(const name of NAMES){
    const book=normalizePaper(state.books[name]),count=state.counts[name]??={};
    const candidates=groups[name].filter(g=>!book.open.some(t=>t.symbol===g.symbol));
    const accepted=candidates.slice(0,Math.max(0,MAX_OPEN-book.open.length));
    count.capacity=(count.capacity??0)+candidates.length-accepted.length;
    const delta=paperStep(book,{evaluations:accepted,bars:signalBars,now});
    count.opened=(count.opened??0)+delta.opened;
    book.open=book.open.filter(t=>{if(now-t.startT<=(PAPER.horizon15+4)*M15)return true;book.gaps++;return false;});
    state.books[name]=book;
    const m=metrics(book,book),p=paperSummary(book,now);
    results[name]={...m,confidence95:[p.models.wick.ciLo,p.models.wick.ciHi],profitFactor:p.models.wick.profitFactor,verdict:p.verdict};
  }
  return {state,summary:{since:state.since,mode:'research-only; no promotion',eligible,evaluated,counts:state.counts,results}};
}
