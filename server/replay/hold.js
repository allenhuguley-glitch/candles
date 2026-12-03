#!/usr/bin/env node
"use strict";
/* Offline replay: hold lengths, trailing stops and letting winners run. Read-only; changes and logs nothing.
   Usage: node server/replay/hold.js <logs folder> [--fee 1.4]
   Trades: every early/conf flag, entered at the flag price, held one position per coin at a time (a flag that fires while that coin is already in a trade is skipped, so the
   trades do not overlap). Exits use minute bars (a minute with no trades keeps the last close): fixed holds; a trailing stop that sells when price falls T% below the highest
   high since entry (filled at the stop, or at the bar's open if it gapped through); stop+target; trailing stop that only starts after a minimum hold. Net = gross minus the fee
   (default 1.4, before spread). Every row shows the median, the mean without the top 3 and a 95% interval of the mean that resamples whole days (trades in one run are not
   independent). The only fair read of a mean is next to its median and interval. A variant is "interesting" only if its mean-without-top-3 and the interval's low end are above zero. */
const fs = require("fs"), path = require("path");
const {mean, median, meanWithoutTop, dayBootstrap} = require("./stats");
const dir = process.argv[2], fee = process.argv.includes("--fee") ? +process.argv[process.argv.indexOf("--fee") + 1] : 1.4;
if (!dir || !fs.existsSync(dir)) { console.error("usage: node hold.js <logs folder> [--fee 1.4]"); process.exit(1); }
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };
const px = {};
for (const f of fs.readdirSync(dir).filter(n => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)).sort())
  for (const r of read(f)) { const m = Math.floor(Date.parse(r.time_utc) / 60000); if (m === m && +r.close > 0) (px[r.prod] = px[r.prod] || {})[m] = {o: +r.open, h: +r.high, l: +r.low, c: +r.close}; }
const flags = read("flags.csv").filter(r => (r.flag === "early" || r.flag === "conf") && +r.price > 0).map(r => ({t: Date.parse(r.time_utc), prod: r.prod, p: +r.price})).filter(r => r.t === r.t).sort((a, b) => a.t - b.t);
const H = m => m * 60e3;
// a rule: (bar, state) -> exit price or null; state = {entry, hi, minutes}. Bars after the entry minute, in order, up to maxMin; at maxMin sell at the close.
const fixed = mins => ({maxMin: mins, step: () => null});
const trail = (T, minHold = 0, maxMin = 480) => ({maxMin, step: (b, s) => { if (s.minutes < minHold) return null; const stop = s.hi * (1 - T / 100); return b.l <= stop ? Math.min(stop, b.o) : null; }});
const stopTarget = (S, G, maxMin = 480) => ({maxMin, step: (b, s) => { const st = s.entry * (1 - S / 100), tg = s.entry * (1 + G / 100); if (b.o <= st) return b.o; if (b.l <= st) return st; if (b.h >= tg) return Math.max(tg, b.o); return null; }});   // stop first when one bar touches both: the cautious order
function run(rule) {
  const out = [], busy = {};
  for (const f of flags) {
    const P = px[f.prod]; if (!P || (busy[f.prod] || 0) > f.t) continue;
    const m0 = Math.floor(f.t / 60000); let hi = f.p, last = f.p, exit = null, em = m0;
    for (let k = 1; k <= rule.maxMin; k++) {
      const b = P[m0 + k]; em = m0 + k;
      if (!b) continue;
      last = b.c; hi = Math.max(hi, b.h);
      const x = rule.step(b, {entry: f.p, hi: Math.max(hi, f.p), minutes: k});
      if (x != null) { exit = x; break; }
    }
    if (exit == null) exit = last;
    busy[f.prod] = (em + 1) * 60e3;
    out.push({t: f.t, prod: f.prod, v: (exit / f.p - 1) * 100 - fee});
  }
  return out;
}
const f2 = v => (v == null || !isFinite(v) ? "n/a" : (v >= 0 ? "+" : "") + v.toFixed(2));
function row(name, rule) {
  const tr = run(rule), v = tr.map(x => x.v), ci = dayBootstrap(tr), days = new Set(tr.map(x => new Date(x.t).toISOString().slice(0, 10))).size;
  const wins = v.filter(x => x > 0).length, t3 = meanWithoutTop(v, 3), ok = t3 > 0 && ci && ci.lo > 0;
  console.log("  " + name.padEnd(30) + String(tr.length).padStart(7) + String(days).padStart(6) + f2(mean(v)).padStart(9) + f2(median(v)).padStart(9) + f2(t3).padStart(10) + (Math.round(100 * wins / (v.length || 1)) + "%").padStart(7) + ("  [" + f2(ci && ci.lo) + ", " + f2(ci && ci.hi) + "]").padStart(18) + (ok ? "  <- check" : ""));
}
console.log(`HOLD STUDY: ${flags.length} early/conf flags, ${Object.keys(px).length} coins, fee ${fee}% round trip, one trade per coin at a time, entered at the flag price (net %, before spread)`);
console.log("  " + "rule".padEnd(30) + "trades".padStart(7) + "days".padStart(6) + "mean".padStart(9) + "median".padStart(9) + "no top 3".padStart(10) + "win".padStart(7) + "  95% interval (days)");
console.log("\n  FIXED HOLD"); for (const m of [5, 15, 30, 60, 120, 240, 480]) row("hold " + (m < 60 ? m + " min" : m / 60 + " h"), fixed(m));
console.log("\n  TRAILING STOP (from the highest high since entry; max hold 8 h)"); for (const T of [1, 2, 3, 5, 8, 12]) row("trail " + T + "%", trail(T));
console.log("\n  TRAILING STOP AFTER A MINIMUM HOLD"); for (const [T, mh] of [[3, 15], [5, 15], [5, 60], [8, 60]]) row(`trail ${T}% after ${mh < 60 ? mh + " min" : mh / 60 + " h"}`, trail(T, mh));
console.log("\n  STOP + TARGET (stop first if one minute touches both; max hold 8 h)"); for (const [S, G] of [[1, 2], [2, 3], [2, 6], [3, 3], [3, 10], [5, 10]]) row(`stop ${S}% target ${G}%`, stopTarget(S, G));
console.log("\nReading guide: 'no top 3' is the mean without the 3 best trades. A row marked 'check' has both that and the interval's low end above 0; that is still only a lead:\n  it needs the same rows on more coins (tick backfill) and the live log before any rule changes. Means far above medians are a few big runs, not an edge.");
