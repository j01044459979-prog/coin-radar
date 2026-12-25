import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptiveMode, qualityFor, marketPreference, chooseMarketRoute, performanceEvidence, prioritize, capDirection, earlyApproach, approachUpdate, approachSymbols, calibration, contextGuardMode, contextGuardAssessment, guardCandidates, contextCalibration, matchedRouteCalibration, CONTEXT_GUARD, ADAPTIVE } from '../signal/adaptive-selection.mjs';
import { crossCandidate,crossStudyStep } from '../signal/cross-study.mjs';
import { H1,H4 } from '../opportunity/indicators.mjs';
import { evaluateSignal,M15 } from '../signal/evaluate.mjs';
import { openTrade,advanceTrade,closedRecord } from '../signal/paper.mjs';
import { signalStep } from '../signal/step.mjs';
import { mkA,mk15,NOW,oppState,sender,collectors } from './signal-fixture.mjs';

const item=(symbol,dir='LONG',score=80,rr=2)=>({symbol,score,rr,event:{id:symbol+':'+dir+':X:1',ev:{dir}}});
const at=H4*100000+M15+60000;
function frame(tf,drift=0,last=100,n=100,when=at){
  const end=Math.floor(when/tf)*tf;
  return Array.from({length:n},(_,i)=>{const c=last+(i-n+1)*drift;return {t:end-(n-i)*tf,o:c,h:c+.4,l:c-.4,c,q:1e6};});
}
const mirror=b=>b.map(x=>({...x,o:200-x.o,h:200-x.l,l:200-x.h,c:200-x.c}));

