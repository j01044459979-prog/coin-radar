// Conservative alert prioritization, NOT a predicted win rate, account exposure or new entry gate.
// Uses only the already collected confirmed data and existing Binance scope.
import { H1,H4,ema,atr } from '../opportunity/indicators.mjs';
import { regime } from './regime-research.mjs';
import { relativeRanks,RS } from './relative-strength.mjs';
import { clusterBootstrap } from '../opportunity/backtest.mjs';
import { M15 } from './evaluate.mjs';

export const ADAPTIVE = Object.freeze({ maxSameDirection:2, windowMs:30*60000, maxApproaches:16, priorityApproaches:2 });
export function adaptiveMode(env={}) {
  return ['on','preview'].includes(env.RADAR_ADAPTIVE_SELECTION) ? env.RADAR_ADAPTIVE_SELECTION : 'off';
}
const direction=dir=>dir==='LONG'?1:dir==='SHORT'?-1:0;
const trendDir=r=>r==='UP'?1:r==='DOWN'?-1:0;
const validSymbol=s=>typeof s==='string'&&/^[A-Z0-9]{1,30}USDT$/.test(s);
const positive=x=>Number.isFinite(x)&&x>0;
const pullbackRoutes=new Set(['pullback','ema-pullback','ind-accum']);
const breakoutRoutes=new Set(['legacy','ind-box','ind-donchian','ind-squeeze']);
const reverseRoutes=new Set(['ind-failed','ind-level','ind-rsi','ind-bollinger','ind-wavetrend','range-sweep']);
// A market-fit preference is a ranking hypothesis, never a substitute for a route's own trigger.
export function marketPreference(strategy,btc,coin,dir){
  const s=direction(dir),b=trendDir(btc),c=trendDir(coin);
  if(!s||btc==='UNKNOWN'||coin==='UNKNOWN')return 0;
  if(b===-s||c===-s)return -1;
  if(strategy==='ind-squeeze'&&(coin==='RANGE'||coin==='MIXED'))return 3;
  if(strategy==='ind-failed'&&(coin==='RANGE'||coin==='MIXED'))return 3;
  if(strategy==='ind-level'&&coin==='RANGE'&&btc==='RANGE')return 3;
  if(pullbackRoutes.has(strategy)&&c===s&&(b===s||btc==='RANGE'))return 3;
  if(breakoutRoutes.has(strategy)&&(c===s||coin==='RANGE'||coin==='MIXED'))return 2;
  if(reverseRoutes.has(strategy)&&coin==='RANGE')return 2;
  return 1;
}
export function qualityFor(symbol,ev,rows,btc1h,btc4h,scope,rankCache=new Map()){
  const at=ev?.triggerCloseT,s=direction(ev?.dir),strategy=ev?.strategy??'legacy';
  const row=rows.find(r=>r.symbol===symbol);
  if(!s||!Number.isFinite(at)||!scope?.has(symbol))return {strategy,btc:'UNKNOWN',coin:'UNKNOWN',fit:'unknown',relative:'unknown',scoreBand:scoreBand(ev?.score)};
  const btc=scope.has('BTCUSDT')?regime(btc1h,btc4h,at):'UNKNOWN',coin=regime(row?.c1h,row?.c4h,at);
  const reversal=reverseRoutes.has(strategy);
  // MIXED is neutral (the strict all-aligned gate yielded zero entries); UNKNOWN is not a confirmation.
  const opposing=trendDir(btc)===-s||trendDir(coin)===-s;
  const fit=opposing?'opposed':btc==='UNKNOWN'||coin==='UNKNOWN'?'unknown':
    reversal?(btc==='RANGE'&&coin==='RANGE'?'aligned':'neutral'):
    (trendDir(btc)===s&&trendDir(coin)===s?'aligned':'neutral');
  const hour=Math.floor(at/H1)*H1;
  if(!rankCache.has(hour))rankCache.set(hour,relativeRanks(rows,btc1h,at,scope));
  const ranks=rankCache.get(hour),rank=ranks.ranked.find(x=>x.symbol===symbol);
  let relative='unknown';
  if(rank&&rank.peers>=RS.minPeers){
    const n=Math.floor(rank.peers*RS.tail);
    // Tied boundaries are not evidence of relative leadership/weakness.
    const strong=rank.rank<=n&&rank.score>ranks.ranked[n]?.score&&rank.e24>0&&rank.e72>0;
    const weak=rank.rank>rank.peers-n&&rank.score<ranks.ranked[rank.peers-n-1]?.score&&rank.e24<0&&rank.e72<0;
    relative=strong?(s>0?'aligned':'opposed'):weak?(s<0?'aligned':'opposed'):'neutral';
  }
  return {strategy,btc,coin,fit,relative,preference:marketPreference(strategy,btc,coin,ev.dir),scoreBand:scoreBand(ev.score)};
}
export const scoreBand=x=>!Number.isFinite(x)?'unknown':x<70?'<70':x<80?'70-79':'>=80';
const fitRank={aligned:2,neutral:1,unknown:0,opposed:-1};
// A robust negative matched cohort should not win purely on a heuristic preference
// within the SAME market-fit class. Never promote opposed/unknown fit or use
// positive evidence as a new gate. Uncertain/missing cohorts remain neutral.
const scoreOf=q=>[fitRank[q?.fit??'unknown'],q?.performance?.tier===-1?-1:0,q?.preference??0,fitRank[q?.relative??'unknown'],q?.performance?.tier??0];
function compareContext(a,b){
  const x=scoreOf(a),y=scoreOf(b);
  for(let i=0;i<x.length;i++)if(x[i]!==y[i])return y[i]-x[i];
  return 0;
}
// Same-symbol alternatives have already cleared their individual entry requirements.
// Preserve the existing route on a qualitative tie or missing context. Experimental
// pilot routes must be excluded by the caller when established alternatives exist.
export function chooseMarketRoute(candidates,fallback,getQuality){
  if(!fallback||candidates.length<2||new Set(candidates.map(e=>e.dir)).size!==1)return fallback;
  const q=new Map(candidates.map(e=>[e,getQuality(e)]));
  if([...q.values()].some(x=>!x||x.fit==='unknown'))return fallback;
  const best=[...candidates].sort((a,b)=>compareContext(q.get(a),q.get(b))||(a===b?0:a===fallback?-1:b===fallback?1:0)||(b.t1?.net??0)-(a.t1?.net??0))[0];
  return best;
}

