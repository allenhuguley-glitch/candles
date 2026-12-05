#!/usr/bin/env node
"use strict";
/* Market scanner. Read-only, no dependencies. Usage: node analyze/scan.js <logs folder> [--fee 1.4] [--coin BTC-USD] [--json] [--shock 3] [--cool 15]
   Reads what the logger recorded (minute-*.csv, spreads-*.csv, book-*.csv, flags.csv) and the three-candle model (live/model.json), and prints, per coin:
     STATE     price, moves over 5m/15m/1h/4h/24h, volatility now against its own 24h norm, activity (trades per minute) against norm, buy share, spread, book imbalance, place in the 24h range;
     SHOCK     how many standard deviations the last 5 minutes moved (move / (trailing 1-minute sd x sqrt 5)); "shock" = beyond +/- --shock (default 3);
     FORECAST  the three-candle model's next-3-minute lean, in its own standard deviations (the live meter 1);
     EVIDENCE  what happened after the SAME kind of shock in this log, net of fee and spread: events, mean, median, day-resampled 95% interval, for buying the up-shock (follow) and buying the down-shock (bounce) held 5 and 15 minutes;
     VERDICT   ACT only when the coin is shocked now AND that setup's recorded evidence passes the repo adoption rule (30+ events, mean net > 0, interval above 0, median > 0, positive in both halves of the log);
               otherwise WATCH (a shock is happening, no recorded edge) or QUIET. A move is not an opportunity: the verdict is about expectancy after costs, not about size.
   Market block: breadth (share of coins up over 1h), Bitcoin's state, and how many coins are shocked at once.
   Honest limits: only the days in the log (a few days at first), long-only spot (shorts not tradable), entry at the close of the event minute (no latency or queue), spread is the median of the last hour, one log is one sample;
   the evidence table tries 2 setups x 2 holds per run: treat a lone pass as a lead for a forward test, not a rule. */
const fs = require("fs"), path = require("path"), {mean, median, dayBootstrap, dayOf} = require("../replay/stats");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const dir = argv[0], FEE = +opt("--fee", 1.4), ONLY = opt("--coin", ""), JSON_OUT = argv.includes("--json"), SHOCK = +opt("--shock", 3), COOL = +opt("--cool", 15);
if (!dir || !fs.existsSync(dir)) { console.error("usage: node scan.js <logs folder> [--fee 1.4] [--coin BTC-USD] [--json] [--shock 3] [--cool 15]"); process.exit(1); }
const csv = f => { const L = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = L[0].split(","); return L.slice(1).filter(Boolean).map(l => { const c = l.split(","), o = {}; h.forEach((k, i) => (o[k] = c[i])); return o; }); };
const files = p => fs.readdirSync(dir).filter(n => p.test(n)).sort();
const MIN = 60000, pc = (v, d = 2) => (v >= 0 ? "+" : "") + v.toFixed(d) + "%", sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };

// ---- load: per coin, dense-by-time arrays of minute bars; spreads and book by (coin, minute)
const C = {};
for (const f of files(/^minute-.*\.csv$/)) for (const r of csv(f)) {
  const t = Date.parse(r.time_utc), c = +r.close; if (!(c > 0) || t !== t) continue;
  (C[r.prod] = C[r.prod] || {rows: [], idx: new Map(), sp: new Map(), bk: new Map()}).rows.push({t, o: +r.open, h: +r.high, l: +r.low, c, n: +r.trades, b: +r.buy_pct});
}
for (const k of Object.keys(C)) { C[k].rows.sort((a, b) => a.t - b.t); C[k].rows.forEach((r, i) => C[k].idx.set(r.t, i)); }
for (const f of files(/^spreads-.*\.csv$/)) for (const r of csv(f)) if (C[r.prod] && +r.spread_avg_pct >= 0) C[r.prod].sp.set(Date.parse(r.time_utc), +r.spread_avg_pct);
for (const f of files(/^book-.*\.csv$/)) for (const r of csv(f)) if (C[r.prod]) C[r.prod].bk.set(Date.parse(r.time_utc), {bid: +r.bid_usd25, ask: +r.ask_usd25, depth: +r.bid_usd25 + +r.ask_usd25});
const coins = Object.keys(C).filter(k => !ONLY || k === ONLY).sort();
if (!coins.length) { console.error("no minute data for " + (ONLY || "any coin") + " in " + dir); process.exit(1); }
let MODEL = null; try { MODEL = JSON.parse(fs.readFileSync(path.join(__dirname, "../live/model.json"), "utf8")); } catch (_) {}