test('priority uses context before scores, does not compare unrelated strategy scores; off is explicit',()=>{
 const l=[item('AUSDT','LONG',99,3),item('BUSDT','LONG',60,2),item('CUSDT','SHORT',90,4)];
 const q=new Map([[l[0],{fit:'opposed',relative:'aligned',strategy:'a'}],[l[1],{fit:'aligned',relative:'neutral',strategy:'b'}],[l[2],{fit:'neutral',relative:'aligned',strategy:'c'}]]);
 assert.deepEqual(prioritize(l,q).map(x=>x.symbol),['BUSDT','CUSDT','AUSDT']);
 assert.equal(adaptiveMode({}),'off');assert.equal(adaptiveMode({RADAR_ADAPTIVE_SELECTION:'preview'}),'preview');
 assert.deepEqual(l.map(x=>x.symbol),['AUSDT','BUSDT','CUSDT']);
});
test('quality uses contemporaneous eligible peer sample, unknown or opposing are not classified as aligned',()=>{
 const scope=new Set(['BTCUSDT']),rows=[];
 for(let i=0;i<15;i++){const symbol='X'+i+'USDT',drift=(i-7)*.04;scope.add(symbol);rows.push({symbol,c1h:frame(H1,drift),c4h:frame(H4,drift)});}
 const btc1=frame(H1,.2),btc4=frame(H4,.2);
 const e={dir:'LONG',strategy:'ind-box',triggerCloseT:Math.floor(at/M15)*M15,score:77};
 const strong=qualityFor('X14USDT',e,rows,btc1,btc4,scope);
 const weak=qualityFor('X0USDT',e,rows,btc1,btc4,scope);
 assert.equal(strong.fit,'aligned');assert.equal(weak.fit,'opposed');assert.equal(strong.scoreBand,'70-79');
 assert.equal(qualityFor('FAKEUSDT',e,rows,btc1,btc4,scope).fit,'unknown');
 assert.equal(qualityFor('X14USDT',e,rows,[],btc4,scope).relative,'unknown');
 const future=[...btc1,{t:Math.floor(at/H1)*H1,o:1,h:10000,l:1,c:1000,q:1e9}];
 assert.deepEqual(qualityFor('X14USDT',e,rows,future,btc4,scope),strong);
});
test('rolling cap spans both channels, slots, closed alerts; dedup symbol and allow opposite directions',()=>{
 const state={coins:{AUSDT:{dir:'LONG',id:'A',alertedAt:at-16*60000,status:'closed'}},emaCoins:{AUSDT:{dir:'LONG',id:'B',alertedAt:at-15*60000}}};
 const a=item('AUSDT'),b=item('BUSDT'),c=item('CUSDT'),s=item('DUSDT','SHORT');
 const r=capDirection([a,b,c,s],JSON.parse(JSON.stringify(state)),at);
 assert.deepEqual(r.selected,[b,s]);assert.deepEqual(r.held,[a,c]);
 assert.equal(capDirection([b,c],state,at+ADAPTIVE.windowMs).selected.length,2);
 assert.equal(capDirection([a,b,c],{},at).selected.length,2);
});
test('uncertain inflight counts toward cap but its own retry is permitted',()=>{
 const a=item('AUSDT'),b=item('BUSDT'),c=item('CUSDT');
 const sg={inflight:{key:a.event.id+':candidate',at:at-60000},coins:{BUSDT:{dir:'LONG',id:'B',alertedAt:at-60000}}};
 const r=capDirection([a,b,c],sg,at);
 assert.deepEqual(r.selected,[a]);assert.deepEqual(r.held,[b,c]);
});
test('early pre-touch observation excludes touched, countertrend, invalid/future and unlisted rows; expires and bounded watch',()=>{
 // Rising hourly price normally sits several ATR over EMA20. Lower the latest close towards EMA20
 // but keep lows above the EMA+0.5ATR touch zone.
 const h=frame(H1,.16,100),f=frame(H4,.21,100);
 const x=h.at(-1);Object.assign(x,{o:99.6,c:99.35,h:99.7,l:99.25});
 const row={symbol:'TESTUSDT',c1h:h,c4h:f};
 const got=earlyApproach(row,at);
 assert.ok(got,JSON.stringify(got));assert.equal(got.dir,'LONG');assert.ok(got.gapAtr>=.5&&got.gapAtr<=1.6);
 assert.equal(earlyApproach({...row,c1h:mirror(h),c4h:mirror(f)},at).dir,'SHORT');
 const touched=structuredClone(row);touched.c1h.at(-1).l=97;assert.equal(earlyApproach(touched,at),null);
 assert.equal(earlyApproach({...row,c1h:h.slice(0,-1)},at),null);
 const scoped=approachUpdate({},[row],at,new Set([row.symbol]));assert.equal(Object.keys(scoped).length,1);
 assert.deepEqual(approachSymbols({adaptive:{approaches:scoped}},at),[row.symbol]);
 assert.deepEqual(approachUpdate(scoped,[],at+H1,new Set([row.symbol])),{});
 assert.deepEqual(approachUpdate({},[row],at,new Set()),{});
});
test('calibration keeps strategy and direction separate and does not backfill legacy outcomes',()=>{
 const base={dir:'LONG',res:{wick:{net:2,netStress:1.9}},selectionQuality:{strategy:'ema-pullback',scoreBand:'70-79',relative:'neutral',fit:'aligned'}};
 const other={...base,dir:'SHORT',res:{wick:{net:-1,netStress:-1.1}}};
 const paper={closed:[base,other,{dir:'LONG',res:{wick:{net:9,netStress:9}}}],independent:{closed:[base]}};
 const result=calibration(paper);assert.equal(result.primary['ema-pullback:LONG'].score['70-79'].n,1);
 assert.equal(result.primary['ema-pullback:SHORT'].score['70-79'].winRate,0);
 assert.equal(result.independent['ema-pullback:LONG'].relative.neutral.meanNetR,2);
 const ev={...evaluateSignal({a:mkA(),c15:mk15(),now:NOW}),selectionQuality:base.selectionQuality};
 const t=openTrade('ETHUSDT',ev,NOW);
 advanceTrade(t,[{t:t.startT,o:ev.entry,h:ev.entry+.1,l:ev.stop-1,c:ev.stop-1,q:1}]);
 assert.deepEqual(closedRecord(t).selectionQuality,{...base.selectionQuality,fillModel:'next-open'});
});
test('Hull/MACD forward research: real structure target, directional symmetric, low volume/wrong input rejected',()=>{
 const h=frame(H1,.16,99.5),f=frame(H4,.21,99.5),m=mk15({closeT:Math.floor(at/M15)*M15,level:100.0,a1:.8,volLast:2000,lastClose:100.14,lastOpen:99.84});
 f[40].h=102.5;
 const signal={at:Math.floor(at/H4)*H4,signals:{Hull:1,MACD:1}};
 const input={c1h:h,c4h:f,c15:m};
 for(const name of ['Hull','MACD']){
   const e=crossCandidate(input,signal,name,at);
   assert.equal(e.status,'CANDIDATE',JSON.stringify(e));assert.ok(e.triggerCloseT>at&&e.t1.netPayoff>=1.2&&e.t1.structure);
   const rev=crossCandidate({c1h:mirror(h),c4h:mirror(f),c15:mirror(m)},{...signal,signals:{Hull:-1,MACD:-1}},name,at);
   assert.equal(rev.status,'CANDIDATE',JSON.stringify(rev));assert.equal(rev.dir,'SHORT');
   const low=structuredClone(input);low.c15.at(-1).q=1;assert.equal(crossCandidate(low,signal,name,at).status,'WAIT');
   assert.equal(crossCandidate(input,signal,name,at,{minRR:100}).status,'WAIT');
 }
 const r=crossStudyStep(null,[{...input,symbol:'AAAUSDT'}],{AAAUSDT:m},at,new Set());
 assert.equal(r.summary.evaluated,0);assert.equal(r.summary.results.Hull.n,0);
});
test('pipeline cap on, preview and off: unchanged collection and paper baseline, only live dispatch differs',async()=>{
 const symbols=['AUSDT','BUSDT','CUSDT','DUSDT'],results=[];
 for(const mode of ['off','preview','on']){
   const state=oppState(symbols),sd=sender(),calls=[];
   const r=await signalStep({now:NOW,state,scanAll:true,force:true,send:sd.send,save:async()=>{},
     env:{RADAR_SIGNAL:'on',RADAR_SIGNAL_PAPER:'on',RADAR_ADAPTIVE_SELECTION:mode,RADAR_RELATIVE_STRENGTH:'off',RADAR_FAILURE_REVIEW:'off',RADAR_MOMENTUM_5M:'off'},
     getScope:async()=>new Set(symbols),analyze:()=>mkA(),...collectors({symbols,calls})});
   results.push({r,state,sd,calls});
 }
 assert.deepEqual(results[0].calls,results[1].calls);assert.deepEqual(results[0].calls,results[2].calls);
 assert.equal(results[0].sd.sent.length,4);assert.equal(results[1].sd.sent.length,4);assert.equal(results[2].sd.sent.length,2);
 assert.equal(results[2].r.adaptive.held,2);assert.equal(results[1].r.adaptive.wouldHold,2);
 assert.equal(results[0].state.signal.paper.open.length,results[2].state.signal.paper.open.length);
 assert.equal(results[2].r.adaptive.crossStudy.mode,'research-only; no promotion');
});