export const PERFORMANCE = Object.freeze({minN:30,minDays:7,maxN:60,windowMs:30*86400000});
// Same strategy, same direction, same model and exact prior market context, prospective
// paper records only. Recent day-cluster uncertainty and both chronological halves must
// agree. A negative result merely lowers dispatch priority; never blocks or promotes.
export function performanceEvidence(paper,q,ev,now,cache=new Map()){
  if(!q||q.fit==='unknown'||!['next-open','verified-limit'].includes(q.fillModel)||!ev?.targetModel||!Number.isFinite(now)||!Number.isFinite(ev.triggerCloseT))return {tier:0,n:0,days:0,reason:'unmatched'};
  // Historical verified-limit candidates predate the confirmed-delivery cohort.
  // Do not rank on them (or blend the new delivery model with the old one).
  if(q.fillModel==='verified-limit')return {tier:0,n:0,days:0,reason:'delivery-model-under-observation'};
  const at=Math.min(now,ev.triggerCloseT);
  const key=[q.strategy,ev.dir,ev.targetModel,q.btc,q.coin,q.fillModel,at].join(':');
  if(cache.has(key))return cache.get(key);
  const rows=(q.strategy.startsWith('ind-')?paper?.independent?.closed:paper?.closed)??[];
  const seen=new Set();
  const matched=rows.filter(t=>{
    const p=t.selectionQuality,r=t.res?.wick,exit=t.reviewBars?.[1]*M15;
    return p?.strategy===q.strategy&&p.btc===q.btc&&p.coin===q.coin&&p.fillModel===q.fillModel&&(!t.fillModel||t.fillModel===p.fillModel)&&t.dir===ev.dir&&t.targetModel===ev.targetModel&&
      t.riskModel==='entry-price-v2'&&['stop','target','time'].includes(r?.kind)&&Number.isFinite(r.net)&&Number.isFinite(r.netStress)&&
      Number.isFinite(t.t)&&t.t>=at-PERFORMANCE.windowMs&&t.t<at&&Number.isFinite(exit)&&exit>t.t&&exit<=at&&typeof t.id==='string'&&t.id.length>0;
  }).sort((a,b)=>a.reviewBars[1]-b.reviewBars[1]||a.t-b.t)
    .filter(t=>!seen.has(t.id)&&seen.add(t.id)).slice(-PERFORMANCE.maxN);
  const n=matched.length,days=new Set(matched.map(t=>Math.floor(t.t/86400000))).size;
  const out={tier:0,n,days,reason:'insufficient'};
  if(n>=PERFORMANCE.minN&&days>=PERFORMANCE.minDays){
    const avg=(a,k)=>a.reduce((v,t)=>v+t.res.wick[k],0)/a.length;
    const halves=[matched.slice(0,Math.floor(n/2)),matched.slice(Math.floor(n/2))];
    const net=clusterBootstrap(matched,t=>t.res.wick.net,{iters:400});
    const stress=clusterBootstrap(matched,t=>t.res.wick.netStress,{iters:400});
    const positive=net.lo>0&&stress.lo>0&&halves.every(a=>avg(a,'net')>0&&avg(a,'netStress')>0);
    const negative=net.hi<0&&stress.hi<0&&halves.every(a=>avg(a,'net')<0&&avg(a,'netStress')<0);
    Object.assign(out,{tier:positive?1:negative?-1:0,reason:positive?'positive':negative?'negative':'uncertain',meanNetR:net.mean,meanStressR:stress.mean});
  }
  cache.set(key,out);return out;
}

