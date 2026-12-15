import test from 'node:test';
import assert from 'node:assert/strict';
import {referencePlan,referenceLines,buildReferenceSvg} from '../signal/price-chart.mjs';
test('directional stop negative and target positive at every hypothetical average',()=>{
 for(const dir of ['LONG','SHORT']){
  const s=dir==='LONG'?1:-1,p=referencePlan({dir,entry:100,stop:100-s*4,targets:[100+s*10],extras:[{price:100-s*1,basis:'4H 지지'},{price:100-s*2,basis:'1H 지지'}]});
  assert.ok(p.rows.every(r=>r.stopPct<0));assert.ok(p.targets[0].firstPct>0);
  assert.equal(p.rows[2].price,100-2*s);assert.equal(p.mode,"triple");assert.equal(p.firstStop,-4);assert.equal(p.targets[0].firstPct,10);
  assert.match(referenceLines(p).join(' '),/TP1/);
  assert.doesNotMatch(referenceLines(p).join(' '),/평균|동일 수량|비중|증거금|레버리지/);
  const bars=Array.from({length:30},(_,i)=>({t:i*14400000,o:100,h:101,l:99,c:100}));
  const svg=buildReferenceSvg('ETHUSDT',p,bars,{tf:'4H',closeAt:30*14400000});
  assert.doesNotMatch(svg,/평균|동일 수량|비중|증거금|레버리지/);
  for(const key of ['E1','E2','E3','SL','TP1','-4.00%','+10.00%'])assert.ok(svg.includes(key),key);
 }
});
test('no fixed target or invented percent for channel exit',()=>{
 const p=referencePlan({dir:'SHORT',entry:100,stop:104,swing:true});
 assert.equal(p.targets.length,0);assert.match(referenceLines(p).join(' '),/고정 익절폭 없음/);
 assert.equal(referencePlan({dir:'LONG',entry:100,stop:101}),null);
});