test('market-specific priority is symmetric, requires known context and retains the established route on ties',()=>{
 for(const [trend,dir] of [['UP','LONG'],['DOWN','SHORT']]){
  assert.ok(marketPreference('pullback',trend,trend,dir)>marketPreference('ind-box',trend,trend,dir));
  assert.ok(marketPreference('ind-squeeze','RANGE','MIXED',dir)>marketPreference('ind-box','RANGE','MIXED',dir));
  assert.ok(marketPreference('ind-level','RANGE','RANGE',dir)>marketPreference('pullback','RANGE','RANGE',dir));
  assert.ok(marketPreference('ind-failed','RANGE','MIXED',dir)>marketPreference('ind-donchian','RANGE','MIXED',dir));
  assert.equal(marketPreference('pullback','UNKNOWN',trend,dir),0);
  const orig={strategy:'legacy',dir,t1:{net:4}},alt={strategy:'pullback',dir,t1:{net:2}};
  const q=e=>({fit:'aligned',relative:'neutral',preference:marketPreference(e.strategy,trend,trend,dir)});
  assert.equal(chooseMarketRoute([orig,alt],orig,q),alt);
  assert.equal(chooseMarketRoute([orig,alt],orig,()=>({fit:'unknown'})),orig);
  assert.equal(chooseMarketRoute([orig,alt],orig,()=>({fit:'aligned',preference:2})),orig);
  assert.equal(chooseMarketRoute([orig,{...alt,dir:dir==='LONG'?'SHORT':'LONG'}],orig,q),orig);
 }
});

