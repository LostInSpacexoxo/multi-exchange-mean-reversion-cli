import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const run = (...args) =>
  spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8", env: {} });
test("multi-venue CLI fixtures, threshold and output modes", () => {
  const scan = ["scan", "--symbols", "BTC/USDT,ETH/USDT", "--fixture"];
  const result = run(...scan, "--json", "--z-threshold", "10");
  assert.equal(result.status, 0, result.stderr);
  const rows = JSON.parse(result.stdout);
  assert.equal(rows.length, 20);
  assert.ok(rows.every((r) => r.fixture && r.signal === "neutral" && r.lookback === 48));
  const csv = run(...scan, "--csv", "--exchanges", "htx,okx");
  assert.equal(csv.stdout.trim().split("\n").length, 5);
  assert.match(csv.stdout, /zScore/);
  assert.equal(run(...scan, "--csv", "--json").status, 1);
  const ratio = run(
    "pair",
    "--base",
    "ETH/USDT",
    "--quote",
    "BTC/USDT",
    "--quote-exchange",
    "coinbase",
    "--fixture",
    "--table",
  );
  assert.match(ratio.stdout, /BTC-USD/);
  assert.match(ratio.stdout, /halfLife/);
});
test("CLI dry-run and refused live modes", () => {
  const args = [
    "plan-reversion",
    "--exchange",
    "hyperliquid",
    "--symbol",
    "BTC/USDT",
    "--side",
    "buy",
    "--notional-usd",
    "50",
  ];
  assert.equal(JSON.parse(run(...args, "--fixture").stdout).dryRun, true);
  const live = run(...args, "--live");
  assert.equal(live.status, 1);
  assert.match(live.stderr, /0.1% builder fee/);
  assert.match(live.stderr, /Missing HYPERLIQUID_PRIVATE_KEY/);
  assert.match(run(...args, "--fixture", "--live").stderr, /Fixtures cannot be traded/);
});
