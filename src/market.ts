import { SpotClient as Htx } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { MainClient as Binance } from "binance";
import { RestClientV2 as Bitget } from "bitget-api";
import { RestClientV5 as Bybit } from "bybit-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { RestClient as Okx } from "okx-api";
import { type Candle, validate } from "./engine.js";

export const exchanges = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export type Exchange = (typeof exchanges)[number];
const intervals = {
  "1m": [1, "1min", "ONE_MINUTE", "1min", "1", "1m", "1min"],
  "5m": [5, "5min", "FIVE_MINUTE", "5min", "5", "5m", "5min"],
  "15m": [15, "15min", "FIFTEEN_MINUTE", "15min", "15", "15m", "15min"],
  "30m": [30, "30min", "THIRTY_MINUTE", "30min", "30", "30m", "30min"],
  "1h": [60, "1hour", "ONE_HOUR", "60min", "60", "1H", "1h"],
  "4h": [240, "4hour", "FOUR_HOUR", "4hour", "240", "4H", "4h"],
} as const;
export type Interval = keyof typeof intervals;
export function duration(interval: Interval) {
  if (!Object.hasOwn(intervals, interval)) throw Error("Unsupported interval");
  return intervals[interval][0] * 60000;
}
export function checkLookback(n: number) {
  if (!Number.isInteger(n) || n < 3 || n > 198) throw Error("Lookback must be 3 to 198");
}
export function checkSymbol(symbol: string) {
  if (!/^[A-Z0-9]{1,16}\/[A-Z0-9]{1,16}$/.test(symbol)) throw Error("Expected BASE/QUOTE");
}
export function market(ex: Exchange, symbol: string) {
  if (!exchanges.includes(ex)) throw Error("Unknown exchange");
  checkSymbol(symbol);
  const [base, quote] = symbol.split("/") as [string, string];
  switch (ex) {
    case "gateio":
      return `${base}_${quote}`;
    case "kucoin":
    case "okx":
      return `${base}-${quote}`;
    case "coinbase":
      return `${base}-${quote === "USDT" ? "USD" : quote}`;
    case "hyperliquid":
      if (!["USDT", "USD", "USDC"].includes(quote)) throw Error("Expected USD perpetual");
      return base;
    case "htx":
      return (base + quote).toLowerCase();
    case "kraken":
      return (base === "BTC" ? "XBT" : base) + (quote === "BTC" ? "XBT" : quote);
    default:
      return base + quote;
  }
}

export type CandleSource = (
  ex: Exchange,
  symbol: string,
  interval: Interval,
  lookback: number,
) => Promise<Candle[]>;
const candle = (
  t: unknown,
  o: unknown,
  h: unknown,
  l: unknown,
  c: unknown,
  v: unknown,
): Candle => ({
  time: Number(t),
  open: Number(o),
  high: Number(h),
  low: Number(l),
  close: Number(c),
  volume: Number(v),
});
const standard = ([t, o, h, l, c, v]: readonly unknown[]) => candle(t, o, h, l, c, v);
async function request(
  ex: Exchange,
  symbol: string,
  interval: Interval,
  limit: number,
  end: number,
) {
  const [minutes, type, granularity, period, bybit, bar, bitget] = intervals[interval];
  const start = end - limit * duration(interval);
  switch (ex) {
    case "gateio":
      return (
        await new Gate({}, { timeout: 15000 }).getSpotCandles({
          currency_pair: symbol,
          interval,
          limit,
        })
      ).map(([t, , c, h, l, o, v]) => candle(+t * 1000, o, h, l, c, v));
    case "kucoin":
      return (
        await new Kucoin({}, { timeout: 15000 }).getKlines({
          symbol,
          type,
          startAt: start / 1000,
          endAt: end / 1000,
        })
      ).data.map(([t, o, c, h, l, v]) => candle(+t * 1000, o, h, l, c, v));
    case "coinbase":
      return (
        await new Coinbase({}, { timeout: 15000 }).getPublicProductCandles({
          product_id: symbol,
          start: String(start / 1000),
          end: String(end / 1000),
          granularity,
          limit,
        })
      ).candles.map((r) => candle(+r.start * 1000, r.open, r.high, r.low, r.close, r.volume));
    case "hyperliquid":
      return (
        await new Hyperliquid({}, { timeout: 15000 }).getCandles({
          coin: symbol,
          interval,
          startTime: start,
          endTime: end,
        })
      ).map((r) => candle(r.t, r.o, r.h, r.l, r.c, r.v));
    case "kraken": {
      const { result } = await new Kraken({}, { timeout: 15000 }).getCandles({
        pair: symbol,
        interval: minutes,
        since: start / 1000,
      });
      const data = Object.values(result).find((v) => Array.isArray(v));
      if (!data) throw Error("No candles");
      return data.map(([t, o, h, l, c, , v]) => candle(t * 1000, o, h, l, c, v));
    }
    case "htx":
      return (
        await new Htx({}, { timeout: 15000 }).getKlines({ symbol, period, size: limit })
      ).data.map((r) => candle(r.id * 1000, r.open, r.high, r.low, r.close, r.amount));
    case "binance":
      return (await new Binance({}, { timeout: 15000 }).getKlines({ symbol, interval, limit })).map(
        standard,
      );
    case "bybit":
      return (
        await new Bybit({}, { timeout: 15000 }).getKline({
          category: "spot",
          symbol,
          interval: bybit,
          limit,
        })
      ).result.list.map(standard);
    case "okx":
      return (
        await new Okx({}, { timeout: 15000 }).getCandles({
          instId: symbol,
          bar,
          limit: String(limit),
        })
      )
        .filter((r) => String(r[8]) !== "0")
        .map(standard);
    case "bitget":
      return (
        await new Bitget({}, { timeout: 15000 }).getSpotCandles({
          symbol,
          granularity: bitget,
          limit: String(limit),
        })
      ).data.map(standard);
  }
}

export const fetchCandles: CandleSource = async (ex, symbol, interval, lookback) => {
  checkLookback(lookback);
  const step = duration(interval);
  const end = Math.floor(Date.now() / step) * step;
  const id = market(ex, symbol);
  try {
    const raw = await request(ex, id, interval, lookback + 2, end);
    const byTime = new Map(raw.filter((c) => c.time < end).map((c) => [c.time, validate(c)]));
    return Array.from({ length: lookback }, (_, i) => {
      const bar = byTime.get(end - (lookback - i) * step);
      if (!bar) throw Error("Missing bar");
      return bar;
    });
  } catch {
    throw Error("Unavailable or incomplete candle history");
  }
};

export const fixtureCandles: CandleSource = async (ex, symbol, interval, lookback) => {
  checkLookback(lookback);
  market(ex, symbol);
  const base = symbol.split("/")[0]!;
  const price = ({ BTC: 60000, ETH: 3000, SOL: 150 } as Record<string, number>)[base] ?? 100;
  const phase = exchanges.indexOf(ex) + base.charCodeAt(0);
  return Array.from({ length: lookback }, (_, i) => {
    const n = i - lookback + 1;
    const open = price * (1 + 0.01 * Math.sin(phase + n / 3));
    const close = n === 0 ? price * (1 - 0.05 - 0.001 * (phase % 7)) : open + price * 0.002;
    return {
      time: Date.UTC(2025, 0, 1) + n * duration(interval),
      open,
      close,
      high: Math.max(open, close) * 1.003,
      low: Math.min(open, close) * 0.997,
      volume: 100 + i,
    };
  });
};
