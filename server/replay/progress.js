"use strict";
/* Shared by the replays: how far a candidate bucket is from the adoption rule. Prints, never decides.
   Rule: at least 30 independent episodes, beats the current rule (all episodes) by 0.5 pts mean net in BOTH time halves,
   seen on 2+ coins and 2+ UTC days. "Beats control" and "no category drops more than 5 points" are not checked here (see the scorecard).
   Robustness (added after one outlier faked a pass). Judged on EXPECTANCY (mean net per trade), not on hit rate: most trades may lose if the winners are big enough and recur, so nothing here fails a bucket for a low win rate, a negative median or big winners. What does fail it: its own mean net not above 0 (beating a losing average is not a profit), an interval over whole days that includes 0 (a few lucky days), and a lead that vanishes when any one coin or pair of coins is dropped (one coin's result, not a rule). The trimmed lead is shown for information only: the candidate must also still lead all episodes with the best 3% of each side removed (at least 3), and the 95% interval of
   its lead, resampling whole days, must sit above zero, and the lead must stay above zero when any one coin, or any pair of coins, is removed (a pooled result carried by one coin is that coin's result, not a rule). The ROBUSTNESS table under the progress table shows the median, the mean without the best 3% and that interval. */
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
    let worst = null;                                                  // leave-coins-out: the lead over all episodes after dropping every single coin, and (with 4+ coins) every PAIR of coins, from both sides; the lowest one counts
    const cs = [...new Set(s.map(r => r.prod))], drops = cs.length > 1 ? cs.map(c => [c]) : [];
    if (cs.length >= 3) for (let x = 0; x < cs.length; x++) for (let y = x + 1; y < cs.length; y++) drops.push([cs[x], cs[y]]);
    for (const d of drops) { const s2 = s.filter(r => !d.includes(r.prod)), a2 = eps.filter(r => !d.includes(r.prod)); if (!s2.length || !a2.length) continue; const own = mean(s2.map(val)), l = Math.min(own - mean(a2.map(val)), own); if (worst == null || l < worst.lead) worst = {coin: d.map(c => c.replace("-USD", "")).join("+"), lead: l}; }     // the lower of: its lead over the rest, and its own mean net (a lead over a losing average is not a profit)
    if (s.length && !(mean(v) > 0)) need.push(`still loses after fees (${mean(v).toFixed(2)}%)`);     // beating the other episodes is not enough: the bucket itself has to make money
    if (worst && !(worst.lead > 0)) need.push(`lead or profit gone without ${worst.coin}`);
    if (ci && !(ci.lo > 0)) need.push("interval over days includes 0");
    rob.push({name, n: s.length, med: median(v), t3, ci, worst});
    console.log("  " + name.padEnd(36) + String(s.length).padStart(10) + String(days).padStart(6) + String(coins).padStart(7) + fmt(l1).padStart(15) + fmt(l2).padStart(15) + "  " + (need.length ? "not yet: " + need.join(", ") : "meets the numbers and the robustness checks (still check control and categories)"));
  }
  const f = v => (v == null || !isFinite(v) ? "n/a" : (v >= 0 ? "+" : "") + v.toFixed(2));
  console.log("\n  ROBUSTNESS (net %, information except the interval and the coin check): median, trimmed lead (best 3% of each side removed), 95% interval of the lead (days resampled), lowest lead after dropping any one or two coins");
  for (const r of rob) console.log("  " + r.name.padEnd(36) + ("median " + f(r.med)).padStart(16) + ("  trimmed lead " + f(r.t3)).padStart(22) + ("  interval " + (r.ci ? "[" + f(r.ci.lo) + ", " + f(r.ci.hi) + "]" : "n/a")).padStart(30) + ("  lead w/o " + (r.worst ? r.worst.coin + " " + f(r.worst.lead) : "n/a")).padStart(26));
}
module.exports = {progress};
