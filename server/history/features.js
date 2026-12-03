#!/usr/bin/env node
"use strict";
/* Episode feature table for the "flag as a filter" study. Read-only. Usage: node server/history/features.js <logs folder> [--out features.csv]
   One row per episode (first early/conf flag of a coin per 15 minutes). Columns: what the flag itself said, what price/volume did before it (from minute bars),
   what other coins were doing (breadth), and what happened after (gross %, before any fee): 5 min, 15 min, 1 h, 4 h, and the best/worst point inside 15 min.
   Only information available AT the flag goes in the feature columns; outcome columns start with "y_". A minute with no trades is a gap, not a price (last close within 30 min is used). */
const fs = require("fs"), path = require("path");
const dir = process.argv[2], out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : path.join(dir, "features.csv");
if (!dir || !fs.existsSync(dir)) { console.error("usage: node features.js <logs folder> [--out file]"); process.exit(1); }
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };
const bars = {}; let lo = Infinity, hi = -Infinity;
for (const f of fs.readdirSync(dir).filter(n => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)).sort()) for (const r of read(f)) { const m = Math.floor(Date.parse(r.time_utc) / 60000); if (m !== m || !(+r.close > 0)) continue; (bars[r.prod] = bars[r.prod] || []).push([m, +r.high, +r.low, +r.close, +r.trades, +r.buy_pct]); if (m < lo) lo = m; if (m > hi) hi = m; }
const N = hi - lo + 1, C = {}, T = {}, H = {}, L = {}, B = {};
for (const p of Object.keys(bars)) { C[p] = new Float64Array(N).fill(NaN); T[p] = new Float64Array(N); H[p] = new Float64Array(N).fill(NaN); L[p] = new Float64Array(N).fill(NaN); B[p] = new Float64Array(N).fill(NaN); for (const [m, h, l, c, t, b] of bars[p]) { C[p][m - lo] = c; H[p][m - lo] = h; L[p][m - lo] = l; T[p][m - lo] = t; B[p][m - lo] = b; } }
const at = (p, i, back = 30) => { const a = C[p]; for (let k = 0; k <= back && i - k >= 0; k++) if (a[i - k] === a[i - k]) return a[i - k]; return NaN; };
const pctBack = (p, i, n, px) => { const b = at(p, i - n); return b === b ? (px / b - 1) * 100 : NaN; };
const med = a => { const s = a.filter(x => x === x).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const flags = read("flags.csv").filter(r => r.flag === "early" || r.flag === "conf").map(r => ({t: Date.parse(r.time_utc), r})).sort((a, b) => a.t - b.t), last = {}, rows = [], coins = Object.keys(bars);
const cols = ["time_utc", "prod", "conf", "move_pct", "buy_pct", "building", "fast", "r5", "r15", "r60", "r240", "pos240", "from_hi240", "gain_from_low60", "vol_ratio", "buy_pct_15m", "range15", "up_others", "down_others", "n_others", "hour", "dow", "dhi_prior", "cov_ok", "y_5m", "y_15m", "y_60m", "y_240m", "y_hi15", "y_lo15"];
for (const {t, r} of flags) {
  if (last[r.prod] && t - last[r.prod] < 9e5) continue; last[r.prod] = t; const p = r.prod; if (!C[p]) continue;
  const i = Math.floor(t / 60000) - lo, px = +r.price; if (!(px > 0) || i < 241 || i + 241 > N) continue;
  let h4 = -Infinity, l4 = Infinity, l60 = Infinity; for (let k = 1; k <= 240; k++) { const h = H[p][i - k], l = L[p][i - k]; if (h === h) { if (h > h4) h4 = h; if (l < l4) l4 = l; if (k <= 60 && l < l60) l60 = l; } }
  if (h4 === -Infinity) continue;
  const tr15 = (a, b) => { let s = 0; for (let k = a; k < b; k++) s += T[p][i - k] || 0; return s; }, base = []; for (let k = 16; k < 241; k += 15) base.push(tr15(k, k + 15));
  let bs = 0, bn = 0; for (let k = 1; k <= 15; k++) { const b = B[p][i - k], tt = T[p][i - k]; if (b === b && tt) { bs += b * tt; bn += tt; } }
  let ph15 = -Infinity, pl15 = Infinity; for (let k = 1; k <= 15; k++) { const h = H[p][i - k], l = L[p][i - k]; if (h === h) { if (h > ph15) ph15 = h; if (l < pl15) pl15 = l; } }
  const pr15 = ph15 > -Infinity ? (ph15 / pl15 - 1) * 100 : NaN;     // range of the 15 minutes BEFORE the flag (never use bars after it in a feature column)
  let h15 = -Infinity, l15 = Infinity; for (let k = 1; k <= 15; k++) { const h = H[p][i + k], l = L[p][i + k]; if (h === h && h > h15) h15 = h; if (l === l && l < l15) l15 = l; }
  // every feature uses only COMPLETE minutes before the flag's minute (k >= 1): the flag minute's own bar holds trades after the flag.
  // the 4h window strictly before the flag minute, as replay/meter4h.js measures it: distance of the last close below that window's high, and whether the window is nearly complete
  let ph = -Infinity, pc = NaN, cnt = 0, lastI = -1; for (let k = 1; k <= 240; k++) { const h = H[p][i - k]; if (h === h) { cnt++; if (h > ph) ph = h; if (lastI < 0) { lastI = k; pc = C[p][i - k]; } } }
  const covOk = cnt >= 120 && lastI >= 1 && lastI <= 3 ? 1 : 0;   // at least half of the 240 minutes present, newest bar within 3 minutes of the flag
  let up = 0, dn = 0, n = 0; for (const q of coins) if (q !== p) { const c0 = at(q, i - 1), c30 = at(q, i - 31); if (c0 === c0 && c30 === c30) { n++; const g = (c0 / c30 - 1) * 100; if (g >= 1) up++; else if (g <= -1) dn++; } }
  const y = k => { const f = at(p, i + k, 10); return f === f ? (f / px - 1) * 100 : NaN; }, d = new Date(t), f = v => (v === v && isFinite(v) ? +v.toFixed(4) : "");
  rows.push([d.toISOString().replace(".000", ""), p, r.flag === "conf" ? 1 : 0, r.move_pct, r.buy_pct, r.building, r.fast, f(pctBack(p, i, 5, px)), f(pctBack(p, i, 15, px)), f(pctBack(p, i, 60, px)), f(pctBack(p, i, 240, px)),
    f((px - l4) / (h4 - l4 || 1)), f((px / h4 - 1) * 100), f((px / l60 - 1) * 100), f(tr15(1, 16) / (med(base) || NaN)), f(bn ? bs / bn : NaN), f(pr15),
    up, dn, n, d.getUTCHours(), d.getUTCDay(), f(ph > -Infinity && pc === pc ? (ph / pc - 1) * 100 : NaN), covOk, f(y(5)), f(y(15)), f(y(60)), f(y(240)), f(h15 > -Infinity ? (h15 / px - 1) * 100 : NaN), f(l15 < Infinity ? (l15 / px - 1) * 100 : NaN)].join(","));
}
fs.writeFileSync(out, [cols.join(",")].concat(rows).join("\n") + "\n");
console.log(`${rows.length} episodes, ${coins.length} coins -> ${out}`);
