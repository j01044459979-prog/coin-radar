// Independent experimental candidate routes. No orders, no profitability claim.
// A route has its own setup; only price, freshness, stop, chase and net RR are shared.
import {atr,H1,H4} from '../opportunity/indicators.mjs';
import {M15,SIG} from './evaluate.mjs';
import {evaluateDonchian} from './donchian.mjs';
import {accumulationRetest} from './accumulation.mjs';
import {reversal} from './multi-study.mjs';
import {openTrade,advanceTrade,closedRecord} from './paper.mjs';
import {rules as tenRules} from './ten-rules.mjs';
import {structureTargets} from './structure-targets.mjs';

export const INDEPENDENT_LABELS=Object.freeze({
 'ind-box':'박스권 돌파','ind-squeeze':'변동성 압축 돌파','ind-level':'지지·저항 반전',
 'ind-failed':'4시간 가짜 돌파 반전','ind-donchian':'Donchian 채널 돌파','ind-accum':'매집 압축 재지지',
 'ind-rsi':'RSI 반전','ind-bollinger':'볼린저밴드 재진입','ind-wavetrend':'WaveTrend 반전'
});
export const independentMode=env=>['on','preview'].includes(env?.RADAR_INDEPENDENT_ENTRY)?env.RADAR_INDEPENDENT_ENTRY:'off';
export const RESEARCH_ROUTES=Object.freeze({'ind-rsi':'RSI','ind-bollinger':'Bollinger','ind-wavetrend':'WaveTrend'});
export const isResearchRoute=k=>Object.hasOwn(RESEARCH_ROUTES,k);
// Explicit temporary quarantine: continue the same paper book; never veto another route.
export const observationOnlyRoute=k=>isResearchRoute(k)||['ind-failed','ind-accum'].includes(k);
export const researchMode=env=>['on','preview'].includes(env?.RADAR_RESEARCH_ENTRY)?env.RADAR_RESEARCH_ENTRY:'off';
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const hi=a=>Math.max(...a.map(b=>b.h)),lo=a=>Math.min(...a.map(b=>b.l));
const ok=n=>Number.isFinite(n)&&n>0;
function closed(raw,tf,now,n){
 const a=(raw??[]).slice(-n),end=Math.floor(now/tf)*tf;
 return a.length===n&&a.every((b,i)=>b.t===end-(n-i)*tf&&[b.o,b.h,b.l,b.c].every(ok)&&b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c))?a:[];
}
function vol(a){const q=a.slice(-21,-1).map(b=>b.q);return q.length===20&&q.every(v=>Number.isFinite(v)&&v>=0)&&mean(q)>0&&Number.isFinite(a.at(-1).q)?a.at(-1).q/mean(q):null;}
function width(a){const c=a.map(b=>b.c),m=mean(c);return Math.sqrt(mean(c.map(x=>(x-m)**2)))/m;}
export function independentSetups(c1,c4,now,anchor=null,{research=false,structure=false}={}){
 const h=closed(c1,H1,now,60),f=closed(c4,H4,now,24);
 if(!h.length)return [];
 const x=h.at(-1),asOf=x.t+H1,a=atr(h,14).at(-1),v=vol(h),out=[];
 if(!ok(a)||!Number.isFinite(v))return out;
 const add=(strategy,side,level,stop,close,at,evidence,facts={})=>{if([level,stop,close].every(ok)&&now>=at&&now-at<45*60000)out.push({strategy,side,level,stop,close,asOf:at,evidence,atr:a,facts});};
 const box=h.slice(-21,-1),upper=hi(box),lower=lo(box),range=(upper-lower)/((upper+lower)/2);
 for(const side of [1,-1]){
  const edge=side>0?upper:lower,stop=(side>0?Math.min(x.l,edge):Math.max(x.h,edge))-side*.2*a;
  if(range>=.008&&range<=.12&&v>=1.4&&side*(x.c-edge)>0&&side*(x.c-x.o)>0)
   add('ind-box',side,edge,stop,x.c,asOf,['1H 20봉 박스 종가 돌파','거래대금 ×'+v.toFixed(2)],{upper,lower,rangePct:range*100,setupVol:v});
  const recent=h.slice(-13,-1),old=h.slice(-49,-13),w=width(old),ratio=w>0?width(recent)/w:Infinity;
  const boundary=side>0?hi(recent):lo(recent);
  if(ratio<=.65&&v>=1.25&&side*(x.c-boundary)>0&&side*(x.c-x.o)>0)
   add('ind-squeeze',side,boundary,(side>0?Math.min(x.l,boundary):Math.max(x.h,boundary))-side*.2*a,x.c,asOf,['1H 변동성 압축비 '+ratio.toFixed(2),'12봉 범위 이탈 · 거래대금 ×'+v.toFixed(2)],{upper:hi(recent),lower:lo(recent),compression:ratio,setupVol:v});
  const history=h.slice(-41,-1),level=side>0?lo(history):hi(history),ext=side>0?x.l:x.h;
  const wick=side>0?Math.min(x.o,x.c)-x.l:x.h-Math.max(x.o,x.c);
  if(Math.abs(ext-level)<=.5*a&&side*(x.c-level)>.25*a&&side*(x.c-x.o)>0&&x.h>x.l&&wick/(x.h-x.l)>=.35&&v>=1)
   add('ind-level',side,level,ext-side*.2*a,x.c,asOf,['1H 40봉 주요 가격대 재시험','반전 봉 · 거래대금 ×'+v.toFixed(2)],{testedLevel:level,wickPct:wick/(x.h-x.l)*100,setupVol:v});
 }
 if(f.length){
  const k=reversal(f.slice(-21)),z=f.at(-1);
  if(k)add('ind-failed',k.side,k.level,k.stop-k.side*.2*a,z.c,z.t+H4,['4H 직전 20봉 고점·저점 돌파 실패','확정 종가 기존 범위 재진입'],{upper:hi(f.slice(-21,-1)),lower:lo(f.slice(-21,-1)),testedLevel:k.level});
 }
 // Use existing proven-by-unit-test observation rules, not their profitability claims.
 const d=evaluateDonchian(c1,c4,now);
 if(d?.stage==='BREAKOUT')add('ind-donchian',d.dir==='LONG'?1:-1,d.dir==='LONG'?d.upper:d.lower,d.stop,d.entry,d.asOf,['4H Donchian 20봉 확정 돌파','EMA200 방향 일치'],{upper:d.upper,lower:d.lower,ema200:d.ema200});
 const acc=anchor?accumulationRetest(c1,anchor,now):null;
 if(acc?.stage==='RETEST')add('ind-accum',1,acc.upper,acc.stop,acc.entry,acc.asOf,['거래량 돌파 이후 1H 재지지','매집 여부는 확인 불가'],{testedLevel:acc.upper});
 if(research && now%H4<45*60000){
  const source=tenRules(c4,now);
  const last=f.at(-1);
  if(source&&last&&ok(source.atr)&&source.at===last.t+H4){
   for(const [strategy,name] of Object.entries(RESEARCH_ROUTES)){
    const side=source.signals[name];
    if(side!==1&&side!==-1)continue;
    const previous=f.at(-2);
    const stop=structure?(side>0?Math.min(last.l,previous.l):Math.max(last.h,previous.h))-side*.2*a:last.c-side*1.5*source.atr;
    if(ok(stop))out.push({strategy,side,level:last.c,stop,close:last.c,asOf:source.at,atr:structure?a:source.atr,stopReason:structure?'4H 반전 봉과 직전 봉 극값 이탈':undefined,
      facts:{indicator:name,previousClose:previous.c,indicatorFacts:source.entryFacts?.[name]},evidence:['4H '+name+' 확정 반전 · 기존 연구 규칙','실험 진입 모형 · 기존 연구 승률과 별개']});
   }
  }
 }
 return out;
}
export function independentCandidates(setups,c15,c1,c4,now,{minRR=1.2,validMin=45,structure=false}={}){
 const b=closed(c15,M15,now,60);if(!b.length)return [];
 const x=b.at(-1),v=vol(b),closeT=x.t+M15;
 if(!Number.isFinite(v)||now-closeT>20*60000)return [];
 const h=closed(c1,H1,now,60),f=closed(c4,H4,now,24),out=[];
 if(!h.length)return out;
 for(const p of setups){
  const s=p.side,entry=x.c,stop=p.stop,risk=(entry-stop)*s,pct=risk/entry*100;
  if(closeT<p.asOf||now-p.asOf>=45*60000||!ok(risk)||pct<.5||pct>5||risk>4*p.atr||risk<.35*p.atr)continue;
  if((entry-p.level)*s<=0||(entry-p.close)*s>p.atr||x.h-x.l>1.5*p.atr||v<.8)continue;
  const after=b.filter(z=>z.t>=p.asOf);
  if(after.some(z=>s*((s>0?z.l:z.h)-stop)<=0))continue;
  // Only confirmed prior swing pivots count as barriers; without a barrier, explicitly label model targets.
  const levels=[];
  for(const bars of [h.slice(0,-1),f.slice(0,-1)])for(let i=2;i<bars.length-2;i++){
   const a=bars.slice(i-2,i+3),k=bars[i],value=s>0?k.h:k.l;
   if(value===(s>0?hi(a):lo(a))&&(value-entry)*s>.1*p.atr)levels.push(value);
  }
  const distances=levels.map(y=>(y-entry)*s).sort((a,b)=>a-b),barrier=distances[0]??Infinity;
  const modelR=isResearchRoute(p.strategy)?2:1.5;
  const costR=entry*SIG.costPct/100/risk,dist=Math.min(modelR*risk,barrier);
  const plan=structure?structureTargets({entry,stop,dir:s>0?'LONG':'SHORT',c15,c1h:c1,c4h:c4,now,atr1:p.atr,strategy:p.strategy,costPct:SIG.costPct}):null;
  if(structure?(!plan?.t1||plan.t1.netPayoff<minRR):dist/risk-costR<minRR)continue;
  const t=(d,source)=>({price:entry+s*d,pct:s*d/entry*100,rr:d/risk,net:d/risk-costR,source});
  const t1=structure?plan.t1:t(dist,barrier<=modelR*risk?'확정 스윙':modelR+'R 모형 목표');
  const second=Math.min(2*risk,barrier),t2=structure?plan.t2:second>dist+.1*risk?t(second,'2R 모형 또는 확정 스윙'):null;
  if(!ok(t1.price)||(t2&&!ok(t2.price)))continue;
  if(isResearchRoute(p.strategy)&&Math.ceil(now/M15)*M15>=Math.min(closeT+validMin*60000,p.asOf+45*60000))continue;
  const dir=s>0?'LONG':'SHORT';
  out.push({status:'CANDIDATE',strategy:p.strategy,dir,entry,stop,riskAbs:risk,riskPct:pct,riskAtr:risk/p.atr,costR,costPct:SIG.costPct,t1,t2,...(structure?{targetModel:'structure-v1',conditionalExtension:plan?.conditionalExtension??null,stopReason:p.stopReason??({ 'ind-box':'1H 돌파 봉 및 박스 경계 무효','ind-squeeze':'1H 압축 돌파 봉 및 경계 무효','ind-level':'1H 반전 봉 극값 이탈','ind-failed':'4H 가짜 돌파 봉 극값 이탈','ind-donchian':'채널 돌파 무효선','ind-accum':'매집 재지지 무효선'}[p.strategy]??'기존 전략 무효선')}:{}),volRel:v,
   zone:{lo:Math.min(p.level,entry),hi:Math.max(p.level,entry),level:p.level},level:p.level,triggerT:x.t,triggerCloseT:closeT,validUntil:Math.min(closeT+validMin*60000,p.asOf+45*60000),
   zoneKey:'IND:'+p.strategy+':'+dir+':'+Number(p.level).toPrecision(8),score:60,stageLabel:'개별 전략 실험',blockers:[],tags:[],
   entryReason:{support:lo(b.slice(-24)),resistance:hi(b.slice(-24)),...p.facts,level:p.level,setupClose:p.close,setupAt:p.asOf,confirmationClose:entry,confirmationVol:v,levelDistancePct:(entry-p.level)*s/p.level*100,setupDistancePct:(p.close-p.level)*s/p.level*100,afterCount:after.length,afterTouched:after.some(z=>z.l<=p.level&&z.h>=p.level),atr:p.atr},
   evidence:[...p.evidence,'15m 확정 · '+t1.source]});
 }
 return out;
}
// A symbol gets one notification, even if several routes agree. Opposite routes are not promoted.
export function chooseIndependent(candidates){
 if(new Set(candidates.map(e=>e.dir)).size!==1)return null;
 return [...candidates].sort((a,b)=>b.t1.net-a.t1.net||a.strategy.localeCompare(b.strategy))[0]??null;
}
// Isolated paper book: no mixing with legacy win rates; model targets, not actual fills.
export function independentPaper(previous,rows,bars,now){
 const book=previous&&Array.isArray(previous.open)&&Array.isArray(previous.closed)?structuredClone(previous):{open:[],closed:[],seen:{},gaps:0,skipped:0};
 book.seen??={};
 const next=[];
 for(const p of book.open){const r=bars[p.symbol]?advanceTrade(p,bars[p.symbol]):'open';if(r==='open')next.push(p);else if(r==='closed')book.closed.push({...closedRecord(p),strategy:p.strategy,...(isResearchRoute(p.strategy)?{pilotExitAt:p.startT+(p.m.wick.n??0)*M15}: {})});else book.gaps++;}
 book.open=next;
 for(const {symbol,ev} of rows){
  const key=symbol+':'+ev.strategy+':'+ev.dir;
  if(now-(book.seen[key]??-Infinity)<2*H1||book.open.some(p=>p.symbol===symbol&&p.strategy===ev.strategy))continue;
  if(book.open.filter(p=>isResearchRoute(p.strategy)===isResearchRoute(ev.strategy)).length>=(isResearchRoute(ev.strategy)?12:16)||book.open.filter(p=>p.strategy===ev.strategy).length>=4){book.skipped++;continue;}
  const p=openTrade(symbol,ev,now);p.strategy=ev.strategy;p.id=key+':'+ev.triggerT;p.startT=Math.ceil(now/M15)*M15;
  book.open.push(p);book.seen[key]=now;
 }
 book.closed=Object.keys(INDEPENDENT_LABELS).flatMap(k=>book.closed.filter(p=>p.strategy===k).slice(-150));
 for(const k of Object.keys(book.seen))if(now-book.seen[k]>7*24*H1)delete book.seen[k];
 return book;
}
export function independentSummary(book){
 return Object.fromEntries(Object.keys(INDEPENDENT_LABELS).map(k=>{
  const a=book.closed.filter(p=>p.strategy===k).map(p=>p.res.wick).filter(x=>Number.isFinite(x.net));
  return [k,{open:book.open.filter(p=>p.strategy===k).length,n:a.length,meanNetR:a.length?mean(a.map(x=>x.net)):null,stop:a.filter(x=>x.kind==='stop').length,target:a.filter(x=>x.kind==='target').length}];
 }));
}

