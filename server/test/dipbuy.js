"use strict";
/* dipbuy.js: a planted dump that always doubles back within 7 days must show up as exactly (+100% - 1.4% fee) per trade; flat coins must not create trades. */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync} = require("child_process");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dip-"));
const write = (name, fn, vol) => { const rows = ["time_utc,open,high,low,close,volume"]; for (let d = 0; d < 300; d++) { const p = fn(d); rows.push(`${new Date(Date.UTC(2025, 0, 1 + d)).toISOString().slice(0, 19)}Z,${p},${p},${p},${p},${vol}`); } fs.writeFileSync(path.join(dir, name + "-USD.csv"), rows.join("\n")); };
write("AAA", d => { const m = d % 40; return d < 40 ? 100 : m >= 0 && m <= 6 ? 55 : m === 7 ? 110 : 100; }, 5000);
write("BBB", () => 100, 1000); write("CCC", () => 100, 900);
const out = execFileSync("node", [path.join(__dirname, "..", "replay", "dipbuy.js"), dir, "--age", "30", "--sims", "20", "--top", "3"], {encoding: "utf8"});
const line = out.split("\n").find(l => l.startsWith("D40% H 7d")); let fail = 0;
const check = (name, ok) => { console.log((ok ? "ok   " : "FAIL ") + name); if (!ok) fail++; };
check("planted dumps are found and each nets +98.60%", !!line && /net mean \+98\.60%/.test(line) && /trades (\d+)/.test(line) && +line.match(/trades (\d+)/)[1] >= 5);
check("a flat coin is never bought (all trades are on AAA: 1 coin)", !!line && /\(\d+ days, 1 coins\)/.test(line));
fs.rmSync(dir, {recursive: true, force: true}); process.exit(fail ? 1 : 0);
