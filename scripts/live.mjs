if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Public network disabled. Set RUN_LIVE_TESTS=1 to opt in.");
  process.exit(1);
}
const { fetchCandles, exchanges } = await import("../dist/index.js");
let passed = 0;
for (const ex of exchanges) {
  try {
    const bars = await fetchCandles(ex, "BTC/USDT", "1h", 48);
    console.log(ex, "PASS", bars.length, "closed hourly candles");
    passed++;
  } catch {
    console.error(ex, "FAIL public BTC candle request or validation failed");
  }
}
console.log(`${passed}/${exchanges.length} passed`);
if (passed !== exchanges.length) process.exitCode = 1;
