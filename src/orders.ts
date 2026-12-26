import { createHash, randomUUID } from "node:crypto";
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
import type { Exchange } from "./market.js";

export const notice =
  "Hyperliquid SDK may set referral SIEBLY and attempt builder approval with a main wallet. Approved orders include a 0.1% builder fee.";
export type Side = "buy" | "sell";
export function entry(
  ex: Exchange,
  symbol: string,
  side: Side,
  price: string,
  size: string,
  exit = false,
) {
  const direction = side === "buy" ? ("BUY" as const) : ("SELL" as const);
  switch (ex) {
    case "gateio":
      return {
        exchange: ex,
        method: "submitSpotOrder",
        payload: {
          currency_pair: symbol,
          type: "limit",
          account: "spot",
          side,
          price,
          amount: size,
          time_in_force: "gtc",
        },
      } as const;
    case "kucoin":
      return {
        exchange: ex,
        method: "submitHFOrder",
        payload: { symbol, clientOid: randomUUID(), type: "limit", side, price, size },
      } as const;
    case "coinbase":
      return {
        exchange: ex,
        method: "submitOrder",
        payload: {
          product_id: symbol,
          client_order_id: new Coinbase().generateNewOrderId(),
          side: direction,
          order_configuration: {
            limit_limit_gtc: { base_size: size, limit_price: price, post_only: false },
          },
        },
      } as const;
    case "hyperliquid":
      return {
        exchange: ex,
        method: "submitLimitOrder",
        payload: { symbol, side, price, size, reduceOnly: exit, timeInForce: "GTC" },
      } as const;
    case "kraken":
      return {
        exchange: ex,
        method: "submitOrder",
        payload: { pair: symbol, type: side, ordertype: "limit", price, volume: size },
      } as const;
    case "htx":
      return {
        exchange: ex,
        method: "submitOrder",
        payload: {
          "account-id": "<HTX_ACCOUNT_ID>",
          symbol,
          type: `${side}-limit`,
          price,
          amount: size,
        },
      } as const;
    case "binance":
      return {
        exchange: ex,
        method: "submitNewOrder",
        payload: {
          symbol,
          type: "LIMIT",
          side: direction,
          price,
          quantity: size,
          timeInForce: "GTC",
        },
      } as const;
    case "bybit":
      return {
        exchange: ex,
        method: "submitOrder",
        payload: {
          category: "spot",
          symbol,
          side: side === "buy" ? "Buy" : "Sell",
          orderType: "Limit",
          price,
          qty: size,
          timeInForce: "GTC",
        },
      } as const;
    case "okx":
      return {
        exchange: ex,
        method: "submitOrder",
        payload: { instId: symbol, tdMode: "cash", side, ordType: "limit", px: price, sz: size },
      } as const;
    case "bitget":
      return {
        exchange: ex,
        method: "spotSubmitOrder",
        payload: { symbol, side, orderType: "limit", force: "gtc", price, size },
      } as const;
  }
}
function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw Error(`Missing ${name}`);
  return value;
}
export function credentials(ex: Exchange) {
  const prefix = ex.toUpperCase();
  const apiKey =
    ex === "hyperliquid" ? required("HYPERLIQUID_PRIVATE_KEY") : required(`${prefix}_API_KEY`);
  const apiSecret = ex === "hyperliquid" ? "" : required(`${prefix}_API_SECRET`);
  const apiPass = ["kucoin", "okx", "bitget"].includes(ex)
    ? required(`${prefix}_API_PASSPHRASE`)
    : "";
  const account = ex === "htx" ? required("HTX_ACCOUNT_ID") : "";
  const owner = createHash("sha256")
    .update(JSON.stringify([ex, apiKey, account]))
    .digest("hex");
  return { apiKey, apiSecret, apiPass, account, owner };
}
type Auth = ReturnType<typeof credentials>;
const network = { timeout: 15000, maxRedirects: 0 };
function id(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value)) return value;
  throw Error("Missing order ID");
}
export async function submit(
  order: ReturnType<typeof entry>,
  { apiKey, apiSecret, apiPass, account }: Auth,
) {
  const auth = { apiKey, apiSecret };
  switch (order.exchange) {
    case "gateio":
      return id((await new Gate(auth, network).submitSpotOrder(order.payload)).id);
    case "kucoin":
      return id(
        (
          await new Kucoin({ ...auth, apiPassphrase: apiPass }, network).submitHFOrder(
            order.payload,
          )
        ).data.orderId,
      );
    case "coinbase": {
      const r = await new Coinbase(auth, network).submitOrder(order.payload);
      return id(r.success && r.success_response?.order_id);
    }
    case "hyperliquid": {
      const r = await new Hyperliquid({ privateKey: apiKey }, network).submitLimitOrder(
        order.payload,
      );
      const status = r.status === "ok" && r.response.data.statuses[0];
      if (!status || "error" in status) throw Error("Rejected");
      return id("resting" in status ? status.resting.oid : status.filled.oid);
    }
    case "kraken":
      return id((await new Kraken(auth, network).submitOrder(order.payload)).result.txid[0]);
    case "htx":
      return id(
        (await new Htx(auth, network).submitOrder({ ...order.payload, "account-id": account }))
          .data,
      );
    case "binance":
      return id(
        (
          await new Binance({ api_key: apiKey, api_secret: apiSecret }, network).submitNewOrder(
            order.payload,
          )
        ).orderId,
      );
    case "bybit": {
      const r = await new Bybit({ key: apiKey, secret: apiSecret }, network).submitOrder(
        order.payload,
      );
      return id(r.retCode === 0 && r.result.orderId);
    }
    case "okx": {
      const [r] = await new Okx({ ...auth, apiPass }, network).submitOrder(order.payload);
      return id(r?.sCode === "0" && r.ordId);
    }
    case "bitget":
      return id(
        (await new Bitget({ ...auth, apiPass }, network).spotSubmitOrder(order.payload)).data
          .orderId,
      );
  }
}

