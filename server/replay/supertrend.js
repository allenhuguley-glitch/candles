#!/usr/bin/env node
"use strict";
/* Supertrend, long only, on hourly candles. Read-only. Usage: node server/replay/supertrend.js <hourly candles folder> [--fee 1.4] [--sims 500] [--coins BTC-USD,ETH-USD]
   Folder: <COIN-USD>.csv with time_utc,open,high,low,close,volume (from history/candles.js --gran 3600). 4-hour and daily bars are built from the hourly ones (UTC buckets).
   Supertrend (TradingView definition): ATR = Wilder average of the true range over P bars; bands = (high+low)/2 +/- M x ATR; the upper band only moves down, the lower band only moves up, until the close crosses the other one;
   uptrend when the close is above the previous upper band, downtrend when below the previous lower band, otherwise unchanged. The chart in question used Supertrend (10, 3).
   Rule tested: buy at the close of the bar where it flips to UP, sell at the close of the bar where it flips to DOWN (no shorting: spot). Each round trip costs --fee % (default 1.4). Nothing from later bars is used.
   6 variants set in advance: bar 1h / 4h / 1d x (P 10, M 3) and (P 10, M 2). The pool is the coins in the folder (large, established: BTC ETH SOL XRP ADA DOGE LINK AVAX LTC BCH DOT ATOM; coins that died are missing, so results are flattered).
   Per variant: trades, mean/median net %, mean without the best 3%, win rate against the win rate it needs, 95% interval resampling whole entry days, periods A (to 2023-06) / B (2023-07 to 2024-12) / C (2025 on),
   share of the time in the market, and the strategy against BUY AND HOLD on each coin (total return, deepest drawdown, how many coins it beats on return and on drawdown).
   CONTROL: the same number of random entries, each held as many bars as a real trade, from the same pool (luck p = share of random sets with a mean as high or higher), Sidak-adjusted for 6 variants.
   ADOPTION (all must hold): 30+ trades; mean net > 0 with the interval above 0; mean without the best 3% > 0; positive in all three periods; luck p < 0.05 / 6. Beating buy and hold is printed separately: a rule that makes money but loses to holding is not an edge worth the work.
   Limits: only coins that are listed today; close-to-close fills (no spread or slippage beyond the fee); two parameter sets taken from the chart, one sample of history. */
