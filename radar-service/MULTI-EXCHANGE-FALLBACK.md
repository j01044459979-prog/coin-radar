# Binance-scoped alternate candle source validation
The existing multi-exchange preview workflow now runs a separate, read-only Bitget/Gate job.
Production radar, Telegram, order/account access, live strategy, risk settings and state are not changed.
The preview is intended to measure coverage before enabling any live fallback.

* Use the existing CoinGecko Binance USDT crypto perpetual list, not an aggregate spot price.
* Match each official Bitget/Gate USDT perpetual market to the same CoinGecko coin ID and exact base/quote (Bitget's documented legacy _UMCBL USDT-futures suffix is accepted; other suffixes are not). Reject RWA, ambiguous and expired metadata. Count OKX gaps only if a fresh OKX scan succeeds.
* 24h quote turnover >= 1 million USDT defines the liquid comparison. For the stricter sample screen, both CoinGecko price observations must be no older than five minutes and direct exchange last price within 0.5% of both. This is not a Binance executable quote or an entry condition.
* Check up to six symbols per source, preferring BTC baseline and OKX gaps. Require complete contiguous 120 x 15m, 150 x 1H and 300 x 4H elapsed candles from that source alone. Quote turnover: Bitget row [6], Gate sum, never contracts/base volume. Missing history and stale candles fail, never substitute other venues. Gate ticker lacks per-symbol timestamp; receipt time is reported explicitly, not treated as actual quote freshness.
* If identity service is unavailable, try direct BTC/ETH candles only as connectivity evidence, not verified Binance overlap. API failures, restrictions, and missing data remain explicit.
* Existing half-hour preview scheduling, PR paths, and 7-day artifact retention. Counts and sample outcomes are recorded, no secrets. No proxies or restriction bypass.

Next production milestone requires repeated real successful samples, explicit source tracking, source continuity across active/paper alerts, a Binance price and contract eligibility recheck, and substitute-venue quote freshness guard. Do not automatically send live recommendations from these shadow rows.
