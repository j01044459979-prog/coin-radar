// R9: COIN RADAR 진입 후보 메시지의 'R9 v1 …' 한 줄을 읽어 신호(signal) 데이터로 바꾼다. 순수 함수(저장·네트워크 없음).
//  · 줄 형식: R9 v1 <sid> <SYMBOLUSDT> <LONG|SHORT> <entry> <stop> <tp1> <tp2|-> <전략 A|B|S> <점수|-> <신호시각ms>
//  · 이 줄은 radar가 보낸 메시지(버튼을 누른 메시지)에서만 읽는다. 값 검증은 저장소 스키마(signal)가 다시 한다.
export const R9_LINE_RE = /(?:^|\n)R9 v1 ([A-Za-z0-9_.-]{1,54}) ([A-Z0-9]{2,20}USDT) (LONG|SHORT) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?|-) ([ABS]|F[37]) (\d{1,3}|-) (\d{10,14})(?=\n|$)/;
export function r9ParseSignal(text) {
  const m = R9_LINE_RE.exec(String((text != null ? text : ''))); if (!m) return null;
  const signalAt = Number(m[10]); if (!Number.isSafeInteger(signalAt)) return null;
  return { sid: m[1], symbolId: m[2], dir: m[3], entry: m[4], stop: m[5], tp1: m[6], ...(m[7] === '-' ? {} : { tp2: m[7] }), strategy: m[8], ...(m[9] === '-' ? {} : { score: Number(m[9]) }), signalAt };
}
// 버튼을 누른 뒤 메시지를 다시 쓸 때 기계 줄은 빼고 사람이 읽는 부분만 남긴다.
export const r9StripLine = text => String((text != null ? text : '')).replace(R9_LINE_RE, '').replace(/\n{3,}/g, '\n\n').trimEnd();

/** 추천 알림 본문 '📈 근거'의 bullet만 보존한다. 없으면 null, 임의 추정은 하지 않는다. */
export function r9ReasonSummary(text) {
  const lines = String(text == null ? '' : text).split(/\r?\n/);
  const strategy = lines.find(line => line.includes('📌 전략:'));
  const level = lines.find(line => line.includes('판단선 '));
  const match = level && /판단선 ([0-9.]+)/.exec(level);
  if(strategy && match){
    const why=lines.find(line=>/왜 (LONG|SHORT)/.test(line));
    return ('경계 '+match[1]+' · '+strategy.split('전략:')[1].trim()+' · '+(why||'')).slice(0,120);
  }
  const start = lines.findIndex(line => /📈\s*근거/.test(line));
  if (start < 0) return null;
  const evidence = [];
  for (let i = start + 1; i < lines.length && evidence.length < 3; i++) {
    const line = lines[i].trim(), bullet = /^•\s*(.+)$/.exec(line);
    if (bullet) { evidence.push(bullet[1].replace(/<[^>]*>/g, '').trim()); continue; }
    if (evidence.length || line && !/^\s*$/.test(line)) break;
  }
  const summary = evidence.filter(Boolean).join(' / ').slice(0, 120);
  return summary || null;
}


// Watch-only W1 line. Never accepted as a trade signal. Separate from R9 fill/response schema.
export const W1_LINE_RE = /(?:^|\n)W1 v1 (WK-[A-Z0-9]{2,20}-[BC]-[a-z0-9]{1,15}) ([A-Z0-9]{2,20}USDT) ([BC]) (LONG|SHORT|WATCH) (\d{13})(?=\n|$)/;
export function w1ParseWatch(text) {
  const m = W1_LINE_RE.exec(String((text != null ? text : '')));
  if (!m) return null;
  const symbol = m[2], source = m[3], at = Number(m[5]), sid = m[1];
  if (!Number.isSafeInteger(at) || at < 1e12 || sid !== 'WK-' + symbol.slice(0, -4) + '-' + source + '-' + Math.floor(at / 60000).toString(36)) return null;
  return { sid, symbol, source, dir: m[4], at };
}
export const w1StripLine = text => String((text != null ? text : '')).replace(W1_LINE_RE, '').replace(/\n{3,}/g, '\n\n').trimEnd();
