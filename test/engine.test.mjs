import assert from "node:assert/strict";
import { test } from "node:test";
import { csv, estimateOU, indicators, pair, ratioCandles, rolling, scan } from "../dist/index.js";

const candles = (values) =>
  values.map((close, time) => ({
    time,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 1,
  }));
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, `${x} != ${y}`);

test("population z, bands, EMA, true range and RSI", () => {
  const r = indicators(candles([2, 3, 4, 8]), 4, 1.5);
  near(r.sma, 4.25);
  near(r.stdDev, Math.sqrt(5.1875));
  near(r.zScore, 3.75 / r.stdDev);
  near(r.percentB, 0.5 + r.zScore / 4);
  near(r.bandwidth, (4 * r.stdDev) / r.sma);
  near(r.ema, 5.024);
  near(r.atr, 2.75);
  near(r.keltnerStretch, (8 - r.ema) / r.atr);
  near(r.keltnerLower, r.ema - 2 * r.atr);
  assert.equal(r.rsi, 100);
  assert.equal(r.signal, "overbought");
  assert.equal(indicators(candles([8, 7, 6, 2]), 4, 1.5).signal, "oversold");
  assert.deepEqual(
    rolling(candles([2, 3, 4, 5]), 3).map((r) => r.sma),
    [3, 4],
  );
});
test("flat markets, degenerate OU, insufficient samples", () => {
  const r = indicators(candles([2, 2, 2]), 3);
  assert.equal(r.zScore, 0);
  assert.equal(r.rsi, 50);
  assert.equal(r.percentB, 0.5);
  assert.equal(r.halfLife, null);
  assert.throws(() => indicators(candles([3, 5]), 3));
  assert.throws(() => indicators(candles([3, 5, 6]), 3, 0));
});
test("AR(1) with intercept, speed and half life in bars", () => {
  const result = estimateOU([18, 14, 12, 11, 10.5]);
  near(result.speed, Math.log(2));
  near(result.halfLife, 1);
  for (const series of [
    [1, 2, 3, 4],
    [1, 2, 4, 8],
    [2, 3, 2, 3],
  ])
    assert.equal(estimateOU(series).halfLife, null);
});
test("join by time, no forward filling", () => {
  const ratios = ratioCandles(candles([4, 6, 9]), candles([2, 3, 4]).slice(1));
  assert.deepEqual(
    ratios.map((c) => c.close),
    [2, 2.25],
  );
  assert.throws(() => ratioCandles(candles([2]), candles([0])));
});
test("failure isolation and redaction", async () => {
  const rows = await scan(
    { symbols: ["ETH/USDT"], exchanges: ["bybit", "binance"], lookback: 3 },
    async (ex) => {
      if (ex === "bybit") throw Error("sensitive details");
      return candles([3, 4, 5]);
    },
  );
  assert.equal(rows.length, 2);
  assert.ok(rows[0].error);
  assert.ok(!JSON.stringify(rows).includes("sensitive"));
  assert.equal(rows[1].sma, 4);
});
test("cross-venue same-asset pair", async () => {
  const [row] = await pair(
    {
      base: "BTC/USDT",
      quote: "BTC/USDT",
      exchanges: ["gateio"],
      quoteExchange: "bybit",
      lookback: 3,
    },
    async (ex) => candles(ex === "gateio" ? [4, 6, 9] : [2, 3, 3]),
  );
  near(row.sma, 7 / 3);
  assert.equal(row.quoteExchange, "bybit");
});
test("CSV quotes fields, protects formula prefixes and keeps numeric negatives", () => {
  assert.equal(
    csv([{ a: "=1", b: " +1", c: "-2", d: "@x", e: 'a,"b"', f: -2 }]),
    'a,b,c,d,e,f\n\'=1,\' +1,\'-2,\'@x,"a,""b""",-2',
  );
});
test("unsupported perpetual quotes do not discard spot results", async () => {
  const options = { fixture: true, exchanges: ["hyperliquid", "bybit"] };
  const rows = await scan({ ...options, symbols: ["ETH/BTC"] });
  assert.ok(rows[0].error);
  assert.ok(Number.isFinite(rows[1].zScore));
  const pairs = await pair({ ...options, base: "ETH/BTC", quote: "SOL/BTC" });
  assert.ok(pairs[0].error);
  assert.ok(Number.isFinite(pairs[1].zScore));
});
test("CSV also protects headers and leading control characters", () => {
  assert.equal(csv([{ "@x": "\tcommand", b: "\n=1" }]), "'@x,b\n'\tcommand,\"'\n=1\"");
});
