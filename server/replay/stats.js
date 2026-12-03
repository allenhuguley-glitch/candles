"use strict";
/* Small robust-statistics helpers shared by the replays. Means are outlier-fragile (one +87% episode made a "meets the numbers" result), so look at the
   median, the mean without the top few, and an interval that resamples whole DAYS (episodes inside one run are not independent). Deterministic: seeded. */
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
const median = a => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const meanWithoutTop = (a, k = 3) => a.length > k ? mean([...a].sort((x, y) => x - y).slice(0, a.length - k)) : NaN;
/* drop the best max(minK, ceil(frac*n)) values: the same SHARE of winners from a small bucket and from the whole set (dropping 3 from 100 and 3 from 1,700 is not a fair comparison) */
const meanTrimmed = (a, frac = 0.03, minK = 3) => { const k = Math.max(minK, Math.ceil(frac * a.length)); return a.length > k ? mean([...a].sort((x, y) => x - y).slice(0, a.length - k)) : NaN; };
const rng = seed => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const dayOf = t => new Date(t).toISOString().slice(0, 10);
/* 95% interval of mean(rows with inSet) - mean(all rows), resampling days with replacement. rows: [{t (ms), v}]; inSet: row -> bool. Without inSet: interval of the plain mean. */
function dayBootstrap(rows, inSet, iters = 1000, seed = 1) {
  const days = new Map();
  for (const r of rows) { const d = dayOf(r.t), e = days.get(d) || {n: 0, s: 0, cn: 0, cs: 0}; e.n++; e.s += r.v; if (!inSet || inSet(r)) { e.cn++; e.cs += r.v; } days.set(d, e); }
  const D = [...days.values()]; if (D.length < 3) return null;
  const rnd = rng(seed), out = [];
  for (let i = 0; i < iters; i++) {
    let n = 0, s = 0, cn = 0, cs = 0;
    for (let k = 0; k < D.length; k++) { const e = D[Math.floor(rnd() * D.length)]; n += e.n; s += e.s; cn += e.cn; cs += e.cs; }
    if (!cn || !n) continue; out.push(inSet ? cs / cn - s / n : cs / cn);
  }
  if (out.length < iters / 2) return null; out.sort((a, b) => a - b);
  return {lo: out[Math.floor(out.length * 0.025)], hi: out[Math.floor(out.length * 0.975)]};
}
/* What a trader actually lives on: expectancy, not hit rate. rows: [{t (ms), v (net % per trade)}].
   expectancy = win% x average win - loss% x average loss (= the mean). payoff = average win / average loss. breakEvenWin = the win rate this payoff needs to break even.
   profitFactor = gross wins / gross losses. kelly = the growth-optimal bet size as a share of capital (p - q/payoff; 0 when there is no edge, shown as a ceiling, never a size).
   Where the profit comes from: days50 = how many of the winning days supply half of all winnings (small = a few lucky days; large = it recurs). A strategy may lose on most trades and still be fine,
   so the question is whether the mean is above zero (interval over days) and whether the winners recur, not whether most trades win. */
function expectancy(rows) {
  const v = rows.map(r => r.v), W = v.filter(x => x > 0), Ls = v.filter(x => x <= 0), gw = W.reduce((a, b) => a + b, 0), gl = -Ls.reduce((a, b) => a + b, 0);
  const aw = W.length ? gw / W.length : 0, al = Ls.length ? gl / Ls.length : 0, p = v.length ? W.length / v.length : 0, payoff = al > 0 ? aw / al : Infinity;
  const day = new Map(); for (const r of rows) day.set(dayOf(r.t), (day.get(dayOf(r.t)) || 0) + r.v);
  const pos = [...day.values()].filter(x => x > 0).sort((a, b) => b - a), tot = pos.reduce((a, b) => a + b, 0); let acc = 0, d50 = 0; for (const x of pos) { acc += x; d50++; if (acc >= tot / 2) break; }
  return {n: v.length, win: p, avgWin: aw, avgLoss: al, payoff, expectancy: mean(v), profitFactor: gl > 0 ? gw / gl : Infinity, breakEvenWin: aw + al > 0 ? al / (aw + al) : NaN,
    kelly: isFinite(payoff) && payoff > 0 ? Math.max(0, p - (1 - p) / payoff) : NaN, days50: d50, winDays: pos.length, days: day.size};
}
module.exports = {rng, expectancy, mean, median, meanWithoutTop, meanTrimmed, dayBootstrap, dayOf};