export function prioritize(items,qualities,{gateScore=null}={}){
  return [...items].sort((a,b)=>{
    const x=qualities.get(a),y=qualities.get(b);
    return compareContext(x,y)||
      (gateScore?gateScore(b)-gateScore(a):0)||
      (b.rr??0)-(a.rr??0)||
      (x?.strategy??'legacy').localeCompare(y?.strategy??'legacy')||(b.score??0)-(a.score??0)||a.symbol.localeCompare(b.symbol);
  });
}

// Existing state records confirmed/assumed *alerts*, never real filled positions.
// Count unique symbols over rolling 30 min, across channels and slots. An uncertain
// inflight candidate is conservatively treated as an alert; a retry of itself is allowed.
export function recentAlerts(sg,now){
  const out=[];
  for(const book of [sg?.coins,sg?.emaCoins])for(const [symbol,c] of Object.entries(book??{}))
    if(validSymbol(symbol)&&direction(c?.dir)&&Number.isFinite(c.alertedAt)&&c.alertedAt>0&&c.alertedAt<=now&&now-c.alertedAt<ADAPTIVE.windowMs)
      out.push({symbol,dir:c.dir,id:c.id,at:c.alertedAt});
  const p=sg?.inflight,m=typeof p?.key==='string'&&/^([A-Z0-9]+USDT):(LONG|SHORT):.*:candidate$/.exec(p.key);
  if(m&&Number.isFinite(p.at)&&p.at<=now&&now-p.at<ADAPTIVE.windowMs)
    out.push({symbol:m[1],dir:m[2],id:p.key.slice(0,-10),at:p.at});
  return out;
}
export function capDirection(items,sg,now,limit=ADAPTIVE.maxSameDirection){
  const recent=recentAlerts(sg,now),selected=[],held=[];
  for(const i of items){
    const dir=i.event?.ev?.dir,id=i.event?.id;
    if(!direction(dir)){held.push(i);continue;}
    const others=[...recent,...selected.map(x=>({symbol:x.symbol,dir:x.event.ev.dir,id:x.event.id}))].filter(x=>x.id!==id);
    if(others.some(x=>x.symbol===i.symbol)||new Set(others.filter(x=>x.dir===dir).map(x=>x.symbol)).size>=limit)held.push(i);
    else selected.push(i);
  }
  return {selected,held};
}

