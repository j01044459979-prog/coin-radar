import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCandles,candleFacts,sampleSymbols,collectCandles} from '../multi-exchange-candles.mjs';
const M=900000,D=86400000,N=200*D;
test('confirmed candles normalized and current candle excluded on all three venues',()=>{
 for(const venue of ['okx','binance','bybit']){
  const row=t=>venue==='okx'?[t,'100','102','99','101','1','1','101','1']:venue==='bybit'?[t,'100','102','99','101','1','101']:[t,'100','102','99','101','1',t+M-1,'101',10,'0.5','55'];
  const b=normalizeCandles(venue,[row(N),row(N-M),row(N-2*M)],'intraday',N+1000);
  assert.equal(b.length,2);assert.equal(b[0].q,101);assert.equal(b[1].t,N-M);
  const f=candleFacts(b,'intraday');assert.equal(f.relativeTurnover,null);
  if(venue==='binance')assert.equal(f.takerBuyShare,55/101);
  else assert.equal(f.takerBuyShare,undefined);
  assert.throws(()=>normalizeCandles(venue,[row(N-M),row(N-3*M)],'intraday',N),/gapped/);
 }
});
test('daily ranges require full coverage, never fabricate 180 days',()=>{
 const bars=Array.from({length:90},(_,i)=>({t:N-(90-i)*D,o:100,h:101+i,l:90,c:100,q:100}));
 const f=candleFacts(bars,'daily');
 assert.deepEqual(f.range90,{low:90,high:190});assert.equal(f.range180,null);assert.equal(f.range365,null);
 assert.equal(f.relativeTurnover,1);
});
test('sample picks bounded liquid shared and extra symbols separately',()=>{
 const common=Array.from({length:20},(_,i)=>({symbol:'C'+i+'USDT',venues:['okx','binance']}));
 const extra=Array.from({length:20},(_,i)=>({symbol:'X'+i+'USDT',venues:['bybit']}));
 assert.equal(sampleSymbols({top:common,outsideOkx:extra}).length,8);
});
test('venue routes use UTC daily bars, public GET only',async()=>{
 const f=async url=>{
  if(url.includes('/history-candles'))return {ok:true,json:async()=>({code:'0',data:[]})};
  assert.match(url,/bar=1Dutc&limit=300/);
  return {ok:true,json:async()=>({code:'0',data:[[N-D,'100','102','99','101','1','1','101','1']]})};
 };
 assert.equal((await collectCandles('okx','BTCUSDT','daily',N,f)).length,1);
});

test('single exchange outage fallback samples liquid available names',()=>{
 const top=Array.from({length:10},(_,i)=>({symbol:'X'+i+'USDT',venues:['okx']}));
 assert.equal(sampleSymbols({top,outsideOkx:[]}).length,8);
});

test('365-day OKX history requests older pages and checks full continuous coverage',async()=>{
 const end=400*D;let calls=0;
 const row=t=>[t,'100','102','99','101','1','1','101','1'];
 const f=async url=>{calls++;const after=url.includes('after=')?Number(url.split('after=')[1]):end;const n=url.includes('history-candles')?100:300;return {ok:true,json:async()=>({code:'0',data:Array.from({length:n},(_,i)=>row(after-(i+1)*D))})};};
 const b=await collectCandles('okx','BTCUSDT','daily',end,f);assert.equal(calls,2);assert.equal(b.length,365);assert.equal(b[0].t,end-365*D);assert.deepEqual(candleFacts(b,'daily').range365,{low:99,high:102});
});