// ---- helpers over one coin
const at = (S, t) => { for (let q = t; q > t - 30 * MIN; q -= MIN) { const i = S.idx.get(q); if (i !== undefined) return i; } return -1; };   // index of the last bar at or before t
const ret1 = (S, i) => (i > 0 && S.rows[i].t - S.rows[i - 1].t === MIN ? Math.log(S.rows[i].c / S.rows[i - 1].c) : null);
function shockAt(S, i, win = 5) {   // move over `win` minutes in units of the trailing-hour 1-minute sd
  if (i < 65) return null; const a = at(S, S.rows[i].t - win * MIN); if (a < 0) return null;
  const rs = []; for (let k = i - 60; k <= i; k++) { const r = ret1(S, k); if (r !== null) rs.push(r); }
  if (rs.length < 40) return null; const s = sd(rs); if (!(s > 0)) return null;
  const mv = Math.log(S.rows[i].c / S.rows[a].c); return {z: mv / (s * Math.sqrt(win)), mv: mv * 100, sd1: s * 100};
}
function modelZ(S, i) {   // same features as live/train.js, last complete minute i
  if (!MODEL || i < 70) return null; const R = S.rows, c = R[i].c; if (!(R[i].n > 0)) return null;
  const cl = k => { const j = at(S, R[i].t - k * MIN); return j < 0 ? null : R[j].c; }; const c1 = cl(1), c3 = cl(3), c5 = cl(5), c15 = cl(15); if (!c1 || !c3 || !c5 || !c15) return null;
  const win = []; for (let k = 1; k <= 60; k++) { const j = at(S, R[i].t - k * MIN); if (j < 0) return null; win.push(R[j]); }
  const vs = win.map(r => r.n).sort((a, b) => a - b), med = vs[30], rg60 = mean(win.map(r => (r.h - r.l) / r.c));
  const x = [(c / c1 - 1) * 100, (c / c3 - 1) * 100, (c / c5 - 1) * 100, (c / c15 - 1) * 100, (R[i].h - R[i].l) / c * 100, Math.log(((R[i].h - R[i].l) / c + 1e-6) / (rg60 + 1e-6)), Math.log((R[i].n + 1e-9) / (med + 1e-9))];
  if (!x.every(isFinite)) return null; let s = MODEL.b; for (let j = 0; j < x.length; j++) s += MODEL.w[j] * ((Math.min(MODEL.hi[j], Math.max(MODEL.lo[j], x[j])) - MODEL.mean[j]) / MODEL.sd[j]);
  return s / MODEL.pred_sd;
}
const medSpread = (S, t, mins = 60) => { const v = []; for (let q = t; q > t - mins * MIN; q -= MIN) if (S.sp.has(q)) v.push(S.sp.get(q)); return v.length ? median(v) : null; };

// ---- evidence: every shock in the log, forward moves net of fee + that coin's median spread
const HOLDS = [5, 15], SETUPS = [{name: "buy the UP shock (follow)", dir: 1}, {name: "buy the DOWN shock (bounce)", dir: -1}], events = [];
for (const k of coins) { const S = C[k], R = S.rows; let last = -Infinity;
  for (let i = 65; i < R.length; i++) { if (R[i].t - last < COOL * MIN) continue; const sh = shockAt(S, i); if (!sh || Math.abs(sh.z) < SHOCK) continue;
    const e = {coin: k, t: R[i].t, dir: sh.z > 0 ? 1 : -1, z: sh.z}; let ok = true;
    for (const H of HOLDS) { const j = S.idx.get(R[i].t + H * MIN); if (j === undefined) { ok = false; break; } e["f" + H] = (R[j].c / R[i].c - 1) * 100; }
    if (!ok) continue; const sp = medSpread(S, R[i].t, 240); e.cost = FEE + (sp === null ? 0.1 : sp); events.push(e); last = R[i].t; } }
