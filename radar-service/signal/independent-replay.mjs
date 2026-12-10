// Research-only independent single-entry barrier replay. Not the original scale-in account simulator.
// Input: JSON array of latest Strategies records (or Sheet rows with JSON at index 4),
// and a JSON object keyed by symbolId, values raw OKX 15m candle arrays (confirmed only).
// No network, credentials, state writes, orders, or alert changes.
// Fixed round-trip cost 0.15% / stress 0.30%; no leverage/funding or account return.
// Entry at first 15m open not before arrival, within original validUntil.
// Missing bars never become losses or time exits; overlap is not portfolio performance.
import {readFileSync} from 'node:fs';
function replay(signal,bars,opts={}){
  const step=900000, horizon=opts.horizon??192, fee=opts.fee??0.0015, rr=opts.rr??1.5;
  const x=signal.x??{}, at=Number(x.arrivedAt??signal.createdAt), until=Number(x.validUntil), stop=Number(signal.stop), dir=signal.dir==='LONG'?1:signal.dir==='SHORT'?-1:0;
  const base={sid:signal.sid,symbol:signal.symbolId,dir:signal.dir,reason:x.reason??null,strategy:x.evidence?.[0]?.includes('EMA20/50 같은 방향')?'EMA':x.evidence?.[0]?.includes('4H 하락')?'resistance-pullback':x.evidence?.[0]?.includes('4H 추세')?'trend-pullback':'other'};
  const result=(status,other={})=>({...base,status,...other});
  if(!signal.sid||!dir||!Number.isFinite(at)||!Number.isFinite(until)||until<at||!Number.isFinite(stop)||stop<=0)return result('invalid-signal');
  const start=Math.ceil(at/step)*step;
  if(start>until)return result('expired-before-entry');
  const map=new Map();
  for(const b of bars??[]){
    if(!Array.isArray(b)||String(b[8])!=='1')continue;
    const [t,o,h,l,c]=b.slice(0,5).map(Number);
    if(![t,o,h,l,c].every(Number.isFinite)||t%step!==0||l<=0||h<Math.max(o,c)||l>Math.min(o,c))continue;
    if(map.has(t)&&JSON.stringify(map.get(t))!==JSON.stringify({o,h,l,c}))return result('conflicting-candle');
    map.set(t,{o,h,l,c});
  }
  const first=map.get(start);
  if(!first)return result('missing-entry-candle');
  const entry=first.o, risk=dir*(entry-stop), planned=Number(signal.entry), originalRisk=dir*(planned-stop);
  if(!(risk>0&&originalRisk>0))return result('invalid-at-open');
  if(dir*(entry-(planned+dir*rr*originalRisk))>=0)return result('target-passed-before-entry');
  const target=entry+dir*rr*risk;
  for(let i=0;i<horizon;i++){
    const t=start+i*step,b=map.get(t);
    if(!b)return result('incomplete-history',{entryAt:start,missingAt:t});
    let price=null,exit=null;
    if(dir*(b.o-stop)<=0){price=b.o;exit='gap-stop';}
    else if(dir*(b.o-target)>=0){price=target;exit='target';}
    else if(dir===1?b.l<=stop:b.h>=stop){price=stop;exit='stop';}
    else if(dir===1?b.h>=target:b.l<=target){price=target;exit='target';}
    else if(i===horizon-1){price=b.c;exit='time';}
    if(exit){const net=dir*(price-entry)-fee*entry;return result('closed',{entryAt:start,exitAt:t+step,entry,stop,target,exitPrice:price,exit,netPct:100*net/entry,netR:net/risk});}
  }
  return result('incomplete-history');
}
function summarize(rows){
  const closed=rows.filter(x=>x.status==='closed'),wins=closed.filter(x=>x.netR>0),losses=closed.filter(x=>x.netR<0),sum=a=>a.reduce((s,x)=>s+x.netR,0);
  const counts={};for(const r of rows)counts[r.status]=(counts[r.status]??0)+1;
  return {candidates:rows.length,counts,closed:closed.length,wins:wins.length,losses:losses.length,winRate:closed.length?wins.length/closed.length:null,meanR:closed.length?sum(closed)/closed.length:null,profitFactor:losses.length?sum(wins)/-sum(losses):null};
}
function selfTest(){
  const s={sid:'test',symbolId:'BTCUSDT',dir:'LONG',entry:100,stop:98,createdAt:1,x:{validUntil:1800000,reason:'margin-cap-total'}};
  const b=(t,o,h,l,c)=>[t,o,h,l,c,0,0,0,'1'];const e=(bars,opts)=>replay(s,bars,opts);
  const checks=[
    e([b(900000,100,104,99,103)]).exit==='target',
    e([b(900000,100,104,97,103)]).exit==='stop',
    e([b(900000,100,101,99,100)]).status==='incomplete-history',
    e([]).status==='missing-entry-candle',
    e([b(900000,97,98,96,97)]).status==='invalid-at-open',
    e([b(900000,100,101,99,100)],{horizon:1}).netR<0,
    replay({...s,dir:'SHORT',stop:102},[b(900000,100,101,96,97)]).exit==='target',
    e([b(900000,100,101,99,100),b(2700000,100,104,99,103)]).status==='incomplete-history'
  ];
  if(checks.some(x=>!x))throw Error('self test failed: '+JSON.stringify(checks));
  return checks.length;
}
if(process.argv[2]==='--self-test'){console.log('passed',selfTest());}
else{
  if(process.argv.length!==4)throw Error('Usage: node independent-replay.mjs signals.json candles.json');
  const records=JSON.parse(readFileSync(process.argv[2],'utf8'));
  const candles=JSON.parse(readFileSync(process.argv[3],'utf8'));
  const latest=new Map();
  for(const raw of records){
    if(Array.isArray(raw)&&raw[2]&&String(raw[2])!=='0')continue;
    let s;
    try{s=Array.isArray(raw)?JSON.parse(raw[4]):raw;}catch{continue;}
    if(!s?.sid)continue;
    const old=latest.get(s.sid);
    if(!old||Number(s.updatedAt??s.createdAt)>=Number(old.updatedAt??old.createdAt))latest.set(s.sid,s);
  }
  const signals=[...latest.values()].filter(s=>s.x?.kind==='virtual');
  const variants=[];
  for(const fee of [0.0015,0.003])for(const rr of [1.5,2]){
    const rows=signals.map(s=>replay(s,candles[s.symbolId],{fee,rr}));
    const groups={};
    for(const r of rows){const key=[r.strategy,r.dir,r.reason??'not-cancelled'].join('|');(groups[key]??=[]).push(r);}
    variants.push({fee,rr,total:summarize(rows),groups:Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,summarize(v)])),rows});
  }
  console.log(JSON.stringify({model:'independent-single-entry-barrier-v1',inputCandidates:signals.length,variants},null,2));
}
