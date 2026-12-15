# RICH300 portable migration (phase 1)
This directory is read-only shadow infrastructure, not a replacement for the production GAS deployment.
- Reuses the existing position follow assessment, detailed text report and chart data.
- Uses public OKX/Bybit market APIs, no exchange keys.
- Validates a fresh owner-confirmed open-position snapshot (version 1, exportedAt milliseconds, positions array with status=open, confirmed=true, enteredAt milliseconds, signal object using existing RICH300 fields sid/symbolId/dir/strategy/entry/stop/tp1/tp2).
- The snapshot is a proposed private boundary, NOT an implemented GAS exporter. A Telegram entered response is not proof of exchange fill.
- The smoke test uses artificial BTC/ETH reference levels and never sends Telegram messages or stores real positions.
- Do not put private snapshots, fills, Google IDs, tokens or report outputs into this public repository, its logs, artifacts, variables or caches.
- Do not switch off existing GAS triggers until an authenticated source for actual open/closed positions, durable private state, deduplication, delivery ownership, audit reconciliation, backup/restore and explicit rollback are verified.
- Subsequent stages: verify backup row counts and audit hashes from a private read-only export; choose authenticated private storage and transport; implement and compare 15-minute risk/2-hour report scheduler; validate duplicate prevention, close propagation and Telegram buttons; only then switch delivery owner. Existing Sheets ledger stays authoritative during shadow testing.
- The current pending GAS deployment and OAuth authorization are separate; this PR cannot grant Google access.
