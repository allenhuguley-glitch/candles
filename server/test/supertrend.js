"use strict";
/* replay/supertrend.js on made-up hourly candles. A planted trend market (long calm runs up and down) must show a positive net mean and beat buy and hold's drawdown; a pure random walk must never meet the adoption rule; the fee must be charged. */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync} = require("child_process");
let pass = true; const check = (n, ok, d) => { if (!ok) pass = false; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${ok || !d ? "" : "  " + d}`); };
const build = trend => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cc-st-")); let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.73;
  for (const id of ["AAA-USD", "BBB-USD"]) { const L = ["time_utc,open,high,low,close,volume"]; let px = 100; const t0 = Date.parse("2021-07-01T00:00:00Z");
    for (let i = 0; i < 24 * 365 * 4; i++) { const drift = trend ? (Math.floor(i / 600) % 2 === 0 ? 0.08 : -0.08) : 0, o = px; px = px * (1 + (gauss() * 0.15 + drift) / 100);
      L.push(`${new Date(t0 + i * 3600000).toISOString().replace(".000", "")},${o},${Math.max(o, px) * 1.001},${Math.min(o, px) * 0.999},${px},100`); }
    fs.writeFileSync(path.join(d, id + ".csv"), L.join("\n") + "\n"); }
  return d;
};
const run = (d, ...a) => execFileSync("node", [path.join(__dirname, "../replay/supertrend.js"), d, "--sims", "100", ...a], {encoding: "utf8"});
const meanOf = (txt, name) => { const m = new RegExp("^" + name.replace(/[()]/g, "\\$&") + "  trades \\d+[^\\n]*?net mean ([+-][\\d.]+)%", "m").exec(txt); return m ? +m[1] : NaN; };
const T = run(build(true)), T9 = run(build(true), "--fee", "9"), R = run(build(false));
const m0 = meanOf(T, "1d (10,3)"), m9 = meanOf(T9, "1d (10,3)"), h0 = meanOf(T, "1h (10,3)");
check("planted trends: the 1h (10,3) net mean is positive", h0 > 0, `${h0}`);
check("fee is charged: a 9% fee lowers the mean by about 7.6 points (1d)", isFinite(m0) && isFinite(m9) && Math.abs((m0 - m9) - 7.6) < 0.3, `${m0} vs ${m9}`);
check("planted trends: drawdown is smaller than buy and hold in most coins", /beats holding on return in \d+\/2 coins, on drawdown in 2\/2/.test(T), T.split("\n").filter(l => /vs BUY/.test(l))[0]);
check("random walk: no variant meets the adoption rule", /NONE meets the adoption rule/.test(R), R.split("\n").slice(-2).join(" | "));
check("report prints the periods and the control", /periods A \/ B \/ C/.test(T) && /control: random entries/.test(T));
// ---- core: a calm decline then a sharp rise must flip to up once, and the line must sit below price in an uptrend
const {supertrend} = require("../analyze/supertrend-core"); const bars = []; let px = 100;
for (let i = 0; i < 80; i++) { const o = px; px *= i < 40 ? 0.995 : 1.02; bars.push({h: Math.max(o, px) * 1.002, l: Math.min(o, px) * 0.998, c: px}); }
const {dir, line} = supertrend(bars, 10, 3), flipsUp = []; for (let i = 1; i < dir.length; i++) if (dir[i] === 1 && dir[i - 1] === -1) flipsUp.push(i);
check("core: down then up gives exactly one flip to up, soon after the turn", flipsUp.length === 1 && flipsUp[0] > 40 && flipsUp[0] < 48, JSON.stringify(flipsUp));
check("core: downtrend line above price, uptrend line below price", line[35] > bars[35].c && line[79] < bars[79].c, `${line[35]} ${bars[35].c} ${line[79]} ${bars[79].c}`);
console.log(pass ? "\nall passed" : "\nFAILED"); process.exit(pass ? 0 : 1);
