#!/usr/bin/env node
"use strict";
/* Offline replay: how long do runs last, and how far into a run was the flag? Read-only; changes and logs nothing.
   Usage: node server/replay/runlen.js <logs folder> [--fee 1.4] [--rev 2] [--back 60]
   1. Up-legs per coin, from minute-*.csv: a zigzag on minute closes. A leg runs from a trough to the next peak; it ends when price falls
      --rev % (default 2) from the peak. Per coin: number of legs, median and 75th-percentile length (minutes) and gain (%).
      Legs under 1% are ignored. The leg in progress at the end of the data is dropped.
   2. Each flag episode (first flag of a coin per 15 minutes): where in its run it fired.
        run age  = minutes since the lowest close in the --back minutes (default 60) before the flag
        run gain = % already gained from that low to the flag price
        age vs typical = run age / this coin's median up-leg length;  gain vs typical = run gain / its median up-leg gain
      Outcome = the flag's 15-minute change minus the round-trip fee (default 1.4). Also the median minutes from the flag to the high of the next 15 minutes.
   Typical lengths use the whole file, so a flag's own run is part of its coin's typical. Fine for a first look, not for a rule. */
const fs = require("fs"), path = require("path");
const dir = process.argv[2], arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? +process.argv[i + 1] : d; };
const fee = arg("--fee", 1.4), REV = arg("--rev", 2), BACK = arg("--back", 60), EP_S = 900, MIN_LEG = 1;
if (!dir || !fs.existsSync(dir)) { console.error("usage: node runlen.js <logs folder> [--fee 1.4] [--rev 2] [--back 60]"); process.exit(1); }
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };
const mean = a => a.reduce((x, y) => x + y, 0) / a.length, pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const f1 = x => x == null ? "  -" : x.toFixed(1);

const px = {};   // prod -> {minute: {o,h,l,c}}
for (const f of fs.readdirSync(dir).filter(n => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)).sort())
  for (const r of read(f)) { const m = Math.floor(Date.parse(r.time_utc) / 60000); if (m === m && +r.close > 0) (px[r.prod] = px[r.prod] || {})[m] = {o: +r.open, h: +r.high, l: +r.low, c: +r.close}; }

// 1. up-legs per coin (zigzag on closes, minutes with trades only)
const legs = {};
for (const p of Object.keys(px)) {
  const ms = Object.keys(px[p]).map(Number).sort((a, b) => a - b); if (ms.length < 30) continue;
  let lo = {m: ms[0], v: px[p][ms[0]].c}, hi = lo, out = [];
  for (const m of ms) { const v = px[p][m].c;
    if (v < lo.v && hi === lo) lo = {m, v}, hi = lo;                                   // new trough before any rise
    else if (v > hi.v) hi = {m, v};                                                    // rising: extend peak
    else if (hi !== lo && (hi.v - v) / hi.v * 100 >= REV) {                            // fell REV% from the peak: leg is over
      const g = (hi.v / lo.v - 1) * 100; if (g >= MIN_LEG) out.push({from: lo.m, mins: hi.m - lo.m, gain: g});
      lo = {m, v}; hi = lo; }
    else if (hi === lo && v > lo.v) hi = {m, v};
    if (hi !== lo && v < lo.v) { lo = {m, v}; hi = lo; } }
  legs[p] = out;
}
const coinsWithLegs = Object.keys(legs).filter(p => legs[p].length).sort((a, b) => legs[b].length - legs[a].length);
console.log(`RUN LENGTHS PER COIN (up-legs: trough to peak, ends on a ${REV}% fall from the peak; legs under ${MIN_LEG}% ignored)`);
console.log("  coin".padEnd(14) + "legs".padStart(5) + "  med min  p75 min  med gain%  p75 gain%  longest min");
for (const p of coinsWithLegs) { const L = legs[p], d = L.map(x => x.mins), g = L.map(x => x.gain);
  console.log("  " + p.replace("-USD", "").padEnd(12) + String(L.length).padStart(5) + f1(pct(d, 0.5)).padStart(10) + f1(pct(d, 0.75)).padStart(9) + f1(pct(g, 0.5)).padStart(11) + f1(pct(g, 0.75)).padStart(11) + String(Math.max(...d)).padStart(12)); }
