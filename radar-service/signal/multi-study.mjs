// Observation only. This module has no messaging, trading or live signal dependencies.
const F=300000,H=12*F,B=4*H,D=24*H;
const hi=b=>Math.max(...b.map(x=>x.h)),lo=b=>Math.min(...b.map(x=>x.l));
const valid=b=>[b.o,b.h,b.l,b.c].every(v=>Number.isFinite(v)&&v>0)&&b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c);
const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
const recent=(t,now,max)=>Number.isFinite(t)&&t<=now&&now-t<=max;
export function windowAt(raw,now,step,n){
  const end=Math.floor(now/step)*step;
  const a=(raw??[]).filter(b=>b.t<end).slice(-n);
  return a.length===n&&a.every((b,i)=>valid(b)&&b.t===end-(n-i)*step)?a:[];
}
export function reversal(b){
  if(b.length<21)return null;
  const x=b.at(-1),prior=b.slice(-21,-1),high=hi(prior),low=lo(prior);
  if(x.c<=low||x.c>=high)return null;
  if(x.h>high&&x.l>=low&&x.c<x.o)return {side:-1,stop:x.h,level:high};
  if(x.l<low&&x.h<=high&&x.c>x.o)return {side:1,stop:x.l,level:low};
  return null;
}
export function funding8(row,now){
  const {funding,periodHours,fundingAt,settles}=row;
  if(!Number.isFinite(funding)||![1,2,4,8].includes(periodHours)||!recent(fundingAt,now,10*60000)||
     !(settles>now&&settles-now<=periodHours*H))return null;
  return funding*8/periodHours;
}
export function arm(row,b,now){
  const out=[],x=b.at(-1),rate=funding8(row,now);
  if(!recent(row.oiAt,now,10*60000)||!Number.isFinite(row.oi15)||!Number.isFinite(row.change15))return out;
  const side=rate>=0.03?-1:rate!==null&&rate<=-0.03?1:0;
  if(side&&row.oi15>=2&&row.change15*side<=-1){
    const range=b.slice(-3);
    out.push({name:'crowding',side,level:side>0?hi(range):lo(range),stop:side>0?lo(range):hi(range),rate});
  }
  const q=b.slice(-21,-1).map(k=>k.q),base=q.every(v=>Number.isFinite(v)&&v>=0)?mean(q):0;
  if(row.oi15<=-2&&row.change15<=-2&&base>0&&x.q>=2*base&&x.h>x.l&&
    x.l<lo(b.slice(-13,-1))&&(Math.min(x.o,x.c)-x.l)/(x.h-x.l)>=0.4)
    out.push({name:'exhaustion',side:1,level:x.h,stop:x.l});
  return out.map(e=>({...e,armed:now,oi15:row.oi15}));
}
export function ranks(frames,now){
  const list=[];
  for(const [symbol,raw] of Object.entries(frames)){
    const a=windowAt(raw,now,B,43);
    if(a.length)list.push([symbol,a.at(-1).c/a[0].c-1]);
  }
  list.sort((a,b)=>a[1]-b[1]);
  if(list.length<8)return {};
  const k=Math.floor(list.length/4),bottom=list[k-1][1],top=list.at(-k)[1];
  return Object.fromEntries(list.map(([symbol,v])=>[symbol,bottom===top?0:v<=bottom?-1:v>=top?1:0]));
}
export function settle(p,raw,now){
  for(const b of raw){
    if(b.t<p.next||b.t+F>now)continue;
    if(b.t!==p.next||!valid(b))return 'gap';
    if(!p.entry){
      p.entry=b.o;p.risk=p.side*(b.o-p.stop);
      if(!(p.risk>0)||p.side*(p.entry-p.level)<=0)return 'invalidFill';
    }
    p.next+=F;
    const hit=p.side>0?b.l<=p.stop:b.h>=p.stop;
    if(hit||p.next>=p.start+D){
      const exit=hit?(p.side*(b.o-p.stop)<0?b.o:p.stop):b.c;
      const gross=p.side*(exit/p.entry-1)*100;
      return {...p,exit,hit,netPct:gross-0.15,stressPct:gross-0.30,netR:(gross-0.15)*p.entry/(100*p.risk)};
    }
  }
  return now>p.start+D+6*H?'gap':null;
}
export function summary(closed){
  const groups={};
  for(const p of closed){
    const name=p.name+(p.side>0?'Long':'Short');
    const keys=[name,name+'/'+p.relative];
    if(typeof p.confirmed==='boolean')keys.push(name+'/'+(p.confirmed?'overlap':'solo'));
    for(const key of keys)
      (groups[key]??=[]).push(p);
  }
  return Object.fromEntries(Object.entries(groups).map(([key,a])=>{
    let run=0,maxStops=0;
    for(const p of a.slice().sort((x,y)=>x.next-y.next)){run=p.hit?run+1:0;maxStops=Math.max(maxStops,run);}
    return [key,{n:a.length,wins:a.filter(p=>p.netPct>0).length,meanPct:mean(a.map(p=>p.netPct)),
      stressPct:mean(a.map(p=>p.stressPct)),meanR:mean(a.map(p=>p.netR)),maxStops,
      days:new Set(a.map(p=>Math.floor((p.start+9*H)/D))).size}];
  }));
}
export function multiStep(previous,snapshot,extra,now,follow={}){
  const s=structuredClone(previous??{open:[],closed:[],armed:{},last:{},seen:{},recent:{},gap:0,invalidFill:0,capacity:0});
  const charts=snapshot.charts??{},frames={...Object.fromEntries(Object.entries(charts).map(([k,v])=>[k,v['4H']])),...extra};
  const slot=Math.floor(now/B)*B;
  const rank=ranks(frames,now);
  if(s.rankSlot!==slot){s.rankSlot=slot;s.rank={};}
  if(Object.keys(rank).length>=Object.keys(s.rank).length)s.rank=rank;
  const found=[],counts={frames:0,fast:0,funding:0,oi:0};
  s.open=s.open.filter(p=>{
    const r=settle(p,follow[p.symbol]??charts[p.symbol]?.['5m']??[],now);
    if(!r)return true;
    if(typeof r==='string')s[r]++;else s.closed.push(r);
    return false;
  });
  s.closed=s.closed.slice(-300);
  for(const [symbol,raw] of Object.entries(frames)){
    const a=windowAt(raw,now,B,21);
    if(!a.length)continue;
    counts.frames++;
    if(now-slot>30*60000||s.seen[symbol]===slot)continue;
    s.seen[symbol]=slot;
    const e=reversal(a);
    if(e)found.push({...e,symbol,name:'failedBreak'});
  }
  for(const [key,e] of Object.entries(s.armed))if(now-e.armed>H)delete s.armed[key];
  for(const row of snapshot.rows??[]){
    const symbol=row.symbol,raw=charts[symbol]?.['5m'];
    const close=(raw?.at(-1)?.t??NaN)+F;
    if(!recent(close,now,10*60000))continue;
    const b=windowAt(raw,close,F,21);
    if(!b.length)continue;
    counts.fast++;
    if(funding8(row,now)!==null)counts.funding++;
    if(recent(row.oiAt,now,10*60000)&&Number.isFinite(row.oi15))counts.oi++;
    for(const [key,e] of Object.entries(s.armed)){
      if(e.symbol!==symbol)continue;
      if(b.some(x=>x.t+F>e.armed&&(e.side>0?x.l<=e.stop:x.h>=e.stop))){
        delete s.armed[key];continue;
      }
      const later=b.filter(x=>x.t>=e.armed);
      if(!later.length)continue;
      const x=later.at(-1);
      if(e.side*(x.c-e.level)>0&&e.side*(x.c-x.o)>0){found.push(e);delete s.armed[key];}
    }
    for(const e of arm(row,b,now))s.armed[symbol+e.name]??={...e,symbol};
  }
  const opened=[];
  for(const e of found){
    const key=e.symbol+e.name;
    if(now-(s.last[key]??-Infinity)<D||s.open.some(p=>p.symbol===e.symbol&&p.name===e.name))continue;
    if(s.open.length>=100){s.capacity++;continue;}
    const agrees=x=>x.name!==e.name&&x.symbol===e.symbol&&x.side===e.side;
    const confirmed=found.some(agrees)||Object.values(s.recent).some(x=>now-x.at<=H&&agrees(x));
    const r=s.rank[e.symbol],relative=r===undefined?'unknown':r===0?'middle':r===e.side?'aligned':'opposed';
    const start=(Math.floor(now/F)+1)*F;
    s.open.push({...e,start,next:start,relative,confirmed});
    s.last[key]=now;s.recent[key]={symbol:e.symbol,name:e.name,side:e.side,at:now};
    opened.push([e.symbol,e.name,e.side,relative,confirmed]);
  }
  for(const [key,x] of Object.entries(s.recent))if(now-x.at>H)delete s.recent[key];
  return {state:s,report:{...counts,ranked:Object.keys(s.rank).length,armed:Object.keys(s.armed).length,opened,
    open:s.open.length,closed:s.closed.length,gap:s.gap,invalidFill:s.invalidFill,capacity:s.capacity,results:summary(s.closed)}};
}
