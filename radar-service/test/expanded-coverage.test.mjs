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

test('80-target expansion only with fresh market and sufficient time; 48 rollback',async()=>{
 const {detailCoverage,EXTENDED_SIGNAL_LIMIT}=await import('../signal/step.mjs');
 const market={symbols:['BTCUSDT']};
 assert.equal(detailCoverage(env,market,90000,40000),EXTENDED_SIGNAL_LIMIT);
 assert.equal(detailCoverage({...env,RADAR_SIGNAL_DETAIL_LIMIT:'48'},market,90000,40000),48);
 assert.equal(detailCoverage({...env,RADAR_SIGNAL_DETAIL_LIMIT:'500'},market,90000,40000),80);
 assert.equal(detailCoverage(env,market,74000,40000),48);
 assert.equal(detailCoverage(env,market,90000,29000),32);
 assert.equal(detailCoverage(env,null,90000,40000),32);
 assert.equal(detailCoverage({},market,90000,40000),32);
 const pool=[...COVERAGE_MAJORS,...Array.from({length:200},(_,i)=>'Q'+i+'USDT')];
 const sg={coins:{ACTIVEUSDT:{status:'active'}},breadth:{last:{}}}, seen=new Set();
 for(let i=0;i<6;i++){
  const at=now+i*900000, selected=expandedWatchlist({},sg,at,null,pool,80,false,env,{majors:COVERAGE_MAJORS,movers:pool.slice(10,18)});
  assert.equal(selected.length,80); assert.equal(selected[0],'ACTIVEUSDT');
  assert.ok(COVERAGE_MAJORS.every(s=>selected.includes(s)));
  for(const s of selected){seen.add(s);sg.breadth.last[s]=at;}
 }
 assert.ok(pool.every(s=>seen.has(s)));
});

test('signal step requests 80 hourly symbols without forcing 15m on unqualified rows, and stops after a rate limit',async()=>{
 const {signalStep}=await import('../signal/step.mjs');
 const {NOW,mkA,oppState,sender,store}=await import('./signal-fixture.mjs');
 const pool=[...COVERAGE_MAJORS,...Array.from({length:100},(_,i)=>'Q'+i+'USDT')];
 const makeArgs=()=>({state:{...oppState(['ETHUSDT']),lastSuccess:NOW},now:NOW,env:{...env,RADAR_SIGNAL:'on'},send:sender().send,save:store().save,
  marketScan:async()=>({symbols:pool,majors:COVERAGE_MAJORS,movers:[],eligible:pool.length,calls:2}),clock:()=>0,deadline:90000,budgetMs:40000,renderChart:null});
 const hour=({ids,concurrency,gapMs})=>{
  assert.equal(ids.length,80);assert.equal(concurrency,3);assert.equal(gapMs,160);
  return {coins:Object.fromEntries(ids.map(id=>[id,{symbol:id.replace('-USDT-SWAP','USDT'),status:'fresh',c1h:[],c4h:[]}])),calls:160,btc4h:null};
 };
 const first=await signalStep({...makeArgs(),collectHour:async options=>hour(options),analyze:()=>mkA({stage:1}),collectM15:async()=>{throw Error('unqualified 15m request');}});
 assert.equal(first.watching,80);assert.equal(first.analyzed,80);assert.equal(first.candidates,0);assert.equal(first.candleConcurrency,3);
 const secondArgs=makeArgs();
 const second=await signalStep({...secondArgs,collectHour:async options=>({...hour(options),stopped:{status:429,retryAfter:600}}),analyze:()=>mkA({stage:2}),collectM15:async()=>{throw Error('15m request after restriction');}});
 assert.equal(second.pending,80);assert.equal(second.candidates,0);assert.ok(secondArgs.state.signal.retryAt>=NOW+600000);
 assert.equal(Object.keys(secondArgs.state.signal.breadth.last).length,0);
});