if (!coinsWithLegs.length) console.log("  (not enough minute data yet)");
// across the day: legs by UTC hour
const byHour = {}; for (const p of coinsWithLegs) for (const l of legs[p]) { const h = new Date(l.from * 60000).getUTCHours(); (byHour[h] = byHour[h] || []).push(l); }
const hrs = Object.keys(byHour).map(Number).sort((a, b) => a - b);
if (hrs.length) { console.log("\nRUN LENGTHS THROUGH THE DAY (all coins; leg grouped by the UTC hour it started)");
  console.log("  hour UTC".padEnd(12) + "legs".padStart(5) + "  med min  med gain%");
  for (const h of hrs) console.log("  " + String(h).padStart(2, "0") + ":00".padEnd(7) + String(byHour[h].length).padStart(5) + f1(pct(byHour[h].map(x => x.mins), 0.5)).padStart(10) + f1(pct(byHour[h].map(x => x.gain), 0.5)).padStart(11)); }

// 2. flags
const flags = read("flags.csv").filter(r => r.chg_15m_pct !== "" && r.chg_15m_pct != null), seen = new Set(), rows = [];
for (const r of flags) { const k = r.time_utc + r.prod + r.flag; if (seen.has(k)) continue; seen.add(k);
  const a = px[r.prod]; if (!a) continue;
  const t = Date.parse(r.time_utc), m = Math.floor(t / 60000), price = +r.price; if (!(price > 0)) continue;
  let low = null; for (let k2 = m - BACK; k2 <= m; k2++) { const v = a[k2]; if (v && (!low || v.l <= low.v)) low = {m: k2, v: v.l}; }
  if (!low) continue;
  const age = m - low.m, gain = (price / low.v - 1) * 100, L = legs[r.prod] || [];
  const tAge = L.length >= 3 ? pct(L.map(x => x.mins), 0.5) : null, tGain = L.length >= 3 ? pct(L.map(x => x.gain), 0.5) : null;
  let pk = null, pv = -1; for (let k2 = m; k2 <= m + 15; k2++) { const v = a[k2]; if (v && v.h > pv) { pv = v.h; pk = k2 - m; } }
  rows.push({t, prod: r.prod, age, gain, ageX: tAge ? age / tAge : null, gainX: tGain ? gain / tGain : null, pk: pv > price ? pk : 0, n15: +r.chg_15m_pct - fee}); }
rows.sort((a, b) => a.t - b.t);
const last = {}, eps = []; for (const r of rows) { if (last[r.prod] != null && r.t - last[r.prod] < EP_S * 1000) continue; last[r.prod] = r.t; eps.push(r); }
console.log(`\nFLAG EPISODES with run data: ${eps.length} (of ${flags.length} finished flags). Fee ${fee}%. Run low = lowest minute low in the ${BACK} minutes before the flag.`);
const B = [["all", () => true],
  ["run age < 5 min", r => r.age < 5], ["run age 5 - 15 min", r => r.age >= 5 && r.age < 15], ["run age 15 - 30 min", r => r.age >= 15 && r.age < 30], ["run age 30+ min", r => r.age >= 30],
  ["run gain < 2%", r => r.gain < 2], ["run gain 2% - 5%", r => r.gain >= 2 && r.gain < 5], ["run gain 5% or more", r => r.gain >= 5],
  ["age < half typical", r => r.ageX != null && r.ageX < 0.5], ["age 0.5x - 1x typical", r => r.ageX != null && r.ageX >= 0.5 && r.ageX < 1], ["age past typical", r => r.ageX != null && r.ageX >= 1],
  ["gain < half typical", r => r.gainX != null && r.gainX < 0.5], ["gain 0.5x - 1x typical", r => r.gainX != null && r.gainX >= 0.5 && r.gainX < 1], ["gain past typical", r => r.gainX != null && r.gainX >= 1]];
