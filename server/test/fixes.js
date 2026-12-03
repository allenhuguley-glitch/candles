"use strict";
/* Offline checks: (1) the control lane buys only coins that flagged lately, (2) the two halves of a minute cut by a restart are merged into one row,
   (3) start.command recovers when config.json was edited by hand. */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync, spawnSync} = require("child_process");
const {createPaper} = require("../paper"), {createStore} = require("../logstore"), rulesReg = require("../rules");
let fails = 0; const check = (n, ok, note) => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  (" + note + ")" : ""}`); };
const cfg0 = JSON.parse(fs.readFileSync(path.join(__dirname, "../config.json")));

// ---- 1. control pool
{
  const cfg = JSON.parse(JSON.stringify(cfg0)); cfg.paper.controlEveryMin = 1;
  const mk = recent => ({S: {"A-USD": {price: 1}, "B-USD": {price: 1}, "C-USD": {price: 1}}, build: () => 0, btcContext: () => null, recentKeys: () => recent});
  const asked = p => { const seen = new Set(); for (let t = 100000; t < 100400; t++) { p.onTick(t, true); for (const x of p.lanes().control.pend) seen.add(x.prod); for (const x of Object.values(p.lanes().control.pos)) seen.add(x.prod); } return seen; };
  const p = createPaper(cfg, mk([]), {});
  p.onFlag({prod: "A-USD", lvl: "conf", w: 100000 * 1000, p: 1, bl: 0, btc: {bl: 0}}, false);          // a backfilled flag still puts A in the pool
  const s1 = asked(p);
  check("Control signals only on the coin that flagged (A), not B or C", s1.has("A-USD") && !s1.has("B-USD") && !s1.has("C-USD"), [...s1].join(","));
  const s2 = asked(createPaper(cfg, mk([{prod: "C-USD", lvl: "conf", w: 1000 * 99000}]), {}));
  check("A recent flag known only to the engine seeds the pool after a restart", s2.has("C-USD") && !s2.has("B-USD"), [...s2].join(","));
  const s3 = asked(createPaper(cfg, mk([{prod: "C-USD", lvl: "conf", w: 1000 * (100000 - 13 * 3600)}]), {}));
  check("A flag older than the pool window (12 h) does not count", s3.size === 0, [...s3].join(","));
  const snap = JSON.parse(JSON.stringify(p.snapshot())), p3 = createPaper(cfg, mk([]), {}); p3.restore(snap);
  check("The pool survives a save and restore", p3.snapshot().flagSeen["A-USD"] === 100000);
}

// ---- 2. minute merge
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-min-")), cfg = {logDir: dir, push: false}, m = 1764644040;
  let s = createStore(cfg, () => {});
  s.appendMinute({prod: "X-USD", m, o: 10, h: 12, l: 9, c: 11, n: 30, buyPct: 60, fast: 0.1, build: 0.2});
  s.appendMinute({prod: "Y-USD", m, o: 1, h: 1, l: 1, c: 1, n: 5, buyPct: 50, fast: 0, build: 0});
  s.appendMinute({prod: "X-USD", m, o: 11, h: 13, l: 10.5, c: 12.5, n: 10, buyPct: 100, fast: 0.3, build: 0.4});          // the rest of the same minute after a restart
  const f = fs.readdirSync(dir).find(n => n.startsWith("minute-")), rows = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n");
  const x = rows.find(r => r.includes("X-USD")).split(",");
  check("Two halves of a minute become one row per coin", rows.length === 3 && rows.filter(r => r.includes("X-USD")).length === 1, rows.length - 1 + " rows");
  check("Merged: open of first, high 13, low 9, close of second, 40 trades, buy share 70, meters of second", x[2] === "10" && x[3] === "13" && x[4] === "9" && x[5] === "12.5" && x[6] === "40" && x[7] === "70.0" && x[8] === "0.30" && x[9] === "0.40", x.join(","));
  fs.appendFileSync(path.join(dir, f), "2026-12-02T05:54:00Z,Z-USD,5,6,4,5.5,3,50.0,0.00,0.00\n2026-12-02T05:54:00Z,Z-USD,5.5,7,5,6,2,50.0,0.10,0.10\n");        // an old file that already has a duplicate
  s = createStore(cfg, () => {});
  check("A duplicate left by an earlier restart is merged when the logger starts", fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(r => r.includes("Z-USD")).length === 1);
  fs.rmSync(dir, {recursive: true, force: true});
}

