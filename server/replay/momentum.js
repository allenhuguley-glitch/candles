#!/usr/bin/env node
"use strict";
/* Slow momentum on daily candles. Read-only. Usage: node server/replay/momentum.js <daily candles folder> [--fee 1.4] [--sims 500] [--rebal 7]
   Question: does a LONG-ONLY, SPOT, slow-rebalancing momentum rule on liquid coins beat simply holding Bitcoin after fees, in every period, by more than luck?
   Rules (16 variants, set in advance; judge the deflated Sharpe for 16 tries). Universe = the M most liquid coins that day (trailing 30-day average dollar volume, known before the day), M = 20 or 50.
     TSMOM L      (time-series momentum) every rebalance, hold each universe coin whose own L-day return is positive, equal weight 1/M each, the rest in cash   (L = 30, 90)
     XSMOM L      (cross-sectional momentum) every rebalance, hold the K = 5 universe coins with the highest L-day return, equal weight                       (L = 30, 90)
     + BTC filter each of the above again, but all cash while Bitcoin is below its own 200-day average.
   Timing: a decision uses closes up to and including day t and trades at the close of day t; the position earns day t+1 onward. Rebalance every --rebal days (default 7). Cash earns nothing.
   Costs: --fee % per round trip = half of it on every dollar bought or sold (turnover), so a full swap of the book costs the fee.
   Holdings drift between rebalances (no free daily rebalancing). Evaluation starts when Bitcoin's 200-day average exists, so every variant and the benchmarks cover the same days.
   Benchmarks on the same days: buy and hold Bitcoin, buy and hold Ethereum, and the equal-weight basket of the universe (rebalanced the same way).
   Per variant: CAGR, Sharpe (365 days), worst drawdown, total return in three periods, the day-block bootstrap (20-day blocks) of the yearly return difference against holding Bitcoin, the probabilistic and deflated Sharpe ratio,
   and for XSMOM a LUCK check (random picks of K coins from the same universe on the same days, same fee).
   ADOPTION (all must hold): total return above zero and above buying Bitcoin in all three periods; CAGR and Sharpe above Bitcoin's; interval of the yearly difference above 0; deflated Sharpe above 0.95; luck p below 0.05.
   Limits: only coins listed today are in the data (survivorship bias flatters "buy the winners" the most); no spread or slippage beyond the fee; one 5-year sample with one big bull market. */
