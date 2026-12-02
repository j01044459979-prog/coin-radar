// Paired prospective comparison: same 1H/4H setup, price-risk rules, 15m fill/outcome path and 48h horizon.
// Only trigger timeframe changes. Observation only, separate books, no messages.
import {H1,H4} from '../opportunity/indicators.mjs';
import {evaluateSignal,M15,SIG} from './evaluate.mjs';
import {normalizePaper,paperStep,paperSummary} from './paper.mjs';
const valid=x=>Number.isFinite(x)&&x>0;
export function higherTrigger(bars,tf,closeT,dir){
  if(!Array.isArray(bars)||!['LONG','SHORT'].includes(dir)||closeT%tf)return null;
  const b=bars.filter(x=>x.t+tf<=closeT).slice(-21);
  if(b.length<21||b.at(-1).t+tf!==closeT||b.some((x,i)=>![x.o,x.h,x.l,x.c].every(valid)||!Number.isFinite(x.q)||x.q<0||(i&&x.t-b[i-1].t!==tf)))return null;
  const last=b.at(-1), prior=b.slice(-1-SIG.trigBars,-1), avg=b.slice(0,-1).reduce((a,x)=>a+x.q,0)/20;
  if(!valid(avg))return null;
  const long=dir==='LONG',level=long?Math.max(...prior.map(x=>x.h)):Math.min(...prior.map(x=>x.l));
  const volume=last.q/avg;
  if(volume<SIG.volMult||!(long?last.c>last.o&&last.c>level:last.c<last.o&&last.c<level))return null;
  return {level,volume};
}
export function compareHigherFrames({a,c15,c1h,c4h,now},opts={}){
  const out={};if(!c15?.length)return out;
  const closeT=c15.at(-1).t+M15;
  const baseline=evaluateSignal({a,c15,now},opts);
  if(baseline.status==='CANDIDATE')out['15m']=baseline;
  for(const [name,tf,bars] of [['1H',H1,c1h],['4H',H4,c4h]]){
    const trigger=higherTrigger(bars,tf,closeT,a?.dir);
    if(!trigger)continue;
    const ev=evaluateSignal({a,c15,now},{...opts,ignore:['trigger','volume']});
    if(ev.status==='CANDIDATE')out[name]={...ev,volRel:trigger.volume,level:trigger.level};
  }
  return out;
}
export const comparisonOpen=raw=>['15m','1H','4H'].flatMap(k=>normalizePaper(raw?.[k]).open);
export function comparisonStep(raw,evaluations,bars,now){
  const books={},summary={};
  for(const tf of ['15m','1H','4H']){
    const book=normalizePaper(raw?.[tf]);
    // Bound extra pinned symbols. Existing positions are advanced even at capacity.
    const room=Math.max(0,8-book.open.length);
    paperStep(book,{evaluations:(evaluations[tf]??[]).slice(0,room),bars,now});
    books[tf]=book; const s=paperSummary(book,now);
    summary[tf]={open:s.open,closed:s.closed,gaps:s.gaps,skipped:s.skipped,verdict:s.verdict,wick:s.models.wick};
  }
  return {books,summary};
}