// ---- 2b. flags-open.csv gets the trade-rate columns; an older file with the 15-column header is upgraded in place
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-open-")), cfg = {logDir: dir, push: false}, f = path.join(dir, "flags-open.csv");
  const V1 = "time_utc,prod,flag,price,move_pct,buy_pct,building,fast,coin_5m_pct,btc_5m_pct,btc_building,live,bid,ask,spread_pct";
  fs.writeFileSync(f, V1 + "\n2026-12-02T06:12:57Z,RITUAL-USD,early,0.09172,1.20,79,0.12,-0.69,,-0.167,-0.51,1,0.09045,0.09172,1.404\n");
  const s = createStore(cfg, () => {});
  s.appendOpen({prod: "FIGHT-USD", lvl: "conf", w: 1764700000000, p: 0.03, mv: 1.1, buy: 80, bl: 0.2, fl: 0.4, m5: 0.5, btc: {m5: 0.1, bl: 0.1}, live: true, bid: 0.0299, ask: 0.03,
    rate: {n10: 14, p10: 6, b10: 5.25, n30: 31, p30: 20, b30: 15.5, buy10: 83.3}});
  s.appendOpen({prod: "ZEC-USD", lvl: "early", w: 1764700100000, p: 800, mv: 0.9, buy: 75, bl: 0, fl: 0, m5: 0, btc: null, live: true, bid: 799.9, ask: 800});          // a flag with no rate data still writes a full-width row
  const rows = fs.readFileSync(f, "utf8").trim().split("\n"), width = rows[0].split(",").length, h = rows[0].split(",");
  check("Older flags-open.csv header is upgraded with the trade-rate columns", rows[0].endsWith(",tr10,tr10_prev,tr10_base,tr30,tr30_prev,tr30_base,buy10_pct,rules,btc_corr,btc_beta,btc_n") && rows[0].startsWith(V1 + ","), h.slice(-8).join(","));
  check("Old and new rows all have the same number of columns", rows.length === 4 && rows.every(r => r.split(",").length === width), rows.map(r => r.split(",").length).join("/"));
  const r1 = rows[2].split(","), col = n => r1[h.indexOf(n)];
  check("Trade-rate values land in the right columns", col("tr10") === "14" && col("tr10_prev") === "6" && col("tr10_base") === "5.25" && col("tr30") === "31" && col("tr30_prev") === "20" && col("tr30_base") === "15.50" && col("buy10_pct") === "83.3", r1.slice(-8).join(","));
  check("A flag without rate data leaves those cells empty", rows[3].split(",").slice(h.indexOf("tr10"), h.indexOf("buy10_pct") + 1).every(x => x === ""));
  fs.rmSync(dir, {recursive: true, force: true});
}

