// Read-only coverage probe: Binance-eligible crypto USDT perpetuals only.
// Does not read/write live radar state, send Telegram, or place orders.
import {discoverBinance} from './binance-universe.mjs';
import {collectVenue} from './multi-exchange.mjs';
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export const FRAMES=Object.freeze({'15m':{ms:900000,n:120,bitget:'15m',gate:'15m'},'1H':{ms:3600000,n:150,bitget:'1H',gate:'1h'},'4H':{ms:14400000,n:300,bitget:'4H',gate:'4h'}});
const configs={bitget:{gecko:'bitget_futures',name:'Bitget Futures'},gate:{gecko:'gate_futures',name:'Gate (Futures)'}};
const numeric=x=>x==null||x===''?NaN:Number(x);
const pos=x=>Number.isFinite(x)&&x>0;
const sym=x=>typeof x==='string'&&/^[A-Z0-9]{1,30}USDT$/.test(x);
const fresh=(t,at,age)=>Number.isFinite(t)&&t<=at+60000&&at-t<=age;
const list=x=>{if(!Array.isArray(x))throw Error('invalid list');return x;};
const failure=e=>String(e?.message??e).slice(0,100);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function read(url,fetcher){
 const r=await fetcher(url,{signal:AbortSignal.timeout(8000),redirect:'error'});
 if(!r.ok)throw Error('HTTP '+r.status);
 return await r.json();
}
// CoinGecko symbol formatting is vendor-specific; require exact base AND quote,
// actual perpetual expiry/type, crypto coin ID, recent tick, and unambiguous ID.
export function identityRows(venue,doc,now){
 const cfg=configs[venue];
 if(!cfg||doc?.name!==cfg.name)throw Error('identity venue mismatch');
 const out=new Map(),ambiguous=new Set();
 for(const x of list(doc.tickers)){
  const t=numeric(x.last_traded)*1000,z=typeof x.base==='string'?x.base+'USDT':'';
  // Bitget's documented legacy USDT-Futures symbol suffix is _UMCBL;
  // do NOT accept the COIN-M/USDC/spot variants.
  const formats=venue==='bitget'?[z,x.base+'_USDT',z+'_UMCBL']:[z,x.base+'_USDT'];
  if(!sym(z)||x.target!=='USDT'||!formats.includes(x.symbol)||x.contract_type!=='perpetual'||
    x.expired_at!==null||typeof x.coin_id!=='string'||!x.coin_id||x.rwa_id!=null||!fresh(t,now,3600000)||!pos(numeric(x.last)))continue;
  if(out.has(z)&&out.get(z).coinId!==x.coin_id)ambiguous.add(z);
  out.set(z,{symbol:z,coinId:x.coin_id,at:t,price:numeric(x.last)});
 }
 for(const z of ambiguous)out.delete(z);
 if(out.get('BTCUSDT')?.coinId!=='bitcoin'||out.get('ETHUSDT')?.coinId!=='ethereum'){
  const diag=doc.tickers.filter(x=>['BTC','ETH'].includes(x.base)&&x.target==='USDT').slice(0,2)
   .map(x=>[x.base,x.symbol,x.contract_type,x.expired_at,x.coin_id,fresh(numeric(x.last_traded)*1000,now,3600000),x.rwa_id!=null]);
  throw Error('identity baseline missing '+JSON.stringify(diag));
 }
 return out;
}
async function geckoIdentity(venue,fetcher,clock){
 const doc=await read('https://api.coingecko.com/api/v3/derivatives/exchanges/'+configs[venue].gecko+'?include_tickers=unexpired',fetcher);
 return identityRows(venue,doc,clock());
}
export function bitgetRows(contracts,tickers,now){
 const t=new Map(list(tickers).map(x=>[x.symbol,x]));
 return list(contracts).flatMap(x=>{
  if(!sym(x.symbol)||x.symbol!==x.baseCoin+'USDT'||x.quoteCoin!=='USDT'||x.symbolType!=='perpetual'||
   x.symbolStatus!=='normal'||!x.supportMarginCoins?.includes('USDT')||String(x.offTime)!=='-1')return [];
  const k=t.get(x.symbol),price=numeric(k?.lastPr),turnover=numeric(k?.quoteVolume),at=numeric(k?.ts);
  return pos(price)&&pos(turnover)&&fresh(at,now,180000)?[{symbol:x.symbol,price,turnover,at,timestampSource:'exchange ticker'}]:[];
 });
}
export function gateRows(contracts,tickers,now){
 const t=new Map(list(tickers).map(x=>[x.contract,x]));
 return list(contracts).flatMap(x=>{
  if(typeof x.name!=='string'||! /^[A-Z0-9]{1,30}_USDT$/.test(x.name)||x.type!=='direct'||x.in_delisting!==false||
    x.status!=='trading'||!pos(numeric(x.quanto_multiplier)))return [];
  const k=t.get(x.name),price=numeric(k?.last),turnover=numeric(k?.volume_24h_quote);
  // Gate ticker list has no per-ticker time; response receipt is NOT a quote timestamp.
  return pos(price)&&pos(turnover)?[{symbol:x.name.replace('_',''),price,turnover,at:now,timestampSource:'response time only'}]:[];
 });
}
async function marketRows(venue,fetcher,clock){
 if(venue==='bitget'){
  const base='https://api.bitget.com/api/v2/mix/market/',query='?productType=USDT-FUTURES';
  const [c,t]=await Promise.all([read(base+'contracts'+query,fetcher),read(base+'tickers'+query,fetcher)]);
  if(c.code!=='00000'||t.code!=='00000')throw Error('Bitget API error');
  return bitgetRows(c.data,t.data,clock());
 }
 if(venue!=='gate')throw Error('invalid venue');
 const base='https://api.gateio.ws/api/v4/futures/usdt/';
 const [c,t]=await Promise.all([read(base+'contracts',fetcher),read(base+'tickers',fetcher)]);
 return gateRows(c,t,clock());
}
// No row from a different exchange may be used to fill a gap. Quote turnover is
// Bitget [6] or Gate sum (not base volume/contract count). Ignore unfinished bars.
export function normalizeFallbackCandles(venue,raw,frame,asOf){
 const f=FRAMES[frame];if(!f||!configs[venue]||!Number.isFinite(asOf))throw Error('invalid frame');
 const end=Math.floor(asOf/f.ms)*f.ms;
 const parsed=list(raw).map(r=>venue==='bitget'?
   {t:numeric(r?.[0]),o:numeric(r?.[1]),h:numeric(r?.[2]),l:numeric(r?.[3]),c:numeric(r?.[4]),q:numeric(r?.[6])}:
   {t:numeric(r?.t)*1000,o:numeric(r?.o),h:numeric(r?.h),l:numeric(r?.l),c:numeric(r?.c),q:numeric(r?.sum)});
 const relevant=parsed.filter(x=>x.t>=end-f.n*f.ms&&x.t<end);
 if(relevant.some(x=>!Number.isSafeInteger(x.t)||x.t%f.ms!==0||![x.o,x.h,x.l,x.c].every(pos)||x.h<Math.max(x.o,x.c,x.l)||x.l>Math.min(x.o,x.c)||!Number.isFinite(x.q)||x.q<0))throw Error('invalid OHLC/quote turnover');
 const b=relevant.sort((a,b)=>a.t-b.t);
 if(b.length!==f.n||b.some((x,i)=>x.t!==end-(f.n-i)*f.ms))throw Error('insufficient, stale, duplicate or gapped candles');
 if(!b.some(x=>x.q>0))throw Error('zero quote turnover');
 return b;
}
export async function fallbackCandles(venue,symbol,frame,asOf,fetcher=fetch){
 if(!sym(symbol)||!FRAMES[frame]||!configs[venue])throw Error('invalid request');
 const f=FRAMES[frame];
 if(venue==='bitget'){
  const j=await read('https://api.bitget.com/api/v2/mix/market/candles?symbol='+symbol+'&productType=USDT-FUTURES&granularity='+f.bitget+'&limit='+(f.n+2),fetcher);
  if(j.code!=='00000')throw Error('Bitget candle API error');
  return normalizeFallbackCandles(venue,j.data,frame,asOf);
 }
 const j=await read('https://api.gateio.ws/api/v4/futures/usdt/candlesticks?contract='+symbol.slice(0,-4)+'_USDT&interval='+f.gate+'&limit='+(f.n+2),fetcher);
 return normalizeFallbackCandles(venue,j,frame,asOf);
}
export function coverageRows(binance,official,identity,okx,now){
 const b=new Map(binance.map(x=>[x.symbol,x]));
 const result=[];
 for(const x of official){
  const ref=b.get(x.symbol),id=identity.get(x.symbol);
  if(!ref||!id||ref.coinId!==id.coinId||!pos(ref.price)||!pos(x.price)||!pos(id.price))continue;
  const gap=100*Math.abs(x.price/ref.price-1);
  const localGap=100*Math.abs(x.price/id.price-1);
  const priceMatch=fresh(ref.at,now,300000)&&fresh(id.at,now,300000)&&gap<=0.5&&localGap<=0.5;
  result.push({...x,coinId:id.coinId,binanceReferenceAt:ref.at,gapPct:gap,localGapPct:localGap,
    identityMatch:true,priceMatch,liquid:x.turnover>=1000000,missingOkx:okx? !okx.has(x.symbol):null});
 }
 return result.sort((a,b)=>b.turnover-a.turnover||a.symbol.localeCompare(b.symbol));
}
export function chooseSamples(rows,limit=6){
 const eligible=rows.filter(x=>x.liquid&&x.priceMatch);
 const missing=eligible.filter(x=>x.missingOkx===true);
 const base=eligible.find(x=>x.symbol==='BTCUSDT');
 const all=[...(base?[base]:[]),...missing,...eligible];
 return [...new Map(all.map(x=>[x.symbol,x])).values()].slice(0,limit);
}
export async function coverageProbe({fetcher=fetch,clock=Date.now,gapMs=300,maxSamples=6}={}){
 const report={startedAt:clock(),mode:'shadow-only; no entry alerts or live state',binance:null,okx:null,venues:{}};
 const [b,ok]=await Promise.all([discoverBinance({fetcher,clock}),collectVenue('okx',fetcher,clock).then(rows=>({rows}),e=>({error:failure(e)}))]);
 const binance=b.source?b.contracts:null,okx=ok.rows?new Set(ok.rows.map(x=>x.symbol)):null;
 report.binance=binance?{count:binance.length,source:b.source}:{error:b.error??'unavailable'};
 report.okx=okx?{freshContracts:okx.size,binanceOverlap:binance?binance.filter(x=>okx.has(x.symbol)).length:null}:{error:ok.error};
 // Sequential identity calls reduce pressure on the same CoinGecko endpoint.
 for(const venue of Object.keys(configs)){
  const v=report.venues[venue]={status:'unverified',samples:[]};
  try{
   const official=await marketRows(venue,fetcher,clock);
   v.marketContracts=official.length;
   if(!official.some(x=>x.symbol==='BTCUSDT')||!official.some(x=>x.symbol==='ETHUSDT'))throw Error('market baseline missing');
   v.marketReachable=true;
   let rows=[];
   try{
    const id=await geckoIdentity(venue,fetcher,clock);
    v.identityCount=id.size;
    if(!binance)throw Error('Binance identity unavailable');
    rows=coverageRows(binance,official,id,okx,clock());
   v.identityMatched=rows.length;
   v.identityMatchedLiquid=rows.filter(x=>x.liquid).length;
   v.priceMatched=rows.filter(x=>x.priceMatch).length;
   v.missingOkx=okx?rows.filter(x=>x.missingOkx).length:null;
   v.missingOkxLiquid=okx?rows.filter(x=>x.missingOkx&&x.liquid).length:null;
   v.missingOkxPriceMatched=okx?rows.filter(x=>x.missingOkx&&x.liquid&&x.priceMatch).length:null;
   v.status='shadow-market-verified';
    v.missingSymbols=rows.filter(x=>x.missingOkx&&x.liquid&&x.priceMatch).map(x=>x.symbol);
    v.identityMissingSymbols=rows.filter(x=>x.missingOkx&&x.liquid).map(x=>x.symbol);
   }catch(e){v.identityError=String(e?.message??e).slice(0,350);v.status='shadow-market-reachable-identity-unverified';}
   // Verify even when CoinGecko is rate limited. Direct BTC/ETH samples in this
   // branch test connectivity only, not verified Binance coverage.
   const chosen=chooseSamples(rows,maxSamples);
   if(!chosen.length)chosen.push(...official.filter(x=>['BTCUSDT','ETHUSDT'].includes(x.symbol)).slice(0,maxSamples));
   const asOf=clock();
   for(const x of chosen){
    const result={symbol:x.symbol,missingOkx:x.missingOkx??null,identityMatch:x.identityMatch===true,priceMatch:x.priceMatch===true,gapPct:x.gapPct??null,timestampSource:x.timestampSource,frames:{}};
    for(const tf of Object.keys(FRAMES)){
     try{
      const bars=await fallbackCandles(venue,x.symbol,tf,asOf,fetcher);
      result.frames[tf]={bars:bars.length,closeAt:bars.at(-1).t+FRAMES[tf].ms,last:bars.at(-1).c,quoteTurnover:bars.at(-1).q};
     }catch(e){result.frames[tf]={error:failure(e)};}
     if(gapMs)await pause(gapMs);
    }
    result.allFrames=Object.values(result.frames).every(x=>x.bars);
    v.samples.push(result);
   }
   v.completedSamples=v.samples.filter(x=>x.allFrames).length;
   v.completedMissingOkx=v.samples.filter(x=>x.allFrames&&x.missingOkx===true).length;
   if(v.completedSamples>0)v.status=v.samples.some(x=>x.allFrames&&x.identityMatch&&x.priceMatch)?'shadow-candles-verified':'shadow-direct-candles-only';
  }catch(e){v.error=failure(e);}
 }
 const extra=new Set(Object.values(report.venues).flatMap(x=>x.missingSymbols??[]));
 const known=Object.values(report.venues).some(x=>Array.isArray(x.missingSymbols));
 report.additionalLiquidPriceMatched=okx&&known?extra.size:null;
 report.additionalLiquidIdentityMatched=okx&&known?new Set(Object.values(report.venues).flatMap(x=>x.identityMissingSymbols??[])).size:null;
 report.additionalFullFrameSample=new Set(Object.values(report.venues).flatMap(x=>x.samples.filter(s=>s.allFrames&&s.missingOkx===true).map(s=>s.symbol))).size;
 report.finishedAt=clock();
 return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const r=await coverageProbe();
 await writeFile(process.argv[2]||'multi-exchange-fallback.json',JSON.stringify(r,null,2));
 console.log('FALLBACK-COVERAGE '+JSON.stringify(r));
}
