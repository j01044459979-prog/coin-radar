// Shadow candle comparison. Never feeds production signal routes.
import {request} from './multi-exchange.mjs';
const DAY=86400000,M15=900000;
const num=x=>x===null||x===undefined||x===''?NaN:Number(x);
const cfg={daily:{ms:DAY,count:365,binance:'1d',bybit:'D',okx:'1Dutc'},intraday:{ms:M15,count:120,binance:'15m',bybit:'15',okx:'15m'}};
export function normalizeCandles(venue,rows,frame,now){
 const c=cfg[frame],end=Math.floor(now/c.ms)*c.ms;
 if(!Array.isArray(rows))throw Error('invalid candles');
 const bars=rows.flatMap(r=>{
  if(!Array.isArray(r))return [];
  const [t,o,h,l,close,v]=r.slice(0,6).map(num),q=num(r[venue==='bybit'?6:7]);
  if(!Number.isSafeInteger(t)||t%c.ms!==0||t+c.ms>end||venue==='okx'&&r[8]!=='1'||![o,h,l,close].every(x=>Number.isFinite(x)&&x>0)||h<Math.max(o,close)||l>Math.min(o,close)||!Number.isFinite(q)||q<0)return [];
  return [{t,o,h,l,c:close,q,...(venue==='binance'&&Number.isFinite(num(r[10]))&&num(r[10])>=0&&num(r[10])<=q?{takerBuyQuote:num(r[10])}: {})}];
 }).sort((a,b)=>a.t-b.t);
 // Do not silently use stale or gapped candles; accept short listings only as partial history.
 if(!bars.length||bars.at(-1).t!==end-c.ms||bars.some((b,i)=>i>0&&b.t-bars[i-1].t!==c.ms))throw Error('stale or gapped candles');
 return bars.slice(-c.count);
}
export async function collectCandles(venue,symbol,frame,now,fetcher=fetch){
 if(!/^[A-Z0-9]+USDT$/.test(symbol)||!Object.hasOwn(cfg,frame))throw Error('invalid request');
 const c=cfg[frame],limit=venue==='okx'?Math.min(300,c.count+1):c.count+1;
 const path=venue==='okx'?'/market/candles?instId='+symbol.slice(0,-4)+'-USDT-SWAP&bar='+c.okx+'&limit='+limit:venue==='binance'?'/klines?symbol='+symbol+'&interval='+c.binance+'&limit='+limit:venue==='bybit'?'/kline?category=linear&symbol='+symbol+'&interval='+c.bybit+'&limit='+limit:null;
 if(!path)throw Error('unknown venue');
 const j=await request(venue,path,fetcher);
 let rows=venue==='okx'?j.data:venue==='bybit'?j.result?.list:j;
 if(venue==='okx'&&frame==='daily'){
  if(!Array.isArray(rows))throw Error('invalid candles');
  // Older pages use exclusive timestamp; retain unique rows and require continuity.
  const map=new Map(rows.map(r=>[Number(r[0]),r]));
  for(let page=0;page<3&&map.size<c.count+1&&map.size>0;page++){
   const oldest=Math.min(...map.keys());
   const next=await request('okx','/market/history-candles?instId='+symbol.slice(0,-4)+'-USDT-SWAP&bar=1Dutc&limit=100&after='+oldest,fetcher);
   if(!Array.isArray(next.data))throw Error('invalid history page');
   if(!next.data.length)break;
   let added=0;
   for(const r of next.data){const t=Number(r[0]);if(t<oldest&&!map.has(t)){map.set(t,r);added++;}}
   if(!added)throw Error('history pagination stalled');
  }
  rows=[...map.values()];
 }
 return normalizeCandles(venue,rows,frame,now);
}
export function candleFacts(bars,frame){
 const latest=bars.at(-1),n=bars.length,c=cfg[frame],window=bars.slice(-21,-1),mean=window.length===20?window.reduce((s,b)=>s+b.q,0)/20:null;
 const range=days=>{const a=bars.slice(-days);return a.length===days?{low:Math.min(...a.map(b=>b.l)),high:Math.max(...a.map(b=>b.h))}:null;};
 return {bars:n,requested:c.count,asOf:latest.t+c.ms,close:latest.c,changePct:n>1?(latest.c/bars.at(-2).c-1)*100:null,relativeTurnover:mean>0?latest.q/mean:null,
 ...(frame==='daily'?{range30:range(30),range90:range(90),range180:range(180),range365:range(365)}:{}),
 ...(Number.isFinite(latest.takerBuyQuote)&&latest.q>0?{takerBuyShare:latest.takerBuyQuote/latest.q}: {})};
}
export function sampleSymbols(report){
 // Broad market counts include all listings; bounded candle preview prioritizes liquid common and OKX-absent names.
 const common=report.top.filter(x=>x.venues.length>=2).slice(0,4);
 const extra=report.outsideOkx.slice(0,4);
 const selected=new Map([...common,...extra].map(x=>[x.symbol,x]));
 for(const x of report.top){if(selected.size>=8)break;if(!selected.has(x.symbol))selected.set(x.symbol,x);}
 return [...selected.values()];
}
export async function sampleCandles(report,now,fetcher=fetch){
 const picked=sampleSymbols(report),out=[];
 // One sequential worker per venue; cap 8 symbols and 16 requests per venue.
 await Promise.all(['okx','binance','bybit'].map(async venue=>{
  for(const x of picked.filter(x=>x.venues.includes(venue)))for(const frame of Object.keys(cfg)){
   try{const bars=await collectCandles(venue,x.symbol,frame,now,fetcher);out.push({venue,symbol:x.symbol,frame,facts:candleFacts(bars,frame),bars});}
   catch(e){out.push({venue,symbol:x.symbol,frame,error:String(e.message).slice(0,100)});}
  }
 }));
 return out.sort((a,b)=>(a.symbol+a.venue+a.frame).localeCompare(b.symbol+b.venue+b.frame));
}
