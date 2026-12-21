import test from 'node:test';
import assert from 'node:assert/strict';
import { collectOpportunity } from '../opportunity/collect.mjs';
import { collect15 } from '../signal/collect.mjs';
import { candleGate, CollectionPaused } from '../candle-pacing.mjs';

const now = 1800000000000;
const ids = ['BTC','AAA','BBB','CCC','DDD'].map(x=>x+'-USDT-SWAP');
const sleep = ms=>new Promise(r=>setTimeout(r,ms));
function reply(url, code='0') {
 const bar=new URL(url).searchParams.get('bar');
 const step=({'1H':3600000,'4H':14400000,'15m':900000})[bar];
 const t=Math.floor(now/step)*step-step;
 return new Response(JSON.stringify({code,data:[[String(t),'1','2','1','2','10','10','15','1']]}));
}
test('parallel hourly collection keeps BTC first, request pacing, result priority and confirmations',async()=>{
 let active=0,peak=0;const called=[],starts=[];
 const out=await collectOpportunity({now,ids,concurrency:3,gapMs:160,budgetMs:10000,fetcher:async url=>{
  called.push(new URL(url).searchParams.get('instId'));starts.push(Date.now());
  active++; peak=Math.max(peak,active);
  await sleep(210);active--;return reply(url);
 }});
 assert.equal(out.calls,10);assert.deepEqual(called.slice(0,2),[ids[0],ids[0]]);
 assert.ok(peak>=2&&peak<=3);assert.ok(starts.slice(1).every((t,i)=>t-starts[i]>=145));
 assert.deepEqual(Object.keys(out.coins),ids);
 assert.ok(out.btc4h?.length&&out.btc1h?.length);
 assert.ok(Object.values(out.coins).every(c=>c.status==='fresh'));
});
test('restricted hour response stops next timeframe and all queued starts',async()=>{
 let calls=0;
 const out=await collectOpportunity({now,ids,concurrency:3,gapMs:160,fetcher:async url=>{
  calls++;return reply(url,calls===3?'50011':'0');
 }});
 assert.equal(calls,3);assert.equal(out.stopped.status,429);
 assert.equal(out.coins[ids[0]].status,'fresh');
 assert.ok(ids.slice(1).every(id=>out.coins[id].status==='pending'));
});
test('15m OKX 50011 stops queued calls and preserves pending results',async()=>{
 let calls=0;
 const out=await collect15({now,ids,concurrency:3,gapMs:160,fetcher:async url=>reply(url,++calls===2?'50011':'0')});
 assert.equal(calls,2);assert.equal(out.stopped.status,429);assert.equal(out.coins[ids[0]].status,'fresh');
 assert.ok(ids.slice(1).every(id=>out.coins[id].status==='pending'));
});
test('waiting for pacing does not start requests after time budget',async()=>{
 let calls=0;
 const out=await collect15({now,ids,concurrency:3,gapMs:160,budgetMs:100,fetcher:async url=>{calls++;return reply(url);}});
 assert.equal(calls,1);assert.ok(ids.slice(1).every(id=>out.coins[id].status==='pending'));
});
test('gate checks caller stop right before request start',async()=>{
 let stop=false, calls=0;
 const gate=candleGate({gapMs:160,budgetMs:2000,concurrency:3,shouldStop:()=>stop,stopped:()=>false});
 await gate.request(async()=>{calls++});
 const queued=gate.request(async()=>{calls++});
 stop=true;
 await assert.rejects(queued,CollectionPaused);
 assert.equal(calls,1);
});
