#!/usr/bin/env node
import { Command, Option } from "commander";
import { cancelOwned, csv, exchanges, notice, pair, planReversion, scan } from "./index.js";

const program = new Command()
  .name("multi-exchange-mean-reversion-cli")
  .version("0.1.0")
  .description("Scan closed candles and preview guarded reversion orders.")
  .addHelpText("after", `\nExchanges: ${exchanges.join(", ")}\n${notice}`);
const list = (s: string) => s.split(",").map((p) => p.trim());
const symbols = (s: string) => list(s.toUpperCase());
const symbol = (s: string) => s.toUpperCase();
function windowOptions(command: Command, lookback: number) {
  return command
    .option("--interval <interval>", "1m, 5m, 15m, 30m, 1h or 4h", "1h")
    .option("--lookback <bars>", "closed bars (3 to 198)", Number, lookback)
    .option("--fixture", "use synthetic offline data");
}
function scanner(command: Command, lookback: number) {
  return windowOptions(command, lookback)
    .option("--z-threshold <z>", "absolute z-score threshold", Number, 2)
    .option("--exchanges <names>", "comma-separated venues (default all)", list)
    .addOption(new Option("--json", "JSON rows").conflicts(["csv", "table"]))
    .addOption(new Option("--csv", "spreadsheet-safe CSV").conflicts("table"))
    .option("--table", "compact table (default)");
}
function action(command: Command) {
  return command
    .addOption(new Option("--exchange <name>").choices(exchanges).makeOptionMandatory())
    .requiredOption("--symbol <symbol>", "BASE/QUOTE", symbol)
    .option("--live", "send the action with environment credentials")
    .option("--json", "JSON output (default)")
    .addHelpText("after", `\nDry run by default. Exit templates are never submitted.\n${notice}`);
}
function print(rows: Record<string, unknown>[], format: { json?: boolean; csv?: boolean }) {
  if (rows.some((row) => row.error)) process.exitCode = 1;
  if (format.json) console.log(JSON.stringify(rows, null, 2));
  else if (format.csv) console.log(csv(rows));
  else {
    const columns = [
      "exchange",
      "market",
      "quoteExchange",
      "quoteMarket",
      "close",
      "zScore",
      "signal",
      "percentB",
      "keltnerStretch",
      "rsi",
      "halfLife",
      "error",
    ].filter((k) => rows.some((r) => k in r));
    if (rows[0]?.fixture) console.log("Fixture data");
    const cells = [
      columns,
      ...rows.map((row) =>
        columns.map((k) => {
          const v = row[k];
          return typeof v === "number" ? String(+v.toPrecision(6)) : String(v ?? "-");
        }),
      ),
    ];
    const widths = columns.map((_, i) => Math.max(...cells.map((row) => row[i]!.length)));
    for (const row of cells)
      console.log(
        row
          .map((v, i) => v.padEnd(widths[i]!))
          .join("  ")
          .trimEnd(),
      );
  }
}
scanner(program.command("scan").description("Scan individual markets"), 48)
  .requiredOption("--symbols <symbols>", "comma-separated BASE/QUOTE symbols", symbols)
  .action(async (options) => print(await scan(options), options));
scanner(program.command("pair").description("Scan ratios by matching candle times"), 72)
  .requiredOption("--base <symbol>", "numerator BASE/QUOTE", symbol)
  .requiredOption("--quote <symbol>", "denominator BASE/QUOTE", symbol)
  .addOption(new Option("--quote-exchange <name>", "fixed denominator venue").choices(exchanges))
  .action(async (options) => print(await pair(options), options));
windowOptions(
  action(
    program
      .command("plan-reversion")
      .description("Preview a limit entry, mean target and stop guard"),
  ),
  48,
)
  .addOption(new Option("--side <side>").choices(["buy", "sell"]).makeOptionMandatory())
  .requiredOption("--notional-usd <usd>", "USD budget, maximum 100", Number)
  .action(async (options) => {
    if (options.live)
      console.error(
        `${notice}\nLive entry only. Take-profit and stop-loss templates are not submitted or monitored.`,
      );
    console.log(JSON.stringify(await planReversion(options), null, 2));
  });
action(program.command("cancel-owned").description("Preview cancellation of a journal-owned order"))
  .requiredOption("--order-id <id>", "exchange order ID")
  .action(async (options) => {
    if (options.live) console.error(notice);
    console.log(JSON.stringify(await cancelOwned(options), null, 2));
  });
try {
  await program.parseAsync();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Command failed");
  process.exitCode = 1;
}