test('paper evidence uses only completed same route/direction/model/regime rows with seven days and 30 cases',()=>{
 const now=Date.UTC(2026,11,21),day=86400000;
 const q={strategy:'ind-squeeze',btc:'RANGE',coin:'MIXED',fit:'neutral',fillModel:'next-open'};
 const ev={dir:'LONG',targetModel:'structure-v1',triggerCloseT:now};
 const rec=(i,net=1.3)=>{const t=now-(10-Math.floor(i/4))*day+(i%4)*M15;return {
  id:'x'+i,t,reviewBars:[t/M15,t/M15+1],dir:'LONG',targetModel:'structure-v1',riskModel:'entry-price-v2',
  selectionQuality:q,res:{wick:{kind:net>0?'target':'stop',net,netStress:net-.2}}
 };};
 const rows=Array.from({length:32},(_,i)=>rec(i));
 const wrong=[{...rec(40),id:'future',reviewBars:[(now-day)/M15,now/M15+1]},{...rec(5),id:'short',dir:'SHORT'},{...rec(7),id:'oldmodel',targetModel:'legacy'},{...rec(9),id:'other',selectionQuality:{...q,coin:'UP'}},{...rec(11),id:'oldrisk',riskModel:'old'},{...rec(13),id:'differentfill',selectionQuality:{...q,fillModel:'verified-limit'}},{...rec(12),id:'noclose',reviewBars:undefined},rows[0]];
 const calc=records=>performanceEvidence({independent:{closed:records}},q,ev,now);
 assert.equal(calc([...rows,...wrong]).n,32);
 assert.equal(calc(rows).tier,1);
 assert.equal(performanceEvidence({independent:{closed:rows}},{...q,fillModel:'verified-limit'},ev,now).reason,'delivery-model-under-observation');
 assert.equal(calc(rows.slice(0,29)).tier,0);
 assert.equal(calc(rows.map((r,i)=>rec(i,-1.2))).tier,-1);
 assert.equal(calc(rows.map((r,i)=>rec(i,i<16?2:-1))).tier,0);
 assert.equal(performanceEvidence({closed:rows},q,ev,now).tier,0);
 const unknown={...q,fit:'unknown'};
 assert.equal(performanceEvidence({independent:{closed:rows}},unknown,ev,now).tier,0);
});

