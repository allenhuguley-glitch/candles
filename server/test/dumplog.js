/* DUMP log: the engine finds the same quick heavy sell-off the app flags, dumps.csv gets one row with the outcomes, and calm trading, a buy burst, a mild drift and a replayed backfill log nothing. */
const fs = require("fs"), os = require("os"), path = require("path");
const {createStore} = require("../logstore"), {createEngine} = require("../engine");
let pass = true; const check = (n, c, x) => { if (!c) { pass = false; console.log("FAIL  " + n + (x ? "  " + x : "")); } };
const rd = (dir, f) => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return {h, rows: l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; })}; } catch (e) { return null; } };

function scenario(name, side, step, live) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-dumplog-")), store = createStore({logDir: dir, rulesSet: "r1", push: false}, () => {}), dumps = [];
  const eng = createEngine({onDump: (e, l) => dumps.push([e, l]), onFlagDone: e => { if (e.dump) store.appendDump(e); }});
  const prod = name + "-USD"; let t = 1764700000, px = 100;
  const tr = (dt, size, sd, mul) => { t += dt; px *= mul; eng.ingest(prod, {t, p: px, size, side: sd, bid: px * 0.9995, ask: px * 1.0005}, live); };
  for (let i = 0; i < 200; i++) tr(1.2, 1, i % 2 ? "buy" : "sell", i % 2 ? 1.0001 : 0.9999);   // calm
  for (let i = 0; i < 12; i++) tr(1, 40, side, step);                                           // burst
  for (let i = 0; i < 200; i++) { tr(5, 1, i % 2 ? "buy" : "sell", i % 2 ? 1.0001 : 0.9999); eng.tick(t, live); }   // 16+ minutes after, so the outcomes finish
  const out = {dumps, file: rd(dir, "dumps.csv")}; fs.rmSync(dir, {recursive: true, force: true}); return out;
}
const d = scenario("SELL", "sell", 0.9985, true);
check("a quick heavy sell-off fires one DUMP, live", d.dumps.length === 1 && d.dumps[0][1] === true, String(d.dumps.length));
const e = d.dumps[0] && d.dumps[0][0];
check("the DUMP has a negative move, 99-100% sells, flag price", e && e.mv < -0.7 && e.sell >= 99 && e.p > 0, JSON.stringify(e && {mv: e.mv, sell: e.sell}));
check("dumps.csv: one row, header ends with spread, drop and sells filled", d.file && d.file.rows.length === 1 && d.file.h[0] === "time_utc" && d.file.h.slice(-3).join() === "bid,ask,spread_pct" && +d.file.rows[0].move_pct < -0.7 && +d.file.rows[0].sell_pct >= 99, JSON.stringify(d.file && d.file.rows));
const r = d.file && d.file.rows[0] || {};
check("outcomes filled (p_1m, p_5m, p_15m and the three changes)", r.p_1m && r.p_5m && r.p_15m && r.chg_1m_pct !== "" && r.chg_5m_pct !== "" && r.chg_15m_pct !== "", JSON.stringify(r));
check("off_5m_high is below 0, off_5m_low near 0 (fired at the low of its range)", +r.off_5m_high_pct < 0 && +r.off_5m_low_pct <= 0.05, r.off_5m_high_pct + " / " + r.off_5m_low_pct);
const o = scenario("OLD", "sell", 0.9985, false);
check("a backfill DUMP is logged but not announced as live", o.dumps.length === 1 && o.dumps[0][1] === false && o.file.rows[0].live === "0");
check("a buy burst logs no DUMP", scenario("BUY", "buy", 1.0015, true).dumps.length === 0);
check("a mild drift logs no DUMP", scenario("MILD", "sell", 0.99995, true).dumps.length === 0);

// a restart that replays the same trades must not log the same DUMP twice
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-dumplog-")), store = createStore({logDir: dir, rulesSet: "r1", push: false}, () => {});
  const e1 = Object.assign({}, e, {r: [1, 2, 3], hi: e.p, lo: e.p}); store.appendDump(e1); store.appendDump(e1);
  check("the same DUMP written twice is one row", rd(dir, "dumps.csv").rows.length === 1); fs.rmSync(dir, {recursive: true, force: true});
}
console.log(pass ? "PASS  DUMP log: fires on a heavy sell-off, one dumps.csv row with outcomes, quiet otherwise, no duplicates" : "FAIL  dumplog");
process.exit(pass ? 0 : 1);
