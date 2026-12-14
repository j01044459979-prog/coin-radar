import test from 'node:test';
import assert from 'node:assert/strict';
import {entryExplanation} from '../signal/message.mjs';
import {independentSetups,independentCandidates} from '../signal/independent-entry.mjs';
const H=3600000,M=900000,N=200*H;
const make=(n,tf,price=100)=>Array.from({length:n},(_,i)=>({t:N-(n-i)*tf,o:price,h:price+1,l:price-1,c:price,q:100}));
test('confirmed box facts and direction explanation are derived from actual candles',()=>{
 for(const side of [1,-1]){
  let h=make(60,H);h[h.length-1]={...h.at(-1),o:100.5,h:102,l:100.3,c:101.7,q:180};
  if(side<0)h=h.map(b=>({...b,o:200-b.o,c:200-b.c,h:200-b.l,l:200-b.h}));
  const m=make(60,M,100+side*1.7);m[m.length-1]={...m.at(-1),h:100+side*1.7+.3,l:100+side*1.7-.4,q:120};
  const e=independentCandidates(independentSetups(h,[],N),m,h,[],N).find(e=>e.strategy==='ind-box');
  assert.ok(e);assert.equal(e.entryReason.lower,99);assert.equal(e.entryReason.upper,101);
  assert.equal(e.entryReason.level,side===1?101:99);assert.equal(e.entryReason.setupVol,1.8);
  assert.equal(e.entryReason.confirmationVol,1.2);assert.equal(e.entryReason.afterCount,0);
  const lines=entryExplanation(e).join('\n');assert.match(lines,/99~101/);
  assert.match(lines,side===1?/왜 LONG: 상단/:/왜 SHORT: 하단/);
  assert.match(lines,/별도 재시험 봉 없음/);assert.match(lines,/정식 무효/);
 }
});
test('missing details are disclosed, never presented as a successful retest',()=>{
 const ev={dir:'SHORT',entry:1,stop:1.1,t1:{price:.8},evidence:[]};
 const lines=entryExplanation(ev).join('\n');
 assert.match(lines,/상세 근거 미수집/);assert.match(lines,/목표 근거 미확인/);
 assert.doesNotMatch(lines,/재시험 성공/);
});
