"use strict";
/* Shared by the replays: how far a candidate bucket is from the adoption rule. Prints, never decides.
   Rule: at least 30 independent episodes, beats the current rule (all episodes) by 0.5 pts mean net in BOTH time halves,
   seen on 2+ coins and 2+ UTC days. "Beats control" and "no category drops more than 5 points" are not checked here (see the scorecard). */
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
function progress(title, eps, cands, val) {          // eps: [{t (ms), prod}], cands: [[name, fn]], val(r) = net outcome in %
  console.log("\nPROGRESS TO ADOPTION: " + title + "  (needs 30+ episodes, +0.5 pts vs all episodes in both halves, 2+ coins, 2+ UTC days)");
  console.log("  candidate".padEnd(38) + "episodes".padStart(10) + "  days".padStart(6) + "  coins".padStart(7) + "  half1 vs all".padStart(15) + "  half2 vs all".padStart(15) + "  status");
  if (eps.length < 4) { console.log("  (too few episodes to split into halves)"); return; }
  const sorted = [...eps].sort((a, b) => a.t - b.t), mid = sorted[Math.floor(sorted.length / 2)].t, half = (s, k) => s.filter(r => (k === 1 ? r.t < mid : r.t >= mid));
  const lead = (s, k) => { const a = half(s, k), b = half(eps, k); return a.length && b.length ? mean(a.map(val)) - mean(b.map(val)) : null; };
  const fmt = v => (v == null ? "n/a" : (v >= 0 ? "+" : "") + v.toFixed(2) + " pts");
  for (const [name, fn] of cands) {
    const s = eps.filter(fn), days = new Set(s.map(r => new Date(r.t).toISOString().slice(0, 10))).size, coins = new Set(s.map(r => r.prod)).size, l1 = lead(s, 1), l2 = lead(s, 2), need = [];
    if (s.length < 30) need.push(`${30 - s.length} more episodes`);
    if (days < 2) need.push("a 2nd day");
    if (coins < 2) need.push("a 2nd coin");
    if (l1 == null || l1 < 0.5 || l2 == null || l2 < 0.5) need.push("+0.5 in both halves");
    console.log("  " + name.padEnd(36) + String(s.length).padStart(10) + String(days).padStart(6) + String(coins).padStart(7) + fmt(l1).padStart(15) + fmt(l2).padStart(15) + "  " + (need.length ? "not yet: " + need.join(", ") : "meets the numbers (still check control and categories)"));
  }
}
module.exports = {progress};