// The new execution model is NOT the delayed 4H research model. Only its own
// forward, fee-adjusted closes can pause/re-enable its alert route.
function researchRows(book,key,dir=null,model=null){
 return (book?.closed??[]).filter(p=>p.strategy===key&&(!dir||p.dir===dir)&&(!model||p.targetModel===model)&&Number.isFinite(p.res?.wick?.net)).sort((a,b)=>(a.pilotExitAt??0)-(b.pilotExitAt??0));
}
function researchStats(rows){
 const a=rows.map(p=>p.res.wick);
 const n=a.length,wins=a.filter(x=>x.net>0).length;
 let consecutiveStops=0,maxStops=0;
 for(const x of a){consecutiveStops=x.kind==='stop'?consecutiveStops+1:0;maxStops=Math.max(maxStops,consecutiveStops);}
 const stress=a.filter(x=>Number.isFinite(x.netStress));
 return {n,wins,winRate:n?wins/n:null,meanNetR:n?mean(a.map(x=>x.net)):null,
  meanStressR:n&&stress.length===n?mean(stress.map(x=>x.netStress)):null,consecutiveStops,maxStops};
}
export function researchGate(book,key,dir,model=null){
 if(!isResearchRoute(key))return {ok:true,reason:'legacy'};
 const all=researchStats(researchRows(book,key,null,model).slice(-30));
 const side=researchStats(researchRows(book,key,dir,model).slice(-30));
 const bad=s=>s.consecutiveStops>=5||(s.n>=30&&(s.meanNetR<=0||s.meanStressR===null||s.meanStressR<=0));
 return {ok:!bad(all)&&!bad(side),reason:bad(all)?'recent-all-deterioration':bad(side)?'recent-direction-deterioration':'experimental',
   all,side};
}
export function researchSummary(book,model=null){
 return Object.fromEntries(Object.keys(RESEARCH_ROUTES).map(k=>{
  const a=researchRows(book,k,null,model),windows=rows=>Object.fromEntries([30,50,100].map(n=>[n,researchStats(rows.slice(-n))]));
  return [k,{all:windows(a),long:windows(researchRows(book,k,'LONG',model)),short:windows(researchRows(book,k,'SHORT',model)),
   gateLong:researchGate(book,k,'LONG',model),gateShort:researchGate(book,k,'SHORT',model)}];
 }));
}

