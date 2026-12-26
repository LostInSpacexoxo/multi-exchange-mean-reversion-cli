export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function validate(c: Candle) {
  if (
    !Number.isSafeInteger(c.time) ||
    c.time < 0 ||
    ![c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) ||
    c.low <= 0 ||
    c.low > Math.min(c.open, c.close) ||
    c.high < Math.max(c.open, c.close) ||
    c.volume < 0
  )
    throw Error("Invalid OHLCV");
  return c;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Least squares AR(1) with intercept, sampled once per bar. */
export function estimateOU(values: readonly number[]) {
  const x = values.slice(0, -1),
    y = values.slice(1);
  const mx = mean(x),
    my = mean(y);
  const variance = x.reduce((s, v) => s + (v - mx) ** 2, 0);
  const phi = x.reduce((s, v, i) => s + (v - mx) * (y[i]! - my), 0) / variance;
  if (values.length < 3 || !(phi > 0 && phi < 1)) return { speed: null, halfLife: null };
  const speed = -Math.log(phi);
  return { speed, halfLife: Math.LN2 / speed };
}

/** Latest fixed window. EMA is seeded with the first close in the window. */
export function indicators(candles: readonly Candle[], lookback: number, zThreshold = 2) {
  if (!Number.isInteger(lookback) || lookback < 3 || candles.length < lookback)
    throw Error("Insufficient candles or invalid lookback");
  if (!(Number.isFinite(zThreshold) && zThreshold > 0)) throw Error("Expected positive threshold");
  const bars = candles.slice(-lookback).map(validate);
  const prices = bars.map((c) => c.close);
  const last = bars.at(-1)!;
  const sma = prices.every((p) => p === last.close) ? last.close : mean(prices);
  const stdDev = Math.sqrt(mean(prices.map((p) => (p - sma) ** 2)));
  const zScore = stdDev ? (last.close - sma) / stdDev : 0;
  let ema = prices[0]!,
    gains = 0,
    losses = 0;
  const atr = mean(
    bars.map(({ close, high, low }, i) => {
      const prev = prices[i - 1] ?? close;
      ema += ((close - ema) * 2) / (lookback + 1);
      gains += Math.max(close - prev, 0);
      losses += Math.max(prev - close, 0);
      return Math.max(high, prev) - Math.min(low, prev);
    }),
  );
  const signal: "overbought" | "oversold" | "neutral" =
    zScore >= zThreshold ? "overbought" : zScore <= -zThreshold ? "oversold" : "neutral";
  return {
    time: last.time,
    close: last.close,
    sma,
    ema,
    stdDev,
    zScore,
    signal,
    lowerBand: sma - 2 * stdDev,
    upperBand: sma + 2 * stdDev,
    percentB: 0.5 + zScore / 4,
    bandwidth: (4 * stdDev) / sma,
    atr,
    keltnerLower: ema - 2 * atr,
    keltnerUpper: ema + 2 * atr,
    keltnerStretch: atr ? (last.close - ema) / atr : 0,
    rsi: gains + losses ? (100 * gains) / (gains + losses) : 50,
    ...estimateOU(prices),
  };
}
export function rolling(candles: readonly Candle[], lookback: number, zThreshold = 2) {
  if (!Number.isInteger(lookback) || lookback < 3) throw Error("Expected lookback >= 3");
  return candles
    .slice(lookback - 1)
    .map((_, i) => indicators(candles.slice(i, i + lookback), lookback, zThreshold));
}

/** Ratio highs and lows bound possible intrabar ratios. */
export function ratioCandles(base: readonly Candle[], quote: readonly Candle[]): Candle[] {
  const byTime = new Map(quote.map((c) => [c.time, validate(c)]));
  return base
    .flatMap((c) => {
      const q = byTime.get(validate(c).time);
      return q
        ? [
            validate({
              time: c.time,
              open: c.open / q.open,
              close: c.close / q.close,
              high: c.high / q.low,
              low: c.low / q.high,
              volume: 0,
            }),
          ]
        : [];
    })
    .sort((a, b) => a.time - b.time);
}
