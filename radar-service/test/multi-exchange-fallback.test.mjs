import test from 'node:test';
import assert from 'node:assert/strict';
import {FRAMES,identityRows,bitgetRows,gateRows,coverageRows,chooseSamples,normalizeFallbackCandles,coverageProbe} from '../multi-exchange-fallback.mjs';
const now=Date.UTC(2026,11,21,14,42);
const tick=(base,coinId,extra={})=>({base,target:'USDT',symbol:base+'USDT',coin_id:coinId,contract_type:'perpetual',expired_at:null,last_traded:now/1000,last:100,...extra});
const bt=(base,extra={})=>({symbol:base+'USDT',baseCoin:base,quoteCoin:'USDT',symbolType:'perpetual',symbolStatus:'normal',supportMarginCoins:['USDT'],offTime:'-1',...extra});
const btk=(base,extra={})=>({symbol:base+'USDT',lastPr:'100',quoteVolume:'2000000',ts:now,...extra});
const gt=(base,extra={})=>({name:base+'_USDT',type:'direct',in_delisting:false,status:'trading',quanto_multiplier:'0.01',...extra});
const gtk=base=>({contract:base+'_USDT',last:'100',volume_24h_quote:'2000000'});
const id=(venue,extras=[])=>({name:venue==='gate'?'Gate (Futures)':'Bitget Futures',tickers:[tick('BTC','bitcoin'),tick('ETH','ethereum'),...extras]});
test('only live USDT perpetual contracts with fresh official market data; Gate response time is explicitly not quote time',()=>{
 const b=bitgetRows([bt('BTC'),bt('ETH',{symbolStatus:'off'}),bt('Z',{symbolType:'delivery'}),bt('X')],[btk('BTC'),btk('ETH'),btk('Z'),btk('X',{ts:now-180001})],now);
 assert.deepEqual(b.map(x=>x.symbol),['BTCUSDT']);
 const g=gateRows([gt('BTC'),gt('Z',{in_delisting:true}),gt('X',{status:'prelaunch'})],[gtk('BTC'),gtk('Z'),gtk('X')],now);
 assert.deepEqual(g.map(x=>x.symbol),['BTCUSDT']);assert.equal(g[0].timestampSource,'response time only');
});
test('exact asset identity, expiry, ticker freshness, RWA and ambiguous contract rejection',()=>{
 const rows=identityRows('gate',id('gate',[tick('X','foo',{symbol:'X_USDT'}),tick('Y','bar',{rwa_id:'stock'}),tick('Z','a'),tick('Z','b'),tick('OLD','old',{last_traded:now/1000-3601})]),now);
 assert.deepEqual([...rows.keys()],['BTCUSDT','ETHUSDT','XUSDT']);
 assert.throws(()=>identityRows('bitget',id('gate'),now),/mismatch/);
 const bitget=identityRows('bitget',id('bitget',[tick('X','x',{symbol:'XUSDT_UMCBL'}),tick('Y','y',{symbol:'YUSDT_CMCBL'})]),now);
 assert.equal(bitget.get('XUSDT').coinId,'x');assert.equal(bitget.has('YUSDT'),false);
});
test('Binance whitelist and CoinGecko identity required, stale/deviating reference never price-matched',()=>{
 const refs=['BTC','ETH','X','Y','OLD'].map(base=>({symbol:base+'USDT',coinId:base,price:100,at:base==='OLD'?now-301000:now}));
 const markets=bitgetRows(['BTC','ETH','X','Y','OLD','UNLISTED'].map(x=>bt(x)),['BTC','ETH','X','Y','OLD','UNLISTED'].map(x=>btk(x,x==='Y'?{lastPr:'103'}:{})),now);
 const ids=new Map(markets.map(x=>[x.symbol,{coinId:x.symbol.replace('USDT',''),at:now,price:100}]));
 ids.get('ETHUSDT').coinId='different';
 const r=coverageRows(refs,markets,ids,new Set(['BTCUSDT']),now);
 assert.deepEqual(r.map(x=>x.symbol),['BTCUSDT','OLDUSDT','XUSDT','YUSDT']);
 assert.deepEqual(chooseSamples(r).map(x=>x.symbol),['BTCUSDT','XUSDT']);
});
function raw(venue,frame){
 const f=FRAMES[frame],end=Math.floor(now/f.ms)*f.ms;
 return Array.from({length:f.n+1},(_,i)=>{
  const t=end-(f.n-i)*f.ms;
  return venue==='bitget'?[t,100,102,99,101,5,500]:{t:t/1000,o:100,h:102,l:99,c:101,v:999999,sum:500};
 });
}
test('same-source 120/150/300 fully closed candles, quote turnover not contracts or base units, reject gaps and duplicates',()=>{
 for(const venue of ['bitget','gate'])for(const frame of Object.keys(FRAMES)){
  const f=FRAMES[frame],rows=raw(venue,frame);
  const r=normalizeFallbackCandles(venue,rows,frame,now);
  assert.equal(r.length,f.n);assert.equal(r.at(-1).t+f.ms,Math.floor(now/f.ms)*f.ms);assert.equal(r.at(-1).q,500);
  assert.throws(()=>normalizeFallbackCandles(venue,rows.slice(1),frame,now),/insufficient/);
  assert.throws(()=>normalizeFallbackCandles(venue,[...rows,rows[1]],frame,now),/duplicate/);
  const invalid=structuredClone(rows);if(venue==='bitget')invalid[0][6]=null;else invalid[0].sum=null;
  assert.throws(()=>normalizeFallbackCandles(venue,invalid,frame,now),/quote turnover/);
 }
});
test('blocked alternate market never reports false coverage; no order or Telegram request',async()=>{
 const calls=[];
 const r=await coverageProbe({fetcher:async url=>{calls.push(url);return {ok:false,status:403};},clock:()=>now,gapMs:0});
 assert.equal(r.additionalLiquidPriceMatched,null);assert.equal(r.binance.error,'HTTP 403');assert.equal(r.venues.gate.status,'unverified');assert.equal(r.venues.bitget.status,'unverified');
 assert.ok(calls.every(x=>/^https:\/\/(api\.coingecko\.com|www\.okx\.com|api\.bitget\.com|api\.gateio\.ws)\//.test(x)));
});
test('end-to-end mock: exact cross-venue overlap, missing symbol full frames and no double counting',async()=>{
 const bases=['BTC','ETH','EXTRA'],coins={BTC:'bitcoin',ETH:'ethereum',EXTRA:'extra'};
 const cg=(name)=>({name,tickers:bases.map(b=>tick(b,coins[b]))});
 const calls=[];
 const fetcher=async url=>{
  calls.push(url);
  let data;
  if(url.includes('coingecko.com')){
   data=cg(url.includes('binance_futures')?'Binance (Futures)':url.includes('bitget_futures')?'Bitget Futures':'Gate (Futures)');
  }else if(url.includes('okx.com')){
   // Explicit failure: coverage must not pretend that all alternate symbols are missing OKX.
   return {ok:false,status:503};
  }else if(url.includes('bitget.com')){
   data={code:'00000',data:url.includes('/contracts?')?bases.map(b=>bt(b)):url.includes('/tickers?')?bases.map(b=>btk(b)):raw('bitget',new URL(url).searchParams.get('granularity'))};
  }else if(url.includes('gateio.ws')){
   data=url.endsWith('/contracts')?bases.map(b=>gt(b)):url.endsWith('/tickers')?bases.map(b=>gtk(b)):raw('gate',{'15m':'15m','1h':'1H','4h':'4H'}[new URL(url).searchParams.get('interval')]);
  }else throw Error('unexpected URL');
  return {ok:true,json:async()=>data};
 };
 const r=await coverageProbe({fetcher,clock:()=>now,gapMs:0});
 assert.equal(r.binance.count,3);assert.equal(r.additionalLiquidPriceMatched,null);
 for(const v of Object.values(r.venues)){assert.equal(v.status,'shadow-candles-verified');assert.equal(v.completedSamples,3);assert.equal(v.identityMatched,3);assert.equal(v.missingOkx,null);}
 assert.equal(r.additionalFullFrameSample,0);
});
