// Offline only. Input files are OKX 5m candles responses, newest first.
// Simulate a two-minute detection delay. No Telegram or production state.
import {readFileSync} from 'node:fs';
import {basename} from 'node:path';
import {parseCandles} from '../opportunity/collect.mjs';
import {runShock} from './shock.mjs';
const F=300000,Q=3*F;
const series=process.argv.slice(2).map(path=>{
  const symbol=basename(path,'.json').replace(/USDT$/,'')+'USDT';
  const data=JSON.parse(readFileSync(path,'utf8'));
  return [symbol,parseCandles(data.data??data,F).candles];
});
if(!series.length||series.some(([,bars])=>bars.length<63))throw Error('Need 63 or more confirmed contiguous 5m candles per symbol');
const start=Math.ceil(Math.max(...series.map(([,a])=>a[0].t+63*F))/Q)*Q;
const end=Math.min(...series.map(([,a])=>a.at(-1).t+F));
if(start>end)throw Error('No common history');
const state={},alerts=[];
let result;
for(let t=start;t<=end;t+=F){
  const now=t+120000,charts=Object.fromEntries(series.map(([s,a])=>[s,{'5m':a.filter(b=>b.t<t).slice(-70)}]));
  result=await runShock({state,snapshot:{at:now,charts},now,save:async()=>{},send:async text=>alerts.push(text)});
}
console.log(JSON.stringify({start,end,alerts,paper:result.paper},null,2));