const fs = require("fs"), path = require("path"), {rng} = require("./stats");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const dir = argv[0], FEE = +opt("--fee", 1.4) / 100, SIMS = +opt("--sims", 500), REB = +opt("--rebal", 7);
if (!dir || !fs.existsSync(dir)) { console.error("usage: node momentum.js <daily candles folder> [--fee 1.4] [--sims 500] [--rebal 7]"); process.exit(1); }
const DAY = 86400000, D = {}, IDX = {};
for (const f of fs.readdirSync(dir).filter(n => /-USD\.csv$/.test(n))) {
  const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n").slice(1).map(x => { const c = x.split(","); return {t: Date.parse(c[0]), c: +c[4], v: +c[5]}; }).filter(r => r.c > 0 && r.t === r.t);
  if (l.length >= 250) { const k = f.replace(".csv", ""); D[k] = l; IDX[k] = new Map(l.map((r, i) => [r.t, i])); }
}
const BTC = D["BTC-USD"], ETH = D["ETH-USD"]; if (!BTC || !ETH) { console.error("BTC-USD and ETH-USD are needed"); process.exit(1); }
const coins = Object.keys(D), days = BTC.map(r => r.t), btcSma = BTC.map((r, i) => (i >= 199 ? BTC.slice(i - 199, i + 1).reduce((s, x) => s + x.c, 0) / 200 : NaN));
const start = btcSma.findIndex(x => x === x), N = days.length;
const at = (c, t) => { const k = IDX[c].get(t); return k === undefined ? null : k; };
const retOn = (c, j) => { const a = at(c, days[j]), b = at(c, days[j - 1]); return a !== null && b !== null && a === b + 1 ? D[c][a].c / D[c][b].c - 1 : 0; };   // missing day: flat
function universe(i, M) {          // liquidity from the 30 days BEFORE day i
  const t = days[i], out = [];
  for (const c of coins) { const k = at(c, t); if (k === null || k < 30) continue; let s = 0; for (let q = k - 30; q < k; q++) s += D[c][q].c * D[c][q].v; out.push({c, dv: s / 30, k}); }
  return out.sort((a, b) => b.dv - a.dv).slice(0, M);
}
const lookRet = (u, L, t) => { const k = u.k, p = D[u.c][k - L]; return k >= L && p && p.t === t - L * DAY ? D[u.c][k].c / p.c - 1 : NaN; };
// ---- simulate a weights function: weightsAt(i) -> {coin: weight} at the close of day i. Returns the daily return series from `start`+1 to N-1.
function simulate(weightsAt) {
  let cash = 1, prev = 1; const pos = {}, r = [];
  for (let j = start; j < N; j++) {
    if (j > start) for (const c of Object.keys(pos)) pos[c] *= 1 + retOn(c, j);
    let val = cash + Object.values(pos).reduce((s, x) => s + x, 0);
    if ((j - start) % REB === 0) {
      const w = weightsAt(j), tgt = {}; let cost = 0;
      for (const c of new Set([...Object.keys(pos), ...Object.keys(w)])) { const want = (w[c] || 0) * val, have = pos[c] || 0; cost += Math.abs(want - have) * FEE / 2; }
      val -= cost; for (const c of Object.keys(w)) tgt[c] = w[c] * val;
      for (const c of Object.keys(pos)) delete pos[c]; Object.assign(pos, tgt); cash = val - Object.values(tgt).reduce((s, x) => s + x, 0);
    }
    r.push(val / prev - 1); prev = val;      // the fee is inside the day's return
  }
  r[1] = (1 + r[0]) * (1 + r[1]) - 1;        // the entry fee on the first day belongs to the first return
  return r.slice(1);
}
const btcOk = i => BTC[i].c > btcSma[i];
function mkTS(L, M, filt) { return i => { if (filt && !btcOk(i)) return {}; const u = universe(i, M), w = {}; for (const x of u) if (lookRet(x, L, days[i]) > 0) w[x.c] = 1 / M; return w; }; }
function mkXS(L, K, M, filt, rnd) { return i => { if (filt && !btcOk(i)) return {}; const u = universe(i, M).map(x => ({c: x.c, m: lookRet(x, L, days[i])})).filter(x => x.m === x.m), w = {};
  const pick = rnd ? u.slice().sort(() => rnd() - 0.5).slice(0, K) : u.sort((a, b) => b.m - a.m).slice(0, K); for (const x of pick) w[x.c] = 1 / K; return w; }; }
