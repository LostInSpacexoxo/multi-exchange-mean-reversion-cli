import { indicators, ratioCandles } from "./engine.js";
import {
  type CandleSource,
  checkLookback,
  checkSymbol,
  duration,
  type Exchange,
  exchanges,
  fetchCandles,
  fixtureCandles,
  type Interval,
  market,
} from "./market.js";

export interface ScanOptions {
  exchanges?: readonly Exchange[];
  interval?: Interval;
  lookback?: number;
  zThreshold?: number;
  fixture?: boolean;
}
export interface PairOptions extends ScanOptions {
  base: string;
  quote: string;
  quoteExchange?: Exchange;
}

function settings(options: ScanOptions, defaultWindow: number) {
  const {
    exchanges: venues = exchanges,
    interval = "1h",
    lookback = defaultWindow,
    zThreshold = 2,
  } = options;
  duration(interval);
  if (venues.some((ex) => !exchanges.includes(ex))) throw Error("Unknown exchange");
  checkLookback(lookback);
  if (!venues.length || !Number.isFinite(zThreshold) || zThreshold <= 0)
    throw Error("Expected exchanges and a positive threshold");
  return { venues: [...new Set(venues)], interval, lookback, zThreshold };
}
export async function scan(
  options: ScanOptions & { symbols: readonly string[] },
  source: CandleSource = options.fixture ? fixtureCandles : fetchCandles,
) {
  const { venues, interval, lookback, zThreshold } = settings(options, 48);
  if (!options.symbols.length) throw Error("Expected symbols");
  options.symbols.forEach(checkSymbol);
  // Serialize symbols on each venue to avoid an unbounded burst of requests.
  const groups = await Promise.all(
    venues.map(async (exchange) => {
      const rows = [];
      for (const symbol of new Set(options.symbols)) {
        const row = {
          exchange,
          symbol,
          market: symbol,
          interval,
          lookback,
          fixture: !!options.fixture,
        };
        try {
          row.market = market(exchange, symbol);
          const bars = await source(exchange, symbol, interval, lookback);
          rows.push({ ...row, ...indicators(bars, lookback, zThreshold) });
        } catch {
          rows.push({ ...row, error: "Candle history unavailable" });
        }
      }
      return rows;
    }),
  );
  return groups.flat();
}
export async function pair(
  options: PairOptions,
  source: CandleSource = options.fixture ? fixtureCandles : fetchCandles,
) {
  const { venues, interval, lookback, zThreshold } = settings(options, 72);
  const { base, quote } = options;
  checkSymbol(base);
  checkSymbol(quote);
  if (options.quoteExchange !== undefined && !exchanges.includes(options.quoteExchange))
    throw Error("Unknown quote exchange");
  const quoteCache = new Map<Exchange, ReturnType<CandleSource>>();
  return Promise.all(
    venues.map(async (exchange) => {
      const quoteExchange = options.quoteExchange ?? exchange;
      const row = {
        exchange,
        base,
        market: base,
        quoteExchange,
        quote,
        quoteMarket: quote,
        interval,
        lookback,
        fixture: !!options.fixture,
      };
      try {
        row.market = market(exchange, base);
        row.quoteMarket = market(quoteExchange, quote);
        const denominators =
          quoteCache.get(quoteExchange) ?? source(quoteExchange, quote, interval, lookback);
        quoteCache.set(quoteExchange, denominators);
        const [a, b] = await Promise.all([
          source(exchange, base, interval, lookback),
          denominators,
        ]);
        return { ...row, ...indicators(ratioCandles(a, b), lookback, zThreshold) };
      } catch {
        return { ...row, error: "Aligned candle history unavailable" };
      }
    }),
  );
}
function cell(value: unknown) {
  let raw = String(value ?? "");
  if (typeof value === "string" && /^(?:\s*[=+@-]|[\t\r\n])/.test(raw)) raw = `'${raw}`;
  return /[",\r\n]/.test(raw) ? `"${raw.replaceAll('"', '""')}"` : raw;
}
export function csv(rows: readonly Record<string, unknown>[]) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [keys, ...rows.map((row) => keys.map((k) => row[k]))]
    .map((row) => row.map(cell).join(","))
    .join("\n");
}
