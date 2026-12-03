#!/usr/bin/env node
"use strict";
/* Single-feature filter slices on the features.js table. Read-only.
   For each of 18 features: the top 20% and the bottom 20% of its values, thresholds taken from the FIRST 60% of time, scored on the LAST 40%.
   Net = outcome - fee (1.4). Prints test-period n, mean, win rate, lead over the test baseline and a day-clustered interval for the mean.
   Usage: node history/slices.js <features.csv> [--y y_15m] [--fee 1.4] */
const fs = require("fs"), {mean, dayBootstrap} = require("../replay/stats");
const a = process.argv.slice(2), opt = (k, d) => (a.includes(k) ? a[a.indexOf(k) + 1] : d), Y = opt("--y", "y_15m"), FEE = +opt("--fee", 1.4);
if (!a[0] || !fs.existsSync(a[0])) { console.error("features csv not found: " + a[0]); process.exit(1); }
const L = fs.readFileSync(a[0], "utf8").trim().split("\n"), H = L[0].split(",");
const FEATS = ["move_pct", "buy_pct", "building", "fast", "r5", "r15", "r60", "r240", "pos240", "from_hi240", "gain_from_low60", "vol_ratio", "buy_pct_15m", "range15", "up_others", "down_others", "n_others", "dhi_prior"];
for (const c of [Y, ...FEATS]) if (!H.includes(c)) { console.error("missing column " + c); process.exit(1); }
const rows = L.slice(1).map(l => { const c = l.split(","), o = {}; H.forEach((k, i) => (o[k] = c[i])); o.t = Date.parse(o.time_utc); return o; }).filter(r => r[Y] !== "" && r.t === r.t).sort((x, y) => x.t - y.t);
const cut = rows[Math.floor(rows.length * 0.6)].t, train = rows.filter(r => r.t < cut), test = rows.filter(r => r.t >= cut), net = r => +r[Y] - FEE;
const q = (v, p) => { const s = v.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }, f = v => (v >= 0 ? "+" : "") + v.toFixed(2);
console.log(`${Y}, fee ${FEE}: ${rows.length} episodes, train ${train.length}, test ${test.length} (from ${new Date(cut).toISOString().slice(0, 10)}); test baseline ${f(mean(test.map(net)))}`);
const base = mean(test.map(net)), out = [], tAll = test.map(r => ({t: r.t, v: net(r), r}));
for (const c of FEATS) { const tv = train.map(r => +r[c]).filter(x => x === x); if (tv.length < 50) continue;
  for (const [side, th, keep] of [["top 20%", q(tv, 0.8), x => x >= q(tv, 0.8)], ["bottom 20%", q(tv, 0.2), x => x <= q(tv, 0.2)]]) {
    const trn = train.filter(r => +r[c] === +r[c] && keep(+r[c])), sel = test.filter(r => +r[c] === +r[c] && keep(+r[c])); if (sel.length < 20 || trn.length < 20) { out.push({c, side, n: sel.length, skip: true}); continue; }
    const v = sel.map(net), s = new Set(sel), ci = dayBootstrap(tAll, x => s.has(x.r));
    out.push({c, side, th, n: sel.length, m: mean(v), win: v.filter(x => x > 0).length / v.length, lead: mean(v) - base, trainLead: mean(trn.map(net)) - mean(train.map(net)), lo: ci && ci.lo, hi: ci && ci.hi}); } }
for (const o of out) console.log(o.skip ? `  ${o.c.padEnd(16)} ${o.side.padEnd(11)} too few (${o.n})` : `  ${o.c.padEnd(16)} ${o.side.padEnd(11)} n ${String(o.n).padStart(4)}  mean ${f(o.m).padStart(6)}  win ${String(Math.round(100 * o.win)).padStart(2)}%  lead ${f(o.lead).padStart(6)}  train lead ${f(o.trainLead).padStart(6)}  [${f(o.lo)}, ${f(o.hi)}]`);
const ok = out.filter(o => !o.skip);
console.log(`\n${ok.length} slices; ${ok.filter(o => o.m > 0).length} with test mean above 0; ${ok.filter(o => o.lo > 0).length} with interval above 0; best test mean ${f(Math.max(...ok.map(o => o.m)))}`);
const top = ok.slice().sort((x, y) => y.trainLead - x.trainLead).slice(0, 6); console.log("top 6 by training lead -> test mean: " + top.map(o => `${o.c} ${o.side} ${f(o.m)}`).join("; "));
