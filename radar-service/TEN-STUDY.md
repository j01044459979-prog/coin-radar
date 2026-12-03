# 4시간봉 전략 10개 비교

[기간별·방향별 검증 결과](TEN-RESULTS.md)

공개 전략과 지표의 진입 아이디어를 같은 조건으로 비교했다. 각 링크는 아이디어의 출처다. 지표만 공개된 사례는 아래 규칙으로 매매 시점을 정의했다. 원본 Pine 스크립트의 수익률을 가져오지 않았다. 초기값, 기간, 체결 및 청산이 달라 원본 결과와 차이가 생긴다.

## 롱 진입 기준

숏은 아래 조건을 반대로 적용한다. 모든 계산은 마감된 최근 96개 봉만 사용한다.

| 전략 및 출처 | 적용 규칙 |
|---|---|
| [Supertrend · KivancOzbilgic](https://kr.tradingview.com/script/P5Gu6F8k/) | 고저 중간값과 ATR(10) 3배로 계산한 추세선이 상승으로 전환 |
| [Chandelier Exit · everget](https://www.tradingview.com/script/AqXxNS7j-Chandelier-Exit-everget/) | 22봉 종가 극값과 ATR(22) 3배로 만든 추적선의 방향 전환 |
| [Hull Suite · InSilico](https://www.tradingview.com/script/hg92pFwS-Hull-Suite/) | HMA(55)가 두 봉 전 값보다 높아지는 첫 봉. 가중평균 기간은 27·55·7 |
| [일목균형표 · 커뮤니티 비교](https://www.tradingview.com/script/ZKq3QON4-Backtest-Ichimoku-Cloud/) | 전환선이 기준선 위에 있고 현재 보이는 구름 상단을 종가 돌파. 9·26·52봉, 구름은 26봉 전 계산값 |
| [MACD](https://www.tradingview.com/support/solutions/43000502344-moving-average-convergence-divergence-macd-indicator/) | EMA 12와 26의 차이가 9봉 신호선을 상향 교차 |
| [켈트너 채널](https://www.tradingview.com/support/solutions/43000644929-keltner-channels-strategy/) | EMA(20) 위 ATR(20) 2배 상단을 종가 돌파 |
| [RSI](https://www.tradingview.com/support/solutions/43000645066-rsi-strategy/) | RSI(14)가 30 이하에서 회복. 숏은 70 이상에서 하락 |
| [볼린저 밴드 재진입](https://www.tradingview.com/script/Rr9dGD4a-Bollinger-Band-Breakout-Re-entry-Strategy/) | 20봉 평균과 모집단 표준편차 2배의 하단 밖에서 밴드 안으로 종가 복귀 |
| [슬로 스토캐스틱](https://www.tradingview.com/support/solutions/43000592285-stochastic-slow-strategy/) | 14·3·3 설정. 직전 K가 20 미만이고 K가 D를 상향 교차. 숏 기준 80 |
| [WaveTrend · LazyBear](https://www.tradingview.com/script/2KE8wTuF-Indicator-WaveTrend-Oscillator-WT/) | 10·21·4 설정. 직전 주선이 −53 아래에서 신호선을 상향 교차. 숏 기준 +53 |

[Freqtrade 커뮤니티 구현](https://github.com/freqtrade/freqtrade-strategies/blob/main/user_data/strategies/Supertrend.py)과 [미래 데이터 참조 점검 방법](https://docs.freqtrade.io/en/2026.3/lookahead-analysis/)도 참고했다. 인기나 게시 여부는 수익성의 증거로 사용하지 않았다.

## 비교 방법

- 4시간봉 마감 뒤 한 봉을 기다리고 그다음 시가로 모의 진입한다. 근무 중 대응이 늦어지는 상황과 운영 탐색 지연을 반영한 가정이다. 즉시 다음 시가를 사용한 민감도 결과도 제공한다.
- 신호 당시 ATR(14)의 1.5배를 1R로 정하고 체결가 기준 손절 1R, 목표 2R, 최대 6봉(24시간)을 적용한다. 같은 봉에서 양쪽에 닿으면 손절 우선이다. 손절 갭은 불리한 시가를 적용한다.
- 왕복 수수료와 슬리피지 합계 0.15%, 추가 비교 0.30%를 차감했다. 실제 펀딩, 유동성별 체결 편차, 레버리지와 청산은 모델에 없다. 각 거래의 단순 평균이며 복리 계좌 성과가 아니다.
- 시간순 60/20/20으로 분리한다. 각 기간 안에서 청산 관찰 시간을 전부 확보한다. 직전 구간의 확정봉은 지표 준비에만 쓴다. 마지막 구간을 보고 매개변수를 조정하지 않는다. 과거 다른 연구에서 일부 날짜를 이미 관찰했으므로 완전히 새로운 시장 검증은 배포 후에 이뤄진다.
- 보수적 선별 기준은 세 기간 각각 30건 이상, 서로 다른 진입일 15일 이상, 평균 순손익 R 양수, 비용 0.30% 적용 후 평균 양수, 8개 중 5개 이상 종목에서 비용 0.30% 적용 후 평균 양수다. 통계적 유의성이나 미래 수익을 보증하지 않는다.
- 같은 종목·전략은 동시 한 거래만 허용한다. 전략 간, 종목 간 동시 노출은 독립 거래로 집계한다. 고정 종목 선택 편향, 지표 간 중복, 다중 비교가 있다.

## 운영

TEN-STUDY 로그에서 4시간봉별 중복을 제거한 관찰, 진입 대기, 모의 추적, 종료와 자료 누락을 확인한다. 기존 레이더가 수집한 확정봉만 재사용한다. 마감 15분 전부터는 해당 시가에 진입할 새 후보를 받지 않는다. 종목 교체로 후속 봉이 늦게 들어오면 다음 관측에서 갱신한다. 시간 공백은 성과에서 제외한다. 전략당 최근 종료 150건, 전체 동시 400건을 보존한다. RADAR_TEN_STUDY=off로 중지할 수 있다.

신규 10개는 모의 관찰 전용이다. 기존 추천, 개인 텔레그램 경보, 포지션 기록에 합산하지 않는다. 자동 주문 및 자동 승격은 없다.

## 동일 구간 재현

    node radar-service/signal/ten-history.mjs /tmp/okx-ten
    node radar-service/signal/ten-replay.mjs /tmp/okx-ten/*.json
    node radar-service/signal/ten-replay.mjs --next-open /tmp/okx-ten/*.json
