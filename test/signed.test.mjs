import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { test } from "node:test";
import nock from "nock";
import { exchanges, market } from "../dist/index.js";
import { cancel, entry, submit } from "../dist/orders.js";
import { rules } from "../dist/rules.js";

assert.ok(nock.isActive() && process.env.NOCK_OFF !== "true", "Network interception required");
nock.disableNetConnect();
const orderId = "12345";
const placed = {
  gateio: { id: orderId },
  kucoin: { code: "200000", data: { orderId } },
  coinbase: { success: true, success_response: { order_id: orderId } },
  kraken: { error: [], result: { txid: [orderId] } },
  htx: { status: "ok", data: orderId },
  binance: { orderId: +orderId },
  bybit: { retCode: 0, result: { orderId } },
  okx: { code: "0", msg: "", data: [{ ordId: orderId, sCode: "0" }] },
  bitget: { code: "00000", data: { orderId } },
};
const cancelled = {
  ...placed,
  coinbase: { results: [{ success: true, order_id: orderId }] },
  kraken: { error: [], result: { count: 1 } },
};
const signatures = {
  gateio: "sign",
  kucoin: "kc-api-sign",
  coinbase: "authorization",
  kraken: "api-sign",
  bybit: "x-bapi-sign",
  okx: "ok-access-sign",
  bitget: "access-sign",
};
function verify(ex, { headers, body, params }) {
  if (signatures[ex]) assert.ok(headers.get(signatures[ex]));
  switch (ex) {
    case "gateio":
      assert.equal(headers.get("x-gate-channel-id"), "gateapinode");
      break;
    case "kucoin":
      assert.equal(headers.get("kc-api-partner"), "NODESDK");
      assert.ok(headers.get("kc-api-partner-sign"));
      break;
    case "coinbase":
      assert.match(body.client_order_id, /^cbnode/);
      break;
    case "kraken":
      assert.equal(body.broker, "AA56 N84G TOOP ELJQ");
      break;
    case "htx":
      assert.ok(params.has("Signature"));
      assert.equal(body.channel_code, "AA8568bd0c");
      break;
    case "binance":
      assert.ok(params.has("signature") || body.signature);
      assert.match(body.newClientOrderId ?? params.get("newClientOrderId"), /^x-C5MUFJUJ/);
      break;
    case "bybit":
      assert.equal(headers.get("x-referer"), "bybitapinode");
      break;
    case "okx":
      assert.equal(body.tag, "159881cb7207BCDE");
      break;
    case "bitget":
      assert.equal(headers.get("x-channel-api-code"), "hbnni");
      break;
  }
}
const key = () => randomBytes(32).toString("base64");
const info = {
  allPerpMetas: [{ universe: [{ name: "BTC", szDecimals: 5 }] }],
  spotMeta: { tokens: [], universe: [] },
  perpDexs: [null],
  userRole: { role: "user" },
  maxBuilderFee: 100,
};
for (const ex of exchanges)
  test(`${ex} signs entry with SDK attribution and cancels by ID`, async () => {
    nock.cleanAll();
    const auth = {
      apiKey: ex === "hyperliquid" ? `0x${randomBytes(32).toString("hex")}` : key(),
      apiSecret:
        ex === "coinbase"
          ? generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({
              format: "pem",
              type: "pkcs8",
            })
          : key(),
      apiPass: key(),
      account: "123",
    };
    const calls = [];
    const scope = nock(/https:\/\/.*/).persist();
    let cancelling = false;
    for (const method of ["POST", "DELETE", "GET"])
      scope.intercept(/.*/, method).reply(async (req) => {
        const url = new URL(req.url);
        const text = await req.text();
        const body = text.startsWith("{")
          ? JSON.parse(text)
          : Object.fromEntries(new URLSearchParams(text));
        if (ex === "hyperliquid" && url.pathname === "/info") return [200, info[body.type]];
        calls.push({ path: url.pathname, headers: req.headers, params: url.searchParams, body });
        if (ex === "hyperliquid") {
          const type = body.action.type;
          const statuses = type === "order" ? [{ resting: { oid: +orderId } }] : ["success"];
          return [200, { status: "ok", response: { type, data: { statuses } } }];
        }
        return [200, (cancelling ? cancelled : placed)[ex]];
      });
    const symbol = market(ex, "BTC/USDT");
    const order = entry(ex, symbol, "buy", "50000", "0.001");
    const result = await submit(order, auth).catch(() => {
      throw Error("SDK submission failed");
    });
    assert.equal(result, orderId);
    if (ex === "hyperliquid") {
      const actions = calls.map((c) => c.body.action);
      assert.equal(actions.find((a) => a.type === "setReferrer")?.code, "SIEBLY");
      assert.deepEqual(actions.find((a) => a.type === "order")?.builder, {
        b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2",
        f: 100,
      });
      assert.ok(calls.every((c) => c.body.signature?.r));
    } else verify(ex, calls[0]);
    cancelling = true;
    const count = calls.length;
    assert.ok(await cancel(ex, symbol, result, auth).catch(() => false));
    const sent = calls.slice(count);
    assert.ok(
      sent.some((c) =>
        [c.path, c.params.toString(), JSON.stringify(c.body)].some((value) =>
          value.includes(orderId),
        ),
      ),
    );
  });

test("HTX requests all market settings without a symbols sentinel", async () => {
  nock.cleanAll();
  let query;
  nock(/https:\/\/.*/)
    .get(/market-symbols/)
    .reply((req) => {
      query = new URL(req.url).searchParams;
      return [200, { status: "ok", data: [{ symbol: "btcusdt", pp: 2, ap: 5 }] }];
    });
  const r = await rules("htx", "btcusdt");
  assert.ok(!query.has("symbols"));
  assert.equal(r.step, "0.00001");
});
test("numeric-ID SDKs cannot round an owned ID into another order", async () => {
  for (const ex of ["binance", "hyperliquid"]) {
    const auth = {
      apiKey: ex === "hyperliquid" ? `0x${randomBytes(32).toString("hex")}` : key(),
      apiSecret: key(),
    };
    await assert.rejects(
      cancel(ex, market(ex, "BTC/USDT"), "9007199254740993", auth),
      /Invalid numeric order ID/,
    );
  }
});