const allT = events.map(e => e.t).sort((a, b) => a - b), mid = allT.length ? allT[allT.length >> 1] : 0;
function evidence(dir, H) {
  const rows = events.filter(e => e.dir === dir).map(e => ({t: e.t, v: e["f" + H] - e.cost})); if (rows.length < 5) return {n: rows.length, pass: false};
  const v = rows.map(r => r.v), iv = dayBootstrap(rows, null), a = rows.filter(r => r.t < mid).map(r => r.v), b = rows.filter(r => r.t >= mid).map(r => r.v);
  const gross = mean(events.filter(e => e.dir === dir).map(e => e["f" + H]));
  const pass = rows.length >= 30 && mean(v) > 0 && !!iv && iv.lo > 0 && median(v) > 0 && a.length > 0 && b.length > 0 && mean(a) > 0 && mean(b) > 0;
  return {n: rows.length, gross, mean: mean(v), median: median(v), iv, halves: [mean(a), mean(b)], pass};
}
const EV = {}; for (const s of SETUPS) for (const H of HOLDS) EV[s.dir + "_" + H] = evidence(s.dir, H);

// ---- current state per coin
const T = Math.max(...coins.map(k => C[k].rows[C[k].rows.length - 1].t)), report = [];
for (const k of coins) {
  const S = C[k], R = S.rows, i = R.length - 1; if (T - R[i].t > 10 * MIN) { report.push({coin: k, stale: true, ageMin: Math.round((T - R[i].t) / MIN)}); continue; }
  const chg = m => { const j = at(S, R[i].t - m * MIN); return j < 0 ? null : (R[i].c / R[j].c - 1) * 100; };
  const day = R.filter(r => r.t > R[i].t - 1440 * MIN), hi = Math.max(...day.map(r => r.h)), lo = Math.min(...day.map(r => r.l));
  const rs = (from, to) => { const v = []; for (let q = from; q <= to; q++) { const r = ret1(S, q); if (r !== null) v.push(r); } return v; };
  const dayStart = R.findIndex(r => r.t > R[i].t - 1440 * MIN), v60 = rs(i - 60, i), v24 = rs(dayStart, i - 60), vol = v60.length > 20 && v24.length > 100 ? sd(v60) / sd(v24) : null;
  const nr = R.slice(i - 14, i + 1), nMed = median(day.map(r => r.n)), act = nMed > 0 ? mean(nr.map(r => r.n)) / nMed : null, buy = nr.reduce((s, r) => s + r.b * r.n, 0) / Math.max(1, nr.reduce((s, r) => s + r.n, 0));
  const sp = medSpread(S, R[i].t), bk = [...S.bk.entries()].filter(([t]) => t <= R[i].t && t > R[i].t - 10 * MIN).sort((a, b) => b[0] - a[0])[0], imb = bk && bk[1].depth > 0 ? (bk[1].bid - bk[1].ask) / bk[1].depth : null;
  const sh = shockAt(S, i), mz = modelZ(S, i), up = sh && sh.z >= SHOCK, dn = sh && sh.z <= -SHOCK;
  const setup = up ? SETUPS[0] : dn ? SETUPS[1] : null; let verdict = "QUIET", why = "no shock now", pick = null;
  if (setup) { const opts = HOLDS.map(H => ({H, ev: EV[setup.dir + "_" + H]})).filter(o => o.ev.pass);
    if (opts.length) { pick = opts[0]; verdict = "ACT"; why = `${setup.name}, hold ${pick.H} min: ${pick.ev.n} events, mean net ${pc(pick.ev.mean)}, interval [${pc(pick.ev.iv.lo)}, ${pc(pick.ev.iv.hi)}]`; }
    else { verdict = "WATCH"; why = `${setup.name}: shock is on, but no recorded edge after ${pc(FEE + (sp === null ? 0.1 : sp))} cost`; } }
  report.push({coin: k, price: R[i].c, ageMin: Math.round((T - R[i].t) / MIN), ch5: chg(5), ch15: chg(15), ch60: chg(60), ch240: chg(240), ch1440: chg(1440), vol, act, buy, spread: sp, imb, rangePos: hi > lo ? (R[i].c - lo) / (hi - lo) : null, shock: sh ? sh.z : null, model: mz, verdict, why});
}
const live = report.filter(r => !r.stale), up1h = live.filter(r => r.ch60 !== null && r.ch60 > 0).length, shocked = live.filter(r => r.shock !== null && Math.abs(r.shock) >= SHOCK).length;
const out = {asOf: new Date(T).toISOString(), fee: FEE, shockThreshold: SHOCK, coins: report, market: {breadthUp1h: live.length ? up1h / live.length : null, shocked, n: live.length}, evidence: EV, events: events.length};
if (JSON_OUT) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }

