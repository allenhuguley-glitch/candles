#!/usr/bin/env node
"use strict";
/* Buy-the-dump, held for days or weeks, on ESTABLISHED and LIQUID coins only. Read-only. Usage: node server/replay/dipbuy.js <daily candles folder> [--fee 1.4] [--top 30] [--age 365] [--sims 1000]
   Idea tested: "coins that dump climb again; buy the dump, wait, the return is positive". 12 variants set in advance (judge the adjusted p for 12 tries):
     dump  D = 20%, 30%, 40%: the close is at least D% below the highest close of the previous 30 days (first day it crosses; a coin already inside a trade is skipped)
     hold  H = 7, 14, 30, 56 days: sell at the close H days later. No stops (the thesis is that they come back).
   Established and liquid: only the --top (default 30) coins by average dollar volume of the previous 30 days, and only coins with at least --age (default 365) days of history before the signal.
   Entry at the close of the signal day (nothing from later days is used). Each trade costs --fee % (round trip). Results are in % per trade, net of the fee.
   Per variant: trades, days, mean / median net, win rate against the win rate it needs, mean without the best 3%, 95% interval resampling whole entry days, the three periods (A to 2023-06, B 2023-07 to 2024-12, C 2025 on),
   the share of trades that fell another 30%+ before the exit (worst close inside the hold), the share of ALL dump trades that got back to the pre-dump 30-day high within a year (and the share that never did), and two CONTROLS on the same hold and fee:
     RANDOM  the same number of entries on random coin-days from the same established, liquid pool (luck p = share of random draws with a mean as high or higher)
     SAME-DAY  for every dump entry, a random other coin of the pool that was NOT dumping that day, same hold (isolates "the dumped coin" from "the market that day")
   ADOPTION (all must hold, per the repo rule): 30+ trades; mean net above 0 with the interval above 0; mean without the best 3% above 0; positive in all three periods; beats the SAME-DAY control and luck p below 0.05 / 12 (Sidak).
   Limits: only coins listed today are in the data, so coins that died are missing (the dump-and-never-recover case is understated: results are flattered); daily closes only, no spread or slippage beyond the fee; one 5-year sample. */
const fs = require("fs"), path = require("path"), {rng, mean, median, meanTrimmed, dayBootstrap} = require("./stats");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const dir = argv[0], FEE = +opt("--fee", 1.4), TOP = +opt("--top", 30), AGE = +opt("--age", 365), SIMS = +opt("--sims", 1000);
if (!dir || !fs.existsSync(dir)) { console.error("usage: node dipbuy.js <daily candles folder> [--fee 1.4] [--top 30] [--age 365] [--sims 1000]"); process.exit(1); }
const DAY = 86400000, D = {};
for (const f of fs.readdirSync(dir).filter(n => /-USD\.csv$/.test(n))) {
  const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n").slice(1).map(x => { const c = x.split(","); return {t: Date.parse(c[0]), c: +c[4], v: +c[5]}; }).filter(r => r.c > 0 && r.t === r.t);
  if (l.length >= AGE + 60) D[f.replace(".csv", "")] = l;
}
const coins = Object.keys(D);
// per coin per row: rolling 30-day high of the PREVIOUS 30 closes, 30-day average dollar volume of the previous 30 days
const hi30 = {}, dv30 = {};
for (const c of coins) { const a = D[c]; hi30[c] = new Float64Array(a.length).fill(NaN); dv30[c] = new Float64Array(a.length).fill(NaN);
  for (let k = 30; k < a.length; k++) { let m = 0, s = 0; for (let q = k - 30; q < k; q++) { m = Math.max(m, a[q].c); s += a[q].c * a[q].v; } hi30[c][k] = m; dv30[c][k] = s / 30; } }
