/* Spread logging: bid, ask and spread on flags and near-misses, a per-coin per-minute spreads file, older headers upgraded in place. */
const fs = require("fs"), os = require("os"), path = require("path");
const {createStore} = require("../logstore"), {createEngine} = require("../engine");
let pass = true; const check = (n, c, x) => { if (!c) { pass = false; console.log("FAIL  " + n + (x ? "  " + x : "")); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-spread-")), cfg = {logDir: dir, rulesSet: "r1", push: false};
const NV1 = "time_utc,prod,near,why,price,move_pct,bar_pct,buy_pct,vol_ratio,building,fast,coin_5m_pct,btc_5m_pct,btc_15m_pct,btc_building,live,p_1m,p_5m,p_15m,hi_15m,lo_15m,chg_1m_pct,chg_5m_pct,chg_15m_pct,rules,btc_chg_1m_pct,btc_chg_5m_pct,btc_chg_15m_pct";
fs.writeFileSync(path.join(dir, "near-misses.csv"), NV1 + "\n2026-12-02T06:00:00Z,X-USD,near-early,move,1,1,1,60,1,0,0,0,0,0,0,1,,,,,,,,,r1,,,\n");
const s = createStore(cfg, () => {});
const e = {w: 1764700000000, prod: "RITUAL-USD", lvl: "conf", p: 0.2, mv: 2, buy: 80, bl: 0.5, fl: 0.5, m5: 1, btc: {}, r: [0.2, 0.2, 0.2], hi: 0.2, lo: 0.2, rb: [], bid: 0.1975, ask: 0.2};
s.appendFlag(e); s.appendNear(Object.assign({}, e, {lvl: "near-conf", why: "move"}));
const rd = f => { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return {h, rows: l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; })}; };
let f = rd("flags.csv"); check("flags.csv has bid, ask, spread_pct", f.h.slice(-3).join() === "bid,ask,spread_pct" && f.rows[0].bid === "0.1975" && f.rows[0].ask === "0.2" && f.rows[0].spread_pct === "1.266", JSON.stringify(f.rows[0]));
let n = rd("near-misses.csv"); check("old near-misses header upgraded, old row padded, new row has spread", n.h.slice(-3).join() === "bid,ask,spread_pct" && n.rows.length === 2 && n.rows[0].spread_pct === "" && n.rows[1].spread_pct === "1.266" && n.rows.every(r => Object.keys(r).length === n.h.length));
// a flag with no quote leaves the cells empty
s.appendFlag(Object.assign({}, e, {w: e.w + 5000, bid: null, ask: null})); f = rd("flags.csv"); check("no quote -> empty cells", f.rows[1].spread_pct === "" && f.rows[1].bid === "");
// engine: minute bar carries the mean and widest spread
const bars = []; const eng = createEngine({onMinute: r => { bars.push(r); s.appendMinute(r); }});
const t0 = 1764700020; let id = 1;
for (let i = 0; i < 5; i++) eng.ingest("RITUAL-USD", {id: id++, t: t0 + i, p: 0.2, size: 100, side: "buy", bid: 0.198, ask: 0.2}, true);          // spread 1.0101%
eng.ingest("RITUAL-USD", {id: id++, t: t0 + 6, p: 0.2, size: 100, side: "sell", bid: 0.19, ask: 0.2}, true);                                       // 5.263%
eng.ingest("RITUAL-USD", {id: id++, t: t0 + 70, p: 0.2, size: 100, side: "buy", bid: 0.198, ask: 0.2}, true);                                      // next minute closes the first
const b = bars[0]; check("bar closed with spread info", b && b.spr && b.spr.n === 6 && Math.abs(b.spr.max - 5.2632) < 0.01 && Math.abs(b.spr.avg - (5 * 1.0101 + 5.2632) / 6) < 0.01, JSON.stringify(b && b.spr));
const sp = rd(fs.readdirSync(dir).find(x => /^spreads-/.test(x))); check("spreads file row written", sp.rows.length === 1 && sp.rows[0].prod === "RITUAL-USD" && sp.rows[0].quotes === "6" && sp.rows[0].spread_max_pct === "5.263", JSON.stringify(sp.rows));
s.appendMinute(b); check("same minute twice -> one spreads row", rd(fs.readdirSync(dir).find(x => /^spreads-/.test(x))).rows.length === 1);
fs.rmSync(dir, {recursive: true, force: true});
console.log(pass ? "PASS  spread logging: flags, near-misses, per-minute spreads, header upgrades" : "FAIL  spread");
process.exit(pass ? 0 : 1);
