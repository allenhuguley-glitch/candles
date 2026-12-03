#!/usr/bin/env node
"use strict";
/* Offline replay: does a 4-hour, per-coin-adaptive meter (and the price's place in its 4-hour range) say anything about what a flag did next?
   Reads CSVs from the logs folder (minute-*.csv, flags.csv, near-misses.csv, missed-moves.csv). Changes nothing, logs nothing.
   Usage: node server/replay/meter4h.js <logs folder> [--fee 1.4]
   Meter (4 hours before the event, from minute rows):
     flow  = trade-count-weighted buy share, scaled -1..+1
     slope = 4h price change / (this coin's own 1-minute volatility x sqrt(240)), clipped to +-3, scaled -1..+1   (the adaptive part)
     m4h   = mean of the two      pos = where price sits in its 4h range (0 = low, 1 = high)      dhi = % below the 4h high
   Outcome = the flag's 15-minute change minus the round-trip fee (default 1.4 = taker in + maker out). Independent episode = first flag of a coin; later flags of
   that coin within 15 minutes are the same episode. */
const fs = require("fs"), path = require("path");
const dir = process.argv[2], fi = process.argv.indexOf("--fee"), fee = fi > 0 ? +process.argv[fi + 1] : 1.4;
if (!dir || !fs.existsSync(dir)) { console.error("usage: node meter4h.js <logs folder> [--fee 1.4]"); process.exit(1); }
const WIN = 4 * 3600e3, EP_S = 900;
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };

const mins = {};
for (const f of fs.readdirSync(dir).filter(n => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)).sort())
  for (const r of read(f)) (mins[r.prod] = mins[r.prod] || []).push({t: Date.parse(r.time_utc), h: +r.high, l: +r.low, c: +r.close, n: +r.trades, b: +r.buy_pct});
for (const k of Object.keys(mins)) mins[k].sort((a, b) => a.t - b.t);

function meter(prod, T) {
  const a = mins[prod]; if (!a) return null;
  const w = a.filter(r => r.t >= T - WIN && r.t < T);
  if (w.length < 120 || w[0].t > T - WIN + 600e3 || T - w[w.length - 1].t > 180e3) return null;            // need near-full coverage right up to the event
  let tot = 0, net = 0, hi = -Infinity, lo = Infinity; const rets = [];
  for (let i = 0; i < w.length; i++) {
    tot += w[i].n; net += w[i].n * (w[i].b - 50) / 50; hi = Math.max(hi, w[i].h); lo = Math.min(lo, w[i].l);
    if (i && w[i - 1].c > 0 && w[i].c > 0) rets.push(Math.log(w[i].c / w[i - 1].c));
  }
  if (!tot || rets.length < 60 || hi <= lo) return null;
  const mean = rets.reduce((x, y) => x + y, 0) / rets.length, sd = Math.sqrt(rets.reduce((x, y) => x + (y - mean) ** 2, 0) / rets.length);
  const c = w[w.length - 1].c, ret = Math.log(c / w[0].c), z = sd > 0 ? Math.max(-3, Math.min(3, ret / (sd * Math.sqrt(240)))) / 3 : 0, flow = net / tot;
  return {flow, slope: z, m4h: (flow + z) / 2, pos: (c - lo) / (hi - lo), dhi: (hi / c - 1) * 100};
}

const mean = a => { a = a.filter(Number.isFinite); return a.reduce((x, y) => x + y, 0) / a.length; };
function table(title, rows, buckets) {
  console.log("\n" + title);
  console.log("  bucket".padEnd(26) + "n".padStart(4) + "  mean net15  win%  mean net5");
  for (const [name, fn] of buckets) { const s = rows.filter(fn); if (!s.length) { console.log("  " + name.padEnd(24) + "0".padStart(4)); continue; }
    console.log("  " + name.padEnd(24) + String(s.length).padStart(4) + (mean(s.map(r => r.n15)).toFixed(2) + "%").padStart(12) + (Math.round(100 * s.filter(r => r.n15 > 0).length / s.length) + "%").padStart(7) + (mean(s.map(r => r.n5)).toFixed(2) + "%").padStart(11)); }
}
const BK = [["all", () => true],
  ["m4h < -0.2 (4h bearish)", r => r.m.m4h < -0.2], ["m4h -0.2..0.2", r => r.m.m4h >= -0.2 && r.m.m4h <= 0.2], ["m4h > 0.2 (4h bullish)", r => r.m.m4h > 0.2],
  ["pos < 0.33 (low in range)", r => r.m.pos < 0.33], ["pos 0.33..0.67", r => r.m.pos >= 0.33 && r.m.pos <= 0.67], ["pos > 0.67 (high in range)", r => r.m.pos > 0.67],
  ["within 0.5% of 4h high", r => r.m.dhi <= 0.5], ["flow < 0 (4h net selling)", r => r.m.flow < 0], ["flow >= 0 (4h net buying)", r => r.m.flow >= 0]];

