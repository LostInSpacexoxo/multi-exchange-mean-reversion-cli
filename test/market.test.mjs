import assert from "node:assert/strict";
import { test } from "node:test";
import nock from "nock";
import { exchanges, fetchCandles } from "../dist/index.js";

assert.ok(nock.isActive() && process.env.NOCK_OFF !== "true", "Network interception required");
nock.disableNetConnect();
const hour = 3600000;
const end = Math.floor(Date.now() / hour) * hour;
const times = [0, 1, 2, 3].map((i) => end - i * hour);
const standard = times.map((t) => [t, "2", "5", "1", "4", "7", "9", "0", "1"]);
const responses = {
  gateio: times.map((t) => [t / 1000, "42", "4", "5", "1", "2", "7", true]),
  kucoin: { code: "200000", data: times.map((t) => [t / 1000, "2", "4", "5", "1", "7", "9"]) },
  coinbase: {
    candles: times.map((t) => ({
      start: t / 1000,
      open: "2",
      high: "5",
      low: "1",
      close: "4",
      volume: "7",
    })),
  },
  hyperliquid: times.map((t) => ({ t, o: "2", h: "5", l: "1", c: "4", v: "7" })),
  kraken: {
    error: [],
    result: {
      last: end / 1000,
      XBTUSDT: times.map((t) => [t / 1000, "2", "5", "1", "4", "3", "7", 12]),
    },
  },
  htx: {
    status: "ok",
    data: times.map((t) => ({ id: t / 1000, open: 2, high: 5, low: 1, close: 4, amount: 7 })),
  },
  binance: standard,
  bybit: { retCode: 0, result: { list: standard } },
  okx: { code: "0", msg: "", data: standard },
  bitget: { code: "00000", data: standard },
};
for (const ex of exchanges)
  test(`keyless ${ex} closed, ascending OHLCV`, async () => {
    let path, headers;
    nock.cleanAll();
    if (ex === "hyperliquid")
      for (const [type, body] of Object.entries({
        allPerpMetas: [{ universe: [{ name: "BTC", szDecimals: 5 }] }],
        spotMeta: { tokens: [], universe: [] },
        perpDexs: [null],
      }))
        nock("https://api.hyperliquid.xyz").post("/info", { type }).reply(200, body);
    const scope = nock(ex === "hyperliquid" ? "https://api.hyperliquid.xyz" : /https:\/\/.*/)
      .intercept(/.*/, ex === "hyperliquid" ? "POST" : "GET")
      .reply((uri) => {
        path = uri.url;
        headers = uri.headers;
        return [200, responses[ex]];
      });
    const rows = await fetchCandles(ex, "BTC/USDT", "1h", 3);
    scope.done();
    assert.equal(headers.get("authorization"), null);
    if (ex === "coinbase") assert.match(path, /market\/products\/BTC-USD\/candles/);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0], {
      time: end - 3 * hour,
      open: 2,
      high: 5,
      low: 1,
      close: 4,
      volume: 7,
    });
    assert.equal(rows[2].time, end - hour);
  });
test("reject stale history", async () => {
  nock(/https:\/\/.*/)
    .get(/.*/)
    .reply(200, standard.slice(2));
  await assert.rejects(fetchCandles("binance", "BTC/USDT", "1h", 3));
});
