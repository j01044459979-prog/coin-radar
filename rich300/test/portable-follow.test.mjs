import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSnapshot,previewSnapshot,portableMarket} from '../portable/follow.mjs';
const now=Date.UTC(2026,11,14,12,5);
const signal={sid:'TEST-1',symbolId:'BTCUSDT',dir:'LONG',strategy:'S',entry:'100',stop:'90',tp1:'110',tp2:'120'};
const snapshot={version:1,exportedAt:now,positions:[{signal,enteredAt:now-7200000,status:'open',confirmed:true}]};
const bars=step=>Array.from({length:60},(_,i)=>({t:Math.floor(now/step)*step-(60-i)*step,o:100,h:101,l:99,c:100,v:100}));
const market={ok:true,source:'OKX',price:100,priceAt:now,bars15m:bars(900000),bars1h:bars(3600000),bars4h:bars(14400000)};
test('same engine generates report and chart without mutating input or sending messages',async()=>{
 const before=JSON.stringify(snapshot);let reads=0;
 const r=await previewSnapshot(snapshot,{clock:()=>now,market:async()=>{reads++;return market;}});
 assert.equal(reads,1);assert.equal(r.mode,'preview-only');assert.equal(r.positions[0].status,'preview');
 assert.match(r.positions[0].report,/실제 체결 미확인/);assert.ok(r.positions[0].image);
 assert.equal(JSON.stringify(snapshot),before);
});
test('reject stale, unconfirmed, closed, duplicate and reversed price levels',()=>{
 for(const s of [{...snapshot,exportedAt:now-900001},{...snapshot,positions:[{...snapshot.positions[0],confirmed:false}]},{...snapshot,positions:[{...snapshot.positions[0],status:'closed'}]},{...snapshot,positions:[...snapshot.positions,...snapshot.positions]},{...snapshot,positions:[{...snapshot.positions[0],signal:{...signal,stop:'110'}}]}])assert.throws(()=>validateSnapshot(s,now));
});
test('unavailable or stale market yields no report',async()=>{
 for(const m of [{ok:false},{...market,priceAt:now-900000}]){
  const r=await previewSnapshot(snapshot,{clock:()=>now,market:async()=>m});
  assert.deepEqual(r.positions,[{sid:'TEST-1',status:'unavailable'}]);
 }
});
test('public quote collection uses one venue only, falls back on HTTP failures',async()=>{
 const f=async url=>{
  if(url.includes('okx.com'))return {ok:false,status:429};
  const interval=url.match(/interval=(\d+)/)?.[1];
  return {ok:true,json:async()=>interval?{retCode:0,result:{list:bars(Number(interval)*60000).map(b=>[b.t,b.o,b.h,b.l,b.c,b.v])}}:{retCode:0,time:now,result:{list:[{lastPrice:'100'}]}}};
 };
 const m=await portableMarket('BTCUSDT',{fetcher:f,clock:()=>now});
 assert.equal(m.ok,true);assert.equal(m.source,'Bybit');
});
test('empty snapshot requests no market data',async()=>{
 const r=await previewSnapshot({...snapshot,positions:[]},{clock:()=>now,market:async()=>{throw Error('must not call');}});
 assert.deepEqual(r.positions,[]);
});
