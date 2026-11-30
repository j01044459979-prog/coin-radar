import test from 'node:test';
import assert from 'node:assert/strict';
import {H4} from '../opportunity/indicators.mjs';
import {swingSignals} from '../signal/swing.mjs';
import {simulateSwing,backtestSwing} from '../signal/swing-backtest.mjs';
const bars=Array.from({length:400},(_,i)=>({t:i*H4,o:100+i*.1,h:101+i*.1,l:99+i*.1,c:100.2+i*.1,q:1000}));
test('missing, stale or gapped BTC never emits a swing signal',()=>{
 const at=400*H4;
 for(const btc of [[],bars.slice(0,-1),bars.filter((x,i)=>i!==350)])assert.deepEqual(swingSignals({coin:bars,btc,at}),[]);
});
test('future candles do not influence signal results',()=>{
 const at=399*H4;assert.deepEqual(swingSignals({coin:bars,btc:bars,at}),swingSignals({coin:bars.slice(0,-1),btc:bars.slice(0,-1),at}));
});
test('next-open fill and conservative stop-first both directions',()=>{
 for(const dir of ['LONG','SHORT']){
 const s=dir==='LONG'?1:-1, b=[{t:0,o:100,h:101,l:99,c:100},{t:H4,o:100,h:110,l:90,c:100}];
 const sig={strategy:'EMA',dir,signalAt:H4,entry:100,stop:100-2*s,risk:2,maxEntry:100+.5*s};
 const t=simulateSwing(b,0,sig,.30,3*H4);assert.equal(t.reason,'stop');assert.ok(t.r< -1);
 b[1].o=100+s;assert.equal(simulateSwing(b,0,sig,.30,3*H4),null);
 }
});
test('six independent cohorts, three cost cases, never automatically promoted',()=>{
 const r=backtestSwing({coins:{},btc:[],start:0,end:86400000*200});
 assert.equal(Object.keys(r.results).length,18);assert.equal(r.livePromotion,false);
});
