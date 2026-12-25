# Adaptive candidate prioritization (2026-12-21)

This is a conservative operational alert-selection change, not a new trade strategy,
a win-probability model, actual account exposure, or a profitability claim.

## Delivery behavior
- `RADAR_ADAPTIVE_SELECTION=on` (workflow default): only already-qualified existing
  candidates are ranked using confirmed BTC/coin 1H+4H regime fit and 24h/72h
  volatility-normalized relative returns on the contemporaneous Binance-eligible
  sample. Mixed is neutral, missing/tied context is not an aligned signal.
  The BTC hard gate, structure targets, quote verification, 1.2R minimum, valid
  time, no-chase rule, image path and user-recorded position logic are unchanged.
- The existing score is **not** a probability and is not compared across strategies.
  After context and any enabled existing BTC gate score, fee-adjusted RR wins
  priority; raw score breaks ties only within the same strategy.
- At most two distinct symbols in the same direction may generate new signal-step
  alerts in a rolling 30-minute window. Existing confirmed/assumed alerts and
  ambiguous inflight deliveries are conservatively counted across both signal books.
  Opposite-direction slots are separate, and repeated symbols are held. This
  applies to this alert path only, not real positions, existing position follow-up,
  observations or other independent services. A held candidate is not marked sent.
- If context computation fails, existing candidate order is retained and the
  same-direction limit still applies. No additional requests are made.
- `preview` logs hypothetical ranking/holds and forward research without modifying
  dispatch or the live watchlist. `off` restores existing ranking/dispatch and stops
  this new research; historic state is preserved.

## Early pullback observation
Confirmed 1H/4H EMA20/50 trend agreement, close approaching the 1H EMA20 in
0.5–1.6 ATR from the trend side, and no touch of that zone in the last four 1H
bars. Deduplicate, expire after 1H, keep at most 16 records; recheck up to two
within the existing priority half of the expanded watchlist (never displace
pinned active/paper trades or expand the 48-symbol budget).
This is an internal watch, not a new Telegram entry/watch image or feed record:
production focus and night settings remain intact.

## Forward research and calibration
Hull and MACD 4H crosses have independent experimental books requiring a subsequent
confirmed 15m breakout, relative turnover >=1.2, bounded chase/risk and a real
nearest structure target with both-side costs >=1.2R. Full future candle limit
simulation only; no same-signal-candle fill. Up to six paper trades per book,
actual follow-up gaps excluded. No extra requests. Kept separate from the
existing fixed-2R TEN-STUDY. Never automatically promoted.
New primary and independent records get prospective context and score bands,
reported per book, strategy and direction with sample size, wins and net/stress
expectancy. Existing closed rows are not rewritten or treated as new evidence.
No automatic score/threshold changes or live research promotion; examine matched
future samples, cost sensitivity, coverage and time-block stability before
considering any further change.

## Context-aware routing and forward paper priority (second pass)
When two or more already-qualified established routes point in the same direction
for an inactive symbol, compare market fit, strategy/regime preference, relative
strength and sufficiently stable forward paper evidence. Preserve the previous
route on a qualitative tie, missing context or computation failure. Mixed markets
are not a reason to reject an otherwise valid setup; conflicting directions still
block the recommendation, and research pilots cannot replace established routes.
The established route preference favors an aligned trend pullback, compression
breakout in range/mixed regimes, major level reversal in a range, and a confirmed
failed breakout in range/mixed regimes. These are fixed hypotheses, not empirical
win-rate claims. Preview only records hypothetical route choices.

