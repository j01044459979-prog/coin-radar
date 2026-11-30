// Research only: no Telegram, orders, sizing or promotion. UTC confirmed 4H candles.
import { H4, ema, atr, aggregate, priorHigh, priorLow, avgQuote } from '../opportunity/indicators.mjs';
export const D=86400000, STRATEGIES=['EMA','DONCHIAN','SQUEEZE'], DIRECTIONS=['LONG','SHORT'];
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const good=x=>Number.isFinite(x)&&x>0;
function clean(b,at){
  if(!Array.isArray(b)||!Number.isFinite(at))return [];
  const a=b.filter(x=>x.t+H4<=at).slice(-600);
  if(a.length<360||at-a.at(-1).t-H4>=H4||a.some((x,i)=>!Number.isSafeInteger(x.t)||x.t%H4||![x.o,x.h,x.l,x.c].every(good)||x.h<Math.max(x.o,x.c)||x.l>Math.min(x.o,x.c)||x.l>x.h||(i&&x.t-a[i-1].t!==H4)))return [];
  return a;
}
function trends(b,dir){
  const s=dir==='LONG'?1:-1, days=aggregate(b,H4,D).filter(x=>x.t+ D<=b.at(-1).t+H4);
  if(days.length<50)return false;
  const p=days.map(x=>x.c), e20=ema(p,20).at(-1),e50=ema(p,50).at(-1);
  const h=b.map(x=>x.c),f=ema(h,20).at(-1),l=ema(h,50).at(-1);
  return (p.at(-1)-e20)*s>0&&(e20-e50)*s>0&&(f-l)*s>0;
}
const width=b=>{const p=b.map(x=>x.c),m=mean(p);return 4*Math.sqrt(mean(p.map(x=>(x-m)**2)))/m;};
export function swingSignals({coin,btc,at}){
  const b=clean(coin,at), market=clean(btc,at);
  if(!b.length||!market.length||b.at(-1).t!==market.at(-1).t)return [];
  const i=b.length-1,x=b[i],prev=b[i-1],a=atr(b),v=a[i],p=b.map(x=>x.c),e20=ema(p,20),e50=ema(p,50);
  const avg=avgQuote(b,i,20,20), vol=good(avg)&&good(x.q)?x.q/avg:0;
  if(!good(v)||!good(vol)||x.h-x.l>2*v)return [];
  const out=[];
  for(const dir of DIRECTIONS){
    const s=dir==='LONG'?1:-1,L=s===1;
    if(!trends(b,dir)||!trends(market,dir))continue;
    // Directional relative strength and shock veto (both sides).
    const rel=(x.c/b[i-6].c-1)-(market.at(-1).c/market.at(-7).c-1);
    const ma=atr(market).at(-1), mc=market.at(-1), mp=market.at(-2);
    if(rel*s<0||!good(ma)||Math.abs(mc.c-mp.c)>2.5*ma||(mc.c-mp.c)*s< -ma)continue;
    const extreme=(j,n)=>L?priorLow(b,j,n):priorHigh(b,j,n);
    const channel=(j,n)=>L?priorHigh(b,j,n):priorLow(b,j,n);
    const add=(strategy,stop,level,reason)=>{
      const risk=(x.c-stop)*s;
      if(!good(stop)||!good(risk)||risk<.5*v||risk>3.5*v||Math.abs(x.c-level)>v)return;
      const maxEntry=x.c+s*.25*risk;
      out.push({strategy,dir,signalAt:x.t+H4,entry:x.c,stop,risk,level,target:x.c+s*2.5*risk,maxEntry,vol,reason});
    };
    const touched=L?prev.l<=e20[i-1]&&prev.c>=e50[i-1]:prev.h>=e20[i-1]&&prev.c<=e50[i-1];
    if(touched&&(x.c-e20[i])*s>0&&(x.c-(L?prev.h:prev.l))*s>0&&vol>=1.1)
      add('EMA',extreme(i+1,6)-s*.25*v,e20[i],'EMA pullback confirmed');
    const level=channel(i,55);
    if((x.c-level)*s>0&&(prev.c-level)*s<=0&&vol>=1.2)
      add('DONCHIAN',x.c-s*2*v,level,'55-bar close breakout');
    // Locate an earlier compressed breakout, then require a distinct later retest.
    for(let j=i-1;j>=i-5;j--){
      const window=b.slice(j-20,j), hist=b.slice(j-80,j-20);
      const baseline=[];for(let k=20;k<=hist.length;k++)baseline.push(width(hist.slice(k-20,k)));
      const lev=channel(j,20),q=avgQuote(b,j,20,20),z=b[j];
      if(width(window)>mean(baseline)*.65||a[j-1]>mean(a.slice(j-21,j-1))*.85||!good(q)||!good(z.q)||z.q/q<1.5||(z.c-lev)*s<=0||(b[j-1].c-lev)*s>0)continue;
      const between=b.slice(j+1,i+1);
      if(between.some(k=>(k.c-lev)*s<0))continue;
      const touched=L?x.l<=lev+.35*v:x.h>=lev-.35*v;
      if(touched&&(x.c-lev)*s>0&&(x.c-x.o)*s>0){
        const low=L?Math.min(...between.map(k=>k.l)):Math.max(...between.map(k=>k.h));
        add('SQUEEZE',low-s*.25*v,lev,'compression breakout retest confirmed');break;
      }
    }
  }
  return out;
}
