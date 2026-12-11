import test from 'node:test';
import assert from 'node:assert/strict';
import {H4 as H} from '../opportunity/indicators.mjs';
import {rules,names} from '../signal/ten-rules.mjs';
import {plan,advance,stats,tenStep,TEN_OPEN_LIMIT} from '../signal/ten-study.mjs';
const T=Date.UTC(2026,1,1);
const bar=(t,c=100)=>({t,c,o:c,h:c+1,l:c-1,q:100});
const flat=Array.from({length:96},(_,i)=>bar(T+(i-96)*H));
test('ten rules require closed, contiguous, valid prices and ignore future information',()=>{
  const r=rules(flat,T);
  assert.deepEqual(Object.keys(r.signals),names);
  assert.ok(Object.values(r.signals).every(x=>x===0));
  assert.equal(r.atr,2);
  assert.deepEqual(rules([...flat,bar(T,9000)],T+100),r);
  assert.equal(rules(flat.slice(1),T),null);
  assert.equal(rules(flat,T+H),null);
  assert.equal(rules(flat.map((x,i)=>i===44?{...x,l:-1}:x),T),null);
  assert.equal(rules(flat.map((x,i)=>i===25?{...x,t:x.t+H}:x),T),null);
});
test('large upside move crosses trend lines, return inside lower band is a long reversal',()=>{
  const r=rules([...flat.slice(0,-1),bar(T-H,112)],T).signals;
  for(const k of ['Supertrend','MACD','Keltner','Hull'])assert.equal(r[k],1,k);
  assert.equal(r.Ichimoku,0); // Flat history leaves conversion and base tied.
  const cloud=flat.slice();cloud[80]=bar(cloud[80].t,96);cloud[95]=bar(T-H,112);
  assert.equal(rules(cloud,T).signals.Ichimoku,1);
  const a=rules([...flat.slice(0,-2),bar(T-2*H,86),bar(T-H,100)],T).signals;
  assert.equal(a.Bollinger,1);assert.equal(a.RSI,1);
});
test('each rule fires both ways on a deterministic path and is symmetric under price reflection',()=>{
  let seed=53,c=100;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const series=Array.from({length:1600},(_,i)=>bar(T+i*H,c+=2*random()-1+0.35*Math.sin(i/13)));
  const found=new Set();
  for(let i=96;i<series.length;i++){
    const b=series.slice(i-96,i),t=T+i*H;
    const a=rules(b,t).signals,d=rules(b.map(x=>bar(x.t,300-x.c)),t).signals;
    for(const k of names){
      if(a[k])found.add(k+a[k]);
      assert.ok(a[k]===-d[k],k+' '+i);
    }
  }
  for(const k of names)for(const s of [1,-1])assert.ok(found.has(k+s),k+s);
});
const position=side=>plan('BTCUSDT','Hull',side,{at:T,atr:2});
test('wait one full bar, stop first on collision, include both cost assumptions',()=>{
  const p=position(1);
  assert.equal(advance(p,[bar(T,8),bar(T+H)],T+H),null);
  assert.equal(p.entry,undefined);
  const r=advance(p,[{...bar(T+H),l:96,h:108}],T+2*H);
  assert.equal(r.reason,'stop');assert.equal(r.exit,97);
  assert.ok(Math.abs(r.net+3.15)<1e-8&&r.stress<r.net);
});
test('short target, adverse gap, missing candle and 24h expiry',()=>{
  const p=position(-1);
  assert.equal(advance({...p},[{...bar(T+H),l:93}],T+2*H).exit,94);
  assert.equal(advance({...p},[bar(T+H),bar(T+2*H,110)],T+3*H).exit,110);
  assert.equal(advance({...p},[bar(T+2*H)],T+3*H),'gap');
  const a=Array.from({length:6},(_,i)=>bar(T+(i+1)*H));
  assert.equal(advance({...p},a,T+7*H).reason,'time');
});
test('independent books survive a restart and cannot double register or backfill stale signals',()=>{
  const frames={BTCUSDT:[...flat.slice(0,-1),bar(T-H,112)]};
  const first=tenStep(null,frames,T+100);
  assert.ok(first.report.queued>1);
  const second=tenStep(JSON.parse(JSON.stringify(first.state)),frames,T+90000);
  assert.equal(second.report.queued,0);
  assert.equal(second.state.open.length,first.state.open.length);
  assert.equal(tenStep(null,frames,T+H-10).report.queued,0);
  const resumed=tenStep(second.state,{BTCUSDT:[...frames.BTCUSDT,bar(T),{...bar(T+H),l:60,h:135}]},T+2*H);
  assert.equal(resumed.report.closed,first.state.open.length);
  assert.equal(resumed.report.results.Hull.long.n,1);
});
test('empty results stay unknown, serial drawdown includes losses from the first trade',()=>{
  assert.equal(stats([]).meanPct,null);
  const a=stats([-1,-1,2].map((netR,i)=>({next:i,netR,net:netR,stress:netR-.1,reason:i===2?'target':'stop'})));
  assert.equal(a.drawdownR,2);assert.equal(a.maxStops,2);assert.equal(a.wins,1);
});

test('research-only open capacity is expanded but bounded, with rejects counted',()=>{
  const frames={BTCUSDT:[...flat.slice(0,-1),bar(T-H,112)]};
  const open=Array.from({length:TEN_OPEN_LIMIT-1},(_,i)=>plan('Q'+i+'USDT','Hull',1,{at:T,atr:2}));
  const r=tenStep({open,closed:{},seen:{},gap:0,invalid:0,capacity:297},frames,T+100);
  assert.equal(TEN_OPEN_LIMIT,600);
  assert.equal(r.state.open.length,TEN_OPEN_LIMIT);
  assert.equal(r.report.openLimit,TEN_OPEN_LIMIT);
  assert.equal(r.report.queued,1);
  assert.ok(r.report.capacity>297);
  const next=tenStep(r.state,frames,T+90000);
  assert.equal(next.report.capacity,r.report.capacity);
  assert.equal(next.report.queued,0);
});
