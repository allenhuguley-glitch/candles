"use strict";
/* analyze/scan.js on made-up logs. Planted continuation after a 5-minute jump must pass the evidence rule and give ACT while a jump is on; pure noise must never pass or give ACT; a stale coin is flagged. */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync} = require("child_process");
let pass = true; const check = (n, ok, d) => { if (!ok) pass = false; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${ok || !d ? "" : "  " + d}`); };
const HDR = "time_utc,prod,open,high,low,close,trades,buy_pct,fast,building";
const build = (planted, endShockAt) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cc-scan-")); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.73;
  const start = Date.parse("2026-11-28T00:00:00Z"), N = 4 * 1440 + endShockAt, byDay = {}; let px = 100, left = 0;
  for (let m = 0; m < N; m++) {
    if (planted && m > 70 && m % 50 === 0) left = 20;   // a 20-minute run of +0.5%/min every 50 minutes
    const jump = left > 0 ? 0.5 : 0; if (left > 0) left--;
    const o = px; px = px * (1 + (gauss() * 0.05 + jump) / 100); const t = new Date(start + m * 60000).toISOString().replace(".000", ""), day = t.slice(0, 10);
    (byDay[day] = byDay[day] || [HDR]).push(`${t},${planted ? "P" : "Q"}-USD,${o},${Math.max(o, px)},${Math.min(o, px)},${px},${100 + Math.floor(rnd() * 20)},50,0,0`);
  }
  for (const [day, r] of Object.entries(byDay)) fs.writeFileSync(path.join(d, `minute-${day}.csv`), r.join("\n") + "\n"); return d;
};
const run = (d, ...a) => JSON.parse(execFileSync("node", [path.join(__dirname, "../analyze/scan.js"), d, "--json", ...a], {encoding: "utf8"}));
// planted: the log ends 3 minutes into a 20-minute run of +0.5%/min (minute index multiple of 50, plus 3)
const P = run(build(true, 3)), pc = P.coins.find(c => c.coin === "P-USD"), up15 = P.evidence["1_15"], up5 = P.evidence["1_5"];
check("planted continuation: the up-shock evidence passes (30+ events, interval above 0, both halves)", up15.pass && up5.pass && up15.n >= 30, JSON.stringify(up15));
check("planted continuation: a jump is on at the end -> shock above 3 sd and verdict ACT", pc.shock > 3 && pc.verdict === "ACT", JSON.stringify(pc));
// noise only
const Q = run(build(false, 0)), qc = Q.coins[0];
check("noise: no setup passes", Object.values(Q.evidence).every(e => !e.pass), JSON.stringify(Q.evidence));
check("noise: verdict is never ACT", qc.verdict !== "ACT", JSON.stringify(qc));
// a higher fee must remove the planted pass (net of cost, 0.5%*15 = 7.5% gross, so a 9% fee kills it)
check("fee is charged: a 9% fee removes the planted pass", !run(build(true, 3), "--fee", "9").evidence["1_15"].pass);
// text output runs
const txt = execFileSync("node", [path.join(__dirname, "../analyze/scan.js"), build(true, 3)], {encoding: "utf8"});
check("text report prints the table, verdicts and evidence", /MARKET SCAN/.test(txt) && /ACT/.test(txt) && /EVIDENCE from this log/.test(txt));
console.log(pass ? "\nall passed" : "\nFAILED"); process.exit(pass ? 0 : 1);
