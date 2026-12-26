import { Decimal } from "decimal.js";
import { indicators } from "./engine.js";
import { caps, ownedOrder, reserve } from "./journal.js";
import {
  checkLookback,
  duration,
  type Exchange,
  fetchCandles,
  fixtureCandles,
  type Interval,
  market,
} from "./market.js";
import { cancel, credentials, entry, type Side, submit } from "./orders.js";
import { type Rules, rules } from "./rules.js";

interface Action {
  exchange: Exchange;
  symbol: string;
  live?: boolean;
}
export interface PlanOptions extends Action {
  side: Side;
  notionalUsd: number;
  fixture?: boolean;
  interval?: Interval;
  lookback?: number;
}

export type Template = ReturnType<typeof entry>;
export type ReversionPlan = Template & {
  dryRun: boolean;
  fixture: boolean;
  symbol: string;
  notionalUsd: number;
  entryPrice: string;
  size: string;
  orderId?: string;
  exitsSubmitted: false;
  takeProfit: Template & { price: string };
  stopLoss: Template & { trigger: string; condition: "at-or-below" | "at-or-above" };
};

export async function planReversion(options: PlanOptions): Promise<ReversionPlan> {
  const {
    exchange,
    symbol,
    side,
    notionalUsd,
    fixture = false,
    interval = "1h",
    lookback = 48,
  } = options;
  checkLookback(lookback);
  duration(interval);
  const live = options.live === true;
  const instrument = market(exchange, symbol);
  if (live && fixture) throw Error("Fixtures cannot be traded");
  if (!/\/(USD|USDC|USDT)$/.test(symbol)) throw Error("Expected USD, USDC or USDT quote");
  if (!["buy", "sell"].includes(side)) throw Error("Expected buy or sell");
  if (
    !Number.isFinite(notionalUsd) ||
    notionalUsd <= 0 ||
    notionalUsd > caps.orderUsd ||
    new Decimal(notionalUsd).dp() > 2
  )
    throw Error(`Expected USD 0.01 to ${caps.orderUsd} in whole cents`);
  const auth = live ? credentials(exchange) : undefined;
  const source = fixture ? fixtureCandles : fetchCandles;
  const [bars, limits] = await Promise.all([
    source(exchange, symbol, interval, lookback),
    fixture
      ? { tick: "0.01", step: exchange === "hyperliquid" ? "0.00001" : "0.000001" }
      : rules(exchange, instrument).catch(() => {
          throw Error("Market rules unavailable");
        }),
  ]);
  const { entryPrice, takeProfit, stopLoss, size } = levels(
    indicators(bars, lookback),
    side,
    notionalUsd,
    limits,
    exchange,
  );
  const opposite = side === "buy" ? "sell" : "buy";
  const plan: ReversionPlan = {
    dryRun: !live,
    fixture,
    symbol,
    notionalUsd,
    entryPrice,
    size,
    ...entry(exchange, instrument, side, entryPrice, size),
    exitsSubmitted: false,
    takeProfit: {
      price: takeProfit,
      ...entry(exchange, instrument, opposite, takeProfit, size, true),
    },
    stopLoss: {
      trigger: stopLoss,
      condition: side === "buy" ? "at-or-below" : "at-or-above",
      ...entry(exchange, instrument, opposite, stopLoss, size, true),
    },
  };
  if (!auth) return plan;
  const orderId = await reserve(
    { exchange, symbol, owner: auth.owner },
    Math.round(notionalUsd * 100),
    () => submit(structuredClone(plan), auth),
  );
  return { ...plan, orderId };
}

function levels(
  { sma, atr, close }: ReturnType<typeof indicators>,
  side: Side,
  usd: number,
  limits: Rules,
  exchange: Exchange,
) {
  const buy = side === "buy";
  const tick = new Decimal(limits.tick),
    step = new Decimal(limits.step);
  if (!tick.isFinite() || !step.isFinite() || tick.lte(0) || step.lte(0) || atr <= 0)
    throw Error("Invalid market increments or flat prices");
  function price(value: number, up: boolean) {
    const mode = up ? Decimal.ROUND_CEIL : Decimal.ROUND_FLOOR;
    let rounded = new Decimal(value).div(tick).toDecimalPlaces(0, mode).mul(tick);
    if (exchange === "hyperliquid" && !rounded.isInteger())
      rounded = rounded.toSignificantDigits(5, mode);
    return rounded;
  }
  const limit = price(buy ? Math.min(close, sma - atr) : Math.max(close, sma + atr), !buy);
  const target = price(sma, buy);
  const stop = price(limit.toNumber() * (buy ? 0.98 : 1.02), buy);
  if (
    limit.lte(0) ||
    stop.lte(0) ||
    (buy ? stop.gte(limit) || target.lte(limit) : stop.lte(limit) || target.gte(limit))
  )
    throw Error("Invalid guard levels");
  const size = new Decimal(usd).div(limit).div(step).floor().mul(step);
  const cost = size.mul(limit);
  if (size.lte(0) || size.lt(limits.minSize ?? 0) || cost.lt(limits.minCost ?? 0) || cost.gt(usd))
    throw Error("Cannot size within venue minimums and risk cap");
  return {
    entryPrice: limit.toFixed(),
    takeProfit: target.toFixed(),
    stopLoss: stop.toFixed(),
    size: size.toFixed(),
  };
}

export async function cancelOwned({
  exchange,
  symbol,
  orderId,
  live,
}: Action & { orderId: string }) {
  const instrument = market(exchange, symbol);
  const auth = live === true ? credentials(exchange) : undefined;
  return ownedOrder(
    exchange,
    symbol,
    orderId,
    auth && { owner: auth.owner, send: () => cancel(exchange, instrument, orderId, auth) },
  );
}