function closed(raw,tf,at,n){
  const end=Math.floor(at/tf)*tf,b=(raw??[]).filter(x=>x?.t+tf<=at).slice(-n);
  return b.length===n&&b.every((x,i)=>x.t===end-(n-i)*tf&&[x.o,x.h,x.l,x.c].every(positive)&&x.l<=Math.min(x.o,x.c)&&x.h>=Math.max(x.o,x.c))?b:null;
}
// One-hour pre-touch watch: trend agrees, price approaches EMA20, but last four
// candles have NOT touched its 0.5 ATR zone. No entry price/stop/target or push.
export function earlyApproach(row,now){
  const h=closed(row.c1h,H1,now,60),f=closed(row.c4h,H4,now,60);
  if(!h||!f)return null;
  const p=h.map(x=>x.c),q=f.map(x=>x.c),fast=ema(p,20).at(-1),slow=ema(p,50).at(-1),f20=ema(q,20).at(-1),f50=ema(q,50).at(-1),a=atr(h,14).at(-1);
  if(![fast,slow,f20,f50,a].every(positive))return null;
  const x=h.at(-1),prev=h.at(-2),s=fast>slow&&f20>f50&&x.c>slow&&q.at(-1)>f50?1:
    fast<slow&&f20<f50&&x.c<slow&&q.at(-1)<f50?-1:0;
  if(!s)return null;
  const gap=(x.c-fast)*s/a;
  if(gap<.5||gap>1.6||(prev.c-x.c)*s<=0||h.slice(-4).some(b=>b.l<=fast+.5*a&&b.h>=fast-.5*a))return null;
  return {symbol:row.symbol,dir:s>0?'LONG':'SHORT',asOf:x.t+H1,ema20:fast,gapAtr:gap};
}
export function approachUpdate(previous,rows,now,scope){
  const out=Object.fromEntries(Object.entries(previous??{}).filter(([sym,x])=>scope?.has(sym)&&validSymbol(sym)&&Number.isFinite(x?.asOf)&&x.asOf<=now&&now-x.asOf<H1));
  for(const row of rows){
    if(!scope?.has(row.symbol)||!row.c1h||!row.c4h)continue;
    const x=earlyApproach(row,now);
    if(x)out[row.symbol]=x;else delete out[row.symbol];
  }
  return Object.fromEntries(Object.entries(out).sort((a,b)=>a[1].gapAtr-b[1].gapAtr||a[0].localeCompare(b[0])).slice(0,ADAPTIVE.maxApproaches));
}
export function approachSymbols(sg,now){
  return Object.values(sg?.adaptive?.approaches??{}).filter(x=>validSymbol(x?.symbol)&&Number.isFinite(x.asOf)&&now>=x.asOf&&now-x.asOf<H1)
    .sort((a,b)=>a.gapAtr-b.gapAtr||a.symbol.localeCompare(b.symbol)).slice(0,ADAPTIVE.priorityApproaches).map(x=>x.symbol);
}

// Forward-only score calibration: stratify within book/strategy and direction;
// never mix score scales or convert condition points into a claimed probability.
export function calibration(paper){
  const result={};
  for(const [book,records] of [['primary',paper?.closed],['independent',paper?.independent?.closed]]){
    const data={};
    for(const t of records??[]){
      const q=t.selectionQuality,r=t.res?.wick;
      if(!q||!Number.isFinite(r?.net)||!Number.isFinite(r?.netStress))continue;
      const k=q.strategy+':'+t.dir,b=data[k]??={score:{},regimeFit:{},relative:{}};
      for(const [dim,value] of [['score',q.scoreBand],['regimeFit',q.fit],['relative',q.relative]]){
        const s=b[dim][value]??={n:0,wins:0,net:0,stress:0};
        s.n++;s.wins+=Number(r.net>0);s.net+=r.net;s.stress+=r.netStress;
      }
    }
    result[book]=Object.fromEntries(Object.entries(data).map(([k,b])=>[k,Object.fromEntries(Object.entries(b).map(([dim,bins])=>[dim,Object.fromEntries(Object.entries(bins).map(([label,s])=>[label,{n:s.n,wins:s.wins,winRate:s.wins/s.n,meanNetR:s.net/s.n,meanStressR:s.stress/s.n,provisional:true}]))]))]));
  }
  return result;
}

