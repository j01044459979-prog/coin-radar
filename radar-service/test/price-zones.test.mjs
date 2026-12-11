import test from 'node:test';
import assert from 'node:assert/strict';
import {findZones,candidates,runZones} from '../signal/price-zones.mjs';
const H=3600000,F=4*H,D=24*H,now=20000*D+F;
function series(n=180){
 return Array.from({length:n},(_,i)=>{
  const t=now-(n-i)*F,c=105+4*Math.cos(i*Math.PI/6);
  return {t,o:c,h:c+.3,l:c-.3,c,q:100};
 });
}
test('30 calendar days, recurring support and resistance from distinct days',()=>{
 const r=findZones(series(),now);
 assert.equal(r.days,30);
 assert.ok(r.zones.some(z=>z.support&&z.low<101&&z.touches>=3));
 assert.ok(r.zones.some(z=>z.resistance&&z.high>109&&z.touches>=3));
 assert.ok(r.zones.every(z=>z.score<=100&&z.low<=z.high));
});
test('missing history is not labelled 30 days; stale, gaps and future bars rejected',()=>{
 assert.equal(findZones(series(100),now).days,14);
 assert.equal(findZones(series().slice(0,-1),now).days,0);
 assert.equal(findZones(series().filter((_,i)=>i!==90),now).days,0);
 assert.deepEqual(findZones([...series(),{t:now,o:1,c:1,h:1,l:1}],now),findZones(series(),now));
});
test('fresh nearby price gives risk-bounded long watch, stale price gives none',()=>{
 const row={symbol:'TESTUSDT',price:101.4,priceAt:now};
 const result=candidates(row,series(),[],now);
 assert.ok(result.some(x=>x.side===1&&x.phase==='approach'&&x.stop<row.price&&x.rr>=1.5));
 assert.deepEqual(candidates({...row,priceAt:now-H},series(),[],now),[]);
});
test('observations persist without delivery even during quiet mode and deduplicate',async()=>{
 const snapshot={at:now,rows:[{symbol:'TESTUSDT',price:101.4,priceAt:now}],charts:{TESTUSDT:{zone4H:series()}}};
 const state={};let saves=0,sends=0;
 const options={state,snapshot,now,save:async()=>{saves++},send:async()=>{sends++;assert.fail('unexpected send')}};
 assert.equal((await runZones({...options,mode:'preview'})).status,'muted');
 assert.equal(saves,0);
 assert.equal((await runZones({...options,quiet:true})).status,'recorded');
 assert.equal(state.priceZones.history[0].status,'recorded');
 assert.equal((await runZones(options)).status,'idle');
 assert.equal(sends,0);
});
test('save error fails closed; no automatic order or notification',async()=>{
 const snapshot={at:now,rows:[{symbol:'TESTUSDT',price:101.4,priceAt:now}],charts:{TESTUSDT:{zone4H:series()}}};
 const state={};
 const r=await runZones({state,snapshot,now,save:async()=>{throw Error('disk')},send:async()=>assert.fail('unexpected send')});
 assert.equal(r.status,'save-failed');assert.equal(state.priceZones,undefined);
});

test('15-minute confirmed reaction can precede hourly confirmation',()=>{
 const q=15*60000;
 const prev={t:now-2*q,o:101.2,h:101.4,l:100.9,c:101.1};
 const last={t:now-q,o:101.1,h:101.6,l:100.7,c:101.4};
 const r=candidates({symbol:'TESTUSDT',price:101.4,priceAt:now},series(),[],now,[prev,last]);
 assert.ok(r.some(x=>x.side===1&&x.phase==='confirmed15'));
 assert.ok(!candidates({symbol:'TESTUSDT',price:101.4,priceAt:now},series(),[],now,[prev,{...last,t:now}]).some(x=>x.phase==='confirmed15'));
});
test('all new symbols recorded without a quota or delivery',async()=>{
 const symbols=Array.from({length:8},(_,i)=>'TEST'+i+'USDT');
 const snapshot={at:now,rows:symbols.map(symbol=>({symbol,price:101.4,priceAt:now})),charts:Object.fromEntries(symbols.map(symbol=>[symbol,{zone4H:series()}]))};
 const state={priceZones:{history:Array.from({length:4},()=>({at:now-60000,keys:['OLD/1/approach']}))}};
 const sent=[];
 const r=await runZones({state,snapshot,now,save:async()=>{},send:async m=>sent.push(m)});
 assert.equal(r.count,8);assert.equal(sent.length,0);
 assert.equal(state.priceZones.history.at(-1).signals.length,8);
 assert.ok(state.priceZones.history.at(-1).details.every(m=>m.includes('누적 평균')));
});
test('internal zone invalidation uses a later confirmed 15-minute close, once',async()=>{
 const q=15*60000;
 const snapshot={at:now,rows:[{symbol:'TESTUSDT',price:101.4,priceAt:now}],charts:{TESTUSDT:{zone4H:series()}}};
 const state={};const sent=[];
 const opts={state,snapshot,now,save:async()=>{},send:async m=>sent.push(m)};
 await runZones(opts);
 const later=now+q;
 const s2={at:later,rows:[],charts:{TESTUSDT:{'15m':[{t:now,o:101,h:101,l:99,c:99}]}}};
 const res=await runZones({...opts,snapshot:s2,now:later});
 assert.equal(res.invalidated,1);assert.equal(sent.length,0);
 assert.equal(state.priceZones.history.at(-1).invalidations[0].close,99);
 assert.equal(state.priceZones.active.length,0);
 assert.equal((await runZones({...opts,snapshot:s2,now:later})).invalidated,0);
});