// ---- 2c. rules registry: version column on every flag / signal / trade row, older files upgraded, history written once and a silent change reported
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-rules-")), cfg = JSON.parse(JSON.stringify(cfg0)); cfg.logDir = dir; cfg.push = false;
  const H = {flags: "time_utc,prod,flag,price,move_pct,buy_pct,building,fast,coin_5m_pct,btc_5m_pct,btc_15m_pct,btc_building,live,p_1m,p_5m,p_15m,hi_15m,lo_15m,chg_1m_pct,chg_5m_pct,chg_15m_pct",
    sig: "time_utc,prod,flag,lane,group,result,reason,flag_price,building,btc_building,entry_utc,entry_price,bid,ask,spread_pct,delay_s,slip_pct,trade_key",
    trade: "lane,prod,flag,entry_utc,entry_price,exit_utc,exit_price,reason,qty,held_s,fee_in,fee_out,gross_pct,net_usd,net_pct,mfe_pct,mae_pct,building,btc_building,lane_cash"};
  const n = h => h.split(",").length, old = (h, name) => fs.writeFileSync(path.join(dir, name), h + "\n" + h.split(",").map((_, i) => i).join(",") + "\n");
  old(H.flags, "flags.csv"); old(H.sig, "signals.csv"); old(H.trade, "paper-trades.csv");
  const info = rulesReg.load(cfg); cfg.rulesSet = info.set;
  const s = createStore(cfg, () => {});
  const rd = name => fs.readFileSync(path.join(dir, name), "utf8").trim().split("\n");
  check("Registry loads: set r1 with its components and no problems", info.set === "r1" && info.components.includes("meters@1") && !info.problems.length && /^[0-9a-f]{10}$/.test(info.fingerprint), info.set + " " + info.fingerprint);
  check("Older flags, signals and trades files get the rules column; old rows keep it empty",
    [["flags.csv", H.flags, ",rules,btc_chg_1m_pct,btc_chg_5m_pct,btc_chg_15m_pct,bid,ask,spread_pct", 7], ["signals.csv", H.sig, ",rules", 1], ["paper-trades.csv", H.trade, ",rules,btc_chg_pct", 2]].every(([f, h, tail, add]) => { const r = rd(f); return r[0] === h + tail && r.every(x => x.split(",").length === n(h) + add) && r[1].endsWith(",".repeat(add)); }));
  const e = {prod: "X-USD", lvl: "early", w: 1764700000000, p: 1, mv: 1, buy: 80, bl: 0, fl: 0, m5: 0, btc: null, live: true, bid: 0.99, ask: 1, r: [1, 1, 1], hi: 1, lo: 1};
  s.appendOpen(e); const mid = e.rules;
  const s2 = createStore(Object.assign({}, cfg, {rulesSet: "r2"}), () => {});                  // the rules change while this flag is still being followed
  s2.appendFlag(e); s2.appendSignal({signalT: 1764700000, prod: "X-USD", lvl: "early", lane: "early", group: "early", result: "blocked", reason: "x"});
  s2.appendSignal({signalT: 1764700000, prod: "X-USD", lvl: "early", lane: "early", group: "early", result: "blocked", reason: "x"});          // a replayed signal
  { const n = rd("signals.csv").length; check("signals.csv: a replayed signal adds no second row (header, old row, one new)", n === 3, "lines " + n); }
  s2.appendTrade({lane: "early", prod: "X-USD", lvl: "early", entryT: 1764700000, entryPx: 1, exitT: 1764700100, exitPx: 1, reason: "time", qty: 1, heldS: 100, feeIn: 0, feeOut: 0, grossPct: 0, netUsd: 0, netPct: 0, mfePct: 0, maePct: 0, bl: 0, btcBl: 0, cash: 1000});
  const last = (f, col) => { const r = rd(f), h = r[0].split(","); return r[r.length - 1].split(",")[h.indexOf(col || "rules")]; };
  check("A flag is stamped when it fires: its finished row keeps that set even if the rules changed meanwhile", mid === "r1" && last("flags-open.csv") === "r1" && last("flags.csv") === "r1");
  s2.appendFlag(Object.assign({}, e, {w: e.w + 5000, b0: 100, rb: [100.1, 100.5, 99]}));
  check("Bitcoin's move after the flag lands in btc_chg_1m/5m/15m_pct; a flag without Bitcoin prices leaves them empty", last("flags.csv", "btc_chg_1m_pct") === "0.100" && last("flags.csv", "btc_chg_5m_pct") === "0.500" && last("flags.csv", "btc_chg_15m_pct") === "-1.000" && (() => { const r = rd("flags.csv"), h = r[0].split(","), c = r[r.length - 2].split(","); return ["btc_chg_1m_pct", "btc_chg_5m_pct", "btc_chg_15m_pct"].every(k => c[h.indexOf(k)] === ""); })());
  check("Signals and trades carry the set in force when written", last("signals.csv") === "r2" && last("paper-trades.csv") === "r2");
  check("rules-history.csv: first start recorded once, a restart with nothing changed adds nothing", rulesReg.record(s, info) === "first_record" && rulesReg.record(s, info) === null && rd("rules-history.csv").length === 2);
  check("A new set is recorded as new_set", rulesReg.record(s, Object.assign({}, info, {set: "r2"})) === "new_set");
  check("Changed numbers under an unchanged set name are reported", rulesReg.record(s, Object.assign({}, info, {set: "r2", fingerprint: "deadbeef00"})) === "WARNING_numbers_changed_without_new_set");
  const cfg2 = JSON.parse(JSON.stringify(cfg0)); cfg2.paper.stopPct = 3;
  check("The fingerprint moves when a paper setting is edited", rulesReg.load(cfg2).fingerprint !== info.fingerprint);
  fs.rmSync(dir, {recursive: true, force: true});
}

