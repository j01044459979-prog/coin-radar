import test from 'node:test';
import assert from 'node:assert/strict';
import {structureTargets,structureCohort,structureTargetLines} from '../signal/structure-targets.mjs';
import {evaluateSignal} from '../signal/evaluate.mjs';
import {independentCandidates} from '../signal/independent-entry.mjs';
import {mkA,mk15,NOW} from './signal-fixture.mjs';
const H=3600000,M=900000,T=2000*H;
const bars=(n,tf,now=T,p=99)=>Array.from({length:n},(_,i)=>({t:Math.floor(now/tf)*tf-(n-i)*tf,o:p,c:p,h:p+.1,l:p-.1,q:100}));
const input=(opts={})=>({entry:100,stop:99.2,dir:'LONG',now:T,atr1:.8,c1h:bars(150,H),c4h:bars(180,4*H),c15:bars(60,M),obstacles:[],...opts});
const near=(a,b)=>Math.abs(a-b)<1e-8;
test('small structural target is accepted without inventing a multiple; both profit and loss include fees',()=>{
 const p=structureTargets(input({obstacles:[{price:101.6,source:'1H 저항'},{price:103,source:'4H 저항'}]}));
 assert.ok(p.t1.structure);assert.equal(p.t1.anchor,101.6);assert.ok(near(p.t1.price,101.55));
 assert.ok(near(p.t1.netPayoff,1.4/.95));assert.ok(p.t1.netPayoff>=1.2);
 assert.ok(p.t1.pct>1&&p.t1.pct<2);assert.equal(p.t2.anchor,103);
 assert.ok(structureTargetLines({t1:p.t1,t2:p.t2,costPct:.15,stopReason:'지지 무효'}).some(x=>x.includes('1H 저항')));
});
test('short is symmetric; a nearby barrier is never skipped just to get an attractive payoff',()=>{
 const p=structureTargets(input({dir:'SHORT',stop:100.8,c1h:bars(150,H,T,101),c4h:bars(180,4*H,T,101),c15:bars(60,M,T,101),obstacles:[{price:98.4,source:'1H 지지'},{price:97,source:'4H 지지'}]}));
 assert.ok(near(p.t1.price,98.45));assert.ok(near(p.t1.netPayoff,1.4/.95));
 const q=structureTargets(input({obstacles:[{price:100.5,source:'가까운 저항'},{price:104,source:'먼 저항'}]}));
 assert.equal(q.t1.anchor,100.5);assert.ok(q.t1.netPayoff<1.2);assert.equal(q.t2.anchor,104);
});
test('confirmed 1H pivot and 30-day price extreme are market-derived and future candles cannot change them',()=>{
 const a=input();a.c1h[100]={...a.c1h[100],h:101.6};a.c4h[10]={...a.c4h[10],h:105};
 const p=structureTargets(a);
 assert.equal(p.t1.anchor,101.6);assert.match(p.t1.source,/1H 확정 스윙/);
 assert.equal(p.t2.anchor,105);assert.match(p.t2.source,/30일 고저점/);
 const future={t:T,o:99,c:99,h:150,l:90,q:100};
 assert.deepEqual(structureTargets({...a,c1h:[...a.c1h,future]}),p);
});
test('no structure, missing confirmed candles and a barrier too close for the buffer fail closed',()=>{
 assert.equal(structureTargets(input()),null);
 assert.equal(structureTargets(input({c4h:bars(23,4*H),obstacles:[{price:105,source:'저항'}]})),null);
 assert.equal(structureTargets(input({obstacles:[{price:100.01,source:'가까운 저항'},{price:105,source:'먼 저항'}]})),null);
});
test('existing signal route rejects close barrier in structure mode while legacy replay stays unchanged',()=>{
 const a=mkA({obstacles:[{price:100.5,source:'1H 저항'},{price:105,source:'4H 저항'}]});
 const legacy=evaluateSignal({a,c15:mk15(),now:NOW},{minRR:1.2});
 assert.equal(legacy.status,'CANDIDATE');
 const v=evaluateSignal({a,c15:mk15(),c1h:bars(150,H,NOW),c4h:bars(180,4*H,NOW),now:NOW},{minRR:1.2,structure:true});
 assert.equal(v.status,'OBSERVE');assert.equal(v.t1.anchor,100.5);assert.ok(v.tags.includes('target'));
});
test('independent route has no R-model fallback in structure mode',()=>{
 const h=bars(60,H,T,100),f=bars(24,4*H,T,100),m=bars(60,M,T,101);
 const p={strategy:'ind-box',side:1,level:100.1,stop:100,close:101,asOf:T,atr:1,evidence:['박스 돌파']};
 const old=independentCandidates([p],m,h,f,T);
 assert.equal(old.length,1);
 assert.equal(independentCandidates([p],m,h,f,T,{structure:true}).length,0);
 h[30]={...h[30],h:103};
 const v=independentCandidates([p],m,h,f,T,{structure:true});
 assert.equal(v.length,1);assert.equal(v[0].t1.anchor,103);assert.equal(v[0].targetModel,'structure-v1');
});
test('new model performance does not mix prior model outcomes',()=>{
 const row=(net,model)=>({strategy:'ind-rsi',targetModel:model,res:{wick:{net,netStress:net-.1,kind:net>0?'target':'stop'}}});
 const s=structureCohort([row(-1),row(2,'structure-v1')],'ind-rsi');
 assert.equal(s.n,1);assert.equal(s.winRate,1);assert.equal(s.meanNetR,2);
});

test('evidence score stays bounded and missing turnover is not invented',()=>{
 const a=input({obstacles:[{price:101.6,source:'1H 저항'}]});
 const p=structureTargets(a);assert.ok(p.t1.basisScore>=0&&p.t1.basisScore<=100);
 const q=structureTargets({...a,c1h:a.c1h.map(b=>({...b,q:null}))});
 assert.equal(q.t1.volumeProxy,null);assert.equal(q.t1.evidenceScore.volume,0);
 assert.equal(q.t1.price,p.t1.price);
});
