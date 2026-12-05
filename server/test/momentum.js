"use strict";
/* momentum.js: a higher fee must lower the result (the first version never charged the fee: results at 0% and 10% were identical). */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync} = require("child_process");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mom-")); let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
for (const c of ["BTC", "ETH", "AAA", "BBB", "CCC"]) { let p = 100; const rows = ["time_utc,open,high,low,close,volume"]; for (let d = 0; d < 420; d++) { p *= 1 + (rnd() - 0.48) * 0.08; rows.push(`${new Date(Date.UTC(2025, 0, 1 + d)).toISOString().slice(0, 19)}Z,${p},${p * 1.01},${p * 0.99},${p},${1000 + rnd() * 100}`); } fs.writeFileSync(path.join(dir, c + "-USD.csv"), rows.join("\n")); }
const run = fee => { const out = execFileSync("node", [path.join(__dirname, "..", "replay", "momentum.js"), dir, "--sims", "2", "--fee", String(fee)], {encoding: "utf8"}); const m = out.split("\n").find(l => l.startsWith("Equal-weight top 20")); return +m.match(/([+-]\d+)%/)[1]; };
const a = run(0), b = run(10); let fail = 0;
const check = (name, ok) => { console.log((ok ? "ok   " : "FAIL ") + name); if (!ok) fail++; };
check(`fee 10% gives a lower equal-weight total than fee 0% (${b}% vs ${a}%)`, b < a);
fs.rmSync(dir, {recursive: true, force: true}); process.exit(fail ? 1 : 0);