// ---- 2d. Bitcoin-relative stats: a coin that moves 2x Bitcoin reads corr ~1 / beta ~2; an unrelated coin reads corr ~0; too little history reads blank
{
  const {createEngine} = require("../engine"), eng = createEngine({});
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5;
  let btc = 60000, fol = 10, ind = 5; const t0 = 1764700000 - (1764700000 % 300);
  for (let m = 0; m < 150; m++) {
    const r = rnd() * 0.006; btc *= 1 + r; fol *= 1 + 2 * r; ind *= 1 + rnd() * 0.006;
    for (const [p, px] of [["BTC-USD", btc], ["F-USD", fol], ["I-USD", ind]]) eng.ingest(p, {t: t0 + m * 60 + 30, p: px, size: 1, side: "buy", bid: px, ask: px}, true);
  }
  const now = t0 + 150 * 60, f = eng.relStats("F-USD", now), i = eng.relStats("I-USD", now);
  check("A coin moving 2x Bitcoin: correlation near 1, beta near 2", f && f.corr > 0.95 && Math.abs(f.beta - 2) < 0.15 && f.n >= 23, f ? `corr ${f.corr.toFixed(2)} beta ${f.beta.toFixed(2)} n ${f.n}` : "null");
  check("An unrelated coin: correlation near 0", i && Math.abs(i.corr) < 0.5, i ? `corr ${i.corr.toFixed(2)} beta ${i.beta.toFixed(2)}` : "null");
  check("Bitcoin itself and a coin with under 40 minutes of history read blank", eng.relStats("BTC-USD", now) === null && (() => { const e2 = createEngine({}); for (let m = 0; m < 20; m++) for (const p of ["BTC-USD", "F-USD"]) e2.ingest(p, {t: t0 + m * 60 + 30, p: 10 + m, size: 1, side: "buy", bid: 10, ask: 10}, true); return e2.relStats("F-USD", t0 + 1200) === null; })());
}

