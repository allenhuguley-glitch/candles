#!/usr/bin/env node
"use strict";
/* Trend following on daily candles across the whole market. Read-only. Usage: node server/replay/trend.js <daily candles folder> [--fee 1.4] [--sims 1000] [--from 2021-01-01] [--to 2026-12-31] [--delay 0] [--min-days 250] [--only "Donchian 20/10"] [--slots 5 --universe 30]
   Rules (set in advance; 10 variants in all, so judge the adjusted p-value for 10 tries):
     SMA n      long while the close is above its n-day average (n = 50, 100, 200)
     Donchian   buy a close above the highest high of the last a days, sell a close below the lowest low of the last b days (a/b = 20/10, 55/20)
     + BTC filter   each of the five again, but only while Bitcoin is above its own 200-day average (enter only then; leave when it falls below)
   --slots K --universe M = SMALL ACCOUNT: at most K positions at once (each 1/K of the account), chosen only from the M most liquid coins that day (trailing 30-day average dollar volume, known before the day), new signals taken in order of liquidity while a slot is free; a signal that fires while all slots are full is skipped (never entered mid-trend).
   --delay N acts on each signal N days late (a check that no result depends on trading at the very close that triggered it); --from/--to limit the period; --only runs the rules whose name contains the text.
   Signals use the close of day t and the position is held from that close, so no day looks ahead. Each switch costs --fee % per round trip (half on entry, half on exit).
   Per rule: TRADES (each in-and-out of one coin): expectancy, win rate vs break-even win rate, payoff, profit factor, interval over exit days, share of winning days that supplies half the winnings,
   and the LUCK check (random start dates on the same coins with the same holding lengths, same fee); then the PORTFOLIO (equal weight over every coin with history, cash earns nothing):
   yearly return, CAGR, worst drawdown, Sharpe, against buying and holding Bitcoin and the equal-weight basket.
   Limits: only coins listed today are in the data (survivorship bias flatters every long strategy and a "buy the winners" idea most); no spread or slippage beyond the fee. */
