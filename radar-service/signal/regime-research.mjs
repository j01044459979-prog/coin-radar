// Forward-only research. No live candidate selection, Telegram, orders, fetches or watchlist edits.
// Provisional fixed thresholds, not a validated edge. Separate books begin on deployment.
import {ema,atr,H1,H4} from '../opportunity/indicators.mjs';
import {evaluateSignal,M15,SIG} from './evaluate.mjs';
import {evaluateEmaPullback} from './ema-pullback.mjs';
import {structureTargets} from './structure-targets.mjs';
import {normalizePaper,paperStep,paperSummary,PAPER} from './paper.mjs';
import {metrics} from './entry-study.mjs';

const positive=x=>Number.isFinite(x)&&x>0;
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
function closed(bars,tf,at,n){
  const end=Math.floor(at/tf)*tf;
  const b=(bars??[]).filter(x=>x?.t+tf<=at).slice(-n);
  if(b.length!==n||!b.every((x,i)=>x.t===end-(n-i)*tf&&[x.o,x.h,x.l,x.c].every(positive)&&
    x.l<=Math.min(x.o,x.c)&&x.h>=Math.max(x.o,x.c)))return null;
  return b;
}
function trend(b){
  const a=atr(b,14).at(-1),f=ema(b.map(x=>x.c),20),s=ema(b.map(x=>x.c),50);
  if(!positive(a))return null;
  return {spread:(f.at(-1)-s.at(-1))/a,slope:(f.at(-1)-f.at(-5))/a,atr:a};
}
export function regime(c1h,c4h,at){
  if(!Number.isFinite(at))return 'UNKNOWN';
  const h=closed(c1h,H1,at,60),f=closed(c4h,H4,at,60);
  if(!h||!f)return 'UNKNOWN';
  const a=trend(h),b=trend(f);
  if(!a||!b)return 'UNKNOWN';
  if([a,b].every(x=>x.spread>=.25&&x.slope>=.15))return 'UP';
  if([a,b].every(x=>x.spread<=-.25&&x.slope<=-.15))return 'DOWN';
  if([a,b].every(x=>Math.abs(x.spread)<=.6&&Math.abs(x.slope)<=.35))return 'RANGE';
  return 'MIXED';
}
const wait=why=>({status:'WAIT',why,blockers:[why]});
const hold=(ev,why)=>({...ev,status:'OBSERVE',blockers:[why]});
function filterTrend(ev,input,opts){
  if(ev.status!=='CANDIDATE')return ev;
  const at=ev.triggerCloseT,dir=ev.dir,s=dir==='LONG'?1:-1,wanted=s===1?'UP':'DOWN';
  if(regime(input.btc1h,input.btc4h,at)!==wanted)return hold(ev,'BTC 국면 불일치/미확인');
  if(regime(input.c1h,input.c4h,at)!==wanted)return hold(ev,'종목 국면 불일치/미확인');
  const m=closed(input.c15,M15,at,22);
  if(!m)return hold(ev,'15m 확정봉 누락');
  const x=m.at(-1),p=m.at(-2),span=x.h-x.l;
  if(!(span>0&&(x.c-(s>0?p.h:p.l))*s>0&&(x.c-x.o)*s/span>=.45&&
      (s>0?(x.c-x.l)/span:(x.h-x.c)/span)>=.7))return hold(ev,'15m 직전 고저점 회복·종가 위치 미충족');
  const atr1=ev.riskAbs/ev.riskAtr;
  const plan=structureTargets({entry:ev.entry,stop:ev.stop,dir,c15:input.c15,c1h:input.c1h,c4h:input.c4h,now:at,atr1,
    obstacles:input.a?.obstacles,costPct:SIG.costPct});
  const t1=plan?.t1,min=Math.max(opts.minRR??1.2,1.2);
  if(!t1||t1.netPayoff<min||t1.atrDistance>4)return hold(ev,'가까운 구조 목표·비용·거리 미충족');
  const t2=plan.t2?.netPayoff>=min&&plan.t2.atrDistance<=4?plan.t2:null;
  return {...ev,t1,t2,targetModel:'structure-v1',costR:plan.costR,stopReason:ev.stopReason??'기존 구조적 무효선 유지'};
}

