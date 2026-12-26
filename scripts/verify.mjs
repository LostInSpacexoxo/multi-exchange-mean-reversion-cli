import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "mr-pack-"));
const name = "multi-exchange-mean-reversion-cli";
const run = (bin, args, cwd = dir) =>
  execFileSync(bin, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
try {
  // The parent script has already compiled the sources.
  const filename = run(
    "npm",
    ["pack", "--silent", "--ignore-scripts", "--pack-destination", dir],
    process.cwd(),
  ).trim();
  const archive = join(dir, filename);
  const files = run("tar", ["-tzf", archive]).trim().split("\n");
  const allowed =
    /^package\/(?:LICENSE|README\.md|package\.json|dist\/(?:cli|index|engine|market|scanner|journal|orders|plan|rules)\.(?:js|d\.ts))$/;
  const sensitive = [
    /\/workspace|\/home\/box|file:\/\/\/|node:test|from ["']nock/,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:npm_|gh[pousr]_|github_pat_)[a-zA-Z0-9_]{20,}|AKIA[A-Z0-9]{16}/,
    /(?:api[_-]?(?:key|secret|passphrase)|password|private[_-]?key|token|_authToken)["']?\s*[:=]\s*["'][^"'\n]{6,}["']/i,
    /https?:\/\/[^/\s]+:[^/\s]+@|Bearer\s+[\w.-]{16,}/i,
  ];
  for (const path of files) {
    assert.ok(allowed.test(path), `Unexpected packed artifact ${path}`);
    const body = run("tar", ["-xOzf", archive, path]);
    assert.ok(!sensitive.some((re) => re.test(body)), `Suspicious content in ${path}`);
  }
  for (const path of ["README.md", "LICENSE", "dist/index.d.ts", "dist/cli.js"])
    assert.ok(files.includes(`package/${path}`));
  console.log("Inspected", files.length, "tarball entries");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }));
  run("npm", ["install", "--ignore-scripts", "--no-fund", "--no-audit", archive]);
  const cli = join(dir, "node_modules", ".bin", name);
  assert.match(run(cli, ["--help"]), /plan-reversion/);
  assert.equal(
    JSON.parse(run(cli, ["scan", "--symbols", "BTC/USDT", "--fixture", "--json"])).length,
    10,
  );
  run(process.execPath, [
    "--input-type=module",
    "-e",
    `import { scan, pair, planReversion, cancelOwned } from '${name}'; if ((await scan({symbols:['BTC/USDT'],fixture:true})).length !== 10) process.exit(1)`,
  ]);
  writeFileSync(
    join(dir, "check.mts"),
    `import { scan, pair, planReversion, type Exchange, type ReversionPlan } from '${name}';
 const exchange:Exchange='kraken';
 const rows=await scan({symbols:['BTC/USDT'],exchanges:[exchange],fixture:true});
 if (!('error' in rows[0])) {const z:number=rows[0].zScore}
 const plan:ReversionPlan=await planReversion({exchange,symbol:'BTC/USDT',side:'buy',notionalUsd:50,fixture:true});
 if(plan.exchange==='kraken'){const volume:string=plan.payload.volume}
 // @ts-expect-error Unknown venues must be rejected.
 await pair({base:'ETH/USDT',quote:'BTC/USDT',exchanges:['unknown']});`,
  );
  run(process.execPath, [
    resolve("node_modules/typescript/bin/tsc"),
    "--strict",
    "--noEmit",
    "--module",
    "NodeNext",
    "--target",
    "ES2023",
    "check.mts",
  ]);
  console.log("Clean install, CLI help and fixtures, ESM exports and strict declarations passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
