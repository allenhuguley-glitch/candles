#!/usr/bin/env node
"use strict";
/* Offline replay: how much does the bid-ask spread eat? Read-only; changes and logs nothing.
   Usage: node server/replay/spread.js <logs folder> [--fee 1.4]
   1. Per coin, from spreads-*.csv (one row per coin per minute): median and 90th-percentile spread, share of minutes wider than 1%.
   2. Flag episodes (first flag of a coin per 15 minutes), spread taken from flags.csv, or flags-open.csv for older flags:
      mean 15-minute change after the fee, then after the fee and the spread, by spread bucket.
      Net = chg_15m - fee - spread: entering at the ask and leaving at the bid costs about one full spread against last-trade prices. */
const fs = require("fs"), path = require("path");
const dir = process.argv[2], fi = process.argv.indexOf("--fee"), fee = fi > 0 ? +process.argv[fi + 1] : 1.4;
if (!dir || !fs.existsSync(dir)) { console.error("usage: node spread.js <logs folder> [--fee 1.4]"); process.exit(1); }
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };
const mean = a => a.reduce((x, y) => x + y, 0) / a.length, pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

const per = {};
for (const f of fs.readdirSync(dir).filter(n => /^spreads-\d{4}-\d{2}-\d{2}\.csv$/.test(n))) for (const r of read(f)) if (r.spread_avg_pct !== "") (per[r.prod] = per[r.prod] || []).push(+r.spread_avg_pct);
const coins = Object.keys(per).sort((a, b) => pct(per[b], 0.5) - pct(per[a], 0.5));
if (coins.length) {
  console.log("SPREAD BY COIN (minutes with trades; average spread within each minute)");
  console.log("  coin".padEnd(14) + "minutes".padStart(8) + "  median   p90  >1% of minutes");
  for (const c of coins) { const a = per[c]; console.log("  " + c.replace("-USD", "").padEnd(12) + String(a.length).padStart(8) + (pct(a, 0.5).toFixed(2) + "%").padStart(9) + (pct(a, 0.9).toFixed(2) + "%").padStart(7) + (Math.round(100 * a.filter(x => x > 1).length / a.length) + "%").padStart(10)); }
} else console.log("No spreads-*.csv yet (written by the logger from this version on).");

const open = new Map(); for (const r of read("flags-open.csv")) { const k = r.time_utc + r.prod + r.flag; if (!open.has(k) && r.spread_pct !== "") open.set(k, +r.spread_pct); }
const flags = read("flags.csv").filter(r => r.chg_15m_pct !== "" && r.chg_15m_pct != null), seen = new Set(), rows = [];
for (const r of flags) { const k = r.time_utc + r.prod + r.flag; if (seen.has(k)) continue; seen.add(k);
  const sp = r.spread_pct != null && r.spread_pct !== "" ? +r.spread_pct : open.get(k); if (sp == null) continue;
  rows.push({t: Date.parse(r.time_utc), prod: r.prod, sp, chg: +r.chg_15m_pct}); }
rows.sort((a, b) => a.t - b.t);
const last = {}, eps = []; for (const r of rows) { if (last[r.prod] != null && r.t - last[r.prod] < 900e3) continue; last[r.prod] = r.t; eps.push(r); }
console.log(`\nFLAG EPISODES with a known spread: ${eps.length} (of ${flags.length} finished flags). Fee ${fee}%.`);
console.log("  bucket".padEnd(22) + "n".padStart(4) + "  mean spread  net after fee  net after fee+spread");
for (const [name, fn] of [["all", () => true], ["spread < 0.5%", r => r.sp < 0.5], ["0.5% - 1%", r => r.sp >= 0.5 && r.sp < 1], ["1% - 2%", r => r.sp >= 1 && r.sp < 2], ["2% and wider", r => r.sp >= 2]]) {
  const s = eps.filter(fn); if (!s.length) { console.log("  " + name.padEnd(20) + "0".padStart(4)); continue; }
  console.log("  " + name.padEnd(20) + String(s.length).padStart(4) + (mean(s.map(r => r.sp)).toFixed(2) + "%").padStart(14) + (mean(s.map(r => r.chg - fee)).toFixed(2) + "%").padStart(15) + (mean(s.map(r => r.chg - fee - r.sp)).toFixed(2) + "%").padStart(22)); }
const {progress} = require("./progress");
progress("spread buckets (net after fee and spread)", eps, [["spread < 0.5%", r => r.sp < 0.5], ["spread < 1%", r => r.sp < 1], ["spread 1% or wider (what a cap would skip)", r => r.sp >= 1]], r => r.chg - fee - r.sp);
console.log("\nBy coin: " + [...new Set(eps.map(r => r.prod))].map(c => { const s = eps.filter(r => r.prod === c); return `${c.replace("-USD", "")} n=${s.length} spread ${mean(s.map(r => r.sp)).toFixed(2)}% net ${mean(s.map(r => r.chg - fee - r.sp)).toFixed(2)}%`; }).join("; "));
console.log("\nReading guide: nothing here is a rule. Adoption needs 30+ independent episodes, +0.5 pts mean net in both time halves and on 2+ coins/days, beats control.");
