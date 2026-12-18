// Matched, observation-only books. Never add symbols to the production watchlist.
import {evaluateSignal,SIG,M15} from './evaluate.mjs';
import {evaluateEmaPullback} from './ema-pullback.mjs';
import {normalizePaper,paperStep,PAPER} from './paper.mjs';

export function variants(input,opts={}) {
  const ema = {...opts,minRR:Math.max(1.5,opts.minRR??1.5)};
  return {
    breakout:evaluateSignal(input,opts),
    threeBars:evaluateSignal(input,{...opts,P:{...SIG,trigBars:3}}),
    averageVolume:evaluateSignal(input,{...opts,P:{...SIG,volMult:1}}),
    ema:evaluateEmaPullback(input,ema),
    emaVolume80:evaluateEmaPullback(input,{...ema,volumeFloor:0.8})
  };
}

const add=(obj,key)=>{obj[key]=(obj[key]??0)+1;};
const mean=xs=>xs.length?Number((xs.reduce((a,b)=>a+b,0)/xs.length).toFixed(4)):null;
export function metrics(book,baseline) {
  const rows=book.closed.filter(t=>Number.isFinite(t.res.wick.net))
    .sort((a,b)=>(a.t-b.t)+(a.res.wick.bars-b.res.wick.bars)*M15);
  const net=rows.map(t=>t.res.wick.net);
  let streak=0,maxStops=0;
  for(const t of rows){
    streak=t.res.wick.kind==='stop'?streak+1:0;
    maxStops=Math.max(maxStops,streak);
  }
  const known=new Set([...baseline.closed,...baseline.open].map(t=>t.id));
  const extra=rows.filter(t=>!known.has(t.id));
  const direction=dir=>{
    const values=rows.filter(t=>t.dir===dir).map(t=>t.res.wick.net);
    return {n:values.length,netR:mean(values)};
  };
  return {long:direction('LONG'),short:direction('SHORT'),n:net.length,open:book.open.length,gaps:book.gaps,skipped:book.skipped,dropped:book.dropped,
    wins:net.filter(x=>x>0).length,winRate:mean(net.map(x=>Number(x>0))),
    avgWinR:mean(net.filter(x=>x>0)),avgLossR:mean(net.filter(x=>x<0)),maxStops,
    netR:mean(net),stressR:mean(rows.map(t=>t.res.wick.netStress)),
    unmatched:extra.length,unmatchedWins:extra.filter(t=>t.res.wick.net>0).length,
    unmatchedMeanR:mean(extra.map(t=>t.res.wick.net)),smallSample:net.length<PAPER.minSample};
}

export function studyStep(previous,inputs,bars,now,opts={},routing={}) {
  const state=structuredClone(previous??{since:now,books:{},counts:{},last:{},routing:{}});
  const groups={breakout:[],threeBars:[],averageVolume:[],ema:[],emaVolume80:[]};
  const slot=Math.floor(now/M15);
  if(state.slot!==slot){
    state.slot=slot;
    for(const [key,n] of Object.entries(routing)) if(Number.isFinite(n))state.routing[key]=(state.routing[key]??0)+n;
  }
  for(const input of inputs){
    const {symbol,c15,a,setup}=input,t=c15?.at(-1)?.t;
    if(!Number.isFinite(t)||t+M15>now||state.last[symbol]>=t)continue;
    state.last[symbol]=t;
    for(const [name,ev] of Object.entries(variants({...input,now},opts))){
      const ema=name.startsWith('ema');
      const ctx=ema?(setup?{status:'ok',stage:2,dir:setup.dir,price:setup.price}:{status:'ok',stage:0}):a;
      groups[name].push({symbol,c15,a:ctx,ev:input.reviewBtcRegime?{...ev,reviewBtcRegime:input.reviewBtcRegime}:ev,strategy:ema?'ema-pullback':'legacy'});
      const counts=state.counts[name]??={all:{},only:{}};
      add(counts,ev.status);
      const reasons=ev.tags?.length?ev.tags:ev.blockers??[ev.why??'unknown'];
      if(ev.status!=='CANDIDATE'){
        for(const reason of reasons)add(counts.all,reason);
        if(reasons.length===1)add(counts.only,reasons[0]);
      }
    }
  }
  for(const [name,evaluations] of Object.entries(groups)){
    const book=normalizePaper(state.books[name]);
    const delta=paperStep(book,{evaluations,bars,now});
    const counts=state.counts[name]??={all:{},only:{}};
    counts.opened=(counts.opened??0)+delta.opened;
    // Missing follow-up data cannot count as a win or a loss.
    book.open=book.open.filter(t=>{
      if(now-t.startT<=(PAPER.horizon15+1)*M15)return true;
      book.gaps++;return false;
    });
    state.books[name]=book;
  }
  const results={};
  for(const [name,book] of Object.entries(state.books))
    results[name]=metrics(book,state.books[name.startsWith('ema')?'ema':'breakout']);
  return {state,summary:{since:state.since,routing:state.routing,counts:state.counts,results}};
}