const f = (v, d = 2) => (v === null || v === undefined || !isFinite(v) ? "  n/a" : pc(v, d)), pad = (s, n) => String(s).padEnd(n), rp = (s, n) => String(s).padStart(n);
console.log(`MARKET SCAN as of ${out.asOf} (UTC) | log ${new Date(C[coins[0]].rows[0].t).toISOString().slice(0, 10)} to ${out.asOf.slice(0, 10)} | fee ${FEE}% round trip | shock = last 5 min beyond ${SHOCK} sd`);
const btc = live.find(r => r.coin === "BTC-USD");
console.log(`Market: ${up1h} of ${live.length} coins up over the last hour (${(100 * up1h / Math.max(1, live.length)).toFixed(0)}%), ${shocked} shocked now.` + (btc ? ` Bitcoin ${btc.price} (1h ${f(btc.ch60)}, 24h ${f(btc.ch1440)}, ${(100 * (btc.rangePos || 0)).toFixed(0)}% of its 24h range, vol ${btc.vol ? btc.vol.toFixed(1) + "x" : "n/a"} normal).` : ""));
console.log("\n" + pad("coin", 12) + rp("5m", 8) + rp("15m", 8) + rp("1h", 8) + rp("24h", 9) + rp("vol x", 7) + rp("act x", 7) + rp("buy%", 6) + rp("spread", 8) + rp("book", 7) + rp("range", 7) + rp("shock sd", 9) + rp("model sd", 9) + "  verdict");
for (const r of report.sort((a, b) => Math.abs(b.shock || 0) - Math.abs(a.shock || 0))) {
  if (r.stale) { console.log(pad(r.coin, 12) + `  stale: last bar ${r.ageMin} min before the newest`); continue; }
  console.log(pad(r.coin, 12) + rp(f(r.ch5), 8) + rp(f(r.ch15), 8) + rp(f(r.ch60), 8) + rp(f(r.ch1440, 1), 9) + rp(r.vol ? r.vol.toFixed(1) : "n/a", 7) + rp(r.act ? r.act.toFixed(1) : "n/a", 7) + rp(r.buy ? r.buy.toFixed(0) : "n/a", 6) + rp(r.spread === null ? "n/a" : r.spread.toFixed(3) + "%", 8) + rp(r.imb === null ? "n/a" : (r.imb >= 0 ? "+" : "") + r.imb.toFixed(2), 7) + rp(r.rangePos === null ? "n/a" : (100 * r.rangePos).toFixed(0) + "%", 7) + rp(r.shock === null ? "n/a" : (r.shock >= 0 ? "+" : "") + r.shock.toFixed(1), 9) + rp(r.model === null ? "n/a" : (r.model >= 0 ? "+" : "") + r.model.toFixed(1), 9) + "  " + r.verdict);
}
console.log(`\nACTIONS (${report.filter(r => r.verdict === "ACT").length}) / WATCH (${report.filter(r => r.verdict === "WATCH").length}):`);
for (const r of report.filter(r => r.verdict !== "QUIET" && !r.stale)) console.log(`  ${r.verdict}  ${r.coin}  ${r.why}`);
console.log(`\nEVIDENCE from this log: ${events.length} shocks (cool-down ${COOL} min), forward move minus fee and the coin's spread; days resampled for the interval; adoption rule needs 30+ events, mean > 0, interval > 0, median > 0, both halves > 0.`);
for (const s of SETUPS) for (const H of HOLDS) { const e = EV[s.dir + "_" + H]; console.log(`  ${pad(s.name, 30)} hold ${rp(H, 2)} min: ` + (e.n < 5 ? `${e.n} events (too few)` : `${rp(e.n, 4)} events, gross ${f(e.gross)}, net mean ${f(e.mean)}, median ${f(e.median)}, interval [${e.iv ? f(e.iv.lo) : "n/a"}, ${e.iv ? f(e.iv.hi) : "n/a"}], halves ${f(e.halves[0])} / ${f(e.halves[1])}  ${e.pass ? "PASSES" : "does not pass"}`)); }
console.log("\nA large move is not an opportunity: ACT needs recorded positive expectancy after costs. WATCH means something is happening without a recorded edge. Long-only spot; forward-test any lead before real money.");
