"use strict";
/* Offline end-to-end check with made-up trades (no network, no GitHub): a quiet market, then a pump on TEST-USD.
   Confirms the engine flags it, the log files get the right rows, and the paper lanes buy and sell with fees. */
const fs = require("fs"), os = require("os"), path = require("path");
const {createEngine} = require("../engine"), {createPaper} = require("../paper"), {createStore} = require("../logstore"), summary = require("../summary");
const cfg = Object.assign(JSON.parse(fs.readFileSync(path.join(__dirname, "../config.json"))), {push: false, logDir: fs.mkdtempSync(path.join(os.tmpdir(), "cc-sim-"))});
cfg.paper.controlEveryMin = 0;
const store = createStore(cfg, () => {}); let paper;
const eng = createEngine({onFlag: (e, live) => paper.onFlag(e, live), onFlagDone: e => store.appendFlag(e), onMinute: r => store.appendMinute(r), onTrade: (p, tk, l) => paper.onTrade(p, tk, l), onTick: (n, l) => paper.onTick(n, l)});
const closed = []; paper = createPaper(cfg, eng, {onClosed: r => { closed.push(r); store.appendTrade(r); }});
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
check("Fees recorded", tr && +tr.fee_in > 0 && +tr.fee_out > 0, tr ? `in ${tr.fee_in} out ${tr.fee_out}` : "");
check("Cash adds up (1000 + sum of net)", (() => { const l = laneRows("early"); const last = l[l.length - 1]; const sum = l.reduce((a, r) => a + +r.net_usd, 0); return Math.abs(+last.lane_cash - (1000 + sum)) < 0.05; })());
check("Minute file written", fs.readdirSync(cfg.logDir).some(n => n.startsWith("minute-")));
const sm = summary.build(store, cfg); fs.writeFileSync(store.file("summary.md"), sm);
check("Summary builds", sm.includes("Paper trader") && sm.includes("Early"));
console.log("\nLog folder:", cfg.logDir); console.log(fs.readFileSync(store.file("flags.csv"), "utf8").split("\n").slice(0, 3).join("\n"));
process.exit(fails ? 1 : 0);
