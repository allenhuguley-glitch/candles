#!/usr/bin/env node
"use strict";
/* Scorecard for the Donchian 20/10 + Bitcoin-filter paper lane (donchian.js). Read-only. Usage: node replay/donchian-score.js <logs folder>
   The verdict rules are fixed here, BEFORE any forward data exists, so they cannot be bent to the result:
     TOO EARLY   fewer than 200 closed trades, or less than 365 days since the first entry.
     FAIL        at 365+ days and 200+ trades the 95% interval (over exit days) of the real-fill net per trade after 1.8% (market in, market out) includes 0 or is below it  ->  stays paper-only.
                 Also FAILING EARLY: 100+ trades and the whole interval is below 0.
     PASS        at 365+ days and 200+ trades the interval's low end is above 0 (real fills, 1.8% round trip), and the result is not carried by one quarter (the best quarter removed still has a mean above 0).
                 A pass means "worth a small real test", not "deploy". Net after 1.4% on the close fills (the study's convention) is shown for comparison with the backtest (+3.84%). */
const fs = require("fs"), path = require("path"), {expectancy, dayBootstrap, mean, median} = require("./stats");
const dir = process.argv[2]; if (!dir || !fs.existsSync(dir)) { console.error("usage: node donchian-score.js <logs folder>"); process.exit(1); }
const read = n => { const f = path.join(dir, n); if (!fs.existsSync(f)) return []; const L = fs.readFileSync(f, "utf8").trim().split("\n"), h = L[0].split(","); return L.slice(1).filter(Boolean).map(l => { const c = l.split(","), o = {}; h.forEach((k, i) => (o[k] = c[i])); return o; }); };
const T = read("donchian-trades.csv"), days = read("donchian-days.csv"), f = v => (v >= 0 ? "+" : "") + v.toFixed(2);
const MIN_TRADES = 200, MIN_DAYS = 365, EARLY_TRADES = 100;
console.log(`DONCHIAN 20/10 + BTC>200d PAPER LANE: ${days.length} days processed, ${T.length} closed trades`);
if (!days.length) { console.log("  No data yet. The logger runs it once a day after 00:10 UTC."); process.exit(0); }
const first = Date.parse((T.length ? T.map(r => r.entry_day).sort()[0] : days[0].day)), elapsed = (Date.now() - first) / 864e5;
const stale = days.filter(d => d.src === "close").length, btcOn = days.filter(d => d.btc_ok === "1").length;
console.log(`  first day ${days[0].day}, last ${days[days.length - 1].day}; Bitcoin above its 200-day average on ${btcOn} of ${days.length} days; ${stale} days used closing prices instead of live prices (logger was off); open now: ${days[days.length - 1].open_after}`);
if (!T.length) { console.log("  No closed trades yet."); process.exit(0); }
const block = (name, col, rows) => { const R = rows.map(r => ({t: Date.parse(r.exit_t), prod: r.coin, v: +r[col]})).filter(r => r.v === r.v); if (!R.length) return null; const e = expectancy(R), ci = dayBootstrap(R, () => true) || {lo: NaN, hi: NaN}; const fi = v => (v === v ? f(v) : "n/a"); console.log(`  ${name.padEnd(46)} n ${String(e.n).padStart(4)}  mean ${f(e.expectancy).padStart(6)}  median ${f(median(R.map(r => r.v))).padStart(6)}  win ${Math.round(e.win * 100)}% (needs ${Math.round(e.breakEvenWin * 100)}%)  PF ${e.profitFactor.toFixed(2)}  interval [${fi(ci.lo)}, ${fi(ci.hi)}]`); return {R, e, ci}; };
console.log("");
block("close prices, 1.4% fee (backtest convention)", "net_close_1.4_pct", T);
const real = T.filter(r => r.entry_src === "ticker" && r.exit_src === "ticker"), B = block("REAL fills (ask in, bid out), 1.8% fee  <- verdict", "net_fill_1.8_pct", real);
if (real.length < T.length) console.log(`  (${T.length - real.length} trades had a closing-price fill at one end and are left out of the verdict line)`);
const byExit = {}; for (const r of real) (byExit[r.exit_day.slice(0, 7)] = byExit[r.exit_day.slice(0, 7)] || []).push(+r["net_fill_1.8_pct"]);
const months = Object.entries(byExit).sort(); if (months.length) console.log("\n  by exit month (real fills, 1.8%): " + months.map(([m, v]) => `${m} ${f(mean(v))} (${v.length})`).join(" | "));
let verdict;
if (!B || B.R.length < EARLY_TRADES) verdict = "TOO EARLY";
else if (B.R.length < MIN_TRADES || elapsed < MIN_DAYS) verdict = B.ci.hi < 0 ? "FAILING EARLY (whole interval below 0)" : "TOO EARLY";
else if (B.ci.lo > 0) { const q = {}; for (const r of B.R) { const d = new Date(r.t), k = d.getUTCFullYear() + "Q" + (Math.floor(d.getUTCMonth() / 3) + 1); (q[k] = q[k] || []).push(r.v); } const best = Object.entries(q).sort((a, b) => mean(b[1]) * b[1].length - mean(a[1]) * a[1].length)[0][0], rest = B.R.filter(r => { const d = new Date(r.t); return d.getUTCFullYear() + "Q" + (Math.floor(d.getUTCMonth() / 3) + 1) !== best; }).map(r => r.v);
  verdict = rest.length && mean(rest) > 0 ? "PASS (worth a small real test, not a deployment)" : `FAIL (carried by one quarter, ${best})`; }
else verdict = "FAIL (interval includes 0 or is below it): stays paper-only";
console.log(`\n  ${Math.round(elapsed)} days since the first entry, ${real.length} real-fill trades.  VERDICT: ${verdict}`);
