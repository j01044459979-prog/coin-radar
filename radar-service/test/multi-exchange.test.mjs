import test from 'node:test';
import assert from 'node:assert/strict';
import {binanceRows,bybitRows,summarize,scanExchanges,collectVenue} from '../multi-exchange.mjs';
const now=1700000000000;
const bi=(symbol='BTCUSDT',extra={})=>({symbol,baseAsset:symbol.slice(0,-4),status:'TRADING',contractType:'PERPETUAL',quoteAsset:'USDT',marginAsset:'USDT',underlyingType:'COIN',...extra});
const bt=(symbol='BTCUSDT',extra={})=>({symbol,lastPrice:'100',quoteVolume:'3000000',priceChangePercent:'2',closeTime:now,...extra});
const yi=(symbol='BTCUSDT',extra={})=>({symbol,baseCoin:symbol.slice(0,-4),status:'Trading',contractType:'LinearPerpetual',quoteCoin:'USDT',settleCoin:'USDT',symbolType:'',...extra});
const yt=(symbol='BTCUSDT',extra={})=>({symbol,lastPrice:'101',turnover24h:'4000000',price24hPcnt:'.02',...extra});
test('Binance excludes stale, non-crypto and non-perpetual contracts; uses USDT turnover',()=>{
 const a=binanceRows({symbols:[bi(),bi('XUSDT',{underlyingType:'STOCK'}),bi('YUSDT',{contractType:'CURRENT_QUARTER'}),bi('ZUSDT')]},[bt(),bt('XUSDT'),bt('YUSDT'),bt('ZUSDT',{closeTime:now-180001})],now);
 assert.equal(a.length,1);assert.equal(a[0].turnover,3000000);assert.equal(a[0].change,2);
});
test('Bybit only supported USDT crypto classes; fractional change normalized',()=>{
 const a=bybitRows([yi(),yi('XUSDT',{symbolType:'stock'}),yi('YUSDT',{symbolType:undefined}),yi('ZUSDT',{symbolType:'innovation'})],[yt(),yt('XUSDT'),yt('YUSDT'),yt('ZUSDT')],now,now);
 assert.deepEqual(a.map(r=>r.symbol),['BTCUSDT','ZUSDT']);assert.equal(a[0].change,2);
});
test('symbol overlap counted once; venue outage not misrepresented as absence',()=>{
 const a=binanceRows({symbols:[bi(),bi('NEWUSDT')]},[bt(),bt('NEWUSDT')],now);
 const b=bybitRows([yi()],[yt()],now,now);
 const d=summarize({binance:{rows:a},bybit:{rows:b},okx:{error:'HTTP 429'}});
 assert.equal(d.uniqueSymbols,2);assert.equal(d.commonSymbols,1);assert.equal(d.withoutOkx,null);assert.deepEqual(d.outsideOkx,[]);
 const e=summarize({binance:{rows:a},bybit:{rows:b},okx:{rows:[{...a[0],venue:'okx'}]}});
 assert.equal(e.withoutOkx,1);assert.equal(e.outsideOkx[0].symbol,'NEWUSDT');
 assert.equal(e.top.find(x=>x.symbol==='BTCUSDT').maxTurnover,4000000);
});
test('Bybit pagination, URL cursor, and exchange error isolation',async()=>{
 let pages=0;
 const fetcher=async url=>{
  if(!url.includes('bybit.com'))return {ok:false,status:451};
  if(url.includes('/tickers?'))return {ok:true,json:async()=>({retCode:0,time:now,result:{list:[yt(),yt('NEWUSDT')]}})};
  pages++;if(pages===2)assert.match(url,/cursor=a%26b/);
  return {ok:true,json:async()=>({retCode:0,result:{list:[pages===1?yi():yi('NEWUSDT')],nextPageCursor:pages===1?'a&b':''}})};
 };
 const d=await scanExchanges(fetcher,()=>now);
 assert.equal(pages,2);assert.equal(d.counts.bybit,2);assert.equal(d.counts.binance,null);assert.equal(d.counts.okx,null);
});
test('incomplete pagination fails rather than reporting a partial universe',async()=>{
 const f=async url=>({ok:true,json:async()=>url.includes('/tickers?')?{retCode:0,time:now,result:{list:[yt()]}}:{retCode:0,result:{list:[yi()],nextPageCursor:'same'}}});
 await assert.rejects(collectVenue('bybit',f,()=>now),/repeated/);
});

test('single available venue cannot establish overlap or outside coverage',()=>{
 const rows=binanceRows({symbols:[bi()]},[bt()],now).map(r=>({...r,venue:'okx'}));
 const d=summarize({okx:{rows},binance:{error:'HTTP 451'},bybit:{error:'HTTP 403'}});
 assert.equal(d.complete,false);assert.equal(d.commonSymbols,null);assert.equal(d.withoutOkx,null);
});
