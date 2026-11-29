import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmed, regime, researchCandidate, kstDay, dayStats, M15 } from '../signal/daily-opportunity.mjs';
import { H1,H4 } from '../opportunity/indicators.mjs';
const at=Date.UTC(2026,10,29,12);
function bars(step,n,drift=0) {return Array.from({length:n},(_,i)=>{const c=100+drift*i;return {t:at-(n-i)*step,o:c,h:c+.2,l:c-.2,c,q:100};});}
test('regime needs fresh contiguous confirmed candles on both timeframes',()=>{
  assert.equal(regime(bars(H1,60,1),bars(H4,60,1),at),'up');
  assert.equal(regime(bars(H1,60,-.5),bars(H4,60,-.5),at),'down');
  assert.equal(regime(bars(H1,60),bars(H4,60),at),'flat');
  assert.equal(regime(bars(H1,60,1),bars(H4,60,-.5),at),'mixed');
  assert.equal(regime(bars(H1,60,1).slice(0,-1),bars(H4,60,1),at),'unknown');
  const b=bars(M15,55); b[5].t+=M15;
  assert.equal(confirmed(b,M15,55,at),null);
});
test('unconfirmed future candles cannot affect result',()=>{
  const b=bars(M15,55), future={...b.at(-1),t:at,c:999};
  assert.deepEqual(confirmed([...b,future],M15,55,at),b);
});
test('range rejection is research only and requires both regimes',()=>{
  const b=bars(M15,55);
  b[38].h=104;b[48].l=96;b[53]={...b[53],o:96.6,h:96.8,l:96.1,c:96.4};
  b[54]={...b[54],o:96.15,h:96.7,l:95.95,c:96.5};
  const result=researchCandidate({btcRegime:'flat',coinRegime:'flat',c15:b,at});
  assert.equal(result.status,'OBSERVE');assert.equal(result.dir,'LONG');assert.ok(result.net>=1.5);assert.ok(result.stop<result.entry);
  assert.equal(researchCandidate({btcRegime:'down',coinRegime:'flat',c15:b,at}).status,'NONE');
  assert.equal(researchCandidate({btcRegime:'flat',coinRegime:'flat',c15:b.slice(0,-1),at}).reason,'data');
});
test('KST boundary, separation and retention',()=>{
  const sg={daily:{legacy:{candidates:9}},opportunityDays:{'2026-01-01':{confirmed:1}}};
  const t=Date.UTC(2026,10,29,15);
  dayStats(sg,t-1).confirmed++;
  dayStats(sg,t).assumed++;
  assert.equal(kstDay(t),'2026-11-30');
  assert.deepEqual(sg.opportunityDays,{'2026-11-29':{confirmed:1,assumed:0},'2026-11-30':{confirmed:0,assumed:1}});
  assert.equal(sg.daily.legacy.candidates,9);
});
