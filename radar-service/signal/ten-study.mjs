// Isolated research. No orders, notifications, or changes to live ranking.
import {H4} from '../opportunity/indicators.mjs';
import {names,rules,valid} from './ten-rules.mjs';
const day=6*H4;
// Bounded research-only pilot: one open per symbol/strategy; no new API requests.
export const TEN_OPEN_LIMIT=600;
export function plan(symbol,name,side,r){
  return {symbol,name,side,signal:r.at,start:r.at+H4,next:r.at+H4,risk:1.5*r.atr};
}
export function advance(p,bars,now){
  for(const b of bars){
    if(b.t<p.next||b.t+H4>now)continue;
    if(!valid(b)||b.t!==p.next)return 'gap';
    if(!p.entry){
      p.entry=b.o;p.stop=b.o-p.side*p.risk;p.target=b.o+p.side*2*p.risk;
      if(!(p.risk>0&&p.stop>0&&p.target>0))return 'invalid';
    }
    p.next+=H4;
    const stop=p.side===1?b.l<=p.stop:b.h>=p.stop;
    const target=p.side===1?b.h>=p.target:b.l<=p.target;
    if(!stop&&!target&&p.next<p.start+day)continue;
    const exit=stop?(p.side*(b.o-p.stop)<0?b.o:p.stop):target?p.target:b.c;
    const gross=p.side*(exit/p.entry-1)*100;
    return {...p,exit,reason:stop?'stop':target?'target':'time',net:gross-.15,stress:gross-.3,
      netR:(gross-.15)*p.entry/(100*p.risk)};
  }
  return now-p.next>90*H4?'gap':null;
}
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
const round=x=>x===null?null:+x.toFixed(4);
export function stats(rows){
  const a=rows.slice().sort((x,y)=>x.next-y.next||x.symbol.localeCompare(y.symbol));
  let streak=0,maxStops=0,equity=0,peak=0,drawdown=0;
  for(const t of a){
    streak=t.reason==='stop'?streak+1:0;maxStops=Math.max(streak,maxStops);
    equity+=t.netR;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,peak-equity);
  }
  return {n:a.length,days:new Set(a.map(x=>Math.floor((x.start+9*3600000)/day))).size,
    wins:a.filter(x=>x.net>0).length,meanPct:round(avg(a.map(x=>x.net))),
    stressPct:round(avg(a.map(x=>x.stress))),meanR:round(avg(a.map(x=>x.netR))),
    maxStops,drawdownR:round(drawdown)};
}
export function table(rows){
  return Object.fromEntries(names.map(name=>{
    const a=rows.filter(x=>x.name===name);
    return [name,{all:stats(a),long:stats(a.filter(x=>x.side===1)),short:stats(a.filter(x=>x.side===-1))}];
  }));
}
export function tenStep(previous,frames,now){
  const s=structuredClone(previous??{open:[],closed:{},seen:{},gap:0,invalid:0,capacity:0});
  const slot=Math.floor(now/H4)*H4;
  const report={slot,strategies:names.length,available:0,evaluated:0,signals:{},queued:0};
  s.open=s.open.filter(p=>{
    const result=advance(p,frames[p.symbol]??[],now);
    if(!result)return true;
    if(typeof result==='string')s[result]++;
    else{
      const a=s.closed[p.name]??=[];
      a.push(result);a.sort((x,y)=>x.next-y.next);if(a.length>150)a.shift();
    }
    return false;
  });
  for(const [symbol,b] of Object.entries(frames)){
    if(!/^[A-Z0-9]+USDT$/.test(symbol))continue;
    const r=rules(b,now);if(!r)continue;
    report.available++;
    if(s.seen[symbol]>=slot||now>=slot+H4-900000)continue;
    s.seen[symbol]=slot;report.evaluated++;
    for(const [name,side] of Object.entries(r.signals)){
      if(!side)continue;
      (report.signals[name]??=[]).push(symbol+(side>0?' LONG':' SHORT'));
      if(s.open.some(p=>p.symbol===symbol&&p.name===name))continue;
      if(s.open.length>=TEN_OPEN_LIMIT){s.capacity++;continue;}
      s.open.push(plan(symbol,name,side,r));report.queued++;
    }
  }
  const closed=Object.values(s.closed).flat();
  const summary=table(closed);
  return {state:s,report:{...report,waiting:s.open.filter(p=>p.start>now).length,
    tracking:s.open.filter(p=>p.start<=now).length,closed:closed.length,gap:s.gap,invalid:s.invalid,capacity:s.capacity,openLimit:TEN_OPEN_LIMIT,
    results:Object.fromEntries(names.filter(k=>summary[k].all.n).map(k=>[k,summary[k]]))}};
}
