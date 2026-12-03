// node signal/entry-replay.mjs DIR BTC ETH ... ; files BTC15m.json, BTC1H.json,
// BTC4H.json etc. contain newest-first OKX history-candles data arrays.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseCandles} from '../opportunity/collect.mjs';
import {analyzeCoin} from '../opportunity/analysis.mjs';
import {H1,H4} from '../opportunity/indicators.mjs';
import {M15} from './evaluate.mjs';
import {emaSetup} from './ema-pullback.mjs';
import {evaluateDonchian} from './donchian.mjs';
import {accumulationWatch} from './accumulation.mjs';
import {studyStep} from './entry-study.mjs';

const [dir,...names]=process.argv.slice(2);
const load=(name,tf,ms)=>parseCandles(JSON.parse(readFileSync(join(dir,name+tf+'.json'),'utf8')),ms).candles;
const data=names.map(name=>({symbol:name+'USDT',m:load(name,'15m',M15),h:load(name,'1H',H1),f:load(name,'4H',H4)}));
const start=Math.max(...data.map(d=>Math.max(d.m[59]?.t+M15,d.h[99]?.t+H1,d.f[209]?.t+H4)));
const end=Math.min(...data.map(d=>d.m.at(-1)?.t+M15));
if(!Number.isFinite(start+end)||start>=end)throw Error('No shared confirmed history after warmup');
const cutoff=end-192*M15;
if(start>cutoff)throw Error("Need 48 hours for outcomes");
let study;
for(let close=start;close<=end;close+=M15){
  const now=close+60000,inputs=[],bars={},routing={};
  for(const d of data){
    const c15=d.m.filter(x=>x.t+M15<=close).slice(-120);
    const h=d.h.filter(x=>x.t+H1<=close).slice(-150);
    const f=d.f.filter(x=>x.t+H4<=close).slice(-300);
    if(c15.at(-1)?.t+M15!==close||close-h.at(-1).t>=2*H1||close-f.at(-1).t>=2*H4)
      throw Error('Missing closed bars for '+d.symbol);
    bars[d.symbol]=c15;
    if(close>cutoff)continue;
    const count=key=>{routing[key]=(routing[key]??0)+1;};
    if(d.hour!==h.at(-1).t){
      count('hourly');
      const dc=evaluateDonchian(h,f,now,undefined,key=>count('dc_'+key));
      const acc=accumulationWatch(h,now,undefined,key=>count('acc_'+key));
      if(dc)count('dc_'+dc.stage);
      if(acc)count('acc_'+acc.stage);
      d.hour=h.at(-1).t;
      d.a=analyzeCoin(h,f);
      d.setup=emaSetup(h,f,now,key=>count('ema_'+key));
      if(d.setup)count('ema_setup');
    }
    const stage='stage'+(d.a.stage??'missing');
    routing[stage]=(routing[stage]??0)+1;
    for(const check of d.a.checks??[])if(!check.ok)routing[check.key]=(routing[check.key]??0)+1;
    inputs.push({symbol:d.symbol,c15,a:d.a,setup:d.setup});
  }
  study=studyStep(study?.state,inputs,bars,now,{},routing);
}
console.log(JSON.stringify({names,start:new Date(start),lastEntry:new Date(cutoff),end:new Date(end),...study.summary},null,2));
