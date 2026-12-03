#!/usr/bin/env node
"use strict";
/* Three-candle test. Read-only. Usage: node replay/threecandle.js <logs folder> [--fee 1.4] [--train 0.6] [--stride 1] [--horizon 3] [--only A-USD,B-USD]
   Question: from what is known when minute m has closed (its volume, trade count, buy share, range, the last few minutes and, when the logger has recorded it, the order book at the start of minute m+1),
   can the next three 1-minute candles be predicted well enough to matter? Not 100%: just enough to beat the fee.
   Method: for every coin-minute, features -> the move from the close of minute m to the close of minute m+1, m+2 and m+3 (%). A ridge regression is fitted on the FIRST part of time (default 60%)
   and scored on the LAST part, never on data it saw. Reported on the test part:
     base rates: how big 3-minute moves are, and how often they exceed the fee (the arithmetic limit: a prediction can only be profitable on moves bigger than the round-trip fee);
     information coefficient (correlation of prediction and outcome), direction accuracy against the share of up moves;
     the best-predicted 10%, 1% and 0.1% of minutes: mean move gross and after the fee, with an interval that resamples whole UTC days;
     each feature on its own (rank correlation with the outcome).
   If order-book files (book-*.csv) exist, it is run twice on the same minutes: without and with the book, to show whether the book adds anything.
   Honest limits: spot only (no shorting, so only the "up" side is tradable); entry at the close of minute m ignores the spread and the time to act; a few hundred comparisons are looked at (see the count printed). */
const fs = require("fs"), path = require("path"), {mean, dayBootstrap} = require("./stats");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const dir = argv[0], FEE = +opt("--fee", 1.4), TRAIN = +opt("--train", 0.6), STRIDE = Math.max(1, +opt("--stride", 1)), HZ = +opt("--horizon", 3), ONLY = opt("--only", "");
if (!dir || !fs.existsSync(dir)) { console.error("usage: node threecandle.js <logs folder> [--fee 1.4] [--train 0.6] [--stride 1] [--horizon 3]"); process.exit(1); }
const csv = f => { const L = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = L[0].split(","); return L.slice(1).filter(Boolean).map(l => { const c = l.split(","), o = {}; h.forEach((k, i) => (o[k] = c[i])); return o; }); };
const files = p => fs.readdirSync(dir).filter(n => p.test(n)).sort();
if (!files(/^minute-.*\.csv$/).length) { console.error("no minute-*.csv in " + dir); process.exit(1); }

