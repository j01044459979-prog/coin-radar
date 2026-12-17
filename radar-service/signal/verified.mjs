import {SPLAN,splanExec,splanStopExec,splanBuild,splanDecimals} from './scale.mjs';
import {referencePlan} from './price-chart.mjs';
import {discoverBinance} from '../binance-universe.mjs';
import {feedSid} from './feed.mjs';
import {verifiedPrice} from './rich300.mjs';

const minute=60000;
export function structureState(input,ms,at){
 const bars=input?.filter(b=>b.t+ms<=at).slice(-60);
 if(!bars || bars.length<55 || at-bars.at(-1).t>=2*ms ||
    bars.some((b,i)=>!(b.c>0 && Number.isFinite(b.c)) || (i && b.t-bars[i-1].t!==ms)))return null;
 const ema=(n,a=bars)=>a.reduce((v,b)=>v+(b.c-v)*2/(n+1),a[0].c);
 const slow=ema(50),prev=ema(50,bars.slice(0,-5)),last=bars.at(-1).c;
 return last>slow&&ema(20)>slow&&slow>prev?'상승':last<slow&&ema(20)<slow&&slow<prev?'하락':'중립';
}
export function verifyEntry(symbol,ev,extras,m15,h1,h4,quote,now){
 const {dir,entry:rawEntry,stop:rawStop,triggerCloseT:at}=ev,s=dir==='LONG'?1:dir==='SHORT'?-1:0;
 const atr=ev.riskAbs/ev.riskAtr;
 if(!s||!((rawEntry-rawStop)*s>0&&rawStop>0&&rawEntry>0&&at<=now&&now<ev.validUntil)||!Number.isFinite(ev.score)||!ev.stopReason)return null;
 const a=structureState(h1,60*minute,at),b=structureState(h4,240*minute,at);
 const bars=m15?.filter(x=>x.t+15*minute<=at).slice(-21).map(x=>({...x,v:x.q??x.v})),last=bars?.at(-1);
 if(!a||!b||bars?.length!==21||last.t+15*minute!==at||bars.some((x,i)=>!(x.h>=x.c&&x.c>=x.l&&x.l>0&&x.v>=0)||(i&&x.t-bars[i-1].t!==900000)))return null;
 const prior=bars.slice(0,-1),v=prior.reduce((sum,x)=>sum+x.v,0)/20;
 const breaks=s>0?last.c>Math.max(...prior.map(x=>x.h)):last.c<Math.min(...prior.map(x=>x.l));
 const opposed=[a,b].filter(x=>x===(s>0?'하락':'상승')).length;
 if(opposed===2&&!(breaks&&v>0&&last.v>=1.5*v))return null;
 if(!quote||quote.symbol!==symbol||quote.contractType!=='PERPETUAL')return null;
 const indirect=quote.source==='coingecko-binance-futures';
 if(!indirect&&quote.status!=='TRADING')return null;
 const {time,other,otherAt}=quote;
 const bid=indirect?quote.last:quote.bid,ask=indirect?quote.last:quote.ask,mid=(bid+ask)/2;
 // A last trade is a reference only. Round display prices to nine significant digits when no tick is published.
 const tick=indirect?10**(Math.floor(Math.log10(rawEntry))-8):quote.tick;
 const expiry=Math.min(time+(indirect?300000:30000),otherAt+30000);
 if(![bid,ask,time,other,otherAt,tick].every(x=>Number.isFinite(x)&&x>0)||bid>ask||
    now>=expiry||Math.max(time,otherAt)>now+5000||Math.abs(other/mid-1)>0.003||
    (s>0?bid<=rawStop:ask>=rawStop))return null;
 const round=p=>Number((Math.round(p/tick)*tick).toPrecision(12));
 const entry=round(rawEntry),stop=Number(((s>0?Math.ceil:Math.floor)(rawStop/tick-s*1e-8)*tick).toPrecision(12));
 const risk=(entry-stop)*s;
 if(!verifiedPrice(entry)||!verifiedPrice(stop))return null;
 if(!(risk>0&&stop>0&&entry>0)||(s>0?bid<=stop:ask>=stop))return null;
 const e=splanExec(dir,entry,SPLAN.entrySlipBps),x=splanStopExec(dir,stop,SPLAN.stopSlipBps),fee=SPLAN.feeBps/10000;
 // Intraday box breakout pilot: use the existing structure score's outer
 // 4x 1H ATR distance band as a conservative admissibility rule, not a price target.
 // No fabricated levels, no widened stop. Other strategies are unchanged.
 const box=ev.strategy==='ind-box';
 if(box&&(!(atr>0)||!Number.isFinite(ev.volRel)||ev.volRel<1))return null;
 const target=t=>{
  if(!t?.structure||!t.source?.trim()||!(t.price>0&&Number.isFinite(t.price)))return null;
  const price=Number(((s>0?Math.floor:Math.ceil)(t.price/tick+s*1e-8)*tick).toPrecision(12));
  if(!verifiedPrice(price)||(box&&(price-entry)*s>4*atr))return null;
   const net=((price-e)*s-fee*(price+e))/((e-x)*s+fee*(e+x));
  return net>=1.2?{...t,price,net,netPayoff:net,rr:(price-entry)*s/risk,pct:(price-entry)/entry*100}:null;
 };
 const t1=target(ev.t1),second=target(ev.t2);
 if(!t1||(t1.price-mid)*s<=0)return null;
 const t2=second&&(second.price-t1.price)*s>0?second:null;
 const dp=Math.max(2,splanDecimals(String(entry)),splanDecimals(String(stop))),adds=[];
 if(!opposed&&atr>0)for(const z of extras){
  const p=Number(round(z.price).toFixed(dp));
  if(z.basis?.trim()&&verifiedPrice(p)&&round(p)===p&&((adds.at(-1)?.price??entry)-p)*s>=.5*atr&&(p-stop)*s>=.8*atr)adds.push({...z,price:p});
  if(adds.length===2)break;
 }
 const addR=adds.map(z=>(entry-z.price)*s/risk);
 const plan=splanBuild({dir,symbol,entry,stop,equity:300,params:{riskPct:ev.score>=80 ? .015 : .01,addR,maxStages:1+adds.length,structureR:0.1}});
 const used=plan.status==='ok'?adds.slice(0,plan.stages.length-1):[];
 if(plan.status==='ok' && plan.stages.some((z,i)=>z.price!==(i?used[i-1].price:entry)))return null;
 const structure='15분 '+(breaks?(s>0?'상단 돌파':'하단 이탈'):last.c>prior.at(-1).c?'상승':'하락')+' · 1H '+a+' · 4H '+b;
 const crosses=s>0?entry>=ask:entry<=bid;
 const limit=indirect?'간접 최근가 '+Math.max(0,Math.ceil((now-time)/1000))+'초 전 · 호가 확인 필요':crosses?'호가상 즉시 체결 가능(미체결)':'대기 지정가';
 const targets=[t1,t2].filter(Boolean);
 const ref=referencePlan({dir,entry,stop,extras:used,targets:targets.map(t=>t.price)});
 Object.assign(ref,{score:ev.score,structure,limit,net:targets.map(t=>t.net)});
 const snapshot={venue:indirect?'CoinGecko Binance Futures':'Binance Futures',reference:mid,referenceAt:time,opposing4h:b===(s>0?'하락':'상승'),structure,limit,sources:targets.map(t=>t.source.slice(0,64)),adds:used.map(z=>({price:z.price,basis:z.basis.slice(0,64)})),rr:ref.net,stopReason:ev.stopReason,strategy:ev.strategy||'breakout'};
 return {quoteUntil:expiry,sid:feedSid(symbol,ev),ref,ev:{...ev,entry,stop,riskAbs:risk,t1,t2,snapshot},summary:[symbol+' '+dir+' · '+ev.score+'점',ref.rows.map((z,i)=>'E'+(i+1)+' '+z.price).join(' · ')+' · SL '+stop,targets.map((t,i)=>'TP'+(i+1)+' '+t.price+' ('+t.net.toFixed(2)+'R)').join(' · '),structure+' · '+limit,'KST '+new Date(ev.validUntil+9*3600000).toISOString().slice(11,16)+'까지 · 손절선 도달 시 무효 · 가상 추적'].join('\n')};
}

