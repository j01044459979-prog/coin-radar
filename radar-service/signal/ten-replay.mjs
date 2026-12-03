// Offline, chronological 60/20/20 split with independent books at each boundary.
import {readFileSync} from 'node:fs';
import {basename} from 'node:path';
import {H4} from '../opportunity/indicators.mjs';
import {parseCandles} from '../opportunity/collect.mjs';
import {rules,warm,names} from './ten-rules.mjs';
import {plan,advance,table} from './ten-study.mjs';
const immediate=process.argv.includes('--next-open');
const data=Object.fromEntries(process.argv.slice(2).filter(x=>x!=='--next-open').map(file=>{
  const raw=JSON.parse(readFileSync(file,'utf8'));
  const {candles,notes}=parseCandles(raw.data??raw,H4);
  if(notes.length||candles.length<warm+90)throw Error('Check missing or insufficient history '+file);
  return [basename(file).split('.')[0],candles];
}));
const all=Object.values(data);
if(!all.length)throw Error('Supply OKX 4H response files named by symbol');
const start=Math.max(...all.map(a=>a[warm-1].t+H4)),end=Math.min(...all.map(a=>a.at(-1).t+H4));
if(end-start<90*H4)throw Error('Insufficient shared history');
const boundary=f=>start+Math.floor((end-start)*f/H4)*H4;
const blocks=[[start,boundary(.6)],[boundary(.6),boundary(.8)],[boundary(.8),end]];
const results=[];
for(const [from,to] of blocks){
  const rows=[];
  for(const [symbol,b] of Object.entries(data)){
    const open={};
    for(let i=warm-1;i<b.length;i++){
      const t=b[i].t+H4;
      if(t<=from||t>to)continue;
      for(const [name,p] of Object.entries(open)){
        const closed=advance(p,[b[i]],t);
        if(!closed)continue;
        if(typeof closed==='string')throw Error(closed);
        rows.push(closed);delete open[name];
      }
      if(t+7*H4>to)continue;
      const r=rules(b.slice(i+1-warm,i+1),t);
      if(!r)throw Error('Incomplete window');
      for(const [name,side] of Object.entries(r.signals))
        if(side&&!open[name]){
          const p=plan(symbol,name,side,r);
          if(immediate)p.start=p.next=t;
          open[name]=p;
        }
    }
    if(Object.keys(open).length)throw Error('Unfinished outcome at split');
  }
  results.push({from:new Date(from),to:new Date(to),stats:table(rows),
    bySymbol:Object.fromEntries(Object.keys(data).map(symbol=>[symbol,table(rows.filter(x=>x.symbol===symbol))]))});
}
// Descriptive screen, never an automatic live promotion.
const screen=Object.fromEntries(names.map(k=>[k,results.every(part=>{
  const s=part.stats[k].all;
  return s.n>=30&&s.days>=15&&s.meanR>0&&s.stressPct>0&&
    Object.values(part.bySymbol).filter(x=>x[k].all.stressPct>0).length>all.length/2;
})]));
console.log(JSON.stringify({entry:immediate?'ideal-next-open':'one-bar-delay',symbols:Object.keys(data),results,screen},null,2));