// ---- flags ----
const flags = read("flags.csv").filter(r => r.chg_15m_pct !== "" && r.chg_15m_pct != null), seen = new Set(), rows = [];
for (const r of flags) { const key = r.time_utc + r.prod + r.flag; if (seen.has(key)) continue; seen.add(key);
  const t = Date.parse(r.time_utc), m = meter(r.prod, t); if (!m) continue;
  rows.push({t, prod: r.prod, lvl: r.flag, m, n15: +r.chg_15m_pct - fee, n5: (r.chg_5m_pct === "" ? NaN : +r.chg_5m_pct) - fee}); }
rows.sort((a, b) => a.t - b.t);
const lastEp = {}, eps = [];
for (const r of rows) { if (lastEp[r.prod] != null && r.t - lastEp[r.prod] < EP_S * 1000) continue; lastEp[r.prod] = r.t; eps.push(r); }
if (process.argv.includes("--dump")) fs.writeFileSync(process.argv[process.argv.indexOf("--dump") + 1], JSON.stringify(eps.map(r => ({t: r.t, prod: r.prod, n15: r.n15, dhi: r.m.dhi, m4h: r.m.m4h, pos: r.m.pos, flow: r.m.flow}))));   // the episodes behind every table, for checks by coin
console.log(`Flags with a complete 4h window: ${rows.length} of ${flags.length} finished flags; independent episodes: ${eps.length} (coins: ${[...new Set(eps.map(r => r.prod))].map(c => c.replace("-USD", "") + " " + eps.filter(r => r.prod === c).length).join(", ")}). Fee ${fee}%.`);
table("ALL FLAGS (rows overlap in time: do not read as independent)", rows, BK);
table("INDEPENDENT EPISODES (first flag of each coin per 15 min)", eps, BK);
if (eps.length >= 8) {
  const mid = eps[Math.floor(eps.length / 2)].t, h1 = eps.filter(r => r.t < mid), h2 = eps.filter(r => r.t >= mid);
  console.log(`\nTIME HALVES (episodes): first half n=${h1.length}, second half n=${h2.length}`);
  for (const [name, fn] of [["m4h > 0.2", r => r.m.m4h > 0.2], ["m4h < -0.2", r => r.m.m4h < -0.2], ["pos > 0.67", r => r.m.pos > 0.67], ["pos < 0.33", r => r.m.pos < 0.33]]) {
    const a = h1.filter(fn), b = h2.filter(fn); console.log("  " + name.padEnd(14) + "half 1: " + (a.length ? `n=${a.length} mean ${mean(a.map(r => r.n15)).toFixed(2)}%` : "n=0") + "   half 2: " + (b.length ? `n=${b.length} mean ${mean(b.map(r => r.n15)).toFixed(2)}%` : "n=0"));
  }
}

const {progress} = require("./progress");
progress("4-hour meter buckets (net after fee)", eps, BK.slice(1).map(([n, f]) => [n, f]), r => r.n15);

// ---- missed moves: what did the 4h meter say before a 2% move, by direction and by whether a flag existed ----
const mm = [], seenM = new Set();
for (const r of read("missed-moves.csv")) { const key = r.time_utc + r.prod + r.dir; if (seenM.has(key)) continue; seenM.add(key); const t = Date.parse(r.time_utc), m = meter(r.prod, t); if (m) mm.push({dir: r.dir, flag: r.flag, m}); }
if (mm.length) {
  console.log(`\nMISSED-MOVE LOG: ${mm.length} moves with a 4h window. Mean m4h before the move:`);
  for (const [name, fn] of [["up, no flag", r => r.dir === "up" && r.flag === "none"], ["up, flagged/near", r => r.dir === "up" && r.flag !== "none"], ["down, no flag", r => r.dir === "down" && r.flag === "none"], ["down, flagged/near", r => r.dir === "down" && r.flag !== "none"]]) {
    const s = mm.filter(fn); console.log("  " + name.padEnd(22) + (s.length ? `n=${s.length}  m4h ${mean(s.map(r => r.m.m4h)).toFixed(2)}  pos ${mean(s.map(r => r.m.pos)).toFixed(2)}` : "n=0")); }
}
console.log("\nReading guide: nothing here is a rule. Adoption needs 30+ independent episodes, +0.5 pts mean net in both time halves and on 2+ coins/days, beats control.");
