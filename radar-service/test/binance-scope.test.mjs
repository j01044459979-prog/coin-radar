import test from 'node:test';
import assert from 'node:assert/strict';
import {readScope,refreshScope,restrictMarket,trackedSymbols,scopeAllows} from '../binance-scope.mjs';
import {signalStep} from '../signal/step.mjs';
import {NOW,mkA,mk15,sender,store,collectors,oppState} from './signal-fixture.mjs';
const rows=(at)=>['BTCUSDT','ETHUSDT','SOLUSDT'].map(symbol=>({symbol,at}));
test('scope validates age and baseline, never falls back to unrestricted scan',async()=>{
 let now=NOW,calls=0;const state={};
 const discover=async()=>{calls++;return calls===1?{source:'coingecko',contracts:rows(now)}:{source:null};};
 const opts={clock:()=>now,discover,log:()=>{}};
 assert.equal((await refreshScope(state,opts)).size,3);
 now+=5*60000;assert.equal((await refreshScope(state,opts)).size,3);assert.equal(calls,1);
 now+=11*60000;assert.equal((await refreshScope(state,opts)).size,3);assert.equal(calls,2);
 now+=15*60000;assert.equal((await refreshScope(state,opts)).size,0);
 assert.equal(scopeAllows(new Set(),'BTCUSDT'),false);
 assert.equal(readScope({v:1,at:now,rows:[{symbol:'BTCUSDT',at:now}]},now).size,0);
});
test('new market list filters unsupported contracts, existing signal tracking stays separate',()=>{
 const m={eligible:[{instId:'BTC-USDT-SWAP'},{instId:'ABC-USDT-SWAP'}],reasons:new Map()};
 const filtered=restrictMarket(m,new Set(['BTCUSDT']));
 assert.deepEqual(filtered.eligible,[m.eligible[0]]);assert.equal(m.eligible.length,2);assert.ok(filtered.reasons.has('ABC-USDT-SWAP'));
 assert.deepEqual([...trackedSymbols({coins:{ABCUSDT:{status:'active'},SOLUSDT:{status:'closed'}}},{open:[{symbol:'ETHUSDT'}]})],['ABCUSDT','ETHUSDT']);
});
test('signal pipeline does not fetch or emit new candidate when no futures eligibility',async()=>{
 const st={...oppState()},sd=sender(),sv=store();let reads=0;
 const r=await signalStep({now:NOW,state:st,env:{RADAR_SIGNAL:'on'},getScope:async()=>new Set(),send:sd.send,save:sv.save,analyze:()=>mkA(),...collectors({c15:mk15()}),collectHour:async()=>{reads++;throw Error('should not collect');}});
 assert.equal(r.skipped,'no-watchlist');assert.equal(reads,0);assert.equal(sd.sent.length,0);
});