// ---- dense minute series per coin
const S = {};
for (const f of files(/^minute-\d{4}-\d{2}-\d{2}\.csv$/)) for (const r of csv(f)) {
  if (ONLY && !ONLY.split(",").includes(r.prod)) continue; const m = Math.floor(Date.parse(r.time_utc) / 60000); if (m !== m || !(+r.close > 0)) continue;
  (S[r.prod] = S[r.prod] || new Map()).set(m, r);
}
const book = {}; for (const f of files(/^book-\d{4}-\d{2}-\d{2}\.csv$/)) for (const r of csv(f)) { if (ONLY && !ONLY.split(",").includes(r.prod)) continue; (book[r.prod] = book[r.prod] || new Map()).set(Math.floor(Date.parse(r.time_utc) / 60000), r); }
const MIN_FEATS = ["r1", "r3", "r5", "r15", "n_ratio", "n_last", "buy1", "buy3", "range1", "range_ratio", "fast", "building"], BOOK_FEATS = ["spread_bps", "imb10", "imb25", "imb50", "imb100", "depth50", "top_ratio"];
const rows = [];   // {t, prod, x: {feat: v}, y: [y1..yH], hasBook}
for (const [prod, mp] of Object.entries(S)) {
  const ks = [...mp.keys()].sort((a, b) => a - b), m0 = ks[0], N = ks[ks.length - 1] - m0 + 1, o = new Float64Array(N), h = new Float64Array(N), l = new Float64Array(N), c = new Float64Array(N), n = new Float64Array(N), b = new Float64Array(N).fill(NaN), fa = new Float64Array(N), bl = new Float64Array(N);
  let prev = +mp.get(m0).close; for (let i = 0; i < N; i++) { const r = mp.get(m0 + i); if (r) { o[i] = +r.open; h[i] = +r.high; l[i] = +r.low; c[i] = +r.close; n[i] = +r.trades || 0; b[i] = r.buy_pct === "" ? NaN : +r.buy_pct; fa[i] = +r.fast || 0; bl[i] = +r.building || 0; prev = c[i]; } else { o[i] = h[i] = l[i] = c[i] = prev; n[i] = 0; } }
  const bk = book[prod];
  for (let i = 60; i + HZ < N; i += STRIDE) {
    if (n[i] < 1 || n[i] + n[i - 1] + n[i - 2] + n[i - 3] + n[i - 4] < 5) continue;                 // a dead market has no real price to predict
    let nm = 0, rg = 0; const ns = []; for (let k = 1; k <= 60; k++) { ns.push(n[i - k]); rg += (h[i - k] - l[i - k]) / c[i - k]; } ns.sort((x, y) => x - y); nm = ns[30]; rg /= 60;
    const w3 = (() => { let s = 0, t = 0; for (let k = 0; k < 3; k++) if (b[i - k] === b[i - k] && n[i - k]) { s += b[i - k] * n[i - k]; t += n[i - k]; } return t ? s / t : NaN; })();
    const x = {r1: (c[i] / c[i - 1] - 1) * 100, r3: (c[i] / c[i - 3] - 1) * 100, r5: (c[i] / c[i - 5] - 1) * 100, r15: (c[i] / c[i - 15] - 1) * 100, n_ratio: Math.log((n[i] + 1) / (nm + 1)), n_last: Math.log(n[i] + 1), buy1: b[i] === b[i] ? b[i] - 50 : 0, buy3: w3 === w3 ? w3 - 50 : 0,
      range1: (h[i] - l[i]) / c[i] * 100, range_ratio: Math.log(((h[i] - l[i]) / c[i] + 1e-6) / (rg + 1e-6)), fast: fa[i], building: bl[i]};
    const bm = bk && bk.get(m0 + i + 1); let hasBook = false;
    if (bm) { const g = k => +bm[k], bd = (a, z) => (a + z > 0 ? (a - z) / (a + z) : 0); x.spread_bps = (g("ask") / g("bid") - 1) * 1e4; x.imb10 = bd(g("bid_usd10"), g("ask_usd10")); x.imb25 = bd(g("bid_usd25"), g("ask_usd25")); x.imb50 = bd(g("bid_usd50"), g("ask_usd50")); x.imb100 = bd(g("bid_usd100"), g("ask_usd100")); x.depth50 = Math.log(1 + g("bid_usd50") + g("ask_usd50")); x.top_ratio = Math.log((g("bid_sz") + 1e-9) / (g("ask_sz") + 1e-9)); hasBook = BOOK_FEATS.every(k => x[k] === x[k]); }
    const y = []; for (let k = 1; k <= HZ; k++) y.push((c[i + k] / c[i] - 1) * 100);
    if (Object.values(x).every(v => v === v && isFinite(v)) || hasBook) rows.push({t: (m0 + i + 1) * 60000, prod, x, y, hasBook});
  }
}
rows.sort((a, b) => a.t - b.t);
if (rows.length < 1000) { console.log(`Only ${rows.length} usable coin-minutes: not enough for a test.`); process.exit(0); }
const cut = rows[Math.floor(rows.length * TRAIN)].t, train = rows.filter(r => r.t < cut), test = rows.filter(r => r.t >= cut);
const f2 = v => (v >= 0 ? "+" : "") + v.toFixed(2), f3 = v => (v >= 0 ? "+" : "") + v.toFixed(3), pct = v => (100 * v).toFixed(1) + "%";
const corr = (a, b) => { const n = a.length, ma = mean(a), mb = mean(b); let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < n; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; } return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0; };
const rank = a => { const idx = a.map((v, i) => i).sort((p, q) => a[p] - a[q]), r = new Float64Array(a.length); idx.forEach((i, k) => (r[i] = k)); return Array.from(r); };
const pctile = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
function ridge(X, y, lam) { const d = X[0].length, A = Array.from({length: d + 1}, () => new Float64Array(d + 2)); for (let i = 0; i < X.length; i++) { const xi = X[i]; for (let a = 0; a <= d; a++) { const va = a < d ? xi[a] : 1; for (let b = a; b <= d; b++) A[a][b] += va * (b < d ? xi[b] : 1); A[a][d + 1] += va * y[i]; } }
  for (let a = 0; a <= d; a++) { for (let b = 0; b < a; b++) A[a][b] = A[b][a]; if (a < d) A[a][a] += lam; }
  for (let i = 0; i <= d; i++) { let p = i; for (let r = i + 1; r <= d; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; [A[i], A[p]] = [A[p], A[i]]; for (let r = 0; r <= d; r++) if (r !== i) { const k = A[r][i] / A[i][i]; if (k) for (let c = i; c <= d + 1; c++) A[r][c] -= k * A[i][c]; } }
  return Array.from({length: d + 1}, (_, i) => A[i][d + 1] / A[i][i]); }
function model(feats, trn, tst, k) {     // returns predictions for tst
  const stat = feats.map(f => { const v = trn.map(r => r.x[f]), lo = pctile(v, 0.01), hi = pctile(v, 0.99), w = v.map(q => Math.min(hi, Math.max(lo, q))), m = mean(w), sd = Math.sqrt(mean(w.map(q => (q - m) ** 2))) || 1; return {lo, hi, m, sd}; });
  const X = rs => rs.map(r => feats.map((f, j) => (Math.min(stat[j].hi, Math.max(stat[j].lo, r.x[f])) - stat[j].m) / stat[j].sd));
  const ys = trn.map(r => r.y[k]), yl = pctile(ys, 0.005), yh = pctile(ys, 0.995), yc = ys.map(v => Math.min(yh, Math.max(yl, v))), Xt = X(trn), w = ridge(Xt, yc, 50 * trn.length / 1000);
  return X(tst).map(x => { let s = w[feats.length]; for (let j = 0; j < feats.length; j++) s += w[j] * x[j]; return s; });
}
function report(title, feats, trn, tst) {
  console.log(`\n${title}  [${feats.length} features; train ${trn.length}, test ${tst.length} coin-minutes from ${new Date(tst[0].t).toISOString().slice(0, 10)}]`);
  for (let k = 0; k < HZ; k++) {
    if (k + 1 !== HZ && k + 1 !== 1) continue;
    const pred = model(feats, trn, tst, k), y = tst.map(r => r.y[k]), ic = corr(pred, y), up = y.filter(v => v > 0).length / (y.filter(v => v !== 0).length || 1), noise = 2 / Math.sqrt(tst.length);
    const nz = y.map((v, i) => i).filter(i => y[i] !== 0), dirAcc = nz.reduce((s, i) => s + ((y[i] > 0) === (pred[i] > 0) ? 1 : 0), 0) / (nz.length || 1), order = pred.map((p, i) => i).sort((a, b) => pred[b] - pred[a]);
    console.log(`  next ${k + 1} min: IC ${f3(ic)} (noise band ±${noise.toFixed(3)}), direction right ${pct(dirAcc)} on moves that are not flat (${pct(up)} of those are up), mean |move| ${f3(mean(y.map(Math.abs)))}%, moves above ${FEE}%: ${pct(y.filter(v => Math.abs(v) > FEE).length / y.length)}, up-moves above ${FEE}%: ${pct(y.filter(v => v > FEE).length / y.length)}`);
    for (const share of [0.1, 0.01, 0.001]) { const top = order.slice(0, Math.max(10, Math.floor(order.length * share))), v = top.map(i => y[i]); const ci = dayBootstrap(top.map(i => ({t: tst[i].t, v: y[i]})), null);
      console.log(`    best-predicted ${(share * 100).toString().padStart(4)}% (${String(top.length).padStart(6)}): mean gross ${f3(mean(v))}%, after ${FEE}% fee ${f3(mean(v) - FEE)}%, win after fee ${pct(v.filter(q => q > FEE).length / v.length)}, interval of the gross mean [${ci ? f3(ci.lo) : "n/a"}, ${ci ? f3(ci.hi) : "n/a"}]`); }
  }
}
console.log(`THREE-CANDLE TEST: ${Object.keys(S).length} coins, ${rows.length} coin-minutes (${new Date(rows[0].t).toISOString().slice(0, 10)} to ${new Date(rows[rows.length - 1].t).toISOString().slice(0, 10)}), fee ${FEE}%, split ${Math.round(TRAIN * 100)}/${Math.round((1 - TRAIN) * 100)} by time`);
report("MINUTE FEATURES ONLY", MIN_FEATS, train, test);
console.log("\n  each feature alone on the test part (rank correlation with the next-" + HZ + "-minute move; noise band ±" + (2 / Math.sqrt(test.length)).toFixed(3) + "):");
const yH = rank(test.map(r => r.y[HZ - 1])); console.log("    " + MIN_FEATS.map(f => `${f} ${f3(corr(rank(test.map(r => r.x[f])), yH))}`).join(" | "));
const bt = rows.filter(r => r.hasBook);
if (bt.length >= 2000) { const bc = bt[Math.floor(bt.length * TRAIN)].t, btr = bt.filter(r => r.t < bc), bte = bt.filter(r => r.t >= bc);
  console.log(`\n==== ORDER BOOK: ${bt.length} coin-minutes with a book snapshot ====`); report("SAME MINUTES, minute features only", MIN_FEATS, btr, bte); report("SAME MINUTES, minute + order-book features", MIN_FEATS.concat(BOOK_FEATS), btr, bte);
  const yb = rank(bte.map(r => r.y[HZ - 1])); console.log("\n  book features alone (rank correlation): " + BOOK_FEATS.map(f => `${f} ${f3(corr(rank(bte.map(r => r.x[f])), yb))}`).join(" | ")); }
else console.log(`\nOrder book: ${bt.length} coin-minutes with a snapshot so far (need 2,000+). The logger records them once a minute from now on (book-*.csv); run this again in a few days.`);
console.log("\nComparisons looked at: 2 horizons x 3 cut-offs x " + (bt.length >= 2000 ? 2 : 1) + " models, plus the single-feature table. A result must beat the fee by a wide margin in the test part, not just show a nonzero correlation.");
