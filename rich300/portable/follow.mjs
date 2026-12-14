// Portable read-only RICH300 follow engine: same pure rules as GAS, no secrets or store writes.
import {watchMarketUrls,watchParseSource,watchAssessMarket,WATCH_BAR_MS} from '../lib/watch.mjs';
import {followReport,followImageData,followAssess,FOLLOW_MAX_POSITIONS} from '../lib/follow.mjs';
const validSymbol=s=>typeof s==='string'&&/^[A-Z0-9]{2,20}USDT$/.test(s);
const pos=x=>typeof x==='number'||typeof x==='string'&&x.trim()!==''?Number.isFinite(Number(x))&&Number(x)>0:false;
export async function portableMarket(symbol,{fetcher=fetch,clock=Date.now}={}){
 if(!validSymbol(symbol))throw Error('invalid symbol');
 // Prefer OKX, never silently mix price and candles across exchanges.
 const failures=[];
 for(const source of ['OKX','Bybit']){
  const urls=watchMarketUrls(source,symbol);
  try{
   const entries=await Promise.all(Object.entries(urls).map(async ([k,url])=>{
    const r=await fetcher(url,{signal:AbortSignal.timeout(8000),headers:{accept:'application/json'}});
    if(!r.ok)throw Error('HTTP '+r.status);
    return [k,await r.json()];
   }));
   const now=clock(),p=watchParseSource(source,Object.fromEntries(entries),now),tk=p.ticker;
   if(!tk||tk.priceAt>now+60000)throw Error('invalid ticker time');
   const m={ok:true,source,...tk};
   for(const k of Object.keys(WATCH_BAR_MS)){
    const step=WATCH_BAR_MS[k],b=p.bars[k];
    if(!Array.isArray(b)||b.some(x=>x.t%step!==0||x.t+step>now||![x.o,x.h,x.l,x.c].every(pos)||x.h<Math.max(x.o,x.c,x.l)||x.l>Math.min(x.o,x.c)||!Number.isFinite(x.v)||x.v<0))throw Error('invalid '+k+' candles');
    if(b.some((x,i)=>i>0&&x.t-b[i-1].t!==step))throw Error('gapped '+k+' candles');
    m['bars'+k]=b;
   }
   const a=watchAssessMarket(m,now);
   if(!a.ok)throw Error(a.why);
   return m;
  }catch(e){failures.push({source,reason:String(e.message).slice(0,80)});}
 }
 return {ok:false,failures};
}
export function validateSnapshot(s,now){
 if(!s||s.version!==1||!Number.isSafeInteger(s.exportedAt)||s.exportedAt>now||now-s.exportedAt>15*60000||!Array.isArray(s.positions)||s.positions.length>FOLLOW_MAX_POSITIONS)throw Error('invalid or stale snapshot');
 const ids=new Set();
 for(const p of s.positions){
  const g=p?.signal;
  if(!g||typeof g.sid!=='string'||!/^[A-Za-z0-9_.-]{1,54}$/.test(g.sid)||ids.has(g.sid)||!validSymbol(g.symbolId)||!['LONG','SHORT'].includes(g.dir)||!pos(g.entry)||!pos(g.stop)||!pos(g.tp1)||!Number.isSafeInteger(p.enteredAt)||p.enteredAt> s.exportedAt||p.enteredAt<=0||p.status!=='open'||p.confirmed!==true)throw Error('invalid position');
  const sign=g.dir==='LONG'?1:-1;
  if((Number(g.entry)-Number(g.stop))*sign<=0||(Number(g.tp1)-Number(g.entry))*sign<=0||g.tp2!=null&&(!pos(g.tp2)||(Number(g.tp2)-Number(g.tp1))*sign<=0))throw Error('invalid levels');
  ids.add(g.sid);
 }
 return s.positions;
}
export async function previewSnapshot(snapshot,{market=portableMarket,clock=Date.now}={}){
 const positions=validateSnapshot(snapshot,clock()),cache=new Map(),out=[];
 const get=async symbol=>{if(!cache.has(symbol))cache.set(symbol,Promise.resolve().then(()=>market(symbol)).catch(()=>({ok:false})));return cache.get(symbol);};
 const btc=positions.length?await get('BTCUSDT'):null;
 for(const p of positions){
  const g=p.signal,m=await get(g.symbolId),now=clock();
  if(now-snapshot.exportedAt>15*60000||!m?.ok||!watchAssessMarket(m,now).ok){out.push({sid:g.sid,status:'unavailable'});continue;}
  const btcMarket=btc?.ok&&watchAssessMarket(btc,now).ok?btc:null;
  const a=followAssess({signal:g,market:m,now});
  out.push({sid:g.sid,status:'preview',urgent:a.urgent,report:followReport({signal:g,market:m,btcMarket,now,enteredAt:p.enteredAt}),image:followImageData({signal:g,market:m,btcMarket,now})});
 }
 return {mode:'preview-only',at:clock(),positions:out};
}