const fs = require("fs"), path = require("path"), {rng, mean, median, meanTrimmed, dayBootstrap} = require("./stats");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const dir = argv[0], FEE = +opt("--fee", 1.4), SIMS = +opt("--sims", 500), ONLY = opt("--coins", "");
if (!dir || !fs.existsSync(dir)) { console.error("usage: node supertrend.js <hourly candles folder> [--fee 1.4] [--sims 500] [--coins A-USD,B-USD]"); process.exit(1); }
const HR = 3600000, load = f => fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n").slice(1).map(x => { const c = x.split(","); return {t: Date.parse(c[0]), o: +c[1], h: +c[2], l: +c[3], c: +c[4], v: +c[5]}; }).filter(r => r.c > 0 && r.t === r.t).sort((a, b) => a.t - b.t);
const raw = {}; for (const f of fs.readdirSync(dir).filter(n => /-USD\.csv$/.test(n))) { const id = f.replace(".csv", ""); if (ONLY && !ONLY.split(",").includes(id)) continue; const r = load(f); if (r.length > 500) raw[id] = r; }
const coins = Object.keys(raw); if (!coins.length) { console.error("no hourly files with 500+ bars in " + dir); process.exit(1); }
function resample(rows, hours) {   // UTC buckets of `hours`; a bucket needs at least half its hours
  if (hours === 1) return rows; const B = hours * HR, out = []; let cur = null, n = 0;
  for (const r of rows) { const b = Math.floor(r.t / B) * B; if (!cur || cur.t !== b) { if (cur && n >= hours / 2) out.push(cur); cur = {t: b, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v}; n = 1; } else { cur.h = Math.max(cur.h, r.h); cur.l = Math.min(cur.l, r.l); cur.c = r.c; cur.v += r.v; n++; } }
  if (cur && n >= hours / 2) out.push(cur); return out;
}
function supertrend(R, P, M) {   // returns dir[] (+1 up, -1 down, 0 not yet defined)
  const n = R.length, dir = new Int8Array(n); let atr = NaN, fu = NaN, fl = NaN, d = 0, trSum = 0;
  for (let i = 1; i < n; i++) {
    const tr = Math.max(R[i].h - R[i].l, Math.abs(R[i].h - R[i - 1].c), Math.abs(R[i].l - R[i - 1].c));
    if (i <= P) { trSum += tr; if (i === P) atr = trSum / P; else continue; } else atr = (atr * (P - 1) + tr) / P;
    const hl2 = (R[i].h + R[i].l) / 2, bu = hl2 + M * atr, bl = hl2 - M * atr, pu = fu, pl = fl;
    if (!(pu === pu)) { fu = bu; fl = bl; d = R[i].c >= hl2 ? 1 : -1; dir[i] = d; continue; }
    fu = bu < pu || R[i - 1].c > pu ? bu : pu; fl = bl > pl || R[i - 1].c < pl ? bl : pl;
    d = R[i].c > pu ? 1 : R[i].c < pl ? -1 : d; dir[i] = d;
  }
  return dir;
}
const cutA = Date.parse("2023-07-01"), cutB = Date.parse("2025-01-01"), per = t => (t < cutA ? 0 : t < cutB ? 1 : 2), pc = v => (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
const variants = []; for (const hours of [1, 4, 24]) for (const M of [3, 2]) variants.push({hours, P: 10, M});
const out = [];
console.log(`SUPERTREND long-only: ${coins.length} coins (${coins.map(c => c.replace("-USD", "")).join(" ")}), fee ${FEE}% per round trip, ${variants.length} variants`);
for (const {hours, P, M} of variants) {
  const trades = [], per_coin = [], bars = {}; let inMkt = 0, totBars = 0;
  for (const c of coins) {
    const R = resample(raw[c], hours), dir = supertrend(R, P, M); bars[c] = R; let eq = 1, peak = 1, mdd = 0, pos = false, ent = -1;
    const start = dir.findIndex(x => x !== 0); if (start < 0) continue;
    for (let i = start; i < R.length; i++) {
      if (i > start) { if (pos) { eq *= R[i].c / R[i - 1].c; inMkt++; } totBars++; }
      const up = dir[i] === 1;
      if (up && !pos && i > start) { pos = true; ent = i; eq *= 1 - FEE / 200; }           // flip to up: buy at this close
      else if (!up && pos) { pos = false; eq *= 1 - FEE / 200; trades.push({t: R[ent].t, c, v: (R[i].c / R[ent].c - 1) * 100 - FEE, len: i - ent, a: ent}); }
      peak = Math.max(peak, eq); mdd = Math.min(mdd, eq / peak - 1);
    }
    let bh = 1, bpeak = 1, bdd = 0; for (let i = start + 1; i < R.length; i++) { bh *= R[i].c / R[i - 1].c; bpeak = Math.max(bpeak, bh); bdd = Math.min(bdd, bh / bpeak - 1); }
    per_coin.push({c, st: (eq - 1) * 100, bh: (bh - 1) * 100, sdd: mdd * 100, bdd: bdd * 100});
  }
  const n = trades.length, name = `${hours === 1 ? "1h" : hours === 4 ? "4h" : "1d"} (${P},${M})`; if (n < 5) { console.log(`\n${name}: only ${n} trades`); continue; }
  const vals = trades.map(t => t.v), m = mean(vals), tr = meanTrimmed(vals, 0.03, 1), iv = dayBootstrap(trades, null), win = vals.filter(x => x > 0).length / n;
  const W = vals.filter(x => x > 0), L = vals.filter(x => x <= 0), aw = W.length ? mean(W) : 0, al = L.length ? -mean(L) : 0, be = aw + al > 0 ? al / (aw + al) : NaN;
  const pm = [0, 1, 2].map(q => { const r = trades.filter(x => per(x.t) === q); return {n: r.length, m: r.length ? mean(r.map(x => x.v)) : NaN}; });
  // control: same count of random entries, each held as many bars as a real trade, from the same pool
  const rnd = rng(17), pool = coins.filter(c => bars[c] && bars[c].length > 200), lens = trades.map(t => t.len); let ge = 0;
  for (let s = 0; s < SIMS; s++) { let sum = 0; for (let k = 0; k < n; k++) { const c = pool[Math.floor(rnd() * pool.length)], R = bars[c], L2 = lens[k], i0 = Math.floor(rnd() * Math.max(1, R.length - L2 - 1)); sum += (R[Math.min(R.length - 1, i0 + L2)].c / R[i0].c - 1) * 100 - FEE; } if (sum / n >= m) ge++; }
  const luck = (ge + 1) / (SIMS + 1), adjP = 1 - Math.pow(1 - luck, variants.length), ok = n >= 30 && m > 0 && iv && iv.lo > 0 && tr > 0 && pm.every(x => x.n > 0 && x.m > 0) && luck < 0.05 / variants.length;
  const beatR = per_coin.filter(x => x.st > x.bh).length, beatD = per_coin.filter(x => x.sdd > x.bdd).length; out.push({name, ok});
  console.log(`\n${name}  trades ${n} (${new Set(trades.map(t => t.c)).size} coins, avg hold ${(mean(lens) * hours / 24).toFixed(1)} days)  net mean ${pc(m)}  median ${pc(median(vals))}  without best 3% ${pc(tr)}  interval [${iv ? pc(iv.lo) : "n/a"}, ${iv ? pc(iv.hi) : "n/a"}]`);
  console.log(`   win ${(100 * win).toFixed(0)}% (needs ${(100 * be).toFixed(0)}%) | periods A / B / C: ${pm.map(x => (x.n ? pc(x.m) : "n/a") + " (" + x.n + ")").join(" / ")} | in the market ${(100 * inMkt / Math.max(1, totBars)).toFixed(0)}% of the time`);
  console.log(`   control: random entries same lengths -> luck p ${luck.toFixed(3)} (adjusted ${adjP.toFixed(3)})`);
  console.log(`   vs BUY AND HOLD per coin: median total return ${pc(median(per_coin.map(x => x.st)))} vs ${pc(median(per_coin.map(x => x.bh)))}; median deepest drawdown ${pc(median(per_coin.map(x => x.sdd)))} vs ${pc(median(per_coin.map(x => x.bdd)))}; beats holding on return in ${beatR}/${per_coin.length} coins, on drawdown in ${beatD}/${per_coin.length}`);
  if (n >= 30 && per_coin.length === coins.length && name.startsWith("1h (10,3)")) for (const x of per_coin) console.log(`      ${x.c.padEnd(9)} strategy ${pc(x.st).padStart(10)} (max drawdown ${x.sdd.toFixed(0)}%)  hold ${pc(x.bh).padStart(10)} (max drawdown ${x.bdd.toFixed(0)}%)`);
}
const pass = out.filter(x => x.ok).map(x => x.name);
console.log(`\nVariants tried: ${variants.length}. ` + (pass.length ? `MEETS the adoption rule: ${pass.join(", ")} (survivorship bias flatters it; needs a forward test and a look against buy and hold above).` : "NONE meets the adoption rule."));
