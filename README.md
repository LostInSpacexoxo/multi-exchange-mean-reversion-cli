# multi-exchange-mean-reversion-cli

Install with Node.js 22.18+ and npm. Start with a synthetic scan that runs offline.

```sh
npm install multi-exchange-mean-reversion-cli
npx multi-exchange-mean-reversion-cli scan --symbols BTC/USDT,ETH/USDT --exchanges binance,bybit --fixture
```

> **Hyperliquid referral and 0.1% builder fee**
> On live orders and cancellations the Hyperliquid SDK may attempt to set the `SIEBLY` referral. It includes the Siebly builder on approved orders at **0.1%**. With a main-wallet key it can attempt approval in the background. API wallets cannot approve the fee. The SDK can proceed without a builder when approval is unavailable. See the [SDK’s referral and builder details](https://github.com/sieblyio/hyperliquid-api#referral--builder-codes-4-fee-discount).

**Live mode submits only the entry limit.** The take-profit and stop-loss templates are never submitted or monitored. A position can remain open without protection.

To install from GitHub with npm and Git, use the repository once the release is on the default branch. The prepare step compiles TypeScript.

```sh
npm install github:LostInSpacexoxo/multi-exchange-mean-reversion-cli
npx multi-exchange-mean-reversion-cli --help
```

## Scan closed candles

The first command above produces this **fixture output**.

```text
Fixture data
exchange  market   close  zScore    signal    percentB   keltnerStretch  rsi      halfLife
binance   BTCUSDT  56880  -5.1563   oversold  -0.789074  -5.75996        33.3495  3.80215
binance   ETHUSDT  2835   -5.18174  oversold  -0.795435  -5.95506        29.3708  -
bybit     BTCUSDT  56820  -5.18647  oversold  -0.796617  -6.08256        28.9661  -
bybit     ETHUSDT  2832   -5.22108  oversold  -0.805269  -5.79484        33.4169  4.05674
```

Omit `--fixture` for current public candles. Scans and pairs never need credentials. Both commands default to all ten venues and a compact table. Use `--json` or `--csv` for every field. The CSV exporter escapes text that could start a spreadsheet formula. If a venue lacks complete history, its row contains an error, the remaining rows are printed and the process exits with status 1.

```sh
npx multi-exchange-mean-reversion-cli scan --symbols BTC/USDT,ETH/USDT,SOL/USDT --interval 1h --lookback 48 --z-threshold 2 --json
npx multi-exchange-mean-reversion-cli scan --symbols ETH/USDT --exchanges kraken,okx --interval 15m --csv
npx multi-exchange-mean-reversion-cli pair --base ETH/USDT --quote BTC/USDT --lookback 72 --table
npx multi-exchange-mean-reversion-cli pair --base BTC/USDT --quote BTC/USDT --exchanges binance,bybit --quote-exchange gateio --json --fixture
```

`pair` divides the base market by the quote market at matching UTC candle starts. By default each venue supplies both legs. Set `--quote-exchange` to hold the denominator venue fixed and compare each listed venue against it. The last example gives a same-asset basis ratio. A ratio of 1 means equal prices. No currency conversion is applied.

- Choose `1m`, `5m`, `15m`, `30m`, `1h` (default) or `4h`. Lookback is 3–198 closed bars, default 48 for scans and plans or 72 for ratios. Missing bars are never filled. The local clock determines the last complete interval.
- Symbols use `BASE/QUOTE`. Check the returned market IDs before comparing prices. Coinbase maps USDT requests to USD spot via public Advanced Trade endpoints. Hyperliquid uses the base asset’s USD perpetual for USD, USDC and USDT requests. All other adapters use spot. Kraken maps BTC to XBT.
- The latest close is included in the SMA and population standard deviation. At or beyond the positive or negative z threshold (default 2), signals read `overbought` or `oversold`. Bollinger bands use two standard deviations. %B is the fractional position between them and bandwidth is width divided by SMA.
- EMA starts at the first close of the window with weight 2/(N+1). ATR is the average true range starting with high minus low. Keltner bands use EMA ± 2 ATR and stretch is the close’s signed distance from EMA in ATR units. RSI uses total gains and losses over the window. Flat prices give zero z, %B of 0.5 and RSI of 50.
- Pair highs and lows use opposing leg extremes as bounds. The two extremes can occur at different times. Ratio volume is zero. Band and OU statistics use closing ratios.
- The AR(1) fit includes an intercept. For a fitted coefficient φ strictly between zero and one, OU speed is −ln(φ) per bar and half-life is ln(2)/speed in bars. Otherwise both are null (`-` in tables). These estimates do not establish that prices will revert.

## Preview an order

```sh
npx multi-exchange-mean-reversion-cli plan-reversion --exchange binance --symbol BTC/USDT --side buy --notional-usd 50 --fixture
```

**Fixture output excerpt** from the JSON plan

```json
{
  "dryRun": true,
  "fixture": true,
  "symbol": "BTC/USDT",
  "notionalUsd": 50,
  "entryPrice": "56880",
  "size": "0.000879",
  "exchange": "binance",
  "method": "submitNewOrder",
  "payload": {
    "symbol": "BTCUSDT",
    "type": "LIMIT",
    "side": "BUY",
    "price": "56880",
    "quantity": "0.000879",
    "timeInForce": "GTC"
  },
  "exitsSubmitted": false
}
```

The same fixture gives a mean target of 60121.81 and a stop trigger of 55742.4. Buy entries use the lower of the last close and SMA minus one ATR. Sell entries use the higher of the close and SMA plus one ATR. The stop is 2% away, rounded toward the entry. Each exit contains an opposite-side limit payload for the planned size. The stop condition must be checked before using its payload. Limit orders can remain unfilled, and partial fills require adjusting exit size. There is no automatic OCO handling.

Without `--fixture`, the planner reads public candles and instrument increments, rounds entry prices outward and rounds size down. Fixtures use illustrative precision. The JSON shows SDK method inputs. SDKs add signing and attribution at submission time. HTX uses a placeholder for the account ID in output.

### Live actions and local limits

Only add `--live` to `plan-reversion` or `cancel-owned` to send a request. Fixtures cannot be traded. Each live plan recomputes its prices. Planning follows the requested side without requiring an extreme z-score. Use a trade-only key with withdrawals disabled. Provide credentials through the process environment, never command-line arguments.

| Venue | Environment variables |
| --- | --- |
| gateio, kraken, binance, bybit | Uppercase venue prefix followed by `_API_KEY` and `_API_SECRET`, for example `BINANCE_API_KEY` and `BINANCE_API_SECRET` |
| kucoin, okx, bitget | Same pair plus `_API_PASSPHRASE` with that prefix |
| coinbase | `COINBASE_API_KEY` (CDP key name), `COINBASE_API_SECRET` (private key) |
| htx | `HTX_API_KEY`, `HTX_API_SECRET`, `HTX_ACCOUNT_ID` |
| hyperliquid | `HYPERLIQUID_PRIVATE_KEY` (prefer an API wallet) |

**Hard caps** apply across venues sharing the local journal. Each entry is limited to $100, each rolling one-hour session to $200, each rolling 24 hours to $500 and open or uncertain entries to three. Caps count requested entry notional in whole cents, excluding fees, treating USDC and USDT as one USD. They do not limit realized losses, leverage or orders placed elsewhere.

The journal at `~/.mean-reversion/orders.json` stores a credential fingerprint, market, time, requested cents, state and confirmed exchange order ID. A lock serializes updates. Pending submissions count against caps even after an error. Cancellation does not refund spend. Only matching venue, symbol, ID and credential fingerprint can send a cancellation. To preview, set `ORDER_ID` to a returned ID and run

```sh
npx multi-exchange-mean-reversion-cli cancel-owned --exchange binance --symbol BTC/USDT --order-id "$ORDER_ID"
```

A successful cancel response records the venue’s acknowledgement. Verify final status at the venue. There is no background reconciliation. Fills and external cancellations can still count as open locally. After a crash, check the venue for pending orders and ensure no process is active before clearing a stale `lock` directory. Preserve the journal and its spend history. Reconcile confirmed terminal orders manually before retrying. Separate hosts or home directories do not share these limits.

## Typed ESM library

```ts
import { scan, pair, planReversion } from 'multi-exchange-mean-reversion-cli'

const rows = await scan({ symbols: ['BTC/USDT'], fixture: true })
for (const row of rows) {
  console.log(row.exchange, 'error' in row ? row.error : row.zScore)
}
const ratios = await pair({
  base: 'SOL/USDT', quote: 'BTC/USDT',
  exchanges: ['kraken'], quoteExchange: 'okx', fixture: true
})
const plan = await planReversion({
  exchange: 'bybit', symbol: 'ETH/USDT', side: 'sell',
  notionalUsd: 50, fixture: true
})
```

`planReversion` and `cancelOwned` default to dry runs. Only literal `live: true` enables signing. The library also exports `fetchCandles`, `fixtureCandles`, `ratioCandles`, `indicators`, `rolling`, `estimateOU`, `csv`, `caps` and the venue list. Pass candles in chronological order with millisecond timestamps.

## Siebly SDKs

The Siebly SDKs are easy to use because they provide typed request parameters, handle exchange-specific REST signing and offer WebSocket clients with reconnect support. This scanner uses REST snapshots. It preserves the SDKs’ built-in broker, referral and builder behavior.

| Venue | npm | GitHub |
| --- | --- | --- |
| gateio | [gateio-api](https://www.npmjs.com/package/gateio-api) | [source](https://github.com/sieblyio/gateio-api) |
| kucoin | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [source](https://github.com/sieblyio/kucoin-api) |
| coinbase | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [source](https://github.com/sieblyio/coinbase-api) |
| hyperliquid | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [source](https://github.com/sieblyio/hyperliquid-api) |
| kraken | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [source](https://github.com/sieblyio/kraken-api) |
| htx | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [source](https://github.com/sieblyio/htx-api) |
| binance | [binance](https://www.npmjs.com/package/binance) | [source](https://github.com/sieblyio/binance) |
| bybit | [bybit-api](https://www.npmjs.com/package/bybit-api) | [source](https://github.com/sieblyio/bybit-api) |
| okx | [okx-api](https://www.npmjs.com/package/okx-api) | [source](https://github.com/sieblyio/okx-api) |
| bitget | [bitget-api](https://www.npmjs.com/package/bitget-api) | [source](https://github.com/sieblyio/bitget-api) |

## Development

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

Tests use fixtures and intercepted signed SDK requests with ephemeral test inputs. Package verification requires tar and npm registry access. For the optional public-only smoke test run `RUN_LIVE_TESTS=1 npm run test:live`. It checks BTC candles on every venue and exits nonzero for any failure or missing opt-in. It sends no orders and uses no credentials.

[MIT license](LICENSE)
