#!/usr/bin/env node
"use strict";
/* Offline replay: does it matter how many OTHER coins were moving when a coin flagged?
   Reads CSVs from the logs folder (minute-*.csv, flags.csv, optionally spreads/flags-open for spread). Changes nothing, logs nothing.
   Usage: node server/replay/breadth.js <logs folder> [--fee 1.4] [--move 1] [--look 15]
   Breadth at a flag = number of other coins whose price changed by at least --move % (default 1) over the --look minutes (default 15) before the flag.
     up   = other coins up by that much       down = other coins down by that much
   Outcome = the flag's 15-minute change minus the round-trip fee (default 1.4). Independent episode = first flag of a coin; later flags of
   that coin within 15 minutes are the same episode.
   Surge = trades in the 30 minutes before the flag divided by the coin's median 30-minute trades over the 6 hours before that (needs 6+ half-hours). Trade
   count, not dollars: the minute files don't hold dollar volume. Direction is not in it. Also lists the windows with the most coins moving together. */
const fs = require("fs"), path = require("path");
const dir = process.argv[2], arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? +process.argv[i + 1] : d; };
const fee = arg("--fee", 1.4), MOVE = arg("--move", 1), LOOK = arg("--look", 15), EP_S = 900;
if (!dir || !fs.existsSync(dir)) { console.error("usage: node breadth.js <logs folder> [--fee 1.4] [--move 1] [--look 15]"); process.exit(1); }
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };

// minute index: close price per coin per minute
const px = {};
for (const f of fs.readdirSync(dir).filter(n => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)).sort())
  for (const r of read(f)) { const m = Math.floor(Date.parse(r.time_utc) / 60000); if (m === m && +r.close > 0) (px[r.prod] = px[r.prod] || {})[m] = {o: +r.open, c: +r.close, n: +r.trades || 0}; }
const coins = Object.keys(px), NEED = Math.min(8, Math.max(2, Math.ceil((coins.length - 1) * 0.7)));      // most of the other coins; fewer configured coins still work
const priceAt = (p, m, back) => { for (let k = 0; k <= 2; k++) { const v = px[p][back ? m - k : m + k]; if (v) return back ? v.c : v.o; } return null; };   // nearest minute within 2

// change of coin p over [m-LOOK, m] in %
function chg(p, m) { const a = priceAt(p, m - LOOK, false), b = priceAt(p, m, true); return a && b ? (b / a - 1) * 100 : null; }
function breadth(prod, t) {
  const m = Math.floor(t / 60000); let up = 0, down = 0, n = 0;
  for (const p of coins) { if (p === prod) continue; const c = chg(p, m); if (c == null) continue; n++; if (c >= MOVE) up++; else if (c <= -MOVE) down++; }
  return n >= NEED ? {up, down, n} : null;                          // need most of the coins to have data
}

// surge = trades in the 30 minutes before the flag / this coin's median 30-minute trades over the 6 hours before that (needs 6+ half-hours of data)
const SURGE_WIN = 30;
function surge(prod, t) {
  const m = Math.floor(t / 60000), a = px[prod]; if (!a) return null;
  const sum = (from, to) => { let n = 0, got = 0; for (let k = from; k < to; k++) if (a[k]) { n += a[k].n; got++; } return {n, got}; };
  const now = sum(m - SURGE_WIN, m); if (now.got < SURGE_WIN / 2) return null;
  const hist = []; for (let k = m - SURGE_WIN - 360; k + SURGE_WIN <= m - SURGE_WIN; k += SURGE_WIN) { const h = sum(k, k + SURGE_WIN); if (h.got >= SURGE_WIN / 2) hist.push(h.n); }
  if (hist.length < 6) return null;
  hist.sort((x, y) => x - y); const med = hist[Math.floor(hist.length / 2)]; return med > 0 ? now.n / med : null;
}
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const flags = read("flags.csv").filter(r => r.chg_15m_pct !== "" && r.chg_15m_pct != null), seen = new Set(), rows = [];
for (const r of flags) { const key = r.time_utc + r.prod + r.flag; if (seen.has(key)) continue; seen.add(key);
  const t = Date.parse(r.time_utc), b = breadth(r.prod, t); if (!b) continue;
  const m = Math.floor(t / 60000), a30 = priceAt(r.prod, m - 30, false), b0 = priceAt(r.prod, m, true);
  rows.push({t, prod: r.prod, lvl: r.flag, b, sg: surge(r.prod, t), run30: a30 && b0 ? (b0 / a30 - 1) * 100 : null, n15: +r.chg_15m_pct - fee}); }
rows.sort((a, b) => a.t - b.t);
const lastEp = {}, eps = [];
for (const r of rows) { if (lastEp[r.prod] != null && r.t - lastEp[r.prod] < EP_S * 1000) continue; lastEp[r.prod] = r.t; eps.push(r); }

console.log(`Coins with minute data: ${coins.length}. Breadth = other coins moving >= ${MOVE}% in the ${LOOK} minutes before the flag. Fee ${fee}%.`);
console.log(`Flags with breadth known: ${rows.length} of ${flags.length} finished flags; independent episodes: ${eps.length} (coins: ${[...new Set(eps.map(r => r.prod))].map(c => c.replace("-USD", "") + " " + eps.filter(r => r.prod === c).length).join(", ") || "none"}).`);
const BK = [["all", () => true],
  ["0 other coins up", r => r.b.up === 0], ["1 other coin up", r => r.b.up === 1], ["2+ other coins up", r => r.b.up >= 2],
  ["0 other coins down", r => r.b.down === 0], ["1+ other coins down", r => r.b.down >= 1],
  ["3+ coins moving (either way)", r => r.b.up + r.b.down >= 3]];