const fs = require("fs"), path = require("path"), {expectancy, dayBootstrap, mean, rng} = require("./stats");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const dir = argv[0], FEE = +opt("--fee", 1.4), SIMS = +opt("--sims", 1000), FROM = Date.parse(opt("--from", "2021-01-01")), TO = Date.parse(opt("--to", "2100-01-01")), DELAY = +opt("--delay", 0), ONLY = opt("--only", ""), SLOTS = +opt("--slots", 0), UNIV = +opt("--universe", 30), MINROWS = +opt("--min-days", 250), TRIALS = +opt("--trials", 170);
if (!dir || !fs.existsSync(dir)) { console.error("usage: node trend.js <daily candles folder> [--fee 1.4] [--sims 1000] [--from 2021-01-01] [--min-days 250]"); process.exit(1); }
const D = {};
for (const f of fs.readdirSync(dir).filter(n => /-USD\.csv$/.test(n))) {
  const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n").slice(1).map(x => { const c = x.split(","); return {t: Date.parse(c[0]), h: +c[2], l: +c[3], c: +c[4], v: +c[5]}; }).filter(r => r.c > 0 && r.t === r.t);
  if (l.length >= MINROWS) D[f.replace(".csv", "")] = l;
}
const coins = Object.keys(D), BTC = D["BTC-USD"]; if (!BTC) { console.error("BTC-USD missing"); process.exit(1); }
const sma = (a, i, n) => { if (i < n - 1) return NaN; let s = 0; for (let k = i - n + 1; k <= i; k++) s += a[k].c; return s / n; };
const hiN = (a, i, n) => { let m = -Infinity; for (let k = i - n; k < i; k++) m = Math.max(m, a[k].h); return m; }, loN = (a, i, n) => { let m = Infinity; for (let k = i - n; k < i; k++) m = Math.min(m, a[k].l); return m; };
const btcOk = new Map(); BTC.forEach((r, i) => { const s = sma(BTC, i, 200); if (s === s) btcOk.set(r.t, r.c > s); });
// position series per coin for a rule: pos[i] = 1 if long after the close of day i
let RULES = [];
for (const n of [50, 100, 200]) RULES.push({name: `SMA ${n}`, f: (a, i, p) => (i >= n ? (p ? a[i].c > sma(a, i, n) : a[i].c > sma(a, i, n)) : false)});
for (const [A, B] of [[20, 10], [55, 20]]) RULES.push({name: `Donchian ${A}/${B}`, f: (a, i, p) => (i >= A ? (p ? a[i].c >= loN(a, i, B) : a[i].c > hiN(a, i, A)) : false)});
for (const r of RULES.slice()) RULES.push({name: r.name + " + BTC>200d", f: r.f, filter: true});
function positions(a, rule) { const raw = new Uint8Array(a.length); let p = 0; for (let i = 0; i < a.length; i++) { let want = rule.f(a, i, p); if (rule.filter) { const ok = btcOk.get(a[i].t); if (!ok) want = false; } p = want ? 1 : 0; raw[i] = p; } if (!DELAY) return raw; const pos = new Uint8Array(a.length); for (let i = DELAY; i < a.length; i++) pos[i] = raw[i - DELAY]; return pos; }
function trades(rule) {
  const out = [];   // a position still open on the last candle is closed (marked) there, with its exit fee
  for (const c of coins) { const a = D[c], pos = positions(a, rule); let e = -1;
    for (let i = 0; i < a.length; i++) { if (pos[i] && e < 0) e = i; if (e >= 0 && (!pos[i] || i === a.length - 1)) { if (a[e].t >= FROM && a[i].t <= TO) out.push({t: a[i].t, prod: c, v: (a[i].c / a[e].c - 1) * 100 - FEE, days: i - e, e, open: !!pos[i]}); e = -1; } } }
  return out.sort((x, y) => x.t - y.t);
}
function portfolio(rule) {
  const dates = new Map(); // date -> {sum, n}
  for (const c of coins) { const a = D[c], pos = rule ? positions(a, rule) : null;
    for (let i = 1; i < a.length; i++) { if (a[i].t < FROM || a[i].t > TO) continue; const held = rule ? pos[i - 1] : 1, sw = rule ? (pos[i] !== pos[i - 1] ? 1 : 0) : 0, r = (held ? a[i].c / a[i - 1].c - 1 : 0) - sw * FEE / 200;   // half the round trip per switch; cost drawn on the switch day
      const e = dates.get(a[i].t) || {s: 0, n: 0}; e.s += r; e.n++; dates.set(a[i].t, e); } }
  return [...dates.entries()].sort((x, y) => x[0] - y[0]).map(([t, e]) => [t, e.s / e.n]);
}
function stats(series) {
  let eq = 1, pk = 1, dd = 0; const yr = {}, r = series.map(x => x[1]);
  for (const [t, x] of series) { eq *= 1 + x; pk = Math.max(pk, eq); dd = Math.min(dd, eq / pk - 1); const y = new Date(t).getUTCFullYear(); yr[y] = (yr[y] || 1) * (1 + x); }
  const m = mean(r), sd = Math.sqrt(mean(r.map(x => (x - m) ** 2))), yrs = series.length / 365;
  return {cagr: (Math.pow(eq, 1 / yrs) - 1) * 100, dd: dd * 100, sharpe: sd ? m / sd * Math.sqrt(365) : 0, yr, total: (eq - 1) * 100};
}
// ---- small account: K slots, liquidity-ranked universe ----------------------------------------------------------------
function slotSim(rule, K, M) {   // dv[c][i] = mean dollar volume of the 30 days BEFORE day i (day i's own volume is not known at its open)
  const pos = {}, idx = {}, dv = {}, T = new Set();
  for (const c of coins) { const a = D[c]; pos[c] = positions(a, rule); idx[c] = new Map(a.map((r, i) => [r.t, i])); const d = new Float64Array(a.length); let s = 0; for (let i = 0; i < a.length; i++) { d[i] = i >= 30 ? s / 30 : NaN; s += a[i].c * a[i].v; if (i >= 30) s -= a[i - 30].c * a[i - 30].v; } dv[c] = d; for (const r of a) T.add(r.t); }
  const days = [...T].sort((x, y) => x - y), held = new Map(), trs = [], ser = [];
  for (const t of days) {
    if (t < FROM || t > TO) continue;
    let ret = 0, cost = 0;
    for (const [c, e] of [...held]) { const i = idx[c].get(t); if (i == null || i < 1) continue; ret += D[c][i].c / D[c][i - 1].c - 1; if (!pos[c][i]) { trs.push({t, prod: c, v: (D[c][i].c / D[c][e].c - 1) * 100 - FEE, days: i - e}); held.delete(c); cost += FEE / 200; } }
    const cand = [];
    for (const c of coins) { if (held.has(c)) continue; const i = idx[c].get(t); if (i == null || i < 1 || !pos[c][i] || pos[c][i - 1]) continue; const d = dv[c][i]; if (d === d) cand.push([c, i, d]); }
    if (cand.length) { const rankOf = day => { const r = []; for (const c of coins) { const i = idx[c].get(day); if (i != null && dv[c][i] === dv[c][i]) r.push([c, dv[c][i]]); } return r.sort((x, y) => y[1] - x[1]).slice(0, M).map(x => x[0]); }, top = new Set(rankOf(t));
      for (const [c, i] of cand.filter(x => top.has(x[0])).sort((x, y) => y[2] - x[2])) { if (held.size >= K) break; held.set(c, i); cost += FEE / 200; } }
    ser.push([t, (ret - cost) / K]);
  }
  for (const [c, e] of held) { const a = D[c], i = a.length - 1; if (a[i].t <= TO) trs.push({t: a[i].t, prod: c, v: (a[i].c / a[e].c - 1) * 100 - FEE, days: i - e, open: true}); }   // still held at the end: marked at the last close, with the exit fee
  return {trs, ser};
}
const btcSeries = BTC.slice(1).map((r, i) => [r.t, r.c / BTC[i].c - 1]).filter(x => x[0] >= FROM && x[0] <= TO), f2 = v => (v >= 0 ? "+" : "") + v.toFixed(2), f0 = v => (v >= 0 ? "+" : "") + v.toFixed(0);
if (ONLY) RULES = RULES.filter(r => r.name.includes(ONLY));
const rnd = rng(5);
function luck(tr) {   // random start dates on the same coins with the same holding lengths, inside the same period (--from/--to)
  const win = {}; for (const c of coins) { const a = D[c]; let i0 = a.findIndex(r => r.t >= FROM), i1 = a.length - 1; while (i1 >= 0 && a[i1].t > TO) i1--; win[c] = [i0, i1]; }
  const obs = mean(tr.map(t => t.v)), sims = [];
  for (let s = 0; s < SIMS; s++) { let tot = 0, n = 0; for (const t of tr) { const [i0, i1] = win[t.prod]; if (i0 < 0 || i1 - t.days <= i0) continue; const i = i0 + Math.floor(rnd() * (i1 - t.days - i0)), a = D[t.prod]; tot += (a[i + t.days].c / a[i].c - 1) * 100 - FEE; n++; } if (n) sims.push(tot / n); }
  const mu = mean(sims), p = sims.filter(v => v >= obs).length / sims.length; return {mu, p, pa: 1 - Math.pow(1 - Math.max(p, 1 / SIMS), TRIALS)};
}
console.log(`TREND FOLLOWING: ${coins.length} coins with 250+ days, from ${new Date(FROM).toISOString().slice(0, 10)} to ${new Date(Math.min(TO, Date.now())).toISOString().slice(0, 10)}, delay ${DELAY} d, fee ${FEE}% per round trip, ${TRIALS} rule variants, ${SIMS} random runs`);
const sb = stats(btcSeries), sw = stats(portfolio(null));
console.log(`\nBENCHMARKS  buy & hold BTC: total ${f0(sb.total)}%, CAGR ${f2(sb.cagr)}%, worst drawdown ${f0(sb.dd)}%, Sharpe ${sb.sharpe.toFixed(2)}   |   equal-weight basket of all coins: total ${f0(sw.total)}%, CAGR ${f2(sw.cagr)}%, drawdown ${f0(sw.dd)}%, Sharpe ${sw.sharpe.toFixed(2)}`);
const years = Object.keys(sb.yr);
console.log("  by year  " + years.map(y => y + " BTC " + f0((sb.yr[y] - 1) * 100) + "% basket " + f0((sw.yr[y] - 1) * 100) + "%").join(" | "));
if (SLOTS) {
  console.log(`\nSMALL ACCOUNT: ${SLOTS} slots (each ${(100 / SLOTS).toFixed(0)}% of the account), the ${UNIV} most liquid coins, signals taken in liquidity order; cash earns nothing`);
  console.log("  " + "rule".padEnd(26) + "trades".padStart(7) + "expect.".padStart(9) + "win".padStart(6) + "b/e".padStart(6) + "payoff".padStart(8) + "  95% interval".padEnd(20) + "edge".padStart(7) + "adj p".padStart(8) + "total %".padStart(9) + "CAGR %".padStart(8) + "drawdown".padStart(9) + "Sharpe".padStart(8) + "  by year");
  for (const rule of RULES) { const {trs, ser} = slotSim(rule, SLOTS, UNIV), st = stats(ser); if (trs.length < 20) { console.log("  " + rule.name.padEnd(26) + "too few trades (" + trs.length + ")"); continue; }
    const E = expectancy(trs), ci = dayBootstrap(trs), L = luck(trs.map(t => ({...t, days: Math.max(1, t.days)})));
    console.log("  " + rule.name.padEnd(26) + String(E.n).padStart(7) + f2(E.expectancy).padStart(9) + (Math.round(E.win * 100) + "%").padStart(6) + (Math.round(E.breakEvenWin * 100) + "%").padStart(6) + E.payoff.toFixed(2).padStart(8) + ("  [" + f2(ci ? ci.lo : NaN) + ", " + f2(ci ? ci.hi : NaN) + "]").padEnd(20) + f2(E.expectancy - L.mu).padStart(7) + (L.pa < 0.001 ? "<0.001" : L.pa.toFixed(3)).padStart(8) + f0(st.total).padStart(9) + f2(st.cagr).padStart(8) + (f0(st.dd) + "%").padStart(9) + st.sharpe.toFixed(2).padStart(8) + "  " + Object.keys(st.yr).map(y => y + " " + f0((st.yr[y] - 1) * 100) + "%").join(" ")); }
  console.log("\nReading guide: same rules as the full-market table, but only what an account of a few positions could actually hold. Compare with the BTC line above. Small samples: one lucky coin matters.");
  process.exit(0);
}
console.log("\n  TRADES".padEnd(26) + "n".padStart(6) + "expect.".padStart(9) + "win".padStart(6) + "b/e".padStart(6) + "payoff".padStart(8) + "PF".padStart(6) + "avg days".padStart(9) + "  95% interval (exit days)".padEnd(28) + "edge vs random".padStart(15) + "  adj p".padStart(8));
const rep = [];
for (const rule of RULES) {
  const tr = trades(rule); if (tr.length < 30) { console.log("  " + rule.name.padEnd(24) + "too few trades (" + tr.length + ")"); continue; }
  const E = expectancy(tr), ci = dayBootstrap(tr), L = luck(tr), win = Math.round(E.win * 100);
  console.log("  " + rule.name.padEnd(24) + String(E.n).padStart(6) + f2(E.expectancy).padStart(9) + (win + "%").padStart(6) + (Math.round(E.breakEvenWin * 100) + "%").padStart(6) + E.payoff.toFixed(2).padStart(8) + E.profitFactor.toFixed(2).padStart(6) + mean(tr.map(t => t.days)).toFixed(0).padStart(9) + ("  [" + f2(ci ? ci.lo : NaN) + ", " + f2(ci ? ci.hi : NaN) + "]").padEnd(28) + f2(E.expectancy - L.mu).padStart(15) + (L.pa < 0.001 ? "<0.001" : L.pa.toFixed(3)).padStart(8));
  rep.push({rule, tr, E});
}
console.log("\n  PORTFOLIO (equal weight over every coin with history; cash earns nothing)");
console.log("  " + "rule".padEnd(24) + "total %".padStart(9) + "CAGR %".padStart(9) + "drawdown".padStart(10) + "Sharpe".padStart(8) + "  by year");
for (const rule of RULES) { const st = stats(portfolio(rule)); console.log("  " + rule.name.padEnd(24) + f0(st.total).padStart(9) + f2(st.cagr).padStart(9) + (f0(st.dd) + "%").padStart(10) + st.sharpe.toFixed(2).padStart(8) + "  " + Object.keys(st.yr).map(y => y + " " + f0((st.yr[y] - 1) * 100) + "%").join(" ")); }
console.log("\nReading guide: a rule is only interesting if its expectancy interval's low end is above 0, its edge over random start dates is positive with an adjusted p under 0.05, the winners recur (not one year), and its portfolio\n  beats buying Bitcoin or the basket after the drawdown it asks you to sit through. Survivorship bias (only today's listed coins) overstates every row.");
