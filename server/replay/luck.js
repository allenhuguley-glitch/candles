#!/usr/bin/env node
"use strict";
/* Luck factor for flag trades. Read-only. Usage: node server/replay/luck.js <logs folder> [--fee 1.4] [--sims 2000] [--trials 150] [--hold 15,60,240]
   For each hold length: the flags' expectancy (mean net % per trade, fixed hold, one episode per coin per 15 minutes) against a RANDOM-ENTRY null: the same coins and the same number of trades
   per coin, entered at random minutes inside that coin's data, same hold, same fee, repeated --sims times. Reports
     edge over luck = observed - average random run (what the flag adds beyond just being in this market for this long)
     p            = share of random runs that did at least as well as the flags (small = unlikely to be luck)
     p adjusted   = p corrected for --trials ideas tried (Sidak: 1-(1-p)^trials); with 150 tries a raw 0.02 is not evidence
   A 1-in-20 result among 150 tries is expected by chance alone, so only the adjusted p counts. Random entries keep the market's drift, so a rising market does not flatter the flags. */
const fs = require("fs"), path = require("path");
const {mean, rng} = require("./stats"), argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const dir = argv[0], FEE = +opt("--fee", 1.4), SIMS = +opt("--sims", 2000), TRIALS = +opt("--trials", 150), HOLDS = String(opt("--hold", "15,60,240")).split(",").map(Number);
if (!dir || !fs.existsSync(dir)) { console.error("usage: node luck.js <logs folder> [--fee 1.4] [--sims 2000] [--trials 150] [--hold 15,60,240]"); process.exit(1); }
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };
const C = {}; let lo = Infinity, hi = -Infinity;
for (const f of fs.readdirSync(dir).filter(n => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)).sort()) for (const r of read(f)) { const m = Math.floor(Date.parse(r.time_utc) / 60000); if (m === m && +r.close > 0) { (C[r.prod] = C[r.prod] || new Map()).set(m, +r.close); if (m < lo) lo = m; if (m > hi) hi = m; } }
const at = (p, m) => { for (let k = 0; k <= 10; k++) { const v = C[p].get(m - k); if (v) return v; } return NaN; };
const flags = read("flags.csv").filter(r => (r.flag === "early" || r.flag === "conf") && +r.price > 0 && C[r.prod]).map(r => ({t: Date.parse(r.time_utc), prod: r.prod, p: +r.price})).sort((a, b) => a.t - b.t), last = {}, eps = [];
for (const f of flags) { if (last[f.prod] && f.t - last[f.prod] < 9e5) continue; last[f.prod] = f.t; eps.push(f); }
const keys = {}; for (const p of Object.keys(C)) keys[p] = [...C[p].keys()];
const rnd = rng(11);
console.log(`LUCK FACTOR: ${eps.length} flag episodes on ${new Set(eps.map(e => e.prod)).size} coins, fee ${FEE}%, ${SIMS} random-entry runs, ${TRIALS} ideas assumed tried`);
console.log("  hold".padEnd(10) + "trades".padStart(7) + "flags".padStart(9) + "random".padStart(9) + "sd".padStart(7) + "edge".padStart(8) + "  p".padStart(8) + "  p adjusted".padStart(13) + "  reading");
for (const H of HOLDS) {
  const obs = [], per = {};
  for (const e of eps) { const m0 = Math.floor(e.t / 60000), x = at(e.prod, m0 + H); if (m0 + H > hi || !(x > 0)) continue; obs.push((x / e.p - 1) * 100 - FEE); per[e.prod] = (per[e.prod] || 0) + 1; }
  if (obs.length < 30) { console.log(`  ${H} min: too few trades`); continue; }
  const o = mean(obs), sims = [];
  for (let s = 0; s < SIMS; s++) { let tot = 0, n = 0; for (const [p, k] of Object.entries(per)) { const ks = keys[p]; for (let j = 0; j < k; j++) { let tries = 0, m, x, y; do { m = ks[Math.floor(rnd() * ks.length)]; x = C[p].get(m); y = at(p, m + H); tries++; } while (!(y > 0) && tries < 20); if (y > 0) { tot += (y / x - 1) * 100 - FEE; n++; } } } if (n) sims.push(tot / n); }
  const mu = mean(sims), sd = Math.sqrt(mean(sims.map(v => (v - mu) ** 2))), p = sims.filter(v => v >= o).length / sims.length, pa = 1 - Math.pow(1 - Math.max(p, 1 / SIMS), TRIALS);
  const f = v => (v >= 0 ? "+" : "") + v.toFixed(2), pf = v => v < 0.001 ? "<0.001" : v.toFixed(3);
  console.log(("  " + (H < 60 ? H + " min" : H / 60 + " h")).padEnd(10) + String(obs.length).padStart(7) + f(o).padStart(9) + f(mu).padStart(9) + sd.toFixed(2).padStart(7) + f(o - mu).padStart(8) + pf(p).padStart(8) + pf(pa).padStart(13) + "  " + (pa < 0.05 && o > mu ? "beyond luck" : o > mu ? "better than random, but could be luck" : "no better than random"));
}
console.log("\nReading guide: 'edge' is what the flags add over entering at random times on the same coins. Both columns are net of the fee, so a negative 'random' just says holding costs the fee on a flat market.\n  A flag that is 'no better than random' has no timing information, whatever its win rate.");