test('narrow guard is symmetric, requires both confirmed opposing regimes and adverse relative rank',()=>{
 for(const [dir,opp,aligned] of [['LONG','DOWN','UP'],['SHORT','UP','DOWN']]){
  const q={btc:opp,coin:opp,relative:'opposed'};
  assert.equal(contextGuardAssessment(q,dir),'hold');
  assert.equal(contextGuardAssessment(q,dir,true),'unknown');
  assert.equal(contextGuardAssessment({...q,relative:'unknown'},dir),'unknown');
  assert.equal(contextGuardAssessment({...q,relative:'neutral'},dir),'dual-opposed-unconfirmed');
  assert.equal(contextGuardAssessment({...q,relative:'aligned'},dir),'dual-opposed-unconfirmed');
  assert.equal(contextGuardAssessment({...q,coin:aligned},dir),'clear');
  assert.equal(contextGuardAssessment({...q,coin:'RANGE'},dir),'clear');
  assert.equal(contextGuardAssessment({...q,btc:'MIXED'},dir),'clear');
  assert.equal(contextGuardAssessment({...q,btc:'UNKNOWN'},dir),'unknown');
 }
 assert.equal(contextGuardMode({RADAR_CONTEXT_GUARD:'on',RADAR_ADAPTIVE_SELECTION:'on'}),'on');
 assert.equal(contextGuardMode({RADAR_CONTEXT_GUARD:'on',RADAR_ADAPTIVE_SELECTION:'preview'}),'preview');
 assert.equal(contextGuardMode({RADAR_CONTEXT_GUARD:'on'}),'off');
 assert.equal(contextGuardMode({RADAR_CONTEXT_GUARD:'off',RADAR_ADAPTIVE_SELECTION:'on'}),'off');
});
test('new guard only removes tagged entry candidates before the cap, preview/off and inflight retry preserved',()=>{
 const a=item('AUSDT'),b=item('BUSDT'),c=item('CUSDT','SHORT');
 const q=new Map([[a,{guardRule:CONTEXT_GUARD,guardAssessment:'hold'}],[b,{guardRule:CONTEXT_GUARD,guardAssessment:'clear'}],[c,{guardAssessment:'hold'}]]);
 assert.deepEqual(guardCandidates([a,b,c],q,'on'),{eligible:[b,c],held:[a],wouldHold:[a]});
 assert.deepEqual(guardCandidates([a,b,c],q,'preview'),{eligible:[a,b,c],held:[],wouldHold:[a]});
 assert.deepEqual(guardCandidates([a,b,c],q,'off'),{eligible:[a,b,c],held:[],wouldHold:[]});
 assert.deepEqual(guardCandidates([a,b,c],q,'on',a.event.id+':candidate').eligible,[a,b,c]);
});
test('new diagnostic calibration excludes old, future, duplicate and invalid outcomes, splits both fill and target models',()=>{
 const now=Date.UTC(2026,11,25),t=now-10*M15;
 const q={strategy:'ind-level',guardRule:CONTEXT_GUARD,guardAssessment:'hold',scoreBand:'>=80',fillModel:'next-open'};
 const a={id:'a',dir:'LONG',t,reviewBars:[t/M15,t/M15+1],riskModel:'entry-price-v2',targetModel:'structure-v1',selectionQuality:q,res:{wick:{kind:'stop',net:-1.1,netStress:-1.2}}};
 const b={...a,id:'b',selectionQuality:{...q,fillModel:'verified-limit',guardAssessment:'clear'}};
 const c={...a,id:'c',targetModel:'legacy'};
 const future={...a,id:'future',reviewBars:[t/M15,now/M15+1]};
 const old={...a,id:'old',selectionQuality:{...q,guardRule:undefined}};
 const invalid={...a,id:'invalid',res:{wick:{kind:'unfilled',net:0,netStress:0}}};
 const got=contextCalibration({closed:[a],independent:{closed:[a,a,b,c,future,old,invalid]}},now).cohorts;
 assert.equal(got.primary['ind-level:LONG:structure-v1:next-open'].guard.hold.n,1);
 assert.equal(got.independent['ind-level:LONG:structure-v1:next-open'].guard.hold.n,1);
 assert.equal(got.independent['ind-level:LONG:structure-v1:next-open'].score['>=80'].meanNetR,-1.1);
 assert.equal(got.independent['ind-level:LONG:structure-v1:verified-limit'].guard.clear.n,1);
 assert.equal(got.independent['ind-level:LONG:legacy:next-open'].guard.hold.smallSample,true);
});
test('signal pipeline guard holds confirmed adverse new entry, but keeps paper candidate and collection intact',async()=>{
 const symbol='TESTUSDT',peers=Array.from({length:14},(_,i)=>'P'+i+'USDT'),symbols=[symbol,...peers,'BTCUSDT'];
 const target1=frame(H1,-.5,100,100,NOW),target4=frame(H4,-.5,100,100,NOW);
 const btc1=frame(H1,-.13,100,100,NOW),btc4=frame(H4,-.13,100,100,NOW);
 const coins=Object.fromEntries(symbols.map((sym,i)=>[sym.replace(/USDT$/,'-USDT-SWAP'),{
  symbol:sym,status:'fresh',c1h:sym===symbol?target1:sym==='BTCUSDT'?btc1:frame(H1,.05+i*.01,100,100,NOW),
  c4h:sym===symbol?target4:sym==='BTCUSDT'?btc4:frame(H4,.05+i*.01,100,100,NOW)}]));
 const results=[];
 for(const mode of ['off','preview','on']){
  const state=oppState(symbols),sd=sender(),calls=[];
  const collectHour=async({ids})=>{calls.push(['hour',ids]);return {coins,btc1h:btc1,btc4h:btc4,calls:symbols.length*2};};
  const r=await signalStep({now:NOW,state,scanAll:true,force:true,send:sd.send,save:async()=>{},
   env:{RADAR_SIGNAL:'on',RADAR_SIGNAL_PAPER:'on',RADAR_ADAPTIVE_SELECTION:'on',RADAR_CONTEXT_GUARD:mode,RADAR_EMA_PULLBACK:'off',RADAR_INDEPENDENT_ENTRY:'off',RADAR_RELATIVE_STRENGTH:'off',RADAR_FAILURE_REVIEW:'off',RADAR_MOMENTUM_5M:'off'},
   getScope:async()=>new Set(symbols),analyze:h=>h===target1?mkA():mkA({stage:0}),...collectors({symbols,calls}),collectHour});
  results.push({r,state,sd,calls});
 }
 assert.equal(results[0].sd.sent.length,1);
 assert.equal(results[1].sd.sent.length,1);
 assert.equal(results[1].r.contextGuard.wouldHold,1);
 assert.equal(results[2].sd.sent.length,0);
 assert.equal(results[2].r.contextGuard.held,1);
 assert.equal(results[2].r.moveAudit.rows[symbol].candidates[0].route,'dual-context-guard');
 assert.deepEqual(results[0].calls,results[2].calls);
 assert.equal(results[0].state.signal.paper.open.length,results[2].state.signal.paper.open.length);
 assert.equal(results[2].state.signal.paper.open[0].selectionQuality.guardAssessment,'hold');
});

