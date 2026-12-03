"use strict";
/* Offline end-to-end check with made-up trades (no network, no GitHub): a quiet market, then a pump on TEST-USD.
   Confirms the engine flags it, the log files get the right rows, and the paper lanes buy and sell with fees. */
const fs = require("fs"), os = require("os"), path = require("path");
const {createEngine} = require("../engine"), {createPaper} = require("../paper"), {createStore} = require("../logstore"), summary = require("../summary");
const cfg = Object.assign(JSON.parse(fs.readFileSync(path.join(__dirname, "../config.json"))), {push: false, logDir: fs.mkdtempSync(path.join(os.tmpdir(), "cc-sim-"))});
if (process.env.ENTRY_ORDER) cfg.paper.entryOrder = process.env.ENTRY_ORDER;   // npm test also runs this file with ENTRY_ORDER=limit
cfg.paper.controlEveryMin = 0; cfg.runHours = {enabled: false}; cfg.rulesSet = require("../rules").load(cfg).set;   // the sim runs at any time of day, so no run hours here: they are tested in fixes.js
const store = createStore(cfg, () => {}); let paper;
const eng = createEngine({onFlag: (e, live) => { store.appendOpen(e); paper.onFlag(e, live); }, onFlagDone: e => store.appendFlag(e), onMinute: r => store.appendMinute(r), onTrade: (p, tk, l) => paper.onTrade(p, tk, l), onTick: (n, l) => paper.onTick(n, l)});
const closed = []; paper = createPaper(cfg, eng, {onSignal: s => store.appendSignal(s), onClosed: r => { closed.push(r); store.appendTrade(r); }});
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const t0 = Math.floor(Date.now() / 1000) - 3600; let next = t0 + 1;
const prices = {"BTC-USD": 60000, "TEST-USD": 2};
function trade(prod, t, p, size, side) {
  while (next <= t) { eng.tick(next, true); next++; }
  prices[prod] = p; eng.ingest(prod, {t, p, size, side, bid: p * 0.9995, ask: p * 1.0005}, true);
}
let t = t0;
for (; t < t0 + 600; t += 0.5) {                                         // 10 quiet minutes, balanced flow, tiny moves
  const side = rnd() < 0.5 ? "buy" : "sell";
  trade("BTC-USD", t, 60000 * (1 + (rnd() - 0.5) * 0.0004), 0.01 + rnd() * 0.02, side);
  trade("TEST-USD", t + 0.2, 2 * (1 + (rnd() - 0.5) * 0.0006), 5 + rnd() * 10, rnd() < 0.5 ? "buy" : "sell");
}
const pumpStart = t;                                                      // pump: 12 buys in 12 s, +3%, then it keeps climbing to +6%
for (let i = 0; i < 12; i++, t += 1) { trade("TEST-USD", t, 2 * (1 + 0.0025 * (i + 1)), 80, "buy"); trade("BTC-USD", t + 0.4, 60000 * (1 + (rnd() - 0.5) * 0.0004), 0.02, rnd() < 0.5 ? "buy" : "sell"); }
for (let i = 0; i < 40; i++, t += 1.5) trade("TEST-USD", t, 2 * (1.03 + 0.00075 * i), 30, "buy");
for (; t < pumpStart + 2400; t += 1) {                                    // quiet again for 35 more minutes so every outcome completes
  trade("TEST-USD", t, 2 * 1.06 * (1 + (rnd() - 0.5) * 0.0004), 6, rnd() < 0.5 ? "buy" : "sell");
  if (Math.floor(t) % 3 === 0) trade("BTC-USD", t + 0.4, 60000 * (1 + (rnd() - 0.5) * 0.0004), 0.01, rnd() < 0.5 ? "buy" : "sell");
}
eng.flush();
let fails = 0; const check = (name, ok, note) => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${note ? "  (" + note + ")" : ""}`); };
const csv = f => summary.readCsv(store.file(f));
const flags = csv("flags.csv"), trades = csv("paper-trades.csv");
const early = flags.find(f => f.flag === "early" && f.prod === "TEST-USD");
check("Early flag found on the pumped coin", !!early, early ? `${early.move_pct}% move, ${early.buy_pct}% buys, Building ${early.building}` : "no flag");
check("Flag has all three outcomes", early && early.p_1m && early.p_5m && early.p_15m, early ? `${early.chg_1m_pct}% / ${early.chg_5m_pct}% / ${early.chg_15m_pct}%` : "");
check("Flag has Bitcoin context", early && early.btc_5m_pct != null && early.btc_building != null, early ? `btc ${early.btc_5m_pct}% / ${early.btc_building}` : "");
check("No flags on BTC (quiet)", !flags.some(f => f.prod === "BTC-USD"));
const laneRows = id => trades.filter(r => r.lane === id);
check("Lane 'early' bought and sold", laneRows("early").length >= 1, laneRows("early").map(r => `${r.reason} ${r.net_pct}%`).join(", "));
check("Lane 'early-bb' (Building and Bitcoin not bearish) traded", laneRows("early-bb").length >= 1);
const tr = laneRows("early")[0];
check("A trade ended on its target with the maker fee", tr && tr.reason === "target" && +tr.net_pct > 0 && +tr.net_pct < 3, tr ? `net ${tr.net_pct}% after fees, gross ${tr.gross_pct}%` : "");
check("Entry was above the flag price (bought at the ask after a delay)", tr && +tr.entry_price > +early.price, tr ? `flag ${early.price}, bought ${tr.entry_price}` : "");
check("Entry fee follows the order type: market buy = taker 0.9%, limit buy = maker 0.5%", (() => { const r = tr ? +tr.fee_in / (+tr.qty * +tr.entry_price) * 100 : NaN, want = cfg.paper.entryOrder === "limit" ? cfg.fees.maker : cfg.fees.taker; return Math.abs(r - want) < 0.01; })(), tr ? `fee_in ${tr.fee_in} on ${(+tr.qty * +tr.entry_price).toFixed(2)} (${cfg.paper.entryOrder})` : "");
check("Fees recorded", tr && +tr.fee_in > 0 && +tr.fee_out > 0, tr ? `in ${tr.fee_in} out ${tr.fee_out}` : "");
check("Cash adds up (1000 + sum of net)", (() => { const l = laneRows("early"); const last = l[l.length - 1]; const sum = l.reduce((a, r) => a + +r.net_usd, 0); return Math.abs(+last.lane_cash - (1000 + sum)) < 0.05; })());
check("Minute file written", fs.readdirSync(cfg.logDir).some(n => n.startsWith("minute-")));
// ---- flag-time log, per-lane signal log, heartbeat ----
const opens = csv("flags-open.csv"), sigs = csv("signals.csv");
const open1 = opens.find(f => f.flag === "early" && f.prod === "TEST-USD");
check("flags-open.csv has the flag at birth with bid/ask/spread", open1 && open1.bid && open1.ask && open1.spread_pct != null, open1 ? `spread ${open1.spread_pct}%` : "no row");
check("flags-open.csv has the trade-rate counts at flag time", open1 && +open1.tr10 > 0 && +open1.tr30 >= +open1.tr10 && +open1.tr10_base > 0 && +open1.tr30_base > 0 && +open1.buy10_pct >= 70 && open1.tr10_prev !== "" && open1.tr30_prev !== "",
  open1 ? `last 10 s ${open1.tr10} trades (before: ${open1.tr10_prev}, 5-min avg ${open1.tr10_base}), last 30 s ${open1.tr30} (before: ${open1.tr30_prev}, avg ${open1.tr30_base}), ${open1.buy10_pct}% buys` : "no row");
check("Flag, signal and trade rows carry the rules set", open1 && open1.rules === "r1" && early && early.rules === "r1" && sigs.every(x => x.rules === "r1") && trades.every(x => x.rules === "r1"), open1 ? "rules " + open1.rules : "");
check("Bitcoin's move is logged next to the flag (flags.csv) and the trade (paper-trades.csv)", early && early.btc_chg_15m_pct !== "" && Math.abs(+early.btc_chg_15m_pct) < 1 && tr && tr.btc_chg_pct !== "" && Math.abs(+tr.btc_chg_pct) < 1, early && tr ? `Bitcoin ${early.btc_chg_15m_pct}% over the flag's 15 min, ${tr.btc_chg_pct}% during the trade` : "");
const ent = sigs.filter(s => s.result === "entered" && s.lane === "early");
check("signals.csv records the entry fill, delay and slippage", ent.length >= 1 && ent[0].entry_price && +ent[0].delay_s >= 2 && ent[0].slip_pct !== null && ent[0].trade_key, ent[0] ? `delay ${ent[0].delay_s}s slip ${ent[0].slip_pct}%` : "");
const early3 = sigs.filter(s => s.flag === "early" && s.result === "entered" && s.prod === "TEST-USD").map(s => s.trade_key);
check("Lanes sharing a trade share one trade_key", early3.length >= 2 && new Set(early3).size === 1, early3.length + " lanes, " + new Set(early3).size + " key");
const sig0 = []; const p2 = createPaper(cfg, eng, {onSignal: s => sig0.push(s)});
p2.onFlag({prod: "TEST-USD", lvl: "early", w: Date.now(), p: 2, bl: -0.5, btc: {bl: 0.1}}, true);
p2.onFlag({prod: "TEST-USD", lvl: "conf", w: Date.now(), p: 2, bl: 0.2, btc: {bl: -0.6}}, true);
p2.onFlag({prod: "TEST-USD", lvl: "conf", w: Date.now() - 9e5, p: 2, bl: 0.2, btc: {bl: 0.1}}, false);
const why = (lane, lvl) => (sig0.find(s => s.lane === lane && s.lvl === lvl && s.result === "blocked") || {}).reason;
check("Building-bearish flag blocked in early-b and early-bb, not in early", why("early-b", "early") === "building_bearish" && why("early-bb", "early") === "building_bearish" && !why("early", "early"));
check("Bitcoin-bearish flag blocked only in conf-bb", why("conf-bb", "conf") === "btc_bearish" && !why("conf-b", "conf"));
check("Backfilled flag logged as found by catch-up, not traded", sig0.some(s => s.result === "backfill" && s.reason === "found_by_catch_up"));
store.appendBeat({t: Date.now() / 1000, started: Date.now() / 1000 - 60, uptimeS: 60, reconnects: 0, backfills: 1, sleeps: 0, pending: 1, open: 2, tpm: "BTC:400.0;TEST:12.0", btcAge: 0.4});
const beat = csv("heartbeat.csv"); check("Heartbeat row written", beat.length === 1 && beat[0].trades_per_min === "BTC:400.0;TEST:12.0");
const sm = summary.build(store, cfg); fs.writeFileSync(store.file("summary.md"), sm);
check("Summary builds", sm.includes("Paper trader") && sm.includes("Early"));
check("Summary shows the win share next to the share needed to break even", /\| Won \| Needs to break even \|/.test(sm) && /\| early \| \d+ \| \d+% \| \d+% \|/.test(sm), (sm.match(/\| early \| \d+ \| \d+% \| \d+% \|/) || ["no row"])[0]);
check("Summary counts distinct trades and shows blocked vs bought", /distinct trades/.test(sm) && /blocked vs bought/.test(sm));
console.log("\nLog folder:", cfg.logDir); console.log(fs.readFileSync(store.file("flags.csv"), "utf8").split("\n").slice(0, 3).join("\n"));
process.exit(fails ? 1 : 0);
