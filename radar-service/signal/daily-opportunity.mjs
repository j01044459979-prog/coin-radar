// Research only: confirmed candles, existing collection, no alert or account access.
import { ema, atr, H1, H4 } from '../opportunity/indicators.mjs';
export const M15 = 900000;
export const POLICY = Object.freeze({ minNet: 1.5, costPct: .20, minRiskPct: .25, maxRiskPct: 2.5 });
const positive = x => Number.isFinite(x) && x > 0;
export function confirmed(bars, step, count, at) {
  if (!Array.isArray(bars) || !Number.isFinite(at)) return null;
  const b = bars.filter(x => x && Number.isFinite(x.t) && x.t + step <= at).slice(-count);
  if (b.length !== count || at - (b.at(-1).t + step) >= step) return null;
  return b.every((x,i) => x.t % step === 0 && [x.o,x.h,x.l,x.c].every(positive) &&
    x.h >= Math.max(x.o,x.c) && x.l <= Math.min(x.o,x.c) && (!i || x.t-b[i-1].t===step)) ? b : null;
}
function trend(b) {
  const c=b.map(x=>x.c), f=ema(c,20), s=ema(c,50).at(-1), a=atr(b,14).at(-1), p=f.at(-1);
  if (!positive(a) || !positive(s)) return 'unknown';
  if (Math.abs(p-s)<=.5*a && Math.abs(p-f.at(-4))<=.25*a) return 'flat';
  if (c.at(-1)>p && p>s && p>f.at(-4)) return 'up';
  if (c.at(-1)<p && p<s && p<f.at(-4)) return 'down';
  return 'mixed';
}
export function regime(h1,h4,at) {
  const h=confirmed(h1,H1,60,at), f=confirmed(h4,H4,60,at);
  if (!h || !f) return 'unknown';
  const a=trend(h), b=trend(f);
  if(a===b && ['up','down','flat'].includes(a)) return a;
  return 'mixed';
}
const none = reason => ({status:'NONE',reason});
export function researchCandidate({btcRegime,coinRegime,c15,at}={}) {
  const b=confirmed(c15,M15,55,at);
  if(!b) return none('data');
  const last=b.at(-1), prev=b.slice(-21,-1), A=atr(b,14).at(-2);
  if(!positive(A)) return none('atr');
  const upper=Math.max(...prev.map(x=>x.h)), lower=Math.min(...prev.map(x=>x.l));
  const range=upper-lower, mid=(upper+lower)/2;
  const entry=last.c;
  if(!positive(range) || last.h-last.l>2.5*A) return none('shock');
  let dir, strategy, stop, target;
  if(btcRegime==='flat' && coinRegime==='flat' && range>=3*A) {
    if(last.l<=lower && entry>lower && entry>last.o && entry<=lower+.25*range) {
      dir='LONG'; stop=Math.min(last.l,lower)-.2*A; target=mid;
    } else if(last.h>=upper && entry<upper && entry<last.o && entry>=upper-.25*range) {
      dir='SHORT'; stop=Math.max(last.h,upper)+.2*A; target=mid;
    }
    strategy='range-reversal';
  } else if(btcRegime==='down' && coinRegime==='down') {
    const E=ema(b.slice(0,-1).map(x=>x.c),20).at(-1);
    if(last.h>=E && entry<E && entry<last.o && E-entry<=A && last.h-E<=A) {
      dir='SHORT'; stop=last.h+.2*A; target=lower;
    }
    strategy='trend-short-rejection';
  } else return none('regime');
  if(!dir) return none('trigger');
  const sign=dir==='LONG'?1:-1, risk=(entry-stop)*sign, reward=(target-entry)*sign;
  const cost=entry*POLICY.costPct/100, riskPct=100*risk/entry;
  if(!positive(stop)||!positive(target)||!positive(risk)||riskPct<POLICY.minRiskPct||riskPct>POLICY.maxRiskPct) return none('risk');
  const net=(reward-cost)/(risk+cost);
  if(net<POLICY.minNet) return none('net-rr');
  return {status:'OBSERVE',strategy,dir,entry,stop,target,net,riskPct,asOf:last.t+M15};
}
export function kstDay(at) { return new Date(at+9*H1).toISOString().slice(0,10); }
// Separate KST diagnostics, never the legacy UTC alert quota. Up to 14 days; count acknowledged
// candidate deliveries separately from ambiguous delivery, observation and actual execution.
export function dayStats(sg,at) {
  const d=kstDay(at);
  if(!sg.opportunityDays || typeof sg.opportunityDays!=='object' || Array.isArray(sg.opportunityDays)) sg.opportunityDays={};
  for(const k of Object.keys(sg.opportunityDays)) if(!Array.from({length:14},(_,i)=>kstDay(at-i*24*H1)).includes(k)) delete sg.opportunityDays[k];
  return sg.opportunityDays[d] ??= {confirmed:0,assumed:0};
}