function touches(b,key,level,tol){
  const contact=b.map((x,i)=>Math.abs(x[key]-level)<=tol?i:-1).filter(i=>i>=0);
  return contact.length>=2&&contact.at(-1)-contact[0]>=3;
}
// 1H repeated range boundaries, 15m failed break then confirmed re-entry/hold.
// Different from ind-failed: that strategy starts with a completed 4H failed break.
export function rangeSweep(input,opts={}){
  const {c15,c1h,c4h,btc1h,btc4h,now}=input;
  const at=c15?.at(-1)?.t+M15;
  if(!Number.isFinite(at)||at>now||now-at>SIG.lateMin*60000)return wait('확정 15m 시점 미확인');
  if(regime(btc1h,btc4h,at)!=='RANGE'||regime(c1h,c4h,at)!=='RANGE')return wait('BTC·종목 횡보 국면 미충족');
  const m=closed(c15,M15,at,22);
  if(!m)return wait('15m 확정 데이터 공백');
  const x=m.at(-1),sweep=m.at(-2);
  // Freeze range BEFORE the sweep; no inclusion of sweep or later candles.
  const h=closed(c1h,H1,sweep.t,60);
  if(!h)return wait('1H 사전 박스 데이터 공백');
  const a=atr(h,14).at(-1),box=h.slice(-20),hi=Math.max(...box.map(b=>b.h)),lo=Math.min(...box.map(b=>b.l));
  if(!positive(a)||hi-lo<2*a||hi-lo>8*a||!touches(box,'h',hi,.2*a)||!touches(box,'l',lo,.2*a))return wait('반복 지지·저항 박스 미확인');
  const long=sweep.l<lo-.05*a&&sweep.l>=lo-.6*a&&sweep.c>lo&&sweep.c<hi&&x.l>=lo-.05*a&&x.l<=lo+.3*a&&x.c>sweep.h&&x.c>x.o;
  const short=sweep.h>hi+.05*a&&sweep.h<=hi+.6*a&&sweep.c<hi&&sweep.c>lo&&x.h<=hi+.05*a&&x.h>=hi-.3*a&&x.c<sweep.l&&x.c<x.o;
  if(long===short)return wait('박스 이탈 후 복귀·재시험 미충족');
  const s=long?1:-1,dir=long?'LONG':'SHORT',entry=x.c,edge=long?lo:hi,mid=(lo+hi)/2;
  const q=m.slice(0,-2).map(b=>b.q),base=q.every(v=>Number.isFinite(v)&&v>=0)?mean(q):null;
  const volRel=base>0&&Number.isFinite(sweep.q)?sweep.q/base:null;
  if(!(volRel>=1&&Number.isFinite(x.q)&&x.q>=.8*base&&((entry-edge)*s<=.6*a)&&
    (mid-entry)*s>0&&x.h-x.l<=1.5*a))return wait('거래대금·추격·확정봉 조건 미충족');
  const stop=(long?Math.min(sweep.l,x.l):Math.max(sweep.h,x.h))-s*.1*a,risk=(entry-stop)*s;
  if(!positive(stop)||risk<.35*a||risk>2*a)return wait('구조적 손절 거리 미충족');
  const plan=structureTargets({entry,stop,dir,c15,c1h,c4h,now:at,atr1:a,costPct:SIG.costPct,
    obstacles:[{price:mid,source:'1H 확인 박스 중앙'},{price:long?hi:lo,source:'1H 박스 반대편'}]});
  const min=Math.max(opts.minRR??1.2,1.2),t1=plan?.t1;
  if(!t1||t1.netPayoff<min||t1.atrDistance>4)return wait('가까운 구조 목표·비용·거리 미충족');
  const t2=plan.t2?.netPayoff>=min&&plan.t2.atrDistance<=4?plan.t2:null;
  return {status:'CANDIDATE',dir,entry,stop,riskAbs:risk,riskAtr:risk/a,targetModel:'structure-v1',t1,t2,volRel,score:null,
    zoneKey:'RANGE_SWEEP:'+dir+':'+edge.toPrecision(8),triggerT:x.t,triggerCloseT:at,validUntil:at+(opts.validMin??45)*60000,
    stopReason:'박스 복귀 실패·스윕 극값 이탈',evidence:['1H 반복 박스 경계','15m 이탈 후 확정 복귀·재시험']};
}
export function researchVariants(input,opts={}){
  const emaOpts={...opts,minRR:Math.max(opts.minRR??1.2,1.5)};
  const breakout=evaluateSignal(input,opts),emaControl=evaluateEmaPullback(input,emaOpts);
  return {breakoutControl:breakout,breakoutRegime:filterTrend(breakout,input,opts),emaControl,emaRegime:filterTrend(emaControl,input,emaOpts),rangeSweep:rangeSweep(input,opts)};
}
const NAMES=['breakoutControl','breakoutRegime','emaControl','emaRegime','rangeSweep'];
export function regimeStudyStep(previous,inputs,bars,now,opts={}){
  const state=structuredClone(previous??{since:now,books:{},counts:{},last:{},regimes:{}});
  const groups=Object.fromEntries(NAMES.map(n=>[n,[]]));
  for(const input of inputs){
    const t=input.c15?.at(-1)?.t;
    if(!Number.isFinite(t)||t+M15>now||state.last[input.symbol]>=t)continue;
    state.last[input.symbol]=t;
    const r=regime(input.btc1h,input.btc4h,t+M15);
    state.regimes[r]=(state.regimes[r]??0)+1;
    for(const [name,ev] of Object.entries(researchVariants({...input,now},opts))){
      const ema=name.startsWith('ema'),ctx=name==='rangeSweep'?{status:'independent'}:ema?
        (input.setup?{status:'ok',stage:2,dir:input.setup.dir,price:input.setup.price}:{status:'ok',stage:0}):input.a;
      groups[name].push({symbol:input.symbol,c15:input.c15,a:ctx,ev:{...ev,reviewBtcRegime:r},strategy:ema?'ema-pullback':'legacy'});
      const counts=state.counts[name]??={candidate:0,reasons:{}};
      if(ev.status==='CANDIDATE')counts.candidate++;
      else for(const reason of (ev.tags?.length?ev.tags:ev.blockers??[ev.why??'unknown']))counts.reasons[reason]=(counts.reasons[reason]??0)+1;
    }
  }
  // Bound the persisted symbol metadata; old observations are never backfilled.
  state.last=Object.fromEntries(Object.entries(state.last).filter(([,t])=>now-t<7*24*H1));
  for(const name of NAMES){
    const book=normalizePaper(state.books[name]),delta=paperStep(book,{evaluations:groups[name],bars,now});
    const c=state.counts[name]??={candidate:0,reasons:{}};
    c.opened=(c.opened??0)+delta.opened;
    book.open=book.open.filter(t=>{if(now-t.startT<=(PAPER.horizon15+1)*M15)return true;book.gaps++;return false;});
    state.books[name]=book;
  }
  const results={};
  for(const name of NAMES){
    const book=state.books[name],control=state.books[name.startsWith('ema')?'emaControl':name.startsWith('breakout')?'breakoutControl':'rangeSweep'];
    const m=metrics(book,control),p=paperSummary(book,now),w=p.models.wick;
    results[name]={...m,confidence95:[w.ciLo,w.ciHi],profitFactor:w.profitFactor,stopRate:w.stop,targetRate:w.target,verdict:p.verdict};
  }
  return {state,summary:{since:state.since,mode:'research-only',coverage:'existing eligible 15m data only; gaps excluded; no promotion',regimes:state.regimes,counts:state.counts,results}};
}