// Narrow live alert safety guard, not a profitable entry model. It holds only
// new alerts with confirmed dual 1H/4H opposition AND opposite relative leadership.
// Missing data, range/mixed, and an isolated opposition remain eligible.
export const CONTEXT_GUARD = 'dual-opposed-relative-v1';
export function contextGuardMode(env={},adaptive=adaptiveMode(env)){
  const mode=['on','preview'].includes(env.RADAR_CONTEXT_GUARD)?env.RADAR_CONTEXT_GUARD:'off';
  return adaptive==='off'?'off':adaptive==='preview'&&mode==='on'?'preview':mode;
}
export function contextGuardAssessment(q,dir,limited=false){
  const s=direction(dir);
  if(limited||!s||!q||!['UP','DOWN','MIXED','RANGE'].includes(q.btc)||!['UP','DOWN','MIXED','RANGE'].includes(q.coin))return 'unknown';
  if(trendDir(q.btc)!==-s||trendDir(q.coin)!==-s)return 'clear';
  if(q.relative==='opposed')return 'hold';
  if(q.relative==='aligned'||q.relative==='neutral')return 'dual-opposed-unconfirmed';
  return 'unknown';
}
// The caller supplies a still-valid in-flight key; do not interfere with the
// existing ambiguous-delivery retry/assumption path or with position management.
export function guardCandidates(items,qualities,mode,inflightKey=null){
  const wouldHold=mode==='off'?[]:items.filter(i=>qualities.get(i)?.guardRule===CONTEXT_GUARD&&qualities.get(i)?.guardAssessment==='hold'&&i.event?.id+':candidate'!==inflightKey);
  const held=mode==='on'?wouldHold:[];
  const set=new Set(held);
  return {eligible:items.filter(i=>!set.has(i)),wouldHold,held};
}

// Forward-only diagnostic, split by original strategy, side, target/fill model
// and guarded/clear/unknown group. Do not treat old records as hypothetical holds.
// A selected verified-limit record is NOT a matched next-open control.
export function contextCalibration(paper,now){
  const result={};
  for(const [book,records] of [['primary',paper?.closed],['independent',paper?.independent?.closed]]){
    const seen=new Set(),bins={};
    for(const t of records??[]){
      const q=t.selectionQuality,r=t.res?.wick,exit=t.reviewBars?.[1]*M15;
      if(q?.guardRule!==CONTEXT_GUARD||!['hold','clear','unknown','dual-opposed-unconfirmed'].includes(q.guardAssessment)||
        !['next-open','verified-limit'].includes(q.fillModel)||(t.fillModel&&t.fillModel!==q.fillModel)||!t.targetModel||t.riskModel!=='entry-price-v2'||
        !direction(t.dir)||!['stop','target','time'].includes(r?.kind)||!Number.isFinite(r.net)||!Number.isFinite(r.netStress)||
        typeof t.id!=='string'||!t.id||seen.has(t.id)||!Number.isFinite(t.t)||!Number.isFinite(exit)||
        exit<=t.t||exit>now||t.t<now-PERFORMANCE.windowMs)continue;
      seen.add(t.id);
      const k=[q.strategy,t.dir,t.targetModel,q.fillModel].join(':');
      const b=bins[k]??={guard:{},score:{}};
      for(const [dim,label] of [['guard',q.guardAssessment],['score',q.scoreBand??'unknown']]){
        const x=b[dim][label]??={n:0,wins:0,sum:0,stress:0,days:new Set()};
        x.n++;x.wins+=Number(r.net>0);x.sum+=r.net;x.stress+=r.netStress;x.days.add(Math.floor(t.t/86400000));
      }
    }
    result[book]=Object.fromEntries(Object.entries(bins).map(([k,b])=>[k,Object.fromEntries(Object.entries(b).map(([dim,labels])=>[dim,Object.fromEntries(Object.entries(labels).map(([l,x])=>[l,{n:x.n,days:x.days.size,wins:x.wins,winRate:x.wins/x.n,meanNetR:x.sum/x.n,meanStressR:x.stress/x.n,smallSample:x.n<PERFORMANCE.minN||x.days.size<PERFORMANCE.minDays}]))]))]));
  }
  return {rule:CONTEXT_GUARD,windowDays:30,mode:'diagnostic-only; no automatic score changes or promotion',cohorts:result};
}