// ---- 2f. near-miss log: a window at 80% of the flag bars is logged with its outcome, never traded, and real flags are unchanged
{
  const {createEngine} = require("../engine"), flagsSeen = [], nearsDone = [];
  const eng = createEngine({onFlag: e => flagsSeen.push(e), onFlagDone: e => { if (e.near) nearsDone.push(e); }, onMinute() {}, onTrade() {}, onTick() {}});
  let t = 1e9, px = 100; const tr = (p, size, side) => { eng.ingest("NEAR-USD", {t, p, size, side, bid: p * .9995, ask: p * 1.0005}, true); t += 0.5; };
  for (let i = 0; i < 400; i++) { tr(px * (1 + (i % 2 ? 1 : -1) * 0.0001), 5 + (i % 3), i % 2 ? "buy" : "sell"); if (i % 2) eng.tick(Math.floor(t), true); }
  for (let i = 0; i < 8; i++) tr(px * (1 + 0.0013 * (i + 1)), 6, "buy");        // +0.91% over 8 trades: above 80% of the 1% bar, below the bar itself
  const open = eng.pending().filter(e => e.near);
  check("A window at 91% of the Early bar is a near-miss, not a flag", open.length === 1 && flagsSeen.length === 0 && open[0].lvl === "near-early" && /move/.test(open[0].why), open[0] ? `${open[0].lvl} ${open[0].mv}% vs bar ${open[0].bar}%, missed: ${open[0].why}` : "none");
  for (let i = 0; i < 8; i++) tr(px * 1.0104 * (1 - 0.0013 * (i + 1)), 6, "sell");     // falling back: no second near-miss inside 60 s, nothing else logged
  check("At most one near-miss per coin per minute", eng.pending().filter(e => e.near).length === 1);
  const st = createStore(Object.assign({}, cfg0, {push: false, logDir: fs.mkdtempSync(path.join(os.tmpdir(), "cc-near-"))}), () => {});
  const e0 = open[0]; e0.r = [101, 101.5, 102]; e0.hi = 103; e0.lo = 99; st.appendNear(e0);
  const rows = require("../summary").readCsv(st.file("near-misses.csv"));
  check("near-misses.csv has the row with its outcomes and the missed checks", rows.length === 1 && rows[0].near === "near-early" && /move/.test(rows[0].why) && rows[0].p_15m === "102" && rows[0].bar_pct === "1.00", rows[0] ? JSON.stringify({near: rows[0].near, why: rows[0].why, move: rows[0].move_pct, bar: rows[0].bar_pct}) : "no row");
  check("near-misses.csv counts as a log file (not stray)", /near-misses/.test(require("fs").readFileSync(path.join(__dirname, "../logstore.js"), "utf8").match(/const LOG_FILE = .*/)[0]));
}
// ---- 2g. missed-move log: a 2% move inside 5 minutes is logged flagged or not; `flag` says what the flag rule did around it
{
  const {createEngine} = require("../engine"), done = [];
  const eng = createEngine({onFlag() {}, onFlagDone: e => { if (e.move) done.push(e); }, onMinute() {}, onTrade() {}, onTick() {}});
  let t = 1e9; const tr = (prod, p, size, side) => { eng.ingest(prod, {t, p, size, side, bid: p * .9995, ask: p * 1.0005}, true); t += 0.5; };
  const calm = prod => { for (let i = 0; i < 400; i++) { tr(prod, 100 * (1 + (i % 2 ? 1 : -1) * 0.0001), 5 + (i % 3), i % 2 ? "buy" : "sell"); if (i % 2) eng.tick(Math.floor(t), true); } };
  calm("QUIET-USD"); for (let i = 0; i < 8; i++) { tr("THIN-USD", 100 + (i % 2 ? 0.01 : -0.01), 2, i % 2 ? "buy" : "sell"); t += 5.5; }   // THIN trades only every 6 s
  for (let i = 0; i < 40; i++) { tr("QUIET-USD", 100 * (1 + 0.00075 * (i + 1)), 2, i % 4 ? "buy" : "sell"); }              // slow drift up +3% over 20 s of small trades, no burst
  for (let i = 0; i < 5; i++) { tr("THIN-USD", 100 * (1 + 0.006 * (i + 1)), 2, "buy"); t += 5.5; }                        // +3% on only 13 trades in 5 minutes
  const open = eng.pending().filter(e => e.move);
  check("A +2% move in 5 minutes is logged once, as move-up, with its start price", open.filter(e => e.prod === "QUIET-USD").length === 1 && open.find(e => e.prod === "QUIET-USD").lvl === "move-up" && open.find(e => e.prod === "QUIET-USD").mv >= 2, JSON.stringify(open.map(e => [e.prod, e.lvl, e.mv])));
  check("A move on a coin with fewer than 20 trades in the window is not logged", !open.some(e => e.prod === "THIN-USD"));
  const nextMin = t0 => { while (t < t0) { eng.tick(Math.floor(t), true); t += 1; } };
  nextMin(t + 1000); tr("QUIET-USD", 103, 1, "buy"); nextMin(t + 5); tr("QUIET-USD", 103, 1, "buy");
  check("After 15 minutes the move row finishes with flag = none (a missed move) and outcomes", done.length === 1 && done[0].flag === "none" && done[0].r.every(x => x), done[0] ? `${done[0].flag} ${done[0].flagS}` : "not finished");
  { const d2 = [], e2 = createEngine({onFlag() {}, onFlagDone: e => { if (e.move) d2.push(e); }, onMinute() {}, onTrade() {}, onTick() {}}); let u = 2e9;
    const t2 = (p, size, side) => { e2.ingest("BURST-USD", {t: u, p, size, side, bid: p * .9995, ask: p * 1.0005}, true); u += 0.5; };
    for (let i = 0; i < 400; i++) { t2(100 * (1 + (i % 2 ? 1 : -1) * 0.0001), 5 + (i % 3), i % 2 ? "buy" : "sell"); if (i % 2) e2.tick(Math.floor(u), true); }
    for (let i = 0; i < 12; i++) t2(100 * (1 + 0.0026 * (i + 1)), 40, "buy");
    for (let k = 0; k < 1000; k++) { e2.tick(Math.floor(u), true); u += 1; } t2(103, 1, "buy"); u += 5; t2(103, 1, "buy");
    check("A move with a flag near it records which flag and how many seconds from the 2% point", d2.length === 1 && /early|conf/.test(d2[0].flag) && Math.abs(d2[0].flagS) <= 60, d2[0] ? `${d2[0].flag} ${d2[0].flagS}s` : "not finished"); }
  const st = createStore(Object.assign({}, cfg0, {push: false, logDir: fs.mkdtempSync(path.join(os.tmpdir(), "cc-mv-"))}), () => {});
  if (done[0]) st.appendMove(done[0]);
  const rows = require("../summary").readCsv(st.file("missed-moves.csv"));
  check("missed-moves.csv has the row (dir, move, flag, outcomes) and counts as a log file", rows.length === 1 && rows[0].dir === "up" && rows[0].flag === "none" && +rows[0].move_pct >= 2 && /missed-moves/.test(fs.readFileSync(path.join(__dirname, "../logstore.js"), "utf8").match(/const LOG_FILE = .*/)[0]), rows[0] ? JSON.stringify({dir: rows[0].dir, mv: rows[0].move_pct, flag: rows[0].flag}) : "no row");
}
// ---- 2e. run hours (hard break): window maths, no paper entry too close to the end, forced close, reports ignore rows outside the window
{
  const hoursMod = require("../hours"), at = z => Date.parse(z) / 1000;
  const H = hoursMod.create({runHours: {enabled: true, tz: "America/Chicago", start: "08:00", end: "23:00"}});
  check("Window 08:00-23:00 Central in winter (UTC-6): 13:59:59Z is out, 14:00Z is in, 04:59Z is in, 05:00Z is out",
    !H.inWindow(at("2026-12-02T13:59:59Z")) && H.inWindow(at("2026-12-02T14:00:00Z")) && H.inWindow(at("2026-12-03T04:59:59Z")) && !H.inWindow(at("2026-12-03T05:00:00Z")));
  check("Window follows Central time in summer (UTC-5): 08:00 is 13:00Z", !H.inWindow(at("2026-07-01T12:59:59Z")) && H.inWindow(at("2026-07-01T13:00:00Z")));
  check("A window that crosses midnight works, and runHours off means always on", hoursMod.create({runHours: {enabled: true, tz: "America/Chicago", start: "22:00", end: "06:00"}}).inWindow(at("2026-12-03T05:00:00Z")) === true
    && hoursMod.create({runHours: {enabled: true, tz: "America/Chicago", start: "22:00", end: "06:00"}}).inWindow(at("2026-12-02T18:00:00Z")) === false && hoursMod.create({}).inWindow(at("2026-12-02T10:00:00Z")) === true);
  check("No new paper entry when a 15-minute trade could not finish inside the window", H.entriesOpen(at("2026-12-03T04:43:00Z"), 15) === true && H.entriesOpen(at("2026-12-03T04:44:00Z"), 15) === false && H.entriesOpen(at("2026-12-02T10:00:00Z"), 15) === false);
  const cfgP = JSON.parse(JSON.stringify(cfg0)); cfgP.paper.controlEveryMin = 0;
  const mkE = () => ({S: {"A-USD": {price: 1, bid: 1, ask: 1}}, build: () => 0, btcContext: () => null, recentKeys: () => []});
  const sigs = [], closed = []; let open = false;
  const p = createPaper(cfgP, mkE(), {onSignal: x => sigs.push(x), onClosed: x => closed.push(x), entriesOpen: () => open});
  const flag = w => ({prod: "A-USD", lvl: "conf", w: w * 1000, p: 1, bl: 0.2, btc: {bl: 0}});
  p.onFlag(flag(100000), true); p.onTrade("A-USD", {t: 100003, p: 1, size: 1, side: "buy", bid: 1, ask: 1}, true);
  check("Entry refused outside the entry window: signal logged as missed, reason outside_run_hours", sigs.some(x => x.lane === "conf" && x.result === "missed" && x.reason === "outside_run_hours") && !sigs.some(x => x.result === "entered"));
  open = true; p.onFlag(flag(100100), true); p.onTrade("A-USD", {t: 100103, p: 1, size: 1, side: "buy", bid: 1, ask: 1}, true);
  check("Entry allowed when the window is open", sigs.some(x => x.result === "entered"));
  p.closeAll(100200);
  check("closeAll sells every open position with reason window_end", closed.length > 0 && closed.every(r => r.reason === "window_end") && Object.values(p.lanes()).every(l => Object.keys(l.pos).length === 0), closed.length + " closed");
  // summary.md ignores rows outside the window
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-hrs-")), cfgS = Object.assign(JSON.parse(JSON.stringify(cfg0)), {logDir: dir, push: false, rulesSet: "r1"});
  const st = createStore(cfgS, () => {}), fl = w => ({prod: "X-USD", lvl: "early", w, p: 1, mv: 1, buy: 80, bl: 0, fl: 0, m5: 0, btc: null, live: true, r: [1.01, 1.02, 1.03], hi: 1.04, lo: 0.99});
  st.appendFlag(fl(Date.parse("2026-12-02T15:00:00Z"))); st.appendFlag(fl(Date.parse("2026-12-02T10:00:00Z")));           // 09:00 and 04:00 Central
  const sm = require("../summary").build(st, cfgS);
  check("summary.md counts only the flag inside the run hours", /All flags \(1\)/.test(sm) && !/All flags \(2\)/.test(sm));
  // scorecard: the overnight break is not a data hole, and its rows are not scored
  const sdir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-hrs2-")), rowsM = [];
  const addMin = (from, to) => { for (let t = Date.parse(from) / 1000; t <= Date.parse(to) / 1000; t += 60) rowsM.push([new Date(t * 1000).toISOString().replace(/\.\d+Z$/, "Z"), "BTC-USD", 60000, 60010, 59990, 60000, 100, 50, 0, 0].join(",")); };
  addMin("2026-12-02T03:00:00Z", "2026-12-02T04:59:00Z"); addMin("2026-12-02T10:00:00Z", "2026-12-02T11:00:00Z"); addMin("2026-12-02T14:00:00Z", "2026-12-02T16:00:00Z");   // the 10:00-11:00Z rows are in the break
  fs.writeFileSync(path.join(sdir, "minute-2026-12-02.csv"), "time_utc,prod,open,high,low,close,trades,buy_pct,fast,building\n" + rowsM.join("\n") + "\n");
  const run = extra => { const o = path.join(sdir, "r" + extra.length + ".md"); spawnSync("node", [path.join(__dirname, "../scorecard/scorecard.js"), sdir, "--out", o, "--no-history", ...extra], {encoding: "utf8"}); return fs.readFileSync(o, "utf8"); };
  const rowOf = (rep, id) => (rep.split("\n").find(l => l.startsWith("| " + id + " |")) || "").split("|").map(x => x.trim());
  const win = run([]), all = run(["--all-hours"]);
  check("Scorecard says which run hours it used, and the overnight break is not counted as a BTC gap", /Run hours 08:00 to 23:00 America\/Chicago/.test(win) && /^0 min/.test(rowOf(win, "C2")[4] || rowOf(win, "C2").slice(3).join(" ")), rowOf(win, "C2").join(" ").slice(0, 90));
  check("Without the window the same data shows a long gap", /Run hours: all hours scored/.test(all) && !/^0 min/.test(rowOf(all, "C2")[4] || ""), rowOf(all, "C2").join(" ").slice(0, 90));
  fs.rmSync(dir, {recursive: true, force: true}); fs.rmSync(sdir, {recursive: true, force: true});
}

