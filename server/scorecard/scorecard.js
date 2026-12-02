#!/usr/bin/env node
"use strict";
/* Coin Candles scorecard. Dependency-free, Node 22.
   Usage: node scorecard.js <logs-folder> [--out report.md] [--history score-history.csv] [--no-history] [--fee 1.4]
   Reads flags.csv, paper-trades.csv, minute-*.csv (and git log / summary.md if present).
   Prints a markdown report, writes it to --out, appends one line to score-history.csv.
   Every metric: value -> score 0..100 (linear between a "0 point" and a "100 point"), a minimum sample size
   (independent episodes, not raw rows) and a weight. Below the minimum the metric is "insufficient data"
   and is left out of the overall score; the report shows how much weight was actually scored (evidence %). */

const fs = require("fs"), path = require("path"), {execFileSync} = require("child_process");
const argv = process.argv.slice(2);
const opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const dir = argv.find((a, i) => !a.startsWith("--") && (i === 0 || !["--out", "--history", "--fee"].includes(argv[i - 1])));
if (!dir || !fs.existsSync(dir)) { console.error("Usage: node scorecard.js <logs-folder> [--out report.md] [--history score-history.csv] [--no-history] [--fee 1.4]"); process.exit(1); }
const here = __dirname;
const OUT = opt("--out", path.join(here, "scorecard-report.md"));
const HIST = opt("--history", path.join(here, "score-history.csv"));
const FEE = +opt("--fee", 1.4);            // round trip %, taker in + maker out
const CUR = {target: 3, stop: 2, taker: 0.9, maker: 0.5};