test('robust negative paper evidence loses a heuristic tie within same fit, not across fit classes',()=>{
 const a=item('AUSDT'),b=item('BUSDT'),c=item('CUSDT');
 const q=new Map([[a,{fit:'aligned',preference:3,relative:'aligned',performance:{tier:-1}}],[b,{fit:'aligned',preference:1,relative:'neutral',performance:{tier:0}}],[c,{fit:'opposed',preference:3,relative:'aligned',performance:{tier:1}}]]);
 assert.deepEqual(prioritize([a,b,c],q),[b,a,c]);
 const orig={dir:'LONG',strategy:'legacy'},alt={dir:'LONG',strategy:'ind-box'};
 assert.equal(chooseMarketRoute([orig,alt],orig,e=>q.get(e===orig?a:b)),alt);
});

test('matched route audit preserves model and book denominators, rejects invalid duplicate and future records',()=>{
 const now=Date.UTC(2026,11,25),t=now-5*M15;
 const q={strategy:'ema-pullback',scoreBand:'>=80',fillModel:'next-open'};
 const rec=(id,net,quality=q,extras={})=>({id,dir:'LONG',t,reviewBars:[t/M15,t/M15+1],riskModel:'entry-price-v2',targetModel:'structure-v1',selectionQuality:quality,res:{wick:{kind:net>0?'target':'stop',net,netStress:net-.1}},...extras});
 const a=rec('a',2),b=rec('b',-1),v=rec('c',-1,{...q,fillModel:'verified-limit'}),old=rec('d',1,q,{targetModel:'legacy'}),future=rec('e',1,q,{reviewBars:[t/M15,now/M15+1]}),invalid=rec('f',1,q,{riskModel:'legacy'});
 const r=matchedRouteCalibration({closed:[a,b,v,old,future,invalid,a],independent:{closed:[b]}},now).books;
 const k='ema-pullback:LONG:structure-v1:next-open';
 assert.equal(r.primary.cohorts[k].all.n,2);assert.equal(r.primary.cohorts[k].all.meanNetR,.5);assert.equal(r.primary.cohorts[k].all.profitFactor,2);assert.equal(r.primary.cohorts[k].all.closedSequenceDrawdownR,1);
 assert.equal(r.primary.cohorts[k].score['>=80'].smallSample,true);assert.equal(r.primary.cohorts['ema-pullback:LONG:structure-v1:verified-limit'].all.n,1);
 assert.equal(r.primary.cohorts['ema-pullback:LONG:legacy:next-open'].all.n,1);assert.equal(r.independent.cohorts[k].all.n,1);
 assert.deepEqual(r.primary.excluded,{invalid:1,duplicate:1,outsideWindow:1});assert.equal(r.primary.accepted,4);
});

