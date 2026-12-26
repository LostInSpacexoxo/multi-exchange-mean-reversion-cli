# Mean-reversion CLI 0.1.0

## Goal
Deliver a typed ESM library and CLI to scan keyless candles on ten Siebly SDKs, compare aligned price ratios and prepare guarded limit entries.

## Decisions
- Normalize closed candles into UTC millisecond buckets, isolate venue failures, and use deterministic offline fixtures. Compute population bands and report unavailable OU estimates explicitly.
- Compare matching timestamps within venues by default and support explicit venue pairs. Escape spreadsheet formulas on CSV export.
- Use SDK clients directly for reads and signed actions. Dry runs preview entry payloads and exit levels. Live mode submits only a capped entry, with explicit credentials and a durable reservation before submission. Only confirmed journal-owned orders can be cancelled. Preserve SDK defaults and surface Hyperliquid fees.
- Ship compiled code, types, license and user documentation.

## Acceptance criteria
All ten venues have public candle adapters and SDK-native order paths. Scan and pair expose indicators, thresholds and machine-readable output. Plans show mean and stop guards. Risk limits survive restarts. No secrets or network are needed for fixtures or default tests.

## Test plan
Check indicator math, timestamp alignment, failure isolation, CLI formats, dry runs and journal limits. Intercept signed SDK traffic locally on all venues and assert attribution. Run typecheck, build, lint, offline tests and packed-install validation. Verify the live suite fails without opt-in. Do not contact exchanges during development.