// ---------------------------------------------------------------- helpers
const readCsv = f => {
  if (!fs.existsSync(f)) return {head: [], rows: [], bad: 0, lines: 0};
  const L = fs.readFileSync(f, "utf8").split(/\r?\n/).filter(x => x.trim() !== "");
  if (!L.length) return {head: [], rows: [], bad: 0, lines: 0};
  const head = L[0].split(","); let bad = 0; const rows = [];
  for (const l of L.slice(1)) { const c = l.split(","); if (c.length !== head.length) { bad++; continue; } const o = {}; head.forEach((h, i) => o[h] = c[i]); rows.push(o); }
  return {head, rows, bad, lines: L.length - 1};
};
const n = x => (x === "" || x == null || x === undefined) ? null : (Number.isFinite(+x) ? +x : null);
const T = s => Date.parse(s) / 1000;
const med = a => { a = a.filter(x => x != null && Number.isFinite(x)).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const mean = a => { a = a.filter(x => x != null && Number.isFinite(x)); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };
const sd = a => { const m = mean(a); if (a.length < 2) return null; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const lin = (v, v0, v100) => v == null ? null : Math.max(0, Math.min(100, (v - v0) / (v100 - v0) * 100));
const f2 = (x, d = 2) => x == null ? "n/a" : (+x).toFixed(d);
const pc = x => x == null ? "n/a" : (x * 100).toFixed(0) + "%";
const sg = (x, d = 2) => x == null ? "n/a" : (x >= 0 ? "+" : "") + x.toFixed(d);

// ---------------------------------------------------------------- load
const files = fs.readdirSync(dir);
const flagsCsv = readCsv(path.join(dir, "flags.csv")), tradesCsv = readCsv(path.join(dir, "paper-trades.csv"));
const minFiles = files.filter(f => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(f)).sort();
let minRows = [], minBad = 0, minLines = 0;
for (const f of minFiles) { const c = readCsv(path.join(dir, f)); minRows = minRows.concat(c.rows); minBad += c.bad; minLines += c.lines; }

// flags
const seenF = new Set(); let flagDupes = 0;
const flags = [];
for (const r of flagsCsv.rows) {
  const k = [r.time_utc, r.prod, r.flag].join("|"); if (seenF.has(k)) { flagDupes++; continue; } seenF.add(k);
  const p = n(r.price), t = T(r.time_utc); if (!(p > 0) || !Number.isFinite(t)) continue;
  const m = x => x == null ? null : (x / p - 1) * 100;
  flags.push({t, prod: r.prod, lvl: r.flag, p, mv: n(r.move_pct), buy: n(r.buy_pct), bl: n(r.building), btcBl: n(r.btc_building), live: r.live === "1",
    c1: n(r.chg_1m_pct), c5: n(r.chg_5m_pct), c15: n(r.chg_15m_pct), hi: m(n(r.hi_15m)), lo: m(n(r.lo_15m)), has: n(r.p_1m) != null && n(r.p_5m) != null && n(r.p_15m) != null});
}
flags.sort((a, b) => a.t - b.t);
const done = flags.filter(f => f.c15 != null);
// independent episodes: greedy, per coin, flags >=15 min apart start a new episode
const epN = list => { const last = {}; let k = 0; for (const f of list) { if (last[f.prod] == null || f.t - last[f.prod] >= 900) { k++; last[f.prod] = f.t; } } return k; };

// trades (lanes share fills: one economic trade = same prod+entry; control kept apart)
const trades = tradesCsv.rows.map(r => ({lane: r.lane, prod: r.prod, flag: r.flag, et: T(r.entry_utc), xt: T(r.exit_utc), ep: n(r.entry_price), xp: n(r.exit_price), reason: r.reason, held: n(r.held_s),
  fin: n(r.fee_in), fout: n(r.fee_out), gross: n(r.gross_pct), usd: n(r.net_usd), net: n(r.net_pct), mfe: n(r.mfe_pct), mae: n(r.mae_pct), bl: n(r.building), btcBl: n(r.btc_building)}));
const uniq = list => { const s = new Set(); return list.filter(t => { const k = t.prod + "|" + t.et; if (s.has(k)) return false; s.add(k); return true; }); };
const sigAll = trades.filter(t => t.lane !== "control"), ctl = trades.filter(t => t.lane === "control");
const sig = uniq(sigAll);                                 // each flag trade counted once, not once per lane
const lanes = [...new Set(trades.map(t => t.lane))];

// minutes
const mins = minRows.map(r => ({t: T(r.time_utc), prod: r.prod, o: n(r.open), h: n(r.high), l: n(r.low), c: n(r.close), tr: n(r.trades), bp: n(r.buy_pct), fast: n(r.fast), bld: n(r.building)})).filter(r => Number.isFinite(r.t));
const byProd = {}; for (const m of mins) (byProd[m.prod] = byProd[m.prod] || {})[m.t] = m;
const seenM = new Set(); let minDupes = 0; for (const r of minRows) { const k = r.time_utc + "|" + r.prod; if (seenM.has(k)) minDupes++; else seenM.add(k); }
const tMin = mins.length ? Math.min(...mins.map(m => m.t)) : null, tMax = mins.length ? Math.max(...mins.map(m => m.t)) : null;
const spanMin = tMin == null ? 0 : (tMax - tMin) / 60 + 1;
const btc = byProd["BTC-USD"] || {};
const btcTimes = Object.keys(btc).map(Number).sort((a, b) => a - b);

// ---------------------------------------------------------------- metric framework
const M = [];
const add = (cat, id, name, weight, formula, minN, nHave, valueFn, scoreFn, fmt) => {
  const o = {cat, id, name, weight, formula, minN, n: nHave, value: null, score: null, shown: "insufficient data"};
  if (nHave >= minN) { const v = valueFn(); if (v != null && Number.isFinite(v)) { o.value = v; o.score = Math.round(scoreFn(v)); o.shown = fmt ? fmt(v) : f2(v); } else o.shown = "no value"; }
  M.push(o); return o;
};
const nEpDone = epN(done);

// ---- Detection
const netMoves = done.map(f => f.c15 - FEE);
add("Detection", "D1", "Flags still ahead after fees at 15 min", 6, "share of flags with chg_15m_pct > FEE(1.4); 0 pts at 20%, 100 at 55%", 30, nEpDone,
  () => netMoves.filter(x => x > 0).length / netMoves.length, v => lin(v, 0.20, 0.55), pc);
add("Detection", "D2", "Median 15-min move after fees", 6, "median(chg_15m_pct) - FEE; 0 pts at -1.5, 100 at +1.0", 30, nEpDone, () => med(netMoves), v => lin(v, -1.5, 1.0), v => sg(v) + "%");
const d5 = done.filter(f => f.c5 != null);
add("Detection", "D3", "Flags higher after 5 min", 3, "share chg_5m_pct > 0; 0 pts at 40%, 100 at 65%", 30, epN(d5), () => d5.filter(f => f.c5 > 0).length / d5.length, v => lin(v, 0.40, 0.65), pc);
add("Detection", "D4", "False-alarm rate", 4, "share of flags whose best price in 15 min (hi_15m) never beat FEE; 0 pts at 70%, 100 at 30%", 30, nEpDone,
  () => done.filter(f => f.hi != null).filter(f => f.hi < FEE).length / done.filter(f => f.hi != null).length, v => lin(v, 0.70, 0.30), pc);
const liveF = flags.filter(f => f.live), liveSpanH = (() => { const lt = minRows.length ? spanMin / 60 : 0; return lt; })();
add("Detection", "D5", "Flag rate sanity (flags/hour, all coins)", 3, "flags per hour of minute-data span; 100 inside 0.5..6/h, falls to 0 at 0 or 20/h; needs >=6 h", 6, liveSpanH,
  () => flags.length / liveSpanH, v => v >= 0.5 && v <= 6 ? 100 : v < 0.5 ? lin(v, 0, 0.5) : lin(v, 20, 6), v => f2(v) + "/h");

// ---- Timing / Edge
const hiN = done.filter(f => f.hi != null), loN = done.filter(f => f.lo != null);
add("Timing/Edge", "T1", "Room left after flag (median best price, net of fees)", 5, "median((hi_15m/price-1)*100) - FEE; 0 pts at 0, 100 at +3", 30, nEpDone, () => med(hiN.map(f => f.hi)) - FEE, v => lin(v, 0, 3), v => sg(v) + "%");
add("Timing/Edge", "T2", "Pain after flag (median worst price in 15 min)", 4, "median((lo_15m/price-1)*100); 0 pts at -3, 100 at -0.5", 30, nEpDone, () => med(loN.map(f => f.lo)), v => lin(v, -3, -0.5), v => sg(v) + "%");
add("Timing/Edge", "T3", "Share of the move already gone at the flag", 4, "median(move_pct / (move_pct + max(hi_15m,0))); 0 pts at 0.8, 100 at 0.2", 30, nEpDone,
  () => med(hiN.filter(f => f.mv != null).map(f => f.mv / (f.mv + Math.max(f.hi, 0.0001)))), v => lin(v, 0.8, 0.2), pc);
// time to peak from minute data
const peakMin = [];
for (const f of done) {
  const pm = byProd[f.prod]; if (!pm || f.t + 17 * 60 > tMax + 59) continue;
  const m0 = Math.floor(f.t / 60) * 60; let best = -Infinity, bt = null;
  for (let k = 1; k <= 15; k++) { const r = pm[m0 + k * 60]; if (r && r.h > best) { best = r.h; bt = k; } }
  if (bt != null) peakMin.push(bt);
}
add("Timing/Edge", "T4", "Minutes from flag to the 15-min high", 3, "median minute index (1..15) of the highest 1-min high after the flag minute; 0 pts at <=1, 100 at >=6", 30, Math.min(nEpDone, peakMin.length), () => med(peakMin), v => lin(v, 1, 6), v => f2(v, 1) + " min");
add("Timing/Edge", "T5", "Chase drift (price 1 min after flag)", 2, "median(chg_1m_pct); negative = flag bought the top; 0 pts at -1.0, 100 at +0.5", 30, nEpDone, () => med(done.map(f => f.c1)), v => lin(v, -1.0, 0.5), v => sg(v) + "%");

// ---- Filters
const grp = (list, fn) => list.filter(fn);
const diffMetric = (id, name, w, formula, a, b, labelA) => {
  const na = epN(a), nb = epN(b);
  add("Filters", id, name, w, formula, 15, Math.min(na, nb), () => med(a.map(f => f.c15 - FEE)) - med(b.map(f => f.c15 - FEE)), v => lin(v, -1, 2), v => sg(v) + " pts (" + a.length + " vs " + b.length + ")");
};
diffMetric("F1", "Building filter value", 3, "median net 15m move (Building not bearish) minus (Building <= -0.30); needs 15 episodes each; 0 pts at -1, 50 at 0, 100 at +2",
  done.filter(f => f.bl != null && f.bl > -0.30), done.filter(f => f.bl != null && f.bl <= -0.30));
diffMetric("F2", "BTC filter value", 3, "median net 15m move (BTC Building not bearish) minus (BTC Building <= -0.30); needs 15 each",
  done.filter(f => f.btcBl != null && f.btcBl > -0.30), done.filter(f => f.btcBl != null && f.btcBl <= -0.30));
diffMetric("F3", "Confirmed vs Early", 2, "median net 15m move Confirmed minus Early; needs 15 each",
  done.filter(f => f.lvl === "conf"), done.filter(f => f.lvl === "early"));

// ---- Paper vs control
const tStat = (a, b) => { const sa = sd(a), sb = sd(b); if (sa == null || sb == null) return null; const se = Math.sqrt(sa * sa / a.length + sb * sb / b.length); return se > 0 ? (mean(a) - mean(b)) / se : null; };
const sigNet = sig.map(t => t.net), ctlNet = ctl.map(t => t.net);
const p1 = add("Paper vs control", "P1", "Signal trades minus control trades (mean net %)", 9, "mean net_pct of de-duplicated flag trades minus mean net_pct of control; needs 30 signal and 30 control trades; 0 pts at -1, 50 at 0, 100 at +1.5; capped at 60 if |Welch t| < 1.0 (not separable from luck)",
  30, Math.min(sig.length, ctl.length), () => mean(sigNet) - mean(ctlNet), v => { let s = lin(v, -1, 1.5); const t = tStat(sigNet, ctlNet); if (t != null && Math.abs(t) < 1.0) s = Math.min(s, 60); return s; }, v => sg(v) + " pts (t=" + f2(tStat(sigNet, ctlNet), 1) + ")");
add("Paper vs control", "P2", "Mean net per flag trade", 4, "mean net_pct, de-duplicated flag trades; 0 pts at -1.5, 100 at +1.5; needs 30", 30, sig.length, () => mean(sigNet), v => lin(v, -1.5, 1.5), v => sg(v) + "%");
add("Paper vs control", "P3", "Win rate after fees", 3, "share net_usd > 0; 0 pts at 35%, 100 at 65%; needs 30", 30, sig.length, () => sig.filter(t => t.usd > 0).length / sig.length, v => lin(v, 0.35, 0.65), pc);
add("Paper vs control", "P4", "Profit factor", 4, "sum(wins $)/sum(losses $); 0 pts at 0.8, 100 at 1.5; needs 30", 30, sig.length, () => { const w = sig.filter(t => t.usd > 0).reduce((s, t) => s + t.usd, 0), l = -sig.filter(t => t.usd < 0).reduce((s, t) => s + t.usd, 0); return l > 0 ? w / l : (w > 0 ? 5 : null); }, v => lin(v, 0.8, 1.5), v => f2(v));

// ---- Exits
add("Exits", "E1", "Capture ratio", 3, "mean(gross_pct)/mean(mfe_pct) over flag trades; 0 pts at 0, 100 at 0.7; needs 30", 30, sig.length, () => mean(sig.map(t => t.gross)) / mean(sig.map(t => t.mfe)), v => lin(v, 0, 0.7), v => f2(v));
add("Exits", "E2", "Reward vs pain (MFE / |MAE|)", 2, "median(mfe_pct)/|median(mae_pct)|; 0 pts at 0.5, 100 at 2.5; needs 30", 30, sig.length, () => med(sig.map(t => t.mfe)) / Math.abs(med(sig.map(t => t.mae)) || 1e-9), v => lin(v, 0.5, 2.5), v => f2(v));
const bearT = sig.filter(t => t.reason === "bearish");
add("Exits", "E3", "Bearish-exit damage", 2, "mean net_pct of trades exited by the Building-bearish rule; 0 pts at -2, 100 at 0; needs 10 such exits", 10, bearT.length, () => mean(bearT.map(t => t.net)), v => lin(v, -2, 0), v => sg(v) + "%");
// replay grid on minute data
const TARGETS = [1.5, 2, 3, 4, 5, 6], STOPS = [1, 1.5, 2, 3, 5];
const replayable = done.filter(f => byProd[f.prod] && f.t + 17 * 60 <= tMax + 59);
function replay(f, tg, st) {
  const pm = byProd[f.prod], m0 = Math.floor(f.t / 60) * 60, entry = f.p * 1.0005; let last = null;
  for (let k = 1; k <= 15; k++) {
    const r = pm[m0 + k * 60]; if (!r) continue; last = r;
    if (r.l <= entry * (1 - st / 100)) return -st - CUR.taker - CUR.taker;
    if (r.h >= entry * (1 + tg / 100)) return tg - CUR.taker - CUR.maker;
  }
  return last ? (last.c / entry - 1) * 100 - CUR.taker * 2 : null;
}
const grid = {}; let bestCell = null, curCell = null;
for (const tg of TARGETS) for (const st of STOPS) {
  const v = mean(replayable.map(f => replay(f, tg, st))); grid[tg + "/" + st] = v;
  if (v != null && (!bestCell || v > bestCell.v)) bestCell = {tg, st, v};
}
curCell = grid[CUR.target + "/" + CUR.stop];
add("Exits", "E4", "Config regret (offline replay)", 3, "best mean net % over target 1.5-6 / stop 1-5 grid minus current 3/2 on the 1-min data (stop assumed first if both in a minute, entry = flag price +0.05%); 0 regret = 100 pts, 1.0+ = 0 pts; needs 30 episodes",
  30, epN(replayable), () => bestCell.v - curCell, v => lin(v, 1.0, 0), v => f2(v) + " pts (best " + bestCell.tg + "/" + bestCell.st + ")");

// ---- Data quality
const oldF = flags.filter(f => f.t < (tMax || 0) + 60 - 20 * 60);
add("Data quality", "Q1", "Outcome completeness", 2, "share of flags older than 20 min with p_1m, p_5m and p_15m all present; 0 pts at 80%, 100 at 100%; needs 10", 10, oldF.length, () => oldF.filter(f => f.has).length / oldF.length, v => lin(v, 0.80, 1.0), pc);
add("Data quality", "Q2", "Live share of flags", 2, "share of flags with live=1 (backfill flags cannot be paper-traded); 0 pts at 40%, 100 at 90%; needs 10", 10, flags.length, () => liveF.length / flags.length, v => lin(v, 0.4, 0.9), pc);
const dupAll = flagDupes + minDupes;
add("Data quality", "Q3", "Duplicate rows", 2, "duplicate flag keys (time,prod,flag) + duplicate minute keys (time,prod); 0 = 100, 5 or more = 0; needs 20 rows", 20, flags.length + minRows.length, () => dupAll, v => lin(v, 5, 0), v => String(v));
let invalid = minBad + flagsCsv.bad + tradesCsv.bad;
for (const m of mins) if (!(m.o > 0 && m.h >= m.l && m.h >= m.o && m.h >= m.c && m.l <= m.o && m.l <= m.c) || !(m.tr >= 0)) invalid++;
add("Data quality", "Q4", "Invalid or malformed rows", 2, "malformed lines + minute rows with impossible OHLC, as share of all rows; 0 pts at 1%, 100 at 0%; needs 100 rows", 100, minRows.length, () => invalid / (minRows.length + flags.length + trades.length), v => lin(v, 0.01, 0), v => (v * 100).toFixed(2) + "% (" + invalid + ")");
// BTC continuity
let missing = 0, longest = 0, expected = 0;
if (btcTimes.length > 1) { expected = (btcTimes[btcTimes.length - 1] - btcTimes[0]) / 60 + 1; missing = expected - btcTimes.length; let run = 0; for (let t = btcTimes[0]; t <= btcTimes[btcTimes.length - 1]; t += 60) { if (btc[t]) run = 0; else { run++; longest = Math.max(longest, run); } } }
add("Data quality", "Q5", "BTC minute continuity", 1, "BTC minutes present / minutes between first and last BTC row (BTC trades every minute); 0 pts at 90%, 100 at 99.5%; needs 60 minutes", 60, expected, () => 1 - missing / expected, v => lin(v, 0.90, 0.995), pc);
const inRange = flags.filter(f => { const r = byProd[f.prod] && byProd[f.prod][Math.floor(f.t / 60) * 60]; return r; });
add("Data quality", "Q6", "Flag price matches its minute bar", 1, "share of flags whose price is inside [low,high] +/-0.3% of that minute's bar; 0 pts at 80%, 100 at 100%; needs 10 flags with a bar", 10, inRange.length,
  () => inRange.filter(f => { const r = byProd[f.prod][Math.floor(f.t / 60) * 60]; return f.p >= r.l * 0.997 && f.p <= r.h * 1.003; }).length / inRange.length, v => lin(v, 0.8, 1), pc);

// ---- Coverage / uptime
add("Coverage/uptime", "C1", "Uptime in the recorded span", 3, "BTC minutes present / span minutes from first to last record of any coin; 0 pts at 70%, 100 at 98%; needs a 60-minute span", 60, spanMin,
  () => btcTimes.length / spanMin, v => lin(v, 0.70, 0.98), pc);
add("Coverage/uptime", "C2", "Longest BTC gap", 2, "longest run of consecutive missing BTC minutes; 0 pts at 30 min, 100 at <=2; needs a 60-minute span", 60, spanMin, () => longest, v => lin(v, 30, 2), v => v + " min");
const hours = {}; for (const t of btcTimes) { const h = new Date(t * 1000).toISOString().slice(0, 13); hours[h] = (hours[h] || 0) + 1; }
const hodOk = new Set(Object.entries(hours).filter(([h, c]) => c >= 45).map(([h]) => +h.slice(11, 13)));
add("Coverage/uptime", "C3", "Hours-of-day covered", 2, "distinct UTC hours-of-day with >=45 BTC minutes / 24; 0 pts at 25%, 100 at 100%; needs a 24 h span", 24 * 60, spanMin, () => hodOk.size / 24, v => lin(v, 0.25, 1), pc);

// ---- Operations
let commits = [];
try { commits = execFileSync("git", ["-C", dir, "log", "--format=%ct"], {stdio: ["ignore", "pipe", "ignore"]}).toString().trim().split("\n").filter(Boolean).map(Number).sort((a, b) => a - b); } catch (e) { commits = []; }
const gaps = commits.slice(1).map((t, i) => (t - commits[i]) / 60);
add("Operations", "O1", "Push cadence", 1, "median minutes between commits (git log); 100 at <=20 min, 0 at >=90; needs 6 commits", 6, commits.length, () => med(gaps), v => lin(v, 90, 20), v => f2(v, 0) + " min");
const OK_FILES = /^(flags\.csv|paper-trades\.csv|minute-\d{4}-\d{2}-\d{2}\.csv|summary\.md|README\.md|\.gitignore|\.git|\.state)$/;
const stray = files.filter(f => !OK_FILES.test(f));
add("Operations", "O2", "Stray files in the logs folder", 2, "count of entries other than flags.csv, paper-trades.csv, minute-*.csv, summary.md, README.md, .gitignore; 0 = 100, 5+ = 0; always counts", 0, 1, () => stray.length, v => lin(v, 5, 0), v => v + (stray.length ? " (" + stray.join(", ") + ")" : ""));
let sumAge = null; try { const s = fs.readFileSync(path.join(dir, "summary.md"), "utf8").match(/Updated (\S+Z)/); if (s && tMax != null) sumAge = (T(s[1]) - (tMax + 60)) / 60; } catch (e) {}
add("Operations", "O3", "Summary freshness", 1, "minutes between the last minute row and summary.md 'Updated' stamp (absolute); 100 at <=20, 0 at >=120", 0, sumAge == null ? 0 : 1, () => Math.abs(sumAge), v => lin(v, 120, 20), v => f2(v, 0) + " min");
const incons = trades.filter(t => { if (t.gross == null || t.net == null || t.fin == null) return true; const cost = t.fin / 0.009; return Math.abs(t.net - (t.gross - (t.fin + t.fout) / cost * 100)) > 0.05 || !(t.xt >= t.et); });
add("Operations", "O4", "Paper-trade row consistency", 1, "share of trades where net_pct = gross_pct - fees/cost (+/-0.05) and exit >= entry; 0 pts at 90%, 100 at 100%; needs 5", 5, trades.length, () => 1 - incons.length / trades.length, v => lin(v, 0.9, 1), pc);

// ---------------------------------------------------------------- scoring
const CATS = [...new Set(M.map(m => m.cat))];
const catRows = CATS.map(c => {
  const ms = M.filter(m => m.cat === c), W = ms.reduce((s, m) => s + m.weight, 0), sc = ms.filter(m => m.score != null), Ws = sc.reduce((s, m) => s + m.weight, 0);
  return {cat: c, weight: W, scoredWeight: Ws, score: Ws ? sc.reduce((s, m) => s + m.score * m.weight, 0) / Ws : null};
});
const totalW = M.reduce((s, m) => s + m.weight, 0), scoredW = M.filter(m => m.score != null).reduce((s, m) => s + m.weight, 0);
const overall = scoredW ? M.filter(m => m.score != null).reduce((s, m) => s + m.score * m.weight, 0) / scoredW : null;
const evidence = scoredW / totalW;
const conf = evidence >= 0.7 ? "OK" : evidence >= 0.4 ? "LOW" : "PROVISIONAL (mostly data-health metrics; edge not measurable yet)";

// ---------------------------------------------------------------- report
const L = [];
const push = s => L.push(s);
push(`# Coin Candles scorecard`);
push(`Run ${new Date().toISOString().slice(0, 16)}Z on \`${path.resolve(dir)}\``);
push(`Data: ${flags.length} flags (${done.length} with 15-min outcome, ${liveF.length} live, ${nEpDone} independent episodes), ${trades.length} paper-trade rows (${sig.length} distinct flag trades, ${ctl.length} control), ${minRows.length} minute rows in ${minFiles.length} file(s), ${tMin ? new Date(tMin * 1000).toISOString().slice(0, 16) + "Z to " + new Date(tMax * 1000).toISOString().slice(0, 16) + "Z" : "no span"} (${f2(spanMin, 0)} min).`);
push("");
push(`## Overall score: ${overall == null ? "n/a" : overall.toFixed(0)} / 100 - confidence ${conf}`);
push(`Evidence: ${(evidence * 100).toFixed(0)}% of the total weight had enough data to score. The overall is the weighted average of the scored metrics only.`);
push("");
push("| Category | Weight | Scored weight | Score |"); push("|---|---|---|---|");
for (const c of catRows) push(`| ${c.cat} | ${c.weight} | ${c.scoredWeight} | ${c.score == null ? "insufficient data" : c.score.toFixed(0)} |`);
push("");
push("## Metrics");
push("| ID | Metric | Weight | Value | Score | Sample (min) | Formula |"); push("|---|---|---|---|---|---|---|");
for (const m of M) push(`| ${m.id} | ${m.name} | ${m.weight} | ${m.shown} | ${m.score == null ? "-" : m.score} | ${m.n >= 100 ? m.n.toFixed(0) : f2(m.n, m.n % 1 ? 1 : 0)} (${m.minN}) | ${m.formula} |`);
push("");
push("## Details");
push("### Per coin (flags with 15-min outcome)");
push("| Coin | Flags | Episodes | Up at 15m | Median net 15m | Median best (hi) | Median worst (lo) |"); push("|---|---|---|---|---|---|---|");
for (const p of [...new Set(done.map(f => f.prod))]) { const a = done.filter(f => f.prod === p); push(`| ${p} | ${a.length} | ${epN(a)} | ${pc(a.filter(f => f.c15 > 0).length / a.length)} | ${sg(med(a.map(f => f.c15 - FEE)))}% | ${sg(med(a.map(f => f.hi)))}% | ${sg(med(a.map(f => f.lo)))}% |`); }
push("");
push("### Paper lanes");
push("| Lane | Trades | Win | Mean net % | Mean MFE % | Mean MAE % | target/stop/bearish/time |"); push("|---|---|---|---|---|---|---|");
for (const l of lanes) { const a = trades.filter(t => t.lane === l), r = k => a.filter(t => t.reason === k).length; push(`| ${l} | ${a.length} | ${pc(a.filter(t => t.usd > 0).length / a.length)} | ${sg(mean(a.map(t => t.net)))} | ${f2(mean(a.map(t => t.mfe)))} | ${f2(mean(a.map(t => t.mae)))} | ${r("target")}/${r("stop")}/${r("bearish")}/${r("time")} |`); }
push("");
if (replayable.length) {
  push(`### Offline exit replay (mean net % per flag, ${replayable.length} flags, in-sample, informational)`);
  push("| target \\ stop | " + STOPS.join(" | ") + " |"); push("|---|" + STOPS.map(() => "---").join("|") + "|");
  for (const tg of TARGETS) push(`| ${tg} | ` + STOPS.map(s => f2(grid[tg + "/" + s])).join(" | ") + " |");
  push("");
}
// market context: buy-and-hold per coin over the minute span
push("### Market context (minute data): buy-and-hold over the span");
push("| Coin | Rows | First open | Last close | Change | Minutes with no trades |"); push("|---|---|---|---|---|---|");
for (const p of Object.keys(byProd)) { const ts = Object.keys(byProd[p]).map(Number).sort((a, b) => a - b), a = byProd[p][ts[0]], b = byProd[p][ts[ts.length - 1]]; push(`| ${p} | ${ts.length} | ${a.o} | ${b.c} | ${sg((b.c / a.o - 1) * 100)}% | ${f2((spanMin - ts.length), 0)} |`); }
push("");
push(`Notes: sample gates count independent episodes (same coin within 15 min = one). Control lane and flag lanes ride the same market, so only the difference (P1) is evidence of skill. Flags in flags.csv appear only after their 15-minute outcome completes, so the newest live flags are not here yet.`);
const report = L.join("\n") + "\n";
fs.writeFileSync(OUT, report); console.log(report);

// history line
if (!argv.includes("--no-history")) {
  const head = "run_utc,folder,flags,episodes,trades,minute_rows,span_min,overall,evidence_pct," + CATS.map(c => c.replace(/\W+/g, "_")).join(",") + "," + M.map(m => m.id).join(",");
  const line = [new Date().toISOString().slice(0, 19) + "Z", path.basename(path.resolve(dir)), flags.length, nEpDone, trades.length, minRows.length, f2(spanMin, 0), overall == null ? "" : overall.toFixed(1), (evidence * 100).toFixed(0),
    ...catRows.map(c => c.score == null ? "" : c.score.toFixed(0)), ...M.map(m => m.score == null ? "" : m.score)].join(",");
  if (!fs.existsSync(HIST)) fs.writeFileSync(HIST, head + "\n");
  fs.appendFileSync(HIST, line + "\n");
  console.error("Appended to " + HIST);
}
