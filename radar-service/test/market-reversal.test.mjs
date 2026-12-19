import test from 'node:test';
import assert from 'node:assert/strict';
import {reboundBreadth,btcEarly,reversalStep,runMarketReversal,evaluateCandidate,watchSvg} from '../signal/market-reversal.mjs';
const F=300000,Q=900000,H=3600000,T=Date.UTC(2026,11,19,2,30);
const syms=['BTCUSDT','ETHUSDT',...Array.from({length:58},(_,i)=>'X'+i+'USDT')], scope=new Set(syms);
const mk=(t,p)=>({at:t,marketAt:t,market:syms.map(s=>({instId:s.replace(/USDT$/,'-USDT-SWAP'),last:p})),charts:{BTCUSDT:{'5m':btcBars(t)}}});
function btcBars(t,up=true){
 const end=Math.floor(t/F)*F, b=Array.from({length:21},(_,i)=>({t:end-(21-i)*F,o:100,h:100.2,l:99.8,c:100,q:100}));
 if(up)Object.assign(b.at(-1),{c:100.6,h:100.7,q:200});return b;
}
function seed(){
 const a=reversalStep(null,mk(T-2*Q,100),T-2*Q,scope);
 return reversalStep(a.state,mk(T-Q,98),T-Q,scope).state;
}
test('only same verified cohort and both 15m windows qualify',()=>{
 const s=seed(),r=reversalStep(s,mk(T,99),T,scope);
 assert.equal(r.detected,true);assert.equal(r.summary.breadth.n,60);assert.equal(r.summary.breadth.priorDown,1);
 assert.equal(r.summary.breadth.up,1);
 assert.equal(reversalStep(s,mk(T,99),T,new Set(['BTCUSDT','ETHUSDT'])).detected,false);
 assert.equal(reversalStep(s,mk(T+5*F,99),T+5*F,scope).detected,false);
});
test('future, gapped, or incomplete BTC bars cannot trigger',()=>{
 const g=mk(T,99); g.charts.BTCUSDT['5m'].at(-1).t=T;
 assert.equal(btcEarly(g.charts.BTCUSDT,T),null);assert.equal(reversalStep(seed(),g,T,scope).detected,false);
 assert.equal(reversalStep(seed(),mk(T,99),T+11*60000,scope).summary.skipped,'stale-market');
});
test('breadth alone does not trigger without closed BTC breakout and volume',()=>{
 const s=mk(T,99);s.charts.BTCUSDT['5m']=btcBars(T,false);
 assert.equal(reversalStep(seed(),s,T,scope).detected,false);
});
test('observation photo reserved before sending; repeat and quiet cannot resend',async()=>{
 const state={marketReversal:seed(),signal:{untouched:true}}, sends=[],saved=[];
 const opts={state,snapshot:mk(T,99),scope,now:T,save:async s=>saved.push(structuredClone(s)),
   render:async svg=>{assert.match(svg,/NOT AN ENTRY/);return Buffer.from('test');},sendPhoto:async(p,c)=>{sends.push(c);}};
 await runMarketReversal(opts);
 assert.equal(saved[0].marketReversal.watch.delivery,'reserved');assert.equal(sends.length,1);assert.match(sends[0],/진입 추천 아님/);
 assert.equal(state.marketReversal.watch.delivery,'sent');assert.deepEqual(state.signal,{untouched:true});
 await runMarketReversal(opts);assert.equal(sends.length,1);
 const quiet={marketReversal:seed()};
 await runMarketReversal({...opts,state:quiet,muted:true});assert.equal(quiet.marketReversal.watch.delivery,'suppressed');assert.equal(sends.length,1);
});
test('save failure or ambiguous photo result never sends a duplicate',async()=>{
 let n=0; const opts={snapshot:mk(T,99),scope,now:T,render:async()=>Buffer.from('test'),sendPhoto:async()=>{n++;throw Error('timeout');}};
 await assert.rejects(runMarketReversal({...opts,state:{marketReversal:seed()},save:async()=>{throw Error('save');}}));assert.equal(n,0);
 const state={marketReversal:seed()}; await runMarketReversal({...opts,state,save:async()=>{}});
 assert.equal(state.marketReversal.watch.delivery,'unconfirmed');await runMarketReversal({...opts,state,save:async()=>{}});assert.equal(n,1);
});
function series(tf,end,n,o,h,l,c,q=100){
 const e=Math.floor(end/tf)*tf;
 return Array.from({length:n},(_,i)=>({t:e-(n-i)*tf,o,h,l,c,q}));
}
function setup(t){
 const five=series(F,t,63,100,100.5,99.5,100);Object.assign(five.at(-1),{c:101.5,h:101.6,q:700});
 const h=series(H,t,36,103,105,100,103);h[12].h=110;
 const f=series(4*H,t,36,103,110,100,103);
 return {'5m':five,'1H':h,'4H':f,'15m':series(Q,t,21,100,100.5,99.5,100)};
}
test('no pre-observation or chase candidates; real nearest structure is required',()=>{
 const t=T+Q,chart=setup(t),b={up:.8},watch={observedAt:T,expiresAt:T+3*Q};
 const ok=evaluateCandidate('ETHUSDT',chart,t,watch,b);
 assert.ok(ok.candidate,JSON.stringify(ok));
 assert.ok(ok.candidate.rr>=1.2);assert.ok(ok.candidate.start>t);assert.ok(ok.candidate.target>ok.candidate.entry);
 assert.equal(evaluateCandidate('ETHUSDT',chart,t,{...watch,observedAt:t},b).why,'not-after-watch');
 assert.equal(evaluateCandidate('ETHUSDT',chart,t,watch,{up:.3}).why,'breadth-faded');
 const chase=setup(t);Object.assign(chase['5m'].at(-1),{c:108,h:108.1});
 assert.equal(evaluateCandidate('ETHUSDT',chase,t,watch,b).why,'extended');
 const noHTF=setup(t);noHTF['4H']=[];
 assert.equal(evaluateCandidate('ETHUSDT',noHTF,t,watch,b).why,'structure-data');
});
test('paper candidates are isolated, fill only after future candle, same-bar stop first',()=>{
 const s=reversalStep(seed(),mk(T,99),T,scope).state;
 const t=T+Q, snap=mk(t,100);snap.charts.ETHUSDT=setup(t);
 const r=reversalStep(s,snap,t,scope);assert.equal(r.summary.candidates.length,1);
 const p=r.state.open[0]; assert.equal(p.filled,undefined);
 const next=p.start+Q,s2=mk(next,101);s2.charts.ETHUSDT={'15m':[{t:p.start,o:p.entry,h:p.target*1.01,l:p.stop*.99,c:p.entry,q:100}]};
 const r2=reversalStep(r.state,s2,next,scope);
 assert.equal(r2.state.closed.length,1); assert.equal(r2.state.closed[0].kind,'stop');assert.ok(r2.state.closed[0].net<0);
});
test('SVG is a watch card not a trading signal',()=>{
 const w=reversalStep(seed(),mk(T,99),T,scope).state.watch;
 assert.match(watchSvg(w),/EARLY WATCH/);assert.match(watchSvg(w),/60/);
});