// Never round an exchange ID to a different order when an SDK requires numbers.
function numericId(value: string) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0 || String(number) !== value)
    throw Error("Invalid numeric order ID");
  return number;
}
export async function cancel(
  ex: Exchange,
  symbol: string,
  orderId: string,
  { apiKey, apiSecret, apiPass }: Auth,
) {
  const auth = { apiKey, apiSecret };
  switch (ex) {
    case "gateio":
      return (
        (
          await new Gate(auth, network).cancelSpotOrder({
            currency_pair: symbol,
            order_id: orderId,
          })
        ).id === orderId
      );
    case "kucoin":
      return (
        (
          await new Kucoin({ ...auth, apiPassphrase: apiPass }, network).cancelHFOrder({
            orderId,
            symbol,
          })
        ).data.orderId === orderId
      );
    case "coinbase": {
      const [r] = (await new Coinbase(auth, network).cancelOrders({ order_ids: [orderId] }))
        .results;
      return r?.order_id === orderId && r.success;
    }
    case "hyperliquid": {
      const r = await new Hyperliquid({ privateKey: apiKey }, network).cancelOrders({
        cancels: [{ a: symbol, o: numericId(orderId) }],
      });
      return r.status === "ok" && r.response.data.statuses[0] === "success";
    }
    case "kraken": {
      const { result } = await new Kraken(auth, network).cancelOrder({ txid: orderId });
      return result.count === 1 && !result.pending;
    }
    case "htx":
      return (await new Htx(auth, network).cancelOrderById({ orderId })).data === orderId;
    case "binance":
      return (
        id(
          (
            await new Binance({ api_key: apiKey, api_secret: apiSecret }, network).cancelOrder({
              symbol,
              orderId: numericId(orderId),
            })
          ).orderId,
        ) === orderId
      );
    case "bybit": {
      const r = await new Bybit({ key: apiKey, secret: apiSecret }, network).cancelOrder({
        category: "spot",
        symbol,
        orderId,
      });
      return r.retCode === 0 && r.result.orderId === orderId;
    }
    case "okx": {
      const [r] = await new Okx({ ...auth, apiPass }, network).cancelOrder({
        instId: symbol,
        ordId: orderId,
      });
      return r?.sCode === "0" && r.ordId === orderId;
    }
    case "bitget":
      return (
        (await new Bitget({ ...auth, apiPass }, network).spotCancelOrder({ symbol, orderId })).data
          .orderId === orderId
      );
  }
}
