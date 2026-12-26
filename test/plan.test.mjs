import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import nock from "nock";
import { cancelOwned, caps, exchanges, planReversion } from "../dist/index.js";
import { reserve } from "../dist/journal.js";

assert.ok(nock.isActive() && process.env.NOCK_OFF !== "true", "Network interception required");
nock.disableNetConnect();
const home = mkdtempSync(join(tmpdir(), "mr-test-"));
process.env.HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));
const base = { exchange: "binance", symbol: "BTC/USDT", side: "buy", notionalUsd: 50 };
test("dry plans for ten venues and both sides have aligned exits and bounded size", async () => {
  for (const exchange of exchanges)
    for (const side of ["buy", "sell"]) {
      const p = await planReversion({ ...base, exchange, side, fixture: true });
      assert.equal(p.dryRun, true);
      assert.equal(p.exitsSubmitted, false);
      assert.ok(+p.entryPrice * p.size <= 50);
      const sign = side === "buy" ? 1 : -1;
      assert.ok((p.takeProfit.price - p.entryPrice) * sign > 0);
      assert.ok((p.entryPrice - p.stopLoss.trigger) * sign > 0);
      assert.equal(p.stopLoss.exchange, exchange);
      assert.ok(p.payload);
    }
});
test("risk and auth gates run before any request", async () => {
  for (const notionalUsd of [-1, 0, Infinity, NaN, 0.001, caps.orderUsd + 1])
    await assert.rejects(planReversion({ ...base, notionalUsd }), /USD/);
  await assert.rejects(planReversion({ ...base, fixture: true, live: true }), /Fixtures/);
  await assert.rejects(planReversion({ ...base, symbol: "BTC/ETH" }), /quote/);
  delete process.env.BINANCE_API_KEY;
  await assert.rejects(planReversion({ ...base, live: true }), /BINANCE_API_KEY/);
});
test("live SDK path reserves before send, stores only owned IDs and scopes cancellation", async () => {
  const id = 54321;
  const symbol = "BTCUSDT";
  const hour = 3600000;
  const now = Math.floor(Date.now() / hour) * hour;
  const file = join(home, ".mean-reversion", "orders.json");
  const key = randomBytes(32).toString("hex");
  process.env.BINANCE_API_KEY = key;
  process.env.BINANCE_API_SECRET = randomBytes(32).toString("hex");
  const scope = nock(/https:\/\/.*/)
    .get(/klines/)
    .reply(
      200,
      [1, 2, 3].map((i) => [now - i * hour, "50000", "51000", "49000", "50500", "1"]),
    )
    .get(/exchangeInfo/)
    .reply(200, {
      symbols: [
        {
          symbol,
          filters: [
            { filterType: "PRICE_FILTER", tickSize: "0.01" },
            { filterType: "LOT_SIZE", stepSize: "0.00001" },
          ],
        },
      ],
    })
    .post(/order/)
    .reply(() => {
      assert.equal(JSON.parse(readFileSync(file))[0].state, "pending");
      return [200, { orderId: id }];
    });
  const plan = await planReversion({ ...base, lookback: 3, live: true });
  scope.done();
  assert.equal(plan.orderId, String(id));
  assert.ok(!readFileSync(file, "utf8").includes(key));
  const action = { ...base, orderId: String(id) };
  assert.ok((await cancelOwned(action)).dryRun);
  await assert.rejects(cancelOwned({ ...action, orderId: "1", live: true }), /owned/);
  await assert.rejects(cancelOwned({ ...action, symbol: "ETH/USDT", live: true }), /owned/);
  process.env.BINANCE_API_KEY = randomBytes(12).toString("hex");
  await assert.rejects(cancelOwned({ ...action, live: true }), /owned/);
  process.env.BINANCE_API_KEY = key;
  nock(/https:\/\/.*/)
    .delete(/order/)
    .reply(500, {});
  await assert.rejects(cancelOwned({ ...action, live: true }), /retained/);
  nock(/https:\/\/.*/)
    .delete(/order/)
    .reply(200, { orderId: id });
  assert.equal((await cancelOwned({ ...action, live: true })).dryRun, false);
  await assert.rejects(cancelOwned({ ...action, live: true }), /owned/);
});
test("persisted session, daily and open caps include uncertain submissions and cancelled spend", async () => {
  process.env.HOME = mkdtempSync(join(home, "limits-"));
  const file = join(process.env.HOME, ".mean-reversion", "orders.json");
  const row = { exchange: "binance", symbol: "BTC/USDT", owner: "0".repeat(64) };
  const send = async () => "1";
  await assert.rejects(
    reserve(row, 5000, async () => {
      throw Error("sensitive");
    }),
    /unconfirmed/,
  );
  const pending = JSON.parse(readFileSync(file))[0];
  assert.equal(pending.state, "pending");
  await reserve(row, 10000, send);
  await assert.rejects(reserve(row, 5001, send), /session/);
  await reserve(row, 1000, send);
  await assert.rejects(reserve(row, 1, send), /Open/);
  const previous = {
    ...pending,
    state: "cancelled",
    orderId: "1",
    created: Date.now() - 7200000,
    cents: 10000,
  };
  writeFileSync(file, JSON.stringify(Array(5).fill(previous)));
  await assert.rejects(reserve(row, 1, send), /daily/);
  writeFileSync(file, "[]");
  await reserve(row, 100, async () => {
    await assert.rejects(reserve(row, 100, send), /locked/);
    return "2";
  });
});
