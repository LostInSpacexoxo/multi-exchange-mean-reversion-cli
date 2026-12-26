import { SpotClient as Htx } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { MainClient as Binance } from "binance";
import { RestClientV2 as Bitget } from "bitget-api";
import { RestClientV5 as Bybit } from "bybit-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { Decimal } from "decimal.js";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { RestClient as Okx } from "okx-api";
import type { Exchange } from "./market.js";

type Numeric = number | string;
export interface Rules {
  tick: Numeric;
  step: Numeric;
  minSize?: Numeric;
  minCost?: Numeric;
}

function unit(places: Numeric | undefined) {
  if (places === undefined || !Number.isInteger(+places) || +places < 0 || +places > 18)
    throw Error("Invalid precision");
  return new Decimal(10).pow(-places).toFixed();
}

const network = { timeout: 15000 };
export async function rules(ex: Exchange, symbol: string): Promise<Rules> {
  switch (ex) {
    case "gateio": {
      const m = await new Gate({}, network).getSpotCurrencyPair({ currency_pair: symbol });
      return {
        tick: unit(m.precision),
        step: unit(m.amount_precision),
        minSize: m.min_base_amount,
        minCost: m.min_quote_amount,
      };
    }
    case "kucoin": {
      const { data: m } = await new Kucoin({}, network).getSymbol({ symbol });
      return {
        tick: m.priceIncrement,
        step: m.baseIncrement,
        minSize: m.baseMinSize,
        minCost: m.minFunds,
      };
    }
    case "coinbase": {
      const m = await new Coinbase({}, network).getPublicProduct({ product_id: symbol });
      return {
        tick: m.price_increment || m.quote_increment,
        step: m.base_increment,
        minSize: m.base_min_size,
        minCost: m.quote_min_size,
      };
    }
    case "hyperliquid": {
      const m = (await new Hyperliquid({}, network).getPerpMetadata()).universe.find(
        (m) => m.name === symbol,
      )!;
      return { tick: unit(6 - m.szDecimals), step: unit(m.szDecimals), minCost: 10 };
    }
    case "kraken": {
      const m = Object.values(
        (await new Kraken({}, network).getAssetPairs({ pair: symbol })).result,
      )[0]!;
      return {
        tick: m.tick_size ?? unit(m.pair_decimals),
        step: unit(m.lot_decimals),
        minSize: m.ordermin,
        minCost: m.costmin,
      };
    }
    case "htx": {
      const m = (await new Htx({}, network).getMarketSymbolsSettings()).data.find(
        (m) => m.symbol === symbol,
      )!;
      return { tick: unit(m.pp), step: unit(m.ap), minCost: m.minov };
    }
    case "binance": {
      const m = (await new Binance({}, network).getExchangeInfo({ symbol })).symbols.find(
        (m) => m.symbol === symbol,
      )!;
      const lot = m.filters.find((f) => f.filterType === "LOT_SIZE")!;
      return {
        tick: m.filters.find((f) => f.filterType === "PRICE_FILTER")!.tickSize,
        step: lot.stepSize,
        minSize: lot.minQty,
        minCost: m.filters.find(
          (f) => f.filterType === "NOTIONAL" || f.filterType === "MIN_NOTIONAL",
        )?.minNotional,
      };
    }
    case "bybit": {
      const m = (await new Bybit({}, network).getInstrumentsInfo({ category: "spot", symbol }))
        .result.list[0]!;
      return {
        tick: m.priceFilter.tickSize,
        step: m.lotSizeFilter.basePrecision,
        minCost: m.lotSizeFilter.minOrderAmt,
      };
    }
    case "okx": {
      const m = (
        await new Okx({}, network).getInstruments({ instType: "SPOT", instId: symbol })
      )[0]!;
      return { tick: m.tickSz, step: m.lotSz, minSize: m.minSz };
    }
    case "bitget": {
      const m = (await new Bitget({}, network).getSpotSymbolInfo({ symbol })).data[0]!;
      return {
        tick: unit(m.pricePrecision),
        step: unit(m.quantityPrecision),
        minCost: m.minTradeUSDT,
      };
    }
  }
}
