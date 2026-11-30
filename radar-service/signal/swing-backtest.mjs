// Independent research cohorts; no live routing. Signals at close, fills at next open.
import {H4,priorHigh,priorLow} from '../opportunity/indicators.mjs';
import {D,STRATEGIES,DIRECTIONS,swingSignals} from './swing.mjs';
export const COSTS=[.15,.30,.60], MAX_BARS=126;
export function simulateSwing(b,i,signal,costPct,end){
  const s=signal.dir==='LONG'?1:-1, next=b[i+1];
  if(!next||next.t!==signal.signalAt||next.t>=end)return null;
  const entry=next.o, risk=(entry-signal.stop)*s;
  if(!(risk>0)||((entry-signal.maxEntry)*s>0)||Math.abs(entry-signal.entry)>.25*signal.risk)return null;
  const target=entry+s*2.5*risk;
  let exit=entry, reason='time', at=next.t, j=i+1;
  for(;j<=i+MAX_BARS&&j<b.length&&b[j].t+H4<=end;j++){
    const x=b[j],stop=signal.stop;
    at=x.t+H4;
    if((x.o-stop)*s<=0){exit=x.o;reason='gap-stop';break;}
    if(s===1?x.l<=stop:x.h>=stop){exit=stop;reason='stop';break;}
    if(signal.strategy!=='DONCHIAN'&&(s===1?x.h>=target:x.l<=target)){exit=target;reason='target';break;}
    if(signal.strategy==='DONCHIAN'&&(x.c-(s===1?priorLow(b,j,20):priorHigh(b,j,20)))*s<0){exit=x.c;reason='channel-exit';break;}
    exit=x.c;
  }
  return {entry,exit,reason,at,r:((exit-entry)*s-entry*costPct/100)/risk};
}
function summary(trades){
 const a=[...trades].sort((x,y)=>x.at-y.at), win=a.filter(x=>x.r>0),loss=a.filter(x=>x.r<0), sum=a.reduce((z,x)=>z+x.r,0),gross=win.reduce((z,x)=>z+x.r,0),neg=-loss.reduce((z,x)=>z+x.r,0);
 let eq=0,peak=0,dd=0,streak=0,maxStreak=0;
 for(const x of a){eq+=x.r;peak=Math.max(peak,eq);dd=Math.max(dd,peak-eq);streak=x.r<0?streak+1:0;maxStreak=Math.max(maxStreak,streak);}
 return {trades:a.length,symbols:new Set(a.map(x=>x.symbol)).size,winRate:a.length?win.length/a.length:null,expectancyR:a.length?sum/a.length:null,profitFactor:neg?gross/neg:null,drawdownR:dd,maxLossStreak:maxStreak};
}
export function backtestSwing({coins,btc,start,end}){
 const split=start+Math.floor((end-start)*.6/D)*D, groups={};
 for(const strategy of STRATEGIES)for(const dir of DIRECTIONS)for(const cost of COSTS)groups[[strategy,dir,cost].join(':')]={train:[],holdout:[]};
 for(const [symbol,b] of Object.entries(coins)){
   const last={};let k=0;
   for(let i=359;i<b.length;i++){
     const at=b[i].t+H4;if(at<start||at>=end)continue;
     while(k+1<btc.length&&btc[k+1].t+H4<=at)k++;
     const signals=swingSignals({coin:b.slice(Math.max(0,i-599),i+1),btc:btc.slice(Math.max(0,k-599),k+1),at});
     const period=at<split?'train':'holdout', boundary=period==='train'?split:end;
     for(const sig of signals)for(const cost of COSTS){
       const key=[sig.strategy,sig.dir,cost].join(':');
       if((last[key]??0)>at)continue;
       const t=simulateSwing(b,i,sig,cost,boundary);
       if(t){last[key]=t.at;groups[key][period].push({...t,symbol});}
     }
   }
 }
 const results=Object.fromEntries(Object.entries(groups).map(([key,v])=>[key,{train:summary(v.train),holdout:summary(v.holdout)}]));
 return {start,split,end,results,livePromotion:false,limitations:['current liquid universe survivorship bias','funding excluded; actual historical funding must be modeled before promotion','independent symbol/strategy cohorts, drawdown in R is not portfolio drawdown','same-bar stop first; next-open fills; no position sizing','no parameter optimization or live alerts']};
}