export async function executableQuote(symbol,fetcher,backup=()=>discoverBinance({fetcher})){
 const read=async url=>{
  const r=await fetcher(url,{signal:AbortSignal.timeout(4000),redirect:'error'});
  if(!r.ok)throw Error('quote unavailable');
  return r.json();
 };
 const root='https://fapi.binance.com/fapi/v1/';
 const id=symbol.slice(0,-4)+'-USDT-SWAP';
 const [direct,o]=await Promise.all([
  Promise.all([read(root+'exchangeInfo'),read(root+'ticker/bookTicker?symbol='+symbol)]).catch(()=>null),
  read('https://www.okx.com/api/v5/market/ticker?instId='+id)]);
 const other=o.data[0];
 if(other.instId!==id)return null;
 if(!direct){
  const market=await backup();
  const row=market.contracts?.find(r=>r.symbol===symbol);
  if(!row||market.source!=='coingecko-binance-futures'||!(row.volume>0))return null;
  return {symbol,source:market.source,contractType:'PERPETUAL',last:row.price,time:row.at,other:Number(other.last),otherAt:Number(other.ts)};
 }
 const [info,q]=direct,c=info.symbols.find(x=>x.symbol===symbol&&x.quoteAsset==='USDT');
 if(!c||q.symbol!==symbol)return null;
 return {symbol,status:c.status,contractType:c.contractType,tick:Number(c.filters.find(x=>x.filterType==='PRICE_FILTER').tickSize),
  bid:Number(q.bidPrice),ask:Number(q.askPrice),time:Number(q.time),other:Number(other.last),otherAt:Number(other.ts)};
}
