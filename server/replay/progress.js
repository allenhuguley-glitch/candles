"use strict";
/* Shared by the replays: how far a candidate bucket is from the adoption rule. Prints, never decides.
   Rule: at least 30 independent episodes, beats the current rule (all episodes) by 0.5 pts mean net in BOTH time halves,
   seen on 2+ coins and 2+ UTC days. "Beats control" and "no category drops more than 5 points" are not checked here (see the scorecard).
   Robustness (added after one outlier faked a pass): the candidate must also still lead all episodes with the best 3% of each side removed (at least 3), and the 95% interval of
   its lead, resampling whole days, must sit above zero. The ROBUSTNESS table under the progress table shows the median, the mean without the best 3% and that interval. */
const {mean, median, meanTrimmed, dayBootstrap} = require("./stats");
function progress(title, eps, cands, val) {          // eps: [{t (ms), prod}], cands: [[name, fn]], val(r) = net outcome in %
  console.log("\nPROGRESS TO ADOPTION: " + title + "  (needs 30+ episodes, +0.5 pts vs all episodes in both halves, 2+ coins, 2+ UTC days)");
  console.log("  candidate".padEnd(38) + "episodes".padStart(10) + "  days".padStart(6) + "  coins".padStart(7) + "  half1 vs all".padStart(15) + "  half2 vs all".padStart(15) + "  status");
  if (eps.length < 4) { console.log("  (too few episodes to split into halves)"); return; }
  const sorted = [...eps].sort((a, b) => a.t - b.t), mid = sorted[Math.floor(sorted.length / 2)].t, half = (s, k) => s.filter(r => (k === 1 ? r.t < mid : r.t >= mid));
  const lead = (s, k) => { const a = half(s, k), b = half(eps, k); return a.length && b.length ? mean(a.map(val)) - mean(b.map(val)) : null; };
  const fmt = v => (v == null ? "n/a" : (v >= 0 ? "+" : "") + v.toFixed(2) + " pts");
  const rob = [];
  for (const [name, fn] of cands) {
    const s = eps.filter(fn), days = new Set(s.map(r => new Date(r.t).toISOString().slice(0, 10))).size, coins = new Set(s.map(r => r.prod)).size, l1 = lead(s, 1), l2 = lead(s, 2), need = [];
    if (s.length < 30) need.push(`${30 - s.length} more episodes`);
    if (days < 2) need.push("a 2nd day");
    if (coins < 2) need.push("a 2nd coin");
    if (l1 == null || l1 < 0.5 || l2 == null || l2 < 0.5) need.push("+0.5 in both halves");
    const v = s.map(val), t3 = meanTrimmed(v) - meanTrimmed(eps.map(val)), ci = dayBootstrap(eps.map(r => ({t: r.t, v: val(r), r})), x => fn(x.r));
    if (s.length > 3 && !(t3 >= 0)) need.push("outlier-driven (behind all without its best 3%)");
    if (ci && !(ci.lo > 0)) need.push("interval over days includes 0");
    rob.push({name, n: s.length, med: median(v), t3, ci});
    console.log("  " + name.padEnd(36) + String(s.length).padStart(10) + String(days).padStart(6) + String(coins).padStart(7) + fmt(l1).padStart(15) + fmt(l2).padStart(15) + "  " + (need.length ? "not yet: " + need.join(", ") : "meets the numbers and the robustness checks (still check control and categories)"));
  }
  const f = v => (v == null || !isFinite(v) ? "n/a" : (v >= 0 ? "+" : "") + v.toFixed(2));
  console.log("\n  ROBUSTNESS (net %): median of the bucket, its mean-without-best-3% minus all-without-best-3%, 95% interval of its lead (days resampled)");
  for (const r of rob) console.log("  " + r.name.padEnd(36) + ("median " + f(r.med)).padStart(16) + ("  trimmed lead " + f(r.t3)).padStart(22) + ("  interval " + (r.ci ? "[" + f(r.ci.lo) + ", " + f(r.ci.hi) + "]" : "n/a")).padStart(30));
}
module.exports = {progress};
