import test from 'node:test';
import assert from 'node:assert/strict';
import {mkA,mk15,NOW} from './signal-fixture.mjs';
import {variants,studyStep,metrics} from '../signal/entry-study.mjs';
import {M15} from '../signal/evaluate.mjs';

const input=()=>({symbol:'BTCUSDT',a:mkA(),c15:mk15(),now:NOW});
test('one change per arm, with stop, cost and chase guards intact',()=>{
  const x=input();
  x.c15.at(-1).q=1050;
  const v=variants(x);
  assert.deepEqual(v.breakout.tags,['volume']);
  assert.equal(v.averageVolume.status,'CANDIDATE');
  assert.equal(v.threeBars.status,'OBSERVE');
  x.c15.at(-1).q=2000;
  x.c15.at(-6).h=101;
  assert.equal(variants(x).threeBars.status,'CANDIDATE');
  assert.equal(variants(x).breakout.status,'OBSERVE');
  x.a.obstacles=[];
  assert.ok(variants(x).threeBars.tags.includes('target'));
});
test('study survives serialization, deduplicates, and excludes incomplete bars',()=>{
  const x=input(),bars={[x.symbol]:x.c15};
  const first=studyStep(null,[x],bars,NOW);
  const next=studyStep(JSON.parse(JSON.stringify(first.state)),[x],bars,NOW);
  assert.equal(next.summary.counts.breakout.opened,1);
  assert.equal(next.summary.counts.breakout.CANDIDATE,1);
  assert.equal(studyStep(null,[x],bars,NOW-M15).summary.results.breakout.open,0);
  assert.equal(first.summary.results.breakout.netR,null);
});
test('extra wins and losses are both counted; stop streak follows exit order',()=>{
  const closed=[1,-1,-1].map((net,id)=>({id,t:id,res:{wick:{net,netStress:net-.1,bars:1,kind:net>0?'target':'stop'}}}));
  const m=metrics({closed,open:[]},{closed:[closed[0]],open:[]});
  assert.equal(m.maxStops,2);assert.equal(m.unmatched,2);assert.equal(m.unmatchedWins,0);
  assert.equal(m.avgLossR,-1);assert.equal(m.winRate,.3333);
});
test('study follows a later confirmed stop without replaying the entry',()=>{
  const x=input(), first=studyStep(null,[x],{BTCUSDT:x.c15},NOW);
  const t=x.c15.at(-1).t+M15;
  const stop={t,o:100,h:110,l:96,c:97,q:1000};
  const next=studyStep(first.state,[],{BTCUSDT:[stop]},NOW+M15);
  assert.equal(next.summary.results.breakout.n,1);
  assert.equal(next.summary.results.breakout.maxStops,1);
  assert.ok(next.summary.results.breakout.netR< -1);
  assert.equal(first.summary.results.breakout.open,1);
});