console.log("  bucket".padEnd(28) + "n".padStart(4) + "  mean net15  win%  med min to 15-min high");
for (const [name, fn] of B) { const s = eps.filter(fn); console.log("  " + name.padEnd(26) + String(s.length).padStart(4) + (s.length ? (mean(s.map(r => r.n15)).toFixed(2) + "%").padStart(12) + (Math.round(100 * s.filter(r => r.n15 > 0).length / s.length) + "%").padStart(6) + f1(pct(s.map(r => r.pk), 0.5)).padStart(12) : "")); }
if (eps.length >= 8) { const mid = eps[Math.floor(eps.length / 2)].t, h1 = eps.filter(r => r.t < mid), h2 = eps.filter(r => r.t >= mid);
  console.log(`\nTIME HALVES (episodes): first half n=${h1.length}, second half n=${h2.length}`);
  for (const [name, fn] of [["age < 15 min", r => r.age < 15], ["age 15+ min", r => r.age >= 15], ["gain < 5%", r => r.gain < 5], ["gain 5%+", r => r.gain >= 5]]) {
    const a = h1.filter(fn), b = h2.filter(fn); console.log("  " + name.padEnd(14) + "half 1: " + (a.length ? `n=${a.length} mean ${mean(a.map(r => r.n15)).toFixed(2)}%` : "n=0") + "   half 2: " + (b.length ? `n=${b.length} mean ${mean(b.map(r => r.n15)).toFixed(2)}%` : "n=0")); } }
// time of day: flag episodes by UTC hour (Central = UTC-6 in winter) and by session
const hourOf = r => new Date(r.t).getUTCHours();
console.log("\nFLAG EPISODES BY HOUR OF DAY (UTC; Central is 6 hours earlier). Few episodes per hour on one day: do not read as a pattern.");
console.log("  hour UTC".padEnd(12) + "n".padStart(4) + "  mean net15  win%");
for (let h = 0; h < 24; h++) { const s = eps.filter(r => hourOf(r) === h); if (!s.length) continue;
  console.log("  " + String(h).padStart(2, "0") + ":00".padEnd(7) + String(s.length).padStart(4) + (mean(s.map(r => r.n15)).toFixed(2) + "%").padStart(12) + (Math.round(100 * s.filter(r => r.n15 > 0).length / s.length) + "%").padStart(6)); }
const SESS = [["00-08Z (Asia)", h => h < 8], ["08-13Z (Europe)", h => h >= 8 && h < 13], ["13-21Z (US)", h => h >= 13 && h < 21], ["21-24Z (late US)", h => h >= 21]];
console.log("\nBY SESSION (UTC hours; labels are rough)");
console.log("  session".padEnd(22) + "n".padStart(4) + "  mean net15  win%  med run min  med run gain%");
for (const [name, fn] of SESS) { const s = eps.filter(r => fn(hourOf(r))), L = [].concat(...hrs.filter(fn).map(h => byHour[h]));
  console.log("  " + name.padEnd(20) + String(s.length).padStart(4) + (s.length ? (mean(s.map(r => r.n15)).toFixed(2) + "%").padStart(12) + (Math.round(100 * s.filter(r => r.n15 > 0).length / s.length) + "%").padStart(6) : "".padStart(18)) + (L.length ? f1(pct(L.map(x => x.mins), 0.5)).padStart(13) + f1(pct(L.map(x => x.gain), 0.5)).padStart(15) : "")); }
const {progress} = require("./progress");
progress("run age and gain (net after fee)", eps, [["run age under 15 min", r => r.age < 15], ["run gain under 5%", r => r.gain < 5], ["run gain 5% or more (what a late-run skip would drop)", r => r.gain >= 5]], r => r.n15);
console.log("\nReading guide: nothing here is a rule. Adoption needs 30+ independent episodes, +0.5 pts mean net in both time halves and on 2+ coins/days, beats control.");
