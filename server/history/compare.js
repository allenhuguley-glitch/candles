#!/usr/bin/env node
"use strict";
/* Fidelity check: do the flags a historical replay produces match the flags the live logger recorded for the same period?
   Read-only. Usage: node server/history/compare.js <backfill out folder> <live logs folder> [--coin RITUAL-USD] [--tol 3]
   Looks only at the time span both cover. A flag matches when the same coin and level fire within --tol seconds (default 3).
   Reports matched, only-live and only-backfill counts, and for matched flags the difference in flag price and in the 15-minute outcome.
   Why they can differ: the live feed stamps trades with receipt time, history uses the exchange time; live sees the WebSocket, history the REST list; the live logger
   had restarts and run-hours edges. If most live flags are NOT found in the replay, history cannot stand in for the log. */
const fs = require("fs"), path = require("path");
const argv = process.argv.slice(2), opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const [bf, live] = argv.filter((a, i) => !a.startsWith("--") && !["--coin", "--tol"].includes(argv[i - 1]));
if (!bf || !live) { console.error("usage: node compare.js <backfill out folder> <live logs folder> [--coin RITUAL-USD] [--tol 3]"); process.exit(1); }
const coin = opt("--coin", "RITUAL-USD"), TOL = +opt("--tol", 3) * 1000;
const read = (d, f) => { try { const l = fs.readFileSync(path.join(d, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };
const flags = d => read(d, "flags.csv").filter(r => r.prod === coin).map(r => ({t: Date.parse(r.time_utc), lvl: r.flag, p: +r.price, c15: r.chg_15m_pct === "" ? null : +r.chg_15m_pct})).sort((a, b) => a.t - b.t);
const B = flags(bf), L = flags(live);
// the span both cover, from each folder's minute rows for this coin; the last 20 minutes are left out so every flag's 15-minute outcome is complete
const span = d => { let lo = Infinity, hi = -Infinity; for (const f of fs.readdirSync(d).filter(n => /^minute-.*\.csv$/.test(n))) for (const r of read(d, f)) if (r.prod === coin) { const t = Date.parse(r.time_utc); if (t < lo) lo = t; if (t > hi) hi = t; } return {lo, hi}; };
const sb = span(bf), sl = span(live);
if (!isFinite(sb.lo) || !isFinite(sl.lo)) { console.log(`Nothing to compare for ${coin}: no minute rows in ${!isFinite(sb.lo) ? "the backfill" : "the live logs"}.`); process.exit(0); }
const lo = Math.max(sb.lo, sl.lo), hi = Math.min(sb.hi, sl.hi) - 20 * 60e3;
if (!(hi > lo)) { console.log(`The two logs overlap by less than 20 minutes for ${coin}: nothing to compare.`); process.exit(0); }
const inSpan = a => a.filter(x => x.t >= lo && x.t <= hi);
const b = inSpan(B), l = inSpan(L), used = new Set(); let matched = 0; const dp = [], dc = [];
for (const x of l) {
  let best = -1, bd = Infinity;
  b.forEach((y, i) => { if (!used.has(i) && y.lvl === x.lvl && Math.abs(y.t - x.t) <= TOL && Math.abs(y.t - x.t) < bd) { best = i; bd = Math.abs(y.t - x.t); } });
  if (best >= 0) { used.add(best); matched++; dp.push((b[best].p / x.p - 1) * 100); if (x.c15 != null && b[best].c15 != null) dc.push(b[best].c15 - x.c15); }
}
const med = a => { a = [...a].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : null; }, f = (v, n = 3) => v == null ? "-" : v.toFixed(n);
console.log(`Span ${new Date(lo).toISOString()} to ${new Date(hi).toISOString()} (${coin}, tolerance ${TOL / 1000} s)`);
console.log(`  live flags in span:      ${l.length}`);
console.log(`  backfill flags in span:  ${b.length}`);
console.log(`  matched:                 ${matched}  (${l.length ? Math.round(100 * matched / l.length) : 0}% of live flags found in the replay)`);
console.log(`  only in live:            ${l.length - matched}`);
console.log(`  only in backfill:        ${b.length - matched}`);
console.log(`  matched flags: median flag-price difference ${f(med(dp.map(Math.abs)), 4)}%, median 15-minute outcome difference ${f(med(dc.map(Math.abs)))} points`);
const byLvl = lv => `${lv}: live ${l.filter(x => x.lvl === lv).length}, backfill ${b.filter(x => x.lvl === lv).length}`;
console.log("  by level  " + byLvl("early") + " | " + byLvl("conf"));
