#!/usr/bin/env node
"use strict";
/* Trains the small model behind three.html (the live three-candle watcher). Needs network (public Coinbase REST candles), no dependencies.
   Usage: node live/train.js [--hours 120] [--out live/model.json] [--coins A-USD,B-USD]
   Features come ONLY from what a browser can read from the public candle feed (open, high, low, close, volume of complete minutes):
   r1, r3, r5, r15 (% moves), range1, range_ratio (this minute's range against the 60-minute average), vol_ratio (log of volume against the 60-minute median).
   (The logger's trade counts and buy share are not in the candle feed, so this is a weaker cousin of replay/threecandle.js.)
   Target: the move from the close of minute m to the close of minute m+3 (%). Ridge fit on the FIRST 60% of time, scored on the LAST 40%; the weights shipped are the 60% fit, so the quoted test IC is out of sample for them. */
const fs = require("fs"), path = require("path");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const HOURS = +opt("--hours", 120), OUT = opt("--out", path.join(__dirname, "model.json")), HZ = 3;
const COINS = (opt("--coins", "BTC,ETH,SOL,XRP,ADA,NEAR,ZEC,HYPE,MON,VVV,FIGHT,RITUAL,USELESS,BILL,REZ,AMP,SXT").split(",").map(c => c.includes("-") ? c : c + "-USD"));
const FEATS = ["r1", "r3", "r5", "r15", "range1", "range_ratio", "vol_ratio"];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function candles(prod, endMs, hours) {
  const out = new Map();
  for (let t = endMs; t > endMs - hours * 3600e3; t -= 300 * 60e3) {
    const s = new Date(t - 300 * 60e3).toISOString(), e = new Date(t).toISOString();
    for (let tries = 0; tries < 4; tries++) {
      try { const r = await fetch(`https://api.exchange.coinbase.com/products/${prod}/candles?granularity=60&start=${s}&end=${e}`); if (r.status === 429) { await sleep(1000); continue; } if (!r.ok) return out; for (const [ts, lo, hi, op, cl, vol] of await r.json()) out.set(ts, {o: op, h: hi, l: lo, c: cl, v: vol}); break; } catch (_) { await sleep(500); }
    }
    await sleep(120);
  }
  return out;
}
function features(c, v, h, l, i, med60, rg60) { return [(c[i] / c[i - 1] - 1) * 100, (c[i] / c[i - 3] - 1) * 100, (c[i] / c[i - 5] - 1) * 100, (c[i] / c[i - 15] - 1) * 100, (h[i] - l[i]) / c[i] * 100, Math.log(((h[i] - l[i]) / c[i] + 1e-6) / (rg60 + 1e-6)), Math.log((v[i] + 1e-9) / (med60 + 1e-9))]; }
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const pctile = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const corr = (a, b) => { const ma = mean(a), mb = mean(b); let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < a.length; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; } return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0; };
function ridge(X, y, lam) { const d = X[0].length, A = Array.from({length: d + 1}, () => new Float64Array(d + 2)); for (let i = 0; i < X.length; i++) { const xi = X[i]; for (let a = 0; a <= d; a++) { const va = a < d ? xi[a] : 1; for (let b = a; b <= d; b++) A[a][b] += va * (b < d ? xi[b] : 1); A[a][d + 1] += va * y[i]; } }
  for (let a = 0; a <= d; a++) { for (let b = 0; b < a; b++) A[a][b] = A[b][a]; if (a < d) A[a][a] += lam; }
  for (let i = 0; i <= d; i++) { let p = i; for (let r = i + 1; r <= d; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; [A[i], A[p]] = [A[p], A[i]]; for (let r = 0; r <= d; r++) if (r !== i) { const k = A[r][i] / A[i][i]; if (k) for (let c = i; c <= d + 1; c++) A[r][c] -= k * A[i][c]; } }
  return Array.from({length: d + 1}, (_, i) => A[i][d + 1] / A[i][i]); }
(async () => {
  const end = Math.floor(Date.now() / 60000) * 60000 - 60000, rows = [];
  for (const prod of COINS) {
    const mp = await candles(prod, end, HOURS); if (mp.size < 500) { console.error(`${prod}: only ${mp.size} candles, skipped`); continue; }
    const ks = [...mp.keys()].sort((a, b) => a - b), t0 = ks[0], N = Math.floor((ks[ks.length - 1] - t0) / 60) + 1, o = new Float64Array(N), h = new Float64Array(N), l = new Float64Array(N), c = new Float64Array(N), v = new Float64Array(N), has = new Uint8Array(N);
    let prev = mp.get(t0).c; for (let i = 0; i < N; i++) { const r = mp.get(t0 + i * 60); if (r) { h[i] = r.h; l[i] = r.l; c[i] = r.c; v[i] = r.v; has[i] = 1; prev = r.c; } else { h[i] = l[i] = c[i] = prev; } }
    let n = 0; for (let i = 60; i + HZ < N; i++) {
      if (!has[i] || !(v[i] > 0) || has[i - 1] + has[i - 2] + has[i - 3] + has[i - 4] + has[i - 5] < 3) continue;       // a dead market has no real price to predict
      const vs = [], rgs = []; let rg = 0; for (let k = 1; k <= 60; k++) { vs.push(v[i - k]); rg += (h[i - k] - l[i - k]) / c[i - k]; }
      vs.sort((a, b) => a - b); const x = features(c, v, h, l, i, vs[30], rg / 60); if (!x.every(isFinite)) continue;
      rows.push({t: t0 + i * 60, x, y: (c[i + HZ] / c[i] - 1) * 100}); n++;
    }
    console.error(`${prod}: ${mp.size} candles, ${n} usable minutes`);
  }
  rows.sort((a, b) => a.t - b.t);
  if (rows.length < 5000) { console.error(`only ${rows.length} rows, stopping`); process.exit(1); }
  const cut = rows[Math.floor(rows.length * 0.6)].t, trn = rows.filter(r => r.t < cut), tst = rows.filter(r => r.t >= cut);
  const stat = FEATS.map((f, j) => { const w0 = trn.map(r => r.x[j]), lo = pctile(w0, 0.01), hi = pctile(w0, 0.99), w = w0.map(q => Math.min(hi, Math.max(lo, q))), m = mean(w), sd = Math.sqrt(mean(w.map(q => (q - m) ** 2))) || 1; return {lo, hi, m, sd}; });
  const Z = rs => rs.map(r => r.x.map((q, j) => (Math.min(stat[j].hi, Math.max(stat[j].lo, q)) - stat[j].m) / stat[j].sd));
  const ys = trn.map(r => r.y), yl = pctile(ys, 0.005), yh = pctile(ys, 0.995), w = ridge(Z(trn), ys.map(q => Math.min(yh, Math.max(yl, q))), 50 * trn.length / 1000);
  const pred = rs => Z(rs).map(z => w[FEATS.length] + z.reduce((s, q, j) => s + q * w[j], 0)), pt = pred(tst), py = tst.map(r => r.y), ic = corr(pt, py);
  const nz = py.map((q, i) => i).filter(i => py[i] !== 0), dir = nz.filter(i => (py[i] > 0) === (pt[i] > 0)).length / nz.length, order = pt.map((q, i) => i).sort((a, b) => pt[b] - pt[a]), top = order.slice(0, Math.floor(order.length * 0.1)).map(i => py[i]);
  const ptr = pred(trn), pm = mean(ptr), psd = Math.sqrt(mean(ptr.map(q => (q - pm) ** 2)));
  const model = {trained_at: new Date().toISOString(), coins: COINS, feats: FEATS, lo: stat.map(s => s.lo), hi: stat.map(s => s.hi), mean: stat.map(s => s.m), sd: stat.map(s => s.sd), w: w.slice(0, FEATS.length), b: w[FEATS.length], pred_sd: psd,
    rows_train: trn.length, rows_test: tst.length, test_from: new Date(cut * 1000).toISOString(), test_ic: ic, test_dir_acc: dir, test_top10_mean_pct: mean(top), test_mean_abs_move_pct: mean(py.map(Math.abs)), test_share_above_fee: py.filter(q => q > 1.4).length / py.length};
  fs.writeFileSync(OUT, JSON.stringify(model, null, 1)); console.error(`wrote ${OUT}\ntest IC ${ic.toFixed(3)}, direction ${(100 * dir).toFixed(1)}%, best-10% mean 3-min move ${mean(top).toFixed(3)}% (fee 1.4%), test rows ${tst.length}, prediction sd ${psd.toFixed(3)}%`);
})();
