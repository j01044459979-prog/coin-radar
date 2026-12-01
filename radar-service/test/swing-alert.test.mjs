import test from 'node:test';
import assert from 'node:assert/strict';
import {qualifiedCohorts,forwardCohorts,selectSwingCandidates,swingAlertText,H4,MAX_AGE} from '../signal/swing-alert.mjs';
const D=86400000,slot=240*D,now=slot+60000;
const stat={trades:50,symbols:8,expectancyR:.3,profitFactor:1.5,maxLossStreak:5};
const r={start:0,end:slot,symbols:Array.from({length:20},(_,i)=>'C'+i),results:{'EMA:SHORT:0.3':{train:stat,holdout:stat},'EMA:SHORT:0.6':{holdout:stat},'EMA:LONG:0.3':{train:stat,holdout:stat}}};
test('requires separate side holdout and stress results; stale validation fails closed',()=>{
 assert.deepEqual(Object.keys(qualifiedCohorts(r,now)),['EMA:SHORT']);assert.deepEqual(qualifiedCohorts(r,now+9*D),{});
});
test('fresh same-slot short, no duplicate or chase, no stale notification',()=>{
 const row={symbol:'ETH-USDT-SWAP',price:100,priceAt:now,signal:{strategy:'EMA',dir:'SHORT',signalAt:slot,entry:100,stop:104,risk:4,target:90,vol:2}};
 const q=qualifiedCohorts(r,now);
 assert.equal(selectSwingCandidates([row,row],q,now).length,1);
 assert.equal(selectSwingCandidates([{...row,price:98}],q,now).length,0);
 assert.equal(selectSwingCandidates([row],q,slot+MAX_AGE+1).length,0);
 assert.equal(selectSwingCandidates([{...row,signal:{...row.signal,dir:'LONG'}}],q,now).length,0);
});

test('forward observation enables all six cohorts without pretending validation passed',()=>{
 const q=forwardCohorts();
 assert.equal(Object.keys(q).length,6);
 for(const strategy of ['EMA','DONCHIAN','SQUEEZE'])for(const dir of ['LONG','SHORT']){
  const s=dir==='LONG'?1:-1;
  const row={symbol:'ETH-USDT-SWAP',price:100,priceAt:now,signal:{strategy,dir,signalAt:slot,entry:100,stop:100-s*4,risk:4,target:100+s*10,vol:2}};
  const rows=selectSwingCandidates([row],q,now);
  assert.equal(rows.length,1);
  const text=swingAlertText(rows[0]);
  assert.match(text,/미검증/);
  assert.doesNotMatch(text,/NaN|표본 외/);
  assert.equal(selectSwingCandidates([{...row,price:100+s*2}],q,now).length,0);
  assert.equal(selectSwingCandidates([row],q,slot+MAX_AGE+1).length,0);
  assert.equal(selectSwingCandidates([{...row,priceAt:now-120001}],q,now).length,0);
 }
});
