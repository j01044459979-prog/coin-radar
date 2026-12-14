// Shared by the Node sender and the GAS bundle. Display only, before leverage and costs.
export function entryReturn(ev, price) {
  if (!['LONG','SHORT'].includes(ev.dir) || ![ev.entry,price].every(x=>Number.isFinite(x)&&x>0)) return '미확정';
  const pct=(price-ev.entry)/ev.entry*100*(ev.dir==='LONG'?1:-1);
  return (pct<0?'−':'+')+Math.abs(pct).toFixed(2)+'%';
}
export function entryPrices(ev,f) {
  return [
    '💰 진입 관심가 '+f(ev.entry),
    '🛑 손절 기준 '+f(ev.stop)+' · 가격 '+entryReturn(ev,ev.stop),
    '🎯 1차 '+f(ev.t1.price)+' ('+entryReturn(ev,ev.t1.price)+')'+
      (ev.t2?' · 2차 '+f(ev.t2.price)+' ('+entryReturn(ev,ev.t2.price)+')':' · 2차 미확정')
  ];
}
export function entryCaption(symbol,ev,label,f,details,context=[],extra=[]) {
  return [
    (ev.dir==='LONG'?'🟢':'🔴')+' 진입 검토 '+ev.dir+' | '+symbol.replace(/USDT$/,''),
    '📌 전략: '+label,...context,
    '🧭 지금: 조건 확정 · 호가 확인',...extra,
    ...entryPrices(ev,f),...details,
    '※ 1배 기준 · 왕복 비용 '+ev.costPct.toFixed(2)+'% 가정'
  ].join('\n');
}
export function entryCards(ev,accent,text) {
  return [['손익비 (비용 반영)',ev.t1.structure?'1:'+ev.t1.netPayoff.toFixed(2):ev.t1.net.toFixed(2)+'R',accent],
    ['손절폭',entryReturn(ev,ev.stop),text],
    ['거래량','×'+(Number.isFinite(ev.volRel)?ev.volRel.toFixed(2):'-'),text]];
}
