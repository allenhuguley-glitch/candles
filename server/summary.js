"use strict";
/* Builds summary.md from flags.csv and paper-trades.csv: hit rates and results after fees, so we can judge whether any rule
   beats the fees before anything real is considered. Rewritten before every push. */

const fs = require("fs");
const {median} = require("./engine");

function readCsv(file) {
  let txt; try { txt = fs.readFileSync(file, "utf8"); } catch (e) { return []; }
  const lines = txt.split("\n").filter(Boolean), head = lines.shift();
  if (!head) return [];
  const cols = head.split(",");
  return lines.map(l => { const v = l.split(","), o = {}; cols.forEach((c, i) => { o[c] = v[i] === "" || v[i] === undefined ? null : v[i]; }); return o; });
}
const n = x => (x == null ? null : +x);
const sgn = x => (x >= 0 ? "+" : "") + x.toFixed(2);

function flagStats(rows, col, fee) {
  const v = rows.map(r => n(r[col])).filter(x => x != null && !Number.isNaN(x));
  if (!v.length) return "n/a";
  const up = v.filter(x => x > 0).length, net = v.map(x => x - fee);
  return `${v.length} · ${Math.round(up / v.length * 100)}% up · med ${sgn(median(v))}% · ${Math.round(net.filter(x => x > 0).length / v.length * 100)}% net+ · med net ${sgn(median(net))}%`;
}