// Comparable, forward paper-only score audit. Unlike the historical mixed-model
// calibration, each book/route/side/target/fill model has its own denominator.
// Retained observations are not necessarily representative of all signals.
export function matchedRouteCalibration(paper,now){
  const result={};
  for(const [book,records] of [['primary',paper?.closed],['independent',paper?.independent?.closed]]){
    const seen=new Set(),groups={},excluded={invalid:0,duplicate:0,outsideWindow:0};
    for(const t of records??[]){
      const q=t.selectionQuality,r=t.res?.wick,exit=t.reviewBars?.[1]*M15;
      if(!q||typeof q.strategy!=='string'||!q.strategy||!direction(t.dir)||
        !['next-open','verified-limit'].includes(q.fillModel)||(t.fillModel&&t.fillModel!==q.fillModel)||typeof t.targetModel!=='string'||!t.targetModel||
        t.riskModel!=='entry-price-v2'||!['stop','target','time'].includes(r?.kind)||
        !Number.isFinite(r.net)||!Number.isFinite(r.netStress)||typeof t.id!=='string'||!t.id||
        !Number.isFinite(t.t)||!Number.isFinite(exit)||exit<=t.t){excluded.invalid++;continue;}
      if(!Number.isFinite(now)||exit>now||t.t<now-PERFORMANCE.windowMs){excluded.outsideWindow++;continue;}
      if(seen.has(t.id)){excluded.duplicate++;continue;}seen.add(t.id);
      const k=[q.strategy,t.dir,t.targetModel,q.fillModel].join(':');
      (groups[k]??=[]).push(t);
    }
    const summarize=rows=>{
      const n=rows.length,days=new Set(rows.map(t=>Math.floor(t.t/86400000))).size;
      const net=rows.map(t=>t.res.wick.net),stress=rows.map(t=>t.res.wick.netStress);
      const sum=net.reduce((a,b)=>a+b,0),wins=net.filter(v=>v>0).length;
      const grossWin=net.filter(v=>v>0).reduce((a,b)=>a+b,0),grossLoss=-net.filter(v=>v<0).reduce((a,b)=>a+b,0);
      let equity=0,peak=0,drawdown=0;
      for(const t of [...rows].sort((a,b)=>a.reviewBars[1]-b.reviewBars[1]||a.id.localeCompare(b.id))){equity+=t.res.wick.net;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,peak-equity);}
      return {n,days,wins,winRate:wins/n,meanNetR:sum/n,meanStressR:stress.reduce((a,b)=>a+b,0)/n,
        profitFactor:grossLoss>0?grossWin/grossLoss:null,closedSequenceDrawdownR:drawdown,
        smallSample:n<PERFORMANCE.minN||days<PERFORMANCE.minDays};
    };
    const cohorts={};
    for(const [key,rows] of Object.entries(groups)){
      const score={};for(const t of rows){const label=['<70','70-79','>=80'].includes(t.selectionQuality.scoreBand)?t.selectionQuality.scoreBand:'unknown';(score[label]??=[]).push(t);}
      cohorts[key]={all:summarize(rows),score:Object.fromEntries(Object.entries(score).map(([k,v])=>[k,summarize(v)]))};
    }
    result[book]={retained:records?.length??0,accepted:seen.size,excluded,cohorts};
  }
  return {windowDays:30,mode:'diagnostic-only; retained paper, matched models; no promotion',books:result};
}