// ---- 3. start.command with a hand-edited config.json
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sc-")), origin = path.join(root, "o.git"), a = path.join(root, "a"), b = path.join(root, "b");
  const g = (cwd, ...x) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...x], {cwd, stdio: ["ignore", "pipe", "ignore"]}).toString();
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]); execFileSync("git", ["clone", "-q", origin, a], {stdio: "ignore"});
  fs.mkdirSync(path.join(a, "server")); fs.writeFileSync(path.join(a, "server/config.json"), '{"coins":["v1"]}\n');
  fs.writeFileSync(path.join(a, "server/start.command"), fs.readFileSync(path.join(__dirname, "../start.command"), "utf8").replace(/^exec caffeinate.*$/m, "echo STARTED"));
  g(a, "checkout", "-q", "-b", "main"); g(a, "add", "-A"); g(a, "commit", "-qm", "v1"); g(a, "push", "-q", "-u", "origin", "main");
  execFileSync("git", ["clone", "-q", origin, b], {stdio: "ignore"});
  fs.writeFileSync(path.join(b, "server/config.json"), '{"coins":["MINE"]}\n');                        // the hand edit
  fs.writeFileSync(path.join(a, "server/config.json"), '{"coins":["v2"]}\n'); g(a, "commit", "-qam", "v2"); g(a, "push", "-q");
  const r = spawnSync("bash", [path.join(b, "server/start.command")], {encoding: "utf8"});
  check("start.command updates the code and says why", /Code is up to date/.test(r.stdout) && /config\.edited\.txt/.test(r.stdout) && /STARTED/.test(r.stdout), r.stdout.trim().split("\n")[0]);
  check("config.json is now the new version", fs.readFileSync(path.join(b, "server/config.json"), "utf8").includes("v2"));
  check("Your edit is kept in config.edited.txt", fs.readFileSync(path.join(b, "server/config.edited.txt"), "utf8").includes("MINE"));
  fs.rmSync(root, {recursive: true, force: true});
}
process.exit(fails ? 1 : 0);