function table(title, set) {
  console.log("\n" + title); console.log("  bucket".padEnd(32) + "n".padStart(4) + "  mean net15  win%");
  for (const [name, fn] of BK) { const s = set.filter(fn); console.log("  " + name.padEnd(30) + String(s.length).padStart(4) + (s.length ? (mean(s.map(r => r.n15)).toFixed(2) + "%").padStart(12) + (Math.round(100 * s.filter(r => r.n15 > 0).length / s.length) + "%").padStart(7) : "")); }
}
table("ALL FLAGS (rows overlap in time: do not read as independent)", rows);
table("INDEPENDENT EPISODES (first flag of each coin per 15 min)", eps);
const SG = [["surge known", r => r.sg != null], ["surge < 1.5x (normal)", r => r.sg != null && r.sg < 1.5], ["surge 1.5x - 3x", r => r.sg != null && r.sg >= 1.5 && r.sg < 3], ["surge 3x or more", r => r.sg != null && r.sg >= 3],
  ["surge 3x+, price up < 3% in 30 min", r => r.sg != null && r.sg >= 3 && r.run30 != null && r.run30 < 3], ["surge 3x+, price already up 3%+", r => r.sg != null && r.sg >= 3 && r.run30 != null && r.run30 >= 3],
  ["surge 3x+, 0-1 other coins up", r => r.sg != null && r.sg >= 3 && r.b.up <= 1]];
function surgeTable(title, set) {
  console.log("\n" + title + "  (trades in last 30 min vs this coin's median 30 min over the prior 6 h)"); console.log("  bucket".padEnd(40) + "n".padStart(4) + "  mean net15  win%");
  for (const [name, fn] of SG) { const s = set.filter(fn); console.log("  " + name.padEnd(38) + String(s.length).padStart(4) + (s.length ? (mean(s.map(r => r.n15)).toFixed(2) + "%").padStart(12) + (Math.round(100 * s.filter(r => r.n15 > 0).length / s.length) + "%").padStart(7) : "")); }
}
surgeTable("SURGE: ALL FLAGS (overlapping: do not read as independent)", rows);
surgeTable("SURGE: INDEPENDENT EPISODES", eps);
if (eps.length >= 8) {
  const mid = eps[Math.floor(eps.length / 2)].t, h1 = eps.filter(r => r.t < mid), h2 = eps.filter(r => r.t >= mid);
  console.log(`\nTIME HALVES (episodes): first half n=${h1.length}, second half n=${h2.length}`);
  for (const [name, fn] of [["0 others up", r => r.b.up === 0], ["2+ others up", r => r.b.up >= 2], ["3+ moving", r => r.b.up + r.b.down >= 3]]) {
    const a = h1.filter(fn), b = h2.filter(fn); console.log("  " + name.padEnd(14) + "half 1: " + (a.length ? `n=${a.length} mean ${mean(a.map(r => r.n15)).toFixed(2)}%` : "n=0") + "   half 2: " + (b.length ? `n=${b.length} mean ${mean(b.map(r => r.n15)).toFixed(2)}%` : "n=0"));
  }
}

const {progress} = require("./progress");
progress("breadth and surge (net after fee)", eps, [["0-1 other coins up", r => r.b.up <= 1], ["0 other coins up", r => r.b.up === 0], ["2+ other coins up (what a hold-off would skip)", r => r.b.up >= 2], ["surge 3x or more", r => r.sg != null && r.sg >= 3]], r => r.n15);

// windows where many coins moved together (every 5 minutes, non-overlapping by 20 minutes)
const all = coins.flatMap(p => Object.keys(px[p]).map(Number)); let lo = Infinity, hi = -Infinity; for (const x of all) { if (x < lo) lo = x; if (x > hi) hi = x; } const wins = [];
for (let m = lo + LOOK; m <= hi; m += 5) { let up = 0, down = 0, n = 0; const mv = {};
  for (const p of coins) { const c = chg(p, m); if (c == null) continue; n++; mv[p] = c; if (c >= MOVE) up++; else if (c <= -MOVE) down++; }
  if (n >= NEED) wins.push({m, up, down, n, mv}); }
wins.sort((a, b) => Math.max(b.up, b.down) - Math.max(a.up, a.down) || (b.up + b.down) - (a.up + a.down));
const picked = []; console.log(`\nWINDOWS WITH MANY COINS MOVING TOGETHER (${LOOK} min ending at the time shown, UTC)`);
for (const w of wins) { if (picked.some(x => Math.abs(x - w.m) < 20)) continue; picked.push(w.m); if (picked.length > 6 || Math.max(w.up, w.down) < 3) break;
  const top = Object.keys(w.mv).sort((a, b) => Math.abs(w.mv[b]) - Math.abs(w.mv[a])).slice(0, 6).map(p => p.replace("-USD", "") + (w.mv[p] >= 0 ? "+" : "") + w.mv[p].toFixed(1)).join(" ");
  console.log("  " + new Date(w.m * 60000).toISOString().slice(0, 16) + "Z  up " + w.up + "  down " + w.down + "  of " + w.n + "  | " + top); }
if (!picked.length) console.log("  (none with 3+ coins moving)");
console.log("\nReading guide: nothing here is a rule. Adoption needs 30+ independent episodes, +0.5 pts mean net in both time halves and on 2+ coins/days, beats control.");
