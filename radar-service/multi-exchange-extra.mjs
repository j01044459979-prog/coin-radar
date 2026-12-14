// Read-only OKX supplementary data. No entry rule, order or account access.
import {request} from './multi-exchange.mjs';
const n=x=>x===null||x===undefined||x===''?NaN:Number(x);
const fresh=(t,now)=>Number.isFinite(t)&&t<=now+60000&&now-t<=180000;
export function spotComparison(spot,swap,now){
 if(!spot||!swap||!fresh(n(spot.ts),now)||!fresh(swap.at,now)||Math.abs(n(spot.ts)-swap.at)>180000)return null;
 const volume=n(spot.volCcy24h),p=n(spot.last);
 if(!(volume>0&&p>0&&swap.turnover>0&&swap.price>0))return null;
 return {spotTurnoverUSDT:volume,swapTurnoverApproxUSDT:swap.turnover,spotToSwapTurnover:volume/swap.turnover,swapPremiumPct:(swap.price/p-1)*100};
}
export function recentTradeFlow(rows,instId,now){
 if(!Array.isArray(rows))return null;
 const seen=new Set(),trades=[];
 for(const r of rows){
  const t=n(r.ts),sz=n(r.sz);
  if(r.instId!==instId||typeof r.tradeId!=='string'||seen.has(r.tradeId)||!fresh(t,now)||!(sz>0)||!['buy','sell'].includes(r.side))continue;
  seen.add(r.tradeId);trades.push({t,sz,side:r.side});
 }
 if(!trades.length)return null;
 const buy=trades.filter(t=>t.side==='buy').reduce((s,t)=>s+t.sz,0),sell=trades.filter(t=>t.side==='sell').reduce((s,t)=>s+t.sz,0);
 return {trades:trades.length,from:Math.min(...trades.map(t=>t.t)),to:Math.max(...trades.map(t=>t.t)),buyContracts:buy,sellContracts:sell,netContracts:buy-sell,buyShare:buy/(buy+sell),scope:'recent sample only; not continuous CVD'};
}
export async function extraOkx(report,fetcher=fetch,clock=Date.now){
 const chosen=report.top.filter(x=>x.venues.includes('okx')).slice(0,8),out=[];
 if(!chosen.length)return out;
 let spot=new Map();
 try{const j=await request('okx','/market/tickers?instType=SPOT',fetcher);spot=new Map(j.data.map(x=>[x.instId,x]));}catch{}
 for(const x of chosen){
  const base=x.symbol.slice(0,-4)+'-USDT',inst=base+'-SWAP',swap=x.rows.find(r=>r.venue==='okx'),row={symbol:x.symbol,spot:spotComparison(spot.get(base),swap,clock()),flow:null};
  try{const j=await request('okx','/market/trades?instId='+inst+'&limit=100',fetcher);row.flow=recentTradeFlow(j.data,inst,clock());}catch{}
  out.push(row);
 }
 return out;
}
