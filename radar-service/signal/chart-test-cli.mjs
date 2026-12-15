// 3분할 진입 차트 "테스트·가상" 이미지 1장 발송(수동 워크플로 telegram-chart-test 전용).
//  · 실제 신호 경로와 같은 렌더러(renderSignalChart)·같은 분할 계산(scalePlanFor)·같은 캡션 조립(signalCaption + scaleCaption)·같은 전송기(telegramPhotoSender)를 쓴다.
//  · 데이터는 합성(가상)이고 이미지 상단 띠와 캡션에 '테스트 · 가상 데이터 · 매매 금지'가 표시된다. 장부·상태·주문 없음.
//  · 버튼은 실제 신호가 아닌 테스트 ID(SG-TESTBTN-…)라 앱은 눌러도 "알 수 없는 신호"로만 응답하고 아무것도 기록하지 않는다(R9 줄 없음). 전송 후 Telegram message_id 를 출력한다.
//  · --dry 는 Telegram 호출 없이 PNG 를 파일로 저장한다(검증용). 토큰·채팅 ID 는 출력하지 않는다.
import { writeFileSync } from 'node:fs';
import { evaluateSignal, M15 } from './evaluate.mjs';
import { renderSignalChart, TEST_BANNER } from './chart.mjs';
import { scaleDecorate } from './scale-decorate.mjs';
import { candidateMessage, compactEntryCaption } from './message.mjs';
import { r9Keyboard } from './rich300.mjs';
import { telegramPhotoSender } from '../service.mjs';
import { mkA, mirrorA, mk15, mirror15 } from '../test/signal-fixture.mjs';
import { H1 } from '../opportunity/indicators.mjs';

const args = process.argv.slice(2), arg = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d), dry = args.includes('--dry');
const dir = String(arg('dir', 'LONG')).toUpperCase(), symbol = String(arg('symbol', 'XRPUSDT')).toUpperCase(), out = arg('out', 'chart-test.png');
if (dir !== 'LONG' && dir !== 'SHORT') { console.error('dir 은 LONG 또는 SHORT'); process.exit(2); }
const K = Number(arg('scale', 0.022));                      // 합성 가격(≈100)을 코인 가격대로 옮긴다(XRP≈2.2)
// 시각을 지금 기준으로 옮긴다: 가장 최근에 15분봉이 확정된 시각을 trigger 마감으로 쓴다.
const now0 = Date.now(), closeT = Math.floor((now0 - 60000) / M15) * M15, T = closeT - M15, now = closeT + 60000;
const base = mkA({ barT: T - H1, asOf: T }), a = dir === 'LONG' ? base : mirrorA(base), bars0 = mk15({ closeT }), c0 = dir === 'LONG' ? bars0 : mirror15(bars0);
const ev0 = evaluateSignal({ a, c15: c0, now }, { minRR: 1.5, validMin: 45 });
if (ev0.status !== 'CANDIDATE') { console.error('가상 신호 생성 실패'); process.exit(1); }
const ev = { ...ev0, entry: ev0.entry * K, stop: ev0.stop * K, level: ev0.level * K, zone: { ...ev0.zone, lo: ev0.zone.lo * K, hi: ev0.zone.hi * K }, t1: { ...ev0.t1, price: ev0.t1.price * K }, t2: ev0.t2 && { ...ev0.t2, price: ev0.t2.price * K } };
const c15 = c0.map(c => ({ ...c, o: c.o * K, h: c.h * K, l: c.l * K, c: c.c * K }));
// 운영과 같은 '가격 전용 3단계 분할 + 이유 3줄' 이미지·본문 경로를 쓴다(금액·비중·레버리지 없음).
const env = { RADAR_PRICE_ONLY: 'on' };
// 단계 수(1·2·3)는 --stages 로 고른다. 테스트용 가상 구간이며 실제 분석 결과가 아니다(근거 문구에 '테스트 가상 구간'을 명시).
const stages = Math.min(3, Math.max(1, Number(arg('stages', 3)) || 3)), sgn = dir === 'LONG' ? 1 : -1, riskAbs = Math.abs(ev.entry - ev.stop);
const extras = [0.35, 0.7].slice(0, stages - 1).map((k, i) => ({ price: ev.entry - sgn * riskAbs * k, basis: `테스트 가상 구간 ${i + 2}`, tfs: ['1H'], kinds: ['test'], conf: [], touches: 2 }));
const part = scaleDecorate(candidateMessage(symbol, ev, { now }), symbol, ev, env, { entryPlan: { extras } }), reference = part.scale?.reference;
if (!reference) { console.error('분할 진입 관심가를 만들 수 없습니다'); process.exit(1); }
const png = await renderSignalChart(symbol, ev, c15, { test: true, reference });
const sid = `SG-TESTBTN-${dir === 'LONG' ? 'L' : 'S'}-zz0002`;
const caption = [TEST_BANNER, compactEntryCaption(symbol, ev, { gate: null, btc: null, reference })].join('\n');
if ([...caption].length > 1000) { console.error('본문이 길어 테스트를 중단합니다'); process.exit(1); }
console.log(`진입 ${reference.rows.length}단계(가격만·구조 기반) · 이미지 ${png.length} bytes · 본문 ${[...caption].length}자 · ${dir} ${symbol} · ${TEST_BANNER}`);
if (dry) { writeFileSync(out, png); writeFileSync(out + '.caption.txt', caption); console.log(`저장: ${out}`); process.exit(0); }
const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
if (!token || !chat) { console.error('Telegram 비밀값이 없습니다(값은 출력하지 않습니다)'); process.exit(1); }
const send = telegramPhotoSender(token, chat);
const id = await send(png, caption, { markup: r9Keyboard(sid) });
console.log(`테스트 이미지 1건 전송 확인 — message_id=${id}`);
