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
test('alerts reserve before delivery, mute on quiet, dedup after send',async()=>{
 const snapshot={at:now,rows:[{symbol:'TESTUSDT',price:101.4,priceAt:now}],charts:{TESTUSDT:{zone4H:series()}}};
 const state={};let saves=0,sends=0;
 const options={state,snapshot,now,save:async()=>{saves++},send:async m=>{assert.ok(saves>0);assert.match(m,/미검증/);sends++}};
 assert.equal((await runZones({...options,quiet:true})).status,'muted');
 assert.equal((await runZones(options)).status,'sent');
 assert.equal((await runZones(options)).status,'limited');
 assert.equal(sends,1);
});
test('save error fails closed; no automatic order or notification',async()=>{
 const snapshot={at:now,rows:[{symbol:'TESTUSDT',price:101.4,priceAt:now}],charts:{TESTUSDT:{zone4H:series()}}};
 const state={};
 const r=await runZones({state,snapshot,now,save:async()=>{throw Error('disk')},send:async()=>assert.fail('unexpected send')});
 assert.equal(r.status,'save-failed');assert.equal(state.priceZones,undefined);
});
