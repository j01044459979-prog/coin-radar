// Offline 4H failed-break replay. Each input is an OKX response with newest bars first.
import {readFileSync} from 'node:fs';
import {basename} from 'node:path';
import {parseCandles} from '../opportunity/collect.mjs';
import {reversal,ranks,summary} from './multi-study.mjs';
const B=14400000;
const data=Object.fromEntries(process.argv.slice(2).map(file=>{
  const raw=JSON.parse(readFileSync(file,'utf8'));
  const {candles,notes}=parseCandles(raw.data??raw,B);
  if(notes.length||candles.length<50)throw Error('Incomplete history '+file);
  return [basename(file).split('.')[0],candles];
}));
const all=Object.values(data);
const start=Math.max(...all.map(a=>a[42].t+B)),end=Math.min(...all.map(a=>a.at(-1).t+B));
if(!(start<end-6*B))throw Error('Insufficient common history');
const next={},closed=[];
for(let t=start;t+6*B<=end;t+=B){
  const frames=Object.fromEntries(Object.entries(data).map(([s,b])=>[s,b.filter(x=>x.t<t).slice(-43)]));
  const rank=ranks(frames,t);
  for(const [symbol,b] of Object.entries(data)){
    const e=reversal(frames[symbol]);
    if(!e||t<next[symbol])continue;
    const future=b.filter(x=>x.t>=t).slice(0,6),entry=future[0].o,risk=e.side*(entry-e.stop);
    if(risk<=0||e.side*(entry-e.level)<=0)continue;
    let exit=future.at(-1).c,at=t+6*B,hit=false;
    for(const x of future){
      if(e.side>0?x.l<=e.stop:x.h>=e.stop){
        hit=true;exit=e.side*(x.o-e.stop)<0?x.o:e.stop;at=x.t+B;break;
      }
    }
    const gross=e.side*(exit/entry-1)*100,r=rank[symbol];
    closed.push({...e,symbol,name:'failedBreak',start:t,next:at,hit,netPct:gross-.15,stressPct:gross-.3,
      netR:(gross-.15)*entry/(100*risk),relative:r===undefined?'unknown':r===0?'middle':r===e.side?'aligned':'opposed'});
    next[symbol]=t+6*B;
  }
}
console.log(JSON.stringify({start:new Date(start),lastEntry:new Date(end-6*B),end:new Date(end),
  symbols:Object.keys(data),results:summary(closed),closed},null,2));
