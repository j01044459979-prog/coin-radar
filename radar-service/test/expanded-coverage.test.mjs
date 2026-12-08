import test from 'node:test';
import assert from 'node:assert/strict';
import { expandedWatchlist, scanSignalMarket, COVERAGE_MAJORS, EXPANDED_SIGNAL_LIMIT } from '../signal/step.mjs';
const env={RADAR_EXPANDED_COVERAGE:'on'},now=1800000000000;
test('expanded scan considers all liquid eligible swaps with only two requests',async()=>{
 const ids=[...COVERAGE_MAJORS.map(s=>s.slice(0,-4)),...Array.from({length:250},(_,i)=>'Q'+i),'LOW','STOCK'];
 const instruments=ids.map(s=>({instId:s+'-USDT-SWAP',state:'live',ctType:'linear',settleCcy:'USDT',instCategory:s==='STOCK'?'2':'1'}));
 const tickers=ids.map((s,i)=>({instId:s+'-USDT-SWAP',last:'100',open24h:String(100+(i%50)-25),volCcy24h:s==='LOW'?'1':'20000'}));
 let calls=0;
 const fetcher=async url=>{calls++;return new Response(JSON.stringify({code:'0',data:url.includes('/public/instruments')?instruments:tickers}),{status:200});};
 const r=await scanSignalMarket({fetcher,now,env});
 assert.equal(calls,2);assert.equal(r.symbols.length,260);assert.equal(r.eligible,261);
 assert.equal(r.majors.length,10);assert.equal(r.movers.length,8);
 assert.ok(!r.symbols.includes('LOWUSDT')&&!r.symbols.includes('STOCKUSDT'));
});
test('majors and active positions pinned; oldest-first rotation covers entire pool',()=>{
 const pool=[...COVERAGE_MAJORS,...Array.from({length:250},(_,i)=>'Q'+i+'USDT')];
 const sg={coins:{ACTIVEUSDT:{status:'active'}},breadth:{last:{}}}, seen=new Set();
 for(let i=0;i<12;i++){
  const at=now+i*900000, selected=expandedWatchlist({},sg,at,null,pool,EXPANDED_SIGNAL_LIMIT,false,env,{majors:COVERAGE_MAJORS,movers:pool.slice(10,18)});
  assert.equal(selected.length,48);assert.ok(selected.includes('ACTIVEUSDT'));assert.ok(COVERAGE_MAJORS.every(s=>selected.includes(s)));
  for(const s of selected){seen.add(s);sg.breadth.last[s]=at;}
 }
 assert.ok(pool.every(s=>seen.has(s)));
});
test('active signals are not dropped even beyond pilot limit',()=>{
 const pool=COVERAGE_MAJORS,coins=Object.fromEntries(Array.from({length:51},(_,i)=>['P'+i+'USDT',{status:'active'}]));
 const r=expandedWatchlist({}, {coins},now,null,pool,48,false,env);
 assert.equal(r.length,51);
});

test('expanded coverage preserves recent stage-2 priority even outside the rotating pool',()=>{
 const pool=[...COVERAGE_MAJORS,...Array.from({length:80},(_,i)=>'Q'+i+'USDT')];
 const sg={coins:{ACTIVEUSDT:{status:'active'}},breadth:{last:{}}};
 const state={opportunity:{coins:{
  STAGEUSDT:{stage:2,dir:'LONG',lastBarT:now-3600000},
  STALEUSDT:{stage:2,dir:'LONG',lastBarT:now-7*3600000}
 }}};
 for(const mode of ['on','off']){
  const selected=expandedWatchlist(state,sg,now,null,pool,48,false,{RADAR_EXPANDED_COVERAGE:mode},{majors:COVERAGE_MAJORS,movers:pool.slice(10,18)});
  assert.deepEqual(selected.slice(0,2),['ACTIVEUSDT','STAGEUSDT']);
  assert.ok(!selected.includes('STALEUSDT'));
  assert.equal(selected.length,48);
  if(mode==='on') assert.ok(COVERAGE_MAJORS.every(s=>selected.includes(s)));
 }
});