// the pool: for each day, the TOP coins by dollar volume among coins with enough history
const idx = {}; for (const c of coins) idx[c] = new Map(D[c].map((r, k) => [r.t, k]));
const allDays = [...new Set(coins.flatMap(c => D[c].map(r => r.t)))].sort((a, b) => a - b), pool = new Map();
for (const t of allDays) { const u = []; for (const c of coins) { const k = idx[c].get(t); if (k !== undefined && k >= AGE && dv30[c][k] === dv30[c][k]) u.push({c, k, dv: dv30[c][k]}); } pool.set(t, u.sort((a, b) => b.dv - a.dv).slice(0, TOP)); }
const dumping = (c, k, Dd) => D[c][k].c <= (1 - Dd) * hi30[c][k];
const cutA = Date.parse("2023-07-01"), cutB = Date.parse("2025-01-01"), per = t => (t < cutA ? 0 : t < cutB ? 1 : 2);
const net = (c, k, H) => { const a = D[c]; return k + H < a.length && a[k + H].t === a[k].t + H * DAY ? (a[k + H].c / a[k].c - 1) * 100 - FEE : null; };
const pc = v => (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
console.log(`DIP BUY: ${coins.length} coins; pool = top ${TOP} by dollar volume with at least ${AGE} days of history; fee ${FEE}% round trip; ${allDays.length} days`);
const out = [], variants = [];
for (const Dd of [0.2, 0.3, 0.4]) for (const H of [7, 14, 30, 56]) variants.push({Dd, H});
for (const {Dd, H} of variants) {
  const rows = [], busy = {};
  for (const t of allDays) for (const u of pool.get(t) || []) {
    if (busy[u.c] && t <= busy[u.c]) continue; if (!dumping(u.c, u.k, Dd)) continue;
    if (u.k > 0 && D[u.c][u.k - 1].t === t - DAY && hi30[u.c][u.k - 1] === hi30[u.c][u.k - 1] && dumping(u.c, u.k - 1, Dd)) continue;   // already inside the dump: only the first crossing
    const v = net(u.c, u.k, H); if (v === null) continue; busy[u.c] = t + H * DAY;
    let worst = 0; for (let q = 1; q <= H; q++) worst = Math.min(worst, D[u.c][u.k + q].c / D[u.c][u.k].c - 1);
    let rec = null; const peak = hi30[u.c][u.k]; if (u.k + 365 < D[u.c].length) { rec = false; for (let q = 1; q <= 365; q++) if (D[u.c][u.k + q].c >= peak) { rec = true; break; } }
    rows.push({t, c: u.c, v, worst, rec, p: per(t), dv: u.dv});
  }
  const n = rows.length; if (n < 5) { console.log(`D${Dd * 100}% H${H}d: only ${n} trades`); continue; }
  const vals = rows.map(r => r.v), m = mean(vals), tr = meanTrimmed(vals, 0.03, 1), iv = dayBootstrap(rows, null), win = vals.filter(x => x > 0).length / n;
  const W = vals.filter(x => x > 0), L = vals.filter(x => x <= 0), aw = W.length ? mean(W) : 0, al = L.length ? -mean(L) : 0, be = aw + al > 0 ? al / (aw + al) : NaN;
  const pm = [0, 1, 2].map(q => { const r = rows.filter(x => x.p === q); return {n: r.length, m: r.length ? mean(r.map(x => x.v)) : NaN}; });
  const recKnown = rows.filter(r => r.rec !== null), recShare = recKnown.length ? recKnown.filter(r => r.rec).length / recKnown.length : NaN, fell30 = rows.filter(r => r.worst <= -0.3).length / n;
  // controls
  const flat = []; for (const t of allDays) for (const u of pool.get(t) || []) { const v = net(u.c, u.k, H); if (v !== null) flat.push(v); }
  const rnd = rng(11); let ge = 0; for (let s = 0; s < SIMS; s++) { let sum = 0; for (let k = 0; k < n; k++) sum += flat[Math.floor(rnd() * flat.length)]; if (sum / n >= m) ge++; }
  const luck = (ge + 1) / (SIMS + 1), r2 = rng(13); const same = [];
  for (const r of rows) { const cand = (pool.get(r.t) || []).filter(u => u.c !== r.c && !dumping(u.c, u.k, Dd)); for (let tries = 0; tries < 3 && cand.length; tries++) { const u = cand[Math.floor(r2() * cand.length)], v = net(u.c, u.k, H); if (v !== null) { same.push(v); break; } } }
  const sm = same.length ? mean(same) : NaN, adjP = 1 - Math.pow(1 - luck, variants.length);
  const ok = n >= 30 && m > 0 && iv && iv.lo > 0 && tr > 0 && pm.every(x => x.n > 0 && x.m > 0) && m > sm && luck < 0.05 / variants.length;
  out.push({name: `D${Dd * 100}% H${H}d`, ok});
  console.log(`\nD${Dd * 100}% H${String(H).padStart(2)}d  trades ${n} (${new Set(rows.map(r => r.t)).size} days, ${new Set(rows.map(r => r.c)).size} coins)  net mean ${pc(m)}  median ${pc(median(vals))}  without best 3% ${pc(tr)}  interval [${iv ? pc(iv.lo) : "n/a"}, ${iv ? pc(iv.hi) : "n/a"}]`);
  console.log(`   win ${(100 * win).toFixed(0)}% (needs ${(100 * be).toFixed(0)}%)  | periods A / B / C: ${pm.map(x => (x.n ? pc(x.m) : "n/a") + " (" + x.n + ")").join(" / ")}`);
  console.log(`   fell another 30%+ inside the hold: ${(100 * fell30).toFixed(0)}%  | got back to the pre-dump high within a year: ${isFinite(recShare) ? (100 * recShare).toFixed(0) + "% (" + recKnown.length + " trades with a full year after)" : "n/a"}  | median daily dollar volume of the coin ${(median(rows.map(r => r.dv)) / 1e6).toFixed(0)}M`);
  console.log(`   controls: random entries mean ${pc(mean(flat))}, luck p ${luck.toFixed(3)} (adjusted ${adjP.toFixed(3)}) | same-day other coins mean ${pc(sm)} -> dumped coin minus same-day coin ${pc(m - sm)}`);
}
const pass = out.filter(x => x.ok).map(x => x.name);
console.log(`\nVariants tried: ${variants.length}. ` + (pass.length ? `MEETS the adoption rule: ${pass.join(", ")} (survivorship bias still flatters it; needs a forward test).` : "NONE meets the adoption rule."));
