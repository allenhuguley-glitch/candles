"use strict";
/* Offline check that the scorecard reads the newer logs (flags-open.csv, signals.csv, heartbeat.csv) and scores them. Made-up data. */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync} = require("child_process");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sc-")), out = path.join(dir, "r.md"), hist = path.join(dir, "h.csv");
const iso = t => new Date(t * 1000).toISOString().replace(/\.\d+Z$/, "Z"), t0 = Math.floor(Date.now() / 1000) - 20 * 3600;
const H = {
  flags: "time_utc,prod,flag,price,move_pct,buy_pct,building,fast,coin_5m_pct,btc_5m_pct,btc_15m_pct,btc_building,live,p_1m,p_5m,p_15m,hi_15m,lo_15m,chg_1m_pct,chg_5m_pct,chg_15m_pct",
  open: "time_utc,prod,flag,price,move_pct,buy_pct,building,fast,coin_5m_pct,btc_5m_pct,btc_building,live,bid,ask,spread_pct",
  sig: "time_utc,prod,flag,lane,group,result,reason,flag_price,building,btc_building,entry_utc,entry_price,bid,ask,spread_pct,delay_s,slip_pct,trade_key",
  trade: "lane,prod,flag,entry_utc,entry_price,exit_utc,exit_price,reason,qty,held_s,fee_in,fee_out,gross_pct,net_usd,net_pct,mfe_pct,mae_pct,building,btc_building,lane_cash",
  beat: "time_utc,started_utc,uptime_s,reconnects,backfills,sleeps,pending_flags,open_positions,trades_per_min,btc_last_trade_age_s",
  min: "time_utc,prod,open,high,low,close,trades,buy_pct,fast,building",
};
const F = [H.flags], O = [H.open], S = [H.sig], T = [H.trade], B = [H.beat], Mn = [H.min];
for (let i = 0; i < 60; i++) {
  const t = t0 + i * 1000, ts = iso(t), px = 2, kind = i % 3, blocked = kind < 2, chg = blocked ? -1.2 : 2.0;
  F.push([ts, "TEST-USD", "conf", px, 1, 90, blocked ? -0.5 : 0.1, 0.3, 0.5, 0, 0, 0.1, 1, px, px, px * (1 + chg / 100), px * 1.03, px * 0.99, chg, chg, chg].join(","));
  O.push([ts, "TEST-USD", "conf", px, 1, 90, 0.1, 0.3, 0.5, 0, 0.1, 1, 1.998, 2.002, 0.2].join(","));
  for (const lane of ["conf", "conf-b", "conf-bb"]) {
    const why = lane === "conf-b" && kind === 0 ? "building_bearish" : lane === "conf-bb" && kind === 0 ? "building_bearish" : lane === "conf-bb" && kind === 1 ? "btc_bearish" : "";
    if (why) { S.push([ts, "TEST-USD", "conf", lane, "conf", "blocked", why, px, -0.5, 0.1, "", "", "", "", "", "", "", ""].join(",")); continue; }
    const et = iso(t + 2); S.push([ts, "TEST-USD", "conf", lane, "conf", "entered", "", px, 0.1, 0.1, et, 2.004, 1.998, 2.004, 0.3, 2.0, 0.2, "TEST-USD|" + et].join(","));
    T.push([lane, "TEST-USD", "conf", et, 2.004, iso(t + 62), 2.064, "target", 49.9, 60, 0.9, 0.5, 3, 1.58, 1.585, 3.2, -0.3, 0.1, 0.1, 1000].join(","));
  }
}
for (let h = 0; h < 6; h++) B.push([iso(t0 + h * 3600 + 60), iso(t0), (h + 1) * 3600, h < 2 ? 1 : 0, 1, 0, 0, 0, "BTC:300.0;TEST:8.0;DEAD:0.5", 0.5].join(","));
for (let m = 0; m < 300; m++) Mn.push([iso(t0 + m * 60), "BTC-USD", 60000, 60010, 59990, 60000, 100, 50, 0, 0].join(","));
const w = (f, a) => fs.writeFileSync(path.join(dir, f), a.join("\n") + "\n");
w("dumps.csv", ["time_utc,prod"]); w("spreads-2026-12-02.csv", ["time_utc,prod"]); w("flags.csv", F); w("flags-open.csv", O); w("signals.csv", S); w("paper-trades.csv", T); w("heartbeat.csv", B); w("minute-2026-12-02.csv", Mn);
execFileSync("node", [path.join(__dirname, "../scorecard/scorecard.js"), dir, "--out", out, "--history", hist, "--all-hours"], {stdio: "ignore"});
const rep = fs.readFileSync(out, "utf8"), row = id => (rep.split("\n").find(l => l.startsWith("| " + id + " |")) || "").split("|").map(x => x.trim());
let fails = 0; const check = (n, ok, note) => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  (" + note + ")" : ""}`); };
const scored = id => { const r = row(id); return r[5] !== "-" && r[5] !== undefined && r[4] !== "insufficient data"; };
for (const id of ["X1", "X2", "X3", "X4", "X5", "Q7", "F4", "F5", "C4", "C5", "C6", "O5"]) check("Metric " + id + " scored", scored(id), row(id)[4]);
check("Slippage reads 0.2%", /0\.2/.test(row("X1")[4]), row("X1")[4]);
check("Building filter blocked flags that did worse (positive difference)", /^\+/.test(row("F4")[4]), row("F4")[4]);
check("Reconnects = 1 over 6 h of uptime", /0\.17\/h/.test(row("C4")[4]), row("C4")[4]);
check("Only TEST-USD under 3 trades/min counts: 1 of 2 busy", /50%/.test(row("C6")[4]), row("C6")[4]);
check("New files are not stray", /\| O2 \|[^|]*\|[^|]*\| 0 /.test(rep), row("O2")[4]);
check("Report has the four pillars and a trading gate line", ["Detection", "Trading", "Execution", "Reliability"].every(n => new RegExp("\\| " + n + " \\|").test(rep)) && /Trading gate: \*\*(PASS|FAIL|NOT MEASURED)\*\*/.test(rep), (rep.match(/Trading gate: \*\*[A-Z ]+\*\*/) || ["none"])[0]);
check("History records pillars, gate and gated overall", (h => /pillar_Trading/.test(h[0]) && /trading_gate/.test(h[0]) && /overall_gated/.test(h[0]))(fs.readFileSync(hist, "utf8").split("\n")));
check("History line written", fs.readFileSync(hist, "utf8").split("\n").filter(Boolean).length === 2);
fs.rmSync(dir, {recursive: true, force: true}); process.exit(fails ? 1 : 0);
