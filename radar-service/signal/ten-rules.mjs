// Independent adaptations of public indicator rules. See TEN-STUDY.md.
import {ema,rma,atr,H4} from '../opportunity/indicators.mjs';
export const names=['Supertrend','Chandelier','Hull','Ichimoku','MACD','Keltner','RSI','Bollinger','Stochastic','WaveTrend'];
export const warm=96;
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const high=b=>Math.max(...b.map(x=>x.h)),low=b=>Math.min(...b.map(x=>x.l));
const mid=b=>(high(b)+low(b))/2;
const cross=(a,b)=>a<=0&&b>0?1:a>=0&&b<0?-1:0;
const wma=(a,n)=>a.length<n?NaN:a.slice(-n).reduce((s,v,i)=>s+v*(i+1),0)*2/(n*(n+1));
const smooth=(a,n)=>{
  const i=a.findIndex(Number.isFinite);
  return i<0?a:[...Array(i).fill(NaN),...ema(a.slice(i),n)];
};
export const valid=x=>Number.isSafeInteger(x.t)&&x.t%H4===0&&[x.o,x.c,x.h,x.l].every(v=>v>0&&Number.isFinite(v))
  &&x.h>=Math.max(x.o,x.c)&&x.l<=Math.min(x.o,x.c);
export function confirmed(raw,now){
  const end=Math.floor(now/H4)*H4;
  const b=(raw??[]).filter(x=>x.t<end).slice(-warm);
  return b.length===warm&&b.every((x,i)=>valid(x)&&x.t===end-(warm-i)*H4)?b:[];
}
function trail(b,chandelier){
  const n=chandelier?22:10,v=atr(b,n);
  let upper,lower,side=0,flip=0;
  for(let i=n-1;i<b.length;i++){
    const x=b[i],prior=b[i-1].c,center=(x.h+x.l)/2;
    const cs=chandelier?b.slice(i+1-n,i+1).map(z=>z.c):[];
    const u=(chandelier?Math.min(...cs):center)+3*v[i];
    const l=(chandelier?Math.max(...cs):center)-3*v[i];
    const nextU=upper===undefined||prior>upper?u:Math.min(u,upper);
    const nextL=lower===undefined||prior<lower?l:Math.max(l,lower);
    const old=side;
    if(chandelier)side=x.c>upper?1:x.c<lower?-1:side||1;
    else side=side===1?(x.c<nextL?-1:1):(x.c>nextU?1:-1);
    flip=old&&old!==side?side:0;
    upper=nextU;lower=nextL;
  }
  return flip;
}
export function rules(raw,now){
  const b=confirmed(raw,now);
  if(!b.length)return null;
  const c=b.map(x=>x.c),n=c.length,i=n-1,j=i-1;
  const out=Object.fromEntries(names.map(k=>[k,0]));
  out.Supertrend=trail(b,false);
  out.Chandelier=trail(b,true);
  const diff=c.map((_,k)=>2*wma(c.slice(0,k+1),27)-wma(c.slice(0,k+1),55));
  const hull=k=>wma(diff.slice(0,k+1),7);
  out.Hull=cross(hull(j)-hull(j-2),hull(i)-hull(i-2));
  // Visible cloud was calculated 26 completed bars earlier.
  const line=(k,l)=>mid(b.slice(k-l+1,k+1));
  const cloud=k=>[(line(k-26,9)+line(k-26,26))/2,line(k-26,52)];
  if(c[j]<=Math.max(...cloud(j))&&c[i]>Math.max(...cloud(i))&&line(i,9)>line(i,26))out.Ichimoku=1;
  if(c[j]>=Math.min(...cloud(j))&&c[i]<Math.min(...cloud(i))&&line(i,9)<line(i,26))out.Ichimoku=-1;
  const fast=ema(c,12),slow=ema(c,26),mac=fast.map((v,k)=>v-slow[k]),sig=smooth(mac,9);
  out.MACD=cross(mac[j]-sig[j],mac[i]-sig[i]);
  const center=ema(c,20),vol=atr(b,20);
  for(const s of [1,-1]){
    const dist=k=>s*(c[k]-center[k])-2*vol[k];
    if(dist(j)<=0&&dist(i)>0)out.Keltner=s;
  }
  const changes=c.slice(1).map((v,k)=>v-c[k]);
  const gains=rma(changes.map(v=>Math.max(v,0)),14),losses=rma(changes.map(v=>Math.max(-v,0)),14);
  const r=k=>gains[k-1]+losses[k-1]===0?50:100*gains[k-1]/(gains[k-1]+losses[k-1]);
  if(r(j)<=30&&r(i)>30)out.RSI=1;
  if(r(j)>=70&&r(i)<70)out.RSI=-1;
  const band=k=>{
    const a=c.slice(k-19,k+1),m=mean(a),d=Math.sqrt(mean(a.map(v=>(v-m)**2)));
    return [m-2*d,m+2*d];
  };
  const [l,u]=band(j),[ll,uu]=band(i);
  if(c[i]>ll&&c[i]<uu)out.Bollinger=c[j]<l?1:c[j]>u?-1:0;
  const rawK=k=>{
    const a=b.slice(k-13,k+1),h=high(a),l=low(a);
    return h===l?50:100*(c[k]-l)/(h-l);
  };
  const three=(fn,k)=>mean([fn(k),fn(k-1),fn(k-2)]);
  const K=k=>three(rawK,k),D=k=>three(K,k);
  const st=cross(K(j)-D(j),K(i)-D(i));
  if((st===1&&K(j)<20)||(st===-1&&K(j)>80))out.Stochastic=st;
  const typical=b.map(x=>(x.h+x.l+x.c)/3),base=ema(typical,10);
  const dev=smooth(typical.map((v,k)=>Math.abs(v-base[k])),10);
  const wt=smooth(typical.map((v,k)=>Number.isNaN(dev[k])?NaN:dev[k]?(v-base[k])/(.015*dev[k]):0),21);
  const delta=k=>wt[k]-mean(wt.slice(k-3,k+1));
  const w=cross(delta(j),delta(i));
  if((w===1&&wt[j]<-53)||(w===-1&&wt[j]>53))out.WaveTrend=w;
  return {at:now-now%H4,atr:atr(b,14).at(-1),signals:out,entryFacts:{RSI:{previous:r(j),current:r(i)},Bollinger:{previousLower:l,previousUpper:u,lower:ll,upper:uu,previousClose:c[j],currentClose:c[i]},WaveTrend:{previous:wt[j],current:wt[i],previousDelta:delta(j),currentDelta:delta(i)}}};
}