const hold = c => () => ({[c]: 1});
// ---- statistics
const mean = a => a.reduce((s, x) => s + x, 0) / a.length, sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const eq = r => { const e = [1]; for (const x of r) e.push(e[e.length - 1] * (1 + x)); return e; };
const stats = r => { const e = eq(r), yrs = r.length / 365; let pk = 1, dd = 0; for (const v of e) { pk = Math.max(pk, v); dd = Math.min(dd, v / pk - 1); } return {tot: e[e.length - 1] - 1, cagr: Math.pow(e[e.length - 1], 1 / yrs) - 1, sharpe: mean(r) / sd(r) * Math.sqrt(365), dd}; };
const cut = [Date.parse("2023-07-01"), Date.parse("2025-01-01")], dates = days.slice(start + 1);
const periods = r => { const out = [1, 1, 1]; r.forEach((x, k) => { out[dates[k] < cut[0] ? 0 : dates[k] < cut[1] ? 1 : 2] *= 1 + x; }); return out.map(v => v - 1); };
const Phi = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
const PhiInv = p => { let lo = -8, hi = 8; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (Phi(m) < p) lo = m; else hi = m; } return (lo + hi) / 2; };
function psr(r, srStar) { const n = r.length, m = mean(r), s = sd(r), sr = m / s, g3 = r.reduce((q, x) => q + ((x - m) / s) ** 3, 0) / n, g4 = r.reduce((q, x) => q + ((x - m) / s) ** 4, 0) / n; return Phi((sr - srStar) * Math.sqrt(n - 1) / Math.sqrt(1 - g3 * sr + (g4 - 1) / 4 * sr * sr)); }
function blockInterval(a, b, seed) {            // yearly return difference a - b, moving blocks of 20 days
  const d = a.map((x, i) => x - b[i]), n = d.length, B = 20, rnd = rng(seed), out = [];
  for (let s = 0; s < 2000; s++) { let sum = 0, cnt = 0; while (cnt < n) { const st = Math.floor(rnd() * (n - B)); for (let k = 0; k < B && cnt < n; k++, cnt++) sum += d[st + k]; } out.push(sum / n * 365); }
  out.sort((x, y) => x - y); return {lo: out[Math.floor(0.025 * out.length)], hi: out[Math.floor(0.975 * out.length)], share: out.filter(v => v > 0).length / out.length};
}
// ---- run
const btcR = simulate(hold("BTC-USD")), ethR = simulate(hold("ETH-USD")), bs = stats(btcR), bp = periods(btcR), pc = v => (v >= 0 ? "+" : "") + (100 * v).toFixed(0) + "%";
console.log(`SLOW MOMENTUM: ${coins.length} coins, ${dates.length} days (${new Date(dates[0]).toISOString().slice(0, 10)} to ${new Date(dates[dates.length - 1]).toISOString().slice(0, 10)}), round-trip fee ${(FEE * 100).toFixed(1)}%, rebalance every ${REB} days, cash earns 0`);
console.log(`Periods: A = to 2023-06, B = 2023-07 to 2024-12, C = 2025 on.  Columns: total return | CAGR | Sharpe | worst drawdown | A / B / C total return`);
const row = (name, r) => { const s = stats(r), p = periods(r); console.log(`${name.padEnd(34)} ${pc(s.tot).padStart(6)} | ${pc(s.cagr).padStart(5)} | ${s.sharpe.toFixed(2).padStart(5)} | ${pc(s.dd).padStart(5)} | ${p.map(pc).map(x => x.padStart(5)).join(" / ")}`); return s; };
console.log("");
row("Bitcoin buy and hold", btcR); row("Ethereum buy and hold", ethR);
for (const M of [20, 50]) row(`Equal-weight top ${M}, weekly rebal`, simulate(i => { const w = {}; for (const x of universe(i, M)) w[x.c] = 1 / M; return w; }));
const variants = [];
for (const M of [20, 50]) for (const filt of [false, true]) for (const L of [30, 90]) { variants.push({name: `TSMOM ${L}d top${M}${filt ? " +BTC" : ""}`, fn: mkTS(L, M, filt), kind: "ts"}); variants.push({name: `XSMOM ${L}d K5 top${M}${filt ? " +BTC" : ""}`, fn: mkXS(L, 5, M, filt), kind: "xs", L, M, filt}); }
console.log("");
const results = variants.map(v => ({v, r: simulate(v.fn)}));
const srs = results.map(x => mean(x.r) / sd(x.r)), vsr = (() => { const m = mean(srs); return srs.reduce((s, x) => s + (x - m) ** 2, 0) / (srs.length - 1); })();
const g = 0.5772156649, Nn = results.length, srMax = Math.sqrt(vsr) * ((1 - g) * PhiInv(1 - 1 / Nn) + g * PhiInv(1 - 1 / (Nn * Math.E)));
const verdicts = [];
for (const {v, r} of results) {
  const s = row(v.name, r), p = periods(r), iv = blockInterval(r, btcR, 7), dsr = psr(r, srMax); let luck = "";
  if (v.kind === "xs") { let ge = 0; for (let k = 0; k < SIMS; k++) { const rr = simulate(mkXS(v.L, 5, v.M, v.filt, rng(1000 + k))); if (stats(rr).sharpe >= s.sharpe) ge++; } luck = `luck p ${((ge + 1) / (SIMS + 1)).toFixed(3)}`; }
  console.log(`${"".padEnd(34)}   vs Bitcoin: yearly diff ${pc(mean(r.map((x, i) => x - btcR[i])) * 365)} [${pc(iv.lo)}, ${pc(iv.hi)}], share>0 ${(100 * iv.share).toFixed(0)}% | deflated Sharpe ${dsr.toFixed(2)} ${luck}`);
  const beatsBtcAll = p.every((x, k) => x > 0 && x > bp[k]);
  verdicts.push({name: v.name, ok: beatsBtcAll && s.cagr > bs.cagr && s.sharpe > bs.sharpe && iv.lo > 0 && dsr > 0.95 && (v.kind !== "xs" || +luck.split(" ").pop() < 0.05)});
}
console.log(`\nVariants tried: ${Nn}; the deflated Sharpe uses the expected best Sharpe of ${Nn} worthless strategies (per-day ${srMax.toFixed(3)}).`);
const pass = verdicts.filter(x => x.ok).map(x => x.name);
console.log(pass.length ? `MEETS the adoption rule: ${pass.join(", ")} (survivorship bias still flatters it; needs a forward test).` : "NONE meets the adoption rule (positive in all three periods and above Bitcoin, interval above 0, deflated Sharpe above 0.95, luck p below 0.05).");