Positive performance can only break a context/relative-strength tie. A robust negative exact-match cohort is demoted within the same market-fit class before heuristic preference and relative strength; no candidate is blocked or promoted across fit classes. Use at most 60 closed
prospective paper cases from the last 30 days, exact strategy/direction/target
model/BTC and coin regimes, matching paper fill method (verified limit versus
next-open, never mixed), corrected risk model, with actual confirmed exit
before the signal, no duplicates or skipped records. At least 30 cases across
7 distinct UTC entry days, both net and doubled-cost day-cluster bootstrap
intervals wholly on the same side of zero, and agreement of both chronological
halves are required for a positive/negative preference; otherwise neutral.
Never change entry rules, forcibly disable a strategy, claim win probabilities,
or graduate a research route from this evidence. The verified alert caption
shows the BTC/coin context; chart reasons retain the setup and confirmed trigger,
stop and target, without adding panels or expanding collection.

## 2026-12-24 narrow countertrend alert guard (risk-control pilot)
The strict all-aligned research admitted no trades in the retained Dec 24 run.
Do not enable the whole BTC gate or relax route triggers. When the adaptive
selector is on, hold a *new candidate alert* only if both BTC and the coin
have confirmed 1H/4H trends against the candidate AND relative rank is opposed
(confirmed eligible cross-section, 24/72h excess returns). Mixed/range or
missing data do not constitute an opposition confirmation; a throttled
collection does not authorize a hold. Do not interfere with an unresolved
existing send reservation. The guard applies before dispatch caps, not paper,
invalidation, quote verification, SHOCK/watch, manual position or GAS paths.
`RADAR_CONTEXT_GUARD=preview` observes without suppressing; `off` rolls back;
adaptive preview/off also cannot activate the hold. Main workflow default on
is a conservative alert exposure decision, NOT evidence of better expectancy.
Audit distinguishes `dual-context-guard` from existing BTC/cluster/dispatch limits.
Forward-only paper calibration tags the rule version, separates book, strategy,
direction, target and fill models, excludes incomplete/old/duplicate outcomes,
and reports small samples. Guarded next-open and selected verified-limit results
are not equivalent matched controls. Existing paper histories, scores, risk,
RR thresholds, and existing research promotion restrictions remain unchanged.

## 2026-12-25 matched route and score audit
The retained live runner's EMA paper score bins were weak even above 80 (e.g. SHORT 14/69 wins, mean -0.490R); the EMA live route remains off. Do not infer real execution performance or mix next-open with quote-verified-limit outcomes. The legacy mixed-model diagnostic remains for backward compatibility. The new matchedRouteCalibration separates books, direction, strategy, target and fill model, corrected risk, 30-day eligible closed records, duplicates and invalid/future rows; per-score and all summaries report net/stress means, profit factor, closed-sequence drawdown (not account MDD), number of distinct days and small-sample flags. Paper assessment now uses the actual simulation fill model at each stage, including repriced verified records. No new strategy, trade alerts, orders, position changes, data calls, or thresholds. Only the existing stable negative evidence tier changes priority within the same fit; no claim of improved profit.


## 2026-12-25: confirmed delivery cohort and observation quarantine

- New EMA outcomes explicitly label the target algorithm (confirmed 1H/4H extrema); no retroactive relabeling. New metadata follows simulated execution, not the proposed route label.
- All candidate controls continue unchanged, including candidates whose quotes were verified; quote verification no longer overwrites the candidate control. A separate bounded delivery book tracks verified Telegram confirmations only. Assumed delivery is counted separately. Start at the first complete 15m bar at/after delivery; if no complete valid bar remains, record skipped. These are conservative E1 paper outcomes (not fills, E2/E3 or account performance). Historical verified-limit calibration remains diagnostic; no automatic ranking on the former model until the new cohort is evaluated. Quote sources stay separate.
- Failed-breakout, accumulation retest, RSI, Bollinger and WaveTrend independent routes are observation-only until reviewed. They cannot veto established candidates, but their paper tracking continues. Existing open-alert management is unchanged. No automatic promotion.
- Breadth reports up/down/flat 24h and 72h returns and excess returns only for the rotating eligible detailed sample; no whole-market inference or extra API calls. No new hard market gate.