function build(store, cfg, extra) {
  const fee = cfg.fees.taker + cfg.fees.maker;
  const H = require("./hours").create(cfg), inRun = (r, col) => H.inWindow(Date.parse(r[col]) / 1000);          // rows outside the run hours are never reported
  const flags = readCsv(store.file("flags.csv")).filter(r => inRun(r, "time_utc")), trades = readCsv(store.file("paper-trades.csv")).filter(r => inRun(r, "entry_utc"));
  const now = Date.now(), dayAgo = now - 864e5;
  const inDay = r => Date.parse(r.time_utc || r.exit_utc) >= dayAgo;
  const bear = r => n(r.building) != null && n(r.building) <= -0.3;
  const btcBear = r => n(r.btc_building) != null && n(r.btc_building) <= -0.3;
  const out = [];
  out.push("# Coin Candles log summary", "", `Updated ${new Date(now).toISOString().replace(/\.\d+Z$/, "Z")} (UTC). Fee assumed for a flag trade: buy as taker + sell as maker = ${fee.toFixed(2)}%.`,
    `Each cell: flags with an outcome · share that were higher · median move · share still ahead after fees · median move after fees.`, "");
  if (extra) out.push(extra, "");
  const groups = [
    ["All flags", () => true], ["Early", r => r.flag === "early"], ["Confirmed", r => r.flag === "conf"],
    ["Early, Building not bearish", r => r.flag === "early" && !bear(r)], ["Early, Building bearish", r => r.flag === "early" && bear(r)],
    ["Confirmed, Building not bearish", r => r.flag === "conf" && !bear(r)], ["Confirmed, Building bearish", r => r.flag === "conf" && bear(r)],
    ["Flags while Bitcoin Building not bearish", r => n(r.btc_building) != null && !btcBear(r)], ["Flags while Bitcoin Building bearish", btcBear],
  ];
  for (const [title, rows0] of [["All time", flags], ["Last 24 hours", flags.filter(inDay)]]) {
    out.push(`## Flags: ${title}`, "", `${rows0.length} flags logged.`, "", "| Group | After 1 min | After 5 min | After 15 min |", "|---|---|---|---|");
    for (const [g, f] of groups) { const rows = rows0.filter(f); if (rows.length) out.push(`| ${g} (${rows.length}) | ${flagStats(rows, "chg_1m_pct", fee)} | ${flagStats(rows, "chg_5m_pct", fee)} | ${flagStats(rows, "chg_15m_pct", fee)} |`); }
    out.push("");
    const prods = [...new Set(rows0.map(r => r.prod))].sort();
    if (prods.length) { out.push("| Coin | Flags | 5 min | 15 min |", "|---|---|---|---|"); for (const p of prods) { const rows = rows0.filter(r => r.prod === p); out.push(`| ${p} | ${rows.length} | ${flagStats(rows, "chg_5m_pct", fee)} | ${flagStats(rows, "chg_15m_pct", fee)} |`); } out.push(""); }
  }
  // The win share a lane needs just to break even, from its own average win and average loss (both after fees): loss / (win + loss).
  const needsWin = (pct, usd) => {
    const w = pct.filter((x, i) => usd[i] > 0), l = pct.filter((x, i) => !(usd[i] > 0));
    if (!w.length) return "100%"; if (!l.length) return "0%";
    const aw = w.reduce((a, b) => a + b, 0) / w.length, al = -l.reduce((a, b) => a + b, 0) / l.length;
    return al > 0 ? Math.round(al / (aw + al) * 100) + "%" : "0%";
  };
  out.push("## Paper trader (pretend money, fees included)", "", "| Lane | Trades | Won | Needs to break even | Net $ | Avg net % | Median net % | Target | Stop | Bearish | Time |", "|---|---|---|---|---|---|---|---|---|---|---|");
  const laneIds = [...new Set(trades.map(r => r.lane))];
  for (const [title, rows0] of [["All time", trades], ["Last 24 hours", trades.filter(inDay)]]) {
    out.push(`| **${title}** | | | | | | | | | | |`);
    for (const id of laneIds) {
      const rows = rows0.filter(r => r.lane === id); if (!rows.length) continue;
      const net = rows.map(r => n(r.net_usd)), pct = rows.map(r => n(r.net_pct)), by = k => rows.filter(r => r.reason === k).length;
      out.push(`| ${id} | ${rows.length} | ${Math.round(net.filter(x => x > 0).length / rows.length * 100)}% | ${needsWin(pct, net)} | ${sgn(net.reduce((a, b) => a + b, 0))} | ${sgn(pct.reduce((a, b) => a + b, 0) / pct.length)} | ${sgn(median(pct))} | ${by("target")} | ${by("stop")} | ${by("bearish")} | ${by("time")} |`);
    }
  }
  out.push("", "Won = share of trades that ended ahead after fees. Needs to break even = the win share a lane must reach to come out level, from its own average win and average loss (average loss / (average win + average loss)). A lane is losing money whenever Won is below Needs.");
  const keys = new Set(trades.map(r => r.prod + "|" + r.entry_utc));
  out.push("", `${trades.length} lane rows are ${keys.size} distinct trades: lanes that bought the same coin at the same moment share one trade, so count trades, not rows.`);
  // what the filters blocked: flags a lane refused (signals.csv) joined to their outcome (flags.csv)
  const sigs = readCsv(store.file("signals.csv")).filter(r => inRun(r, "time_utc")), fkey = r => r.time_utc + "|" + r.prod + "|" + r.flag, byFlag = {};
  for (const f of flags) byFlag[fkey(f)] = f;
  const lanesSeen = [...new Set(sigs.filter(s => s.result === "blocked" || s.result === "entered").map(s => s.lane))].filter(l => l !== "control");
  if (lanesSeen.length) {
    out.push("", "## What each lane blocked vs bought (change after 15 min, before fees)", "", "| Lane | Bought (with outcome) | Median 15 min | Blocked (with outcome) | Median 15 min | Top reasons blocked |", "|---|---|---|---|---|---|");
    for (const id of lanesSeen) {
      const mine = sigs.filter(s => s.lane === id), med = rs => { const v = rs.map(s => byFlag[fkey(s)]).filter(Boolean).map(f => n(f.chg_15m_pct)).filter(x => x != null); return v.length ? [v.length, sgn(median(v)) + "%"] : [0, "n/a"]; };
      const bought = mine.filter(s => s.result === "entered"), blocked = mine.filter(s => s.result === "blocked"), why = {};
      for (const s of blocked) why[s.reason] = (why[s.reason] || 0) + 1;
      const b = med(bought), k = med(blocked);
      out.push(`| ${id} | ${bought.length} (${b[0]}) | ${b[1]} | ${blocked.length} (${k[0]}) | ${k[1]} | ${Object.entries(why).sort((x, y) => y[1] - x[1]).map(([r, c]) => r + " " + c).join(", ") || "none"} |`);
    }
  }
  out.push("", "Lanes: early / conf buy on that flag; -b adds \"Building not bearish\"; -bb adds \"Bitcoin Building not bearish\" too; control buys on a timer with no signal (what luck alone earns).", "");
  return out.join("\n");
}

module.exports = {build, readCsv};
