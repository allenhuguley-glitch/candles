/* Replay fixtures: runlen.js and breadth.js on tiny hand-made logs, with the expected legs, buckets and outcomes worked out by hand (see the comments). */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync} = require("child_process");
let pass = true; const check = (n, c, x) => { if (!c) { pass = false; console.log("FAIL  " + n + (x ? "  " + x : "")); } };
const T0 = Date.parse("2026-12-02T10:00:00Z"), iso = (min, sec) => new Date(T0 + min * 60000 + (sec || 0) * 1000).toISOString().replace(".000", "");
const HDR = "time_utc,prod,open,high,low,close,trades,buy_pct,fast,building";
const bar = (min, prod, c) => `${iso(min)},${prod},${c},${c},${c},${c},10,50,0,0`;
const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), "cc-replays-"));
const run = (script, dir, ...a) => execFileSync("node", [path.join(__dirname, "..", "replay", script), dir, ...a], {encoding: "utf8"});
const FH = "time_utc,prod,flag,price,chg_15m_pct";

// ---- runlen: coin X, minutes 0-28 at 100, minute 29 = 99 (trough), then the closes below.
// leg 1: trough 99 at m29 -> peak 109 at m34, falls to 106 (2.75% >= 2) at m35: 5 min, +10.1%.
// leg 2: trough 104 at m36 -> peak 110 at m39, falls to 107 (2.7%) at m40: 3 min, +5.8%. The run after m40 is still going: dropped.
{
  const dir = mk(), X = "X-USD", closes = Array(29).fill(100).concat([99, 101, 103, 105, 107, 109, 106, 104, 106, 108, 110, 107, 108, 109]);
  fs.writeFileSync(path.join(dir, "minute-2026-12-02.csv"), [HDR].concat(closes.map((c, i) => bar(i, X, c))).join("\n") + "\n");
  // flag at m33 price 107: run low = 99 at m29 -> age 4 min, gain 8.08%. 15-min change 3.0 - fee 1.4 = 1.60 net. Highest high after it: 110 at m39 = 6 min.
  // second flag 2 min later = same episode. third flag has no outcome yet = ignored.
  fs.writeFileSync(path.join(dir, "flags.csv"), [FH, `${iso(33, 10)},${X},conf,107,3.0`, `${iso(35, 10)},${X},conf,106,5.0`, `${iso(36, 10)},${X},conf,104,`].join("\n") + "\n");
  const out = run("runlen.js", dir), line = re => (out.split("\n").find(l => re.test(l)) || "").trim().split(/\s+/).join(" ");
  check("runlen: X has 2 legs, median 5 min / 10.1%, longest 5", line(/^\s+X\s/) === "X 2 5.0 5.0 10.1 10.1 5", line(/^\s+X\s/));
  check("runlen: 1 episode of 2 finished flags", /FLAG EPISODES with run data: 1 \(of 2 finished flags\)/.test(out));
  check("runlen: the episode is in 'age < 5', net +1.60%, win, 6 min to the high", line(/run age < 5 min/) === "run age < 5 min 1 1.60% 100% 6.0", line(/run age < 5 min/));
  check("runlen: and in 'gain 5% or more', not 'gain 2% - 5%'", line(/run gain 5% or more\s+\d/) === "run gain 5% or more 1 1.60% 100% 6.0" && line(/run gain 2% - 5%\s+\d/) === "run gain 2% - 5% 0", line(/run gain 2% - 5%\s+\d/));
  check("runlen: other age buckets empty", line(/run age 5 - 15 min/) === "run age 5 - 15 min 0" && line(/run age 30\+ min/) === "run age 30+ min 0");
  check("runlen: hour 10 has the episode and the 2 legs", /10:00\s+1\s+1\.60%\s+100%\s+2\s/.test(out), out.split("\n").filter(l => /^\s+10:00/.test(l)).join("|"));
  check("runlen: --fee 0 gives net +3.00%", /run age < 5 min\s+1\s+3\.00%/.test(run("runlen.js", dir, "--fee", "0")));
  fs.rmSync(dir, {recursive: true, force: true});
}

// ---- breadth: 9 coins, minutes 0-450. A-C step 100 -> 102 at m410 (up 2%), D steps 100 -> 98 (down 2%), E-H stay at 100, X (flagged) stays at 100.
// X trades 10 a minute, 40 a minute in m390-419: surge = 1200 / median 300 = 4.0x. Flag at m420: 3 other coins up, 1 down, 8 others with data. 15-min change 2.0 - fee 1.4 = 0.60 net.
{
  const dir = mk(), rows = [HDR], X = "X-USD";
  const step = {A: 102, B: 102, C: 102, D: 98, E: 100, F: 100, G: 100, H: 100, X: 100};
  for (const k of Object.keys(step)) for (let m = 0; m <= 450; m++) { const c = m >= 410 ? step[k] : 100, tr = k === "X" && m >= 390 && m < 420 ? 40 : 10; rows.push(`${iso(m)},${k}-USD,${c},${c},${c},${c},${tr},50,0,0`); }
  fs.writeFileSync(path.join(dir, "minute-2026-12-02.csv"), rows.join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "flags.csv"), [FH, `${iso(420, 10)},${X},conf,100,2.0`, `${iso(425, 10)},${X},conf,100,2.0`, `${iso(430, 10)},${X},conf,100,`].join("\n") + "\n");
  const out = run("breadth.js", dir), line = re => (out.split("\n").find(l => re.test(l)) || "").trim().split(/\s+/).join(" ");
  check("breadth: 9 coins, 2 flags known, 1 episode on X", /Coins with minute data: 9/.test(out) && /Flags with breadth known: 2 of 2 finished flags; independent episodes: 1 \(coins: X 1\)/.test(out), out.split("\n").slice(0, 2).join("|"));
  const ep = out.split("INDEPENDENT EPISODES")[1].split("\n\n")[0], eline = re => (ep.split("\n").find(l => re.test(l)) || "").trim().split(/\s+/).join(" ");
  check("breadth: 3 others up -> only the '2+ up' bucket", eline(/2\+ other coins up/) === "2+ other coins up 1 0.60% 100%" && eline(/0 other coins up/) === "0 other coins up 0" && eline(/1 other coin up/) === "1 other coin up 0", ep);
  check("breadth: 1 other down, 4 moving", eline(/1\+ other coins down/) === "1+ other coins down 1 0.60% 100%" && eline(/0 other coins down/) === "0 other coins down 0" && eline(/3\+ coins moving/) === "3+ coins moving (either way) 1 0.60% 100%", ep);
  const sg = out.split("SURGE: INDEPENDENT EPISODES")[1].split("\n\n")[0], sline = re => (sg.split("\n").find(l => re.test(l)) || "").trim().split(/\s+/).join(" ");
  check("breadth: surge 4.0x -> '3x or more' and 'price up < 3%', not '0-1 other coins up'", sline(/surge 3x or more/) === "surge 3x or more 1 0.60% 100%" && sline(/price up < 3% in 30 min/) === "surge 3x+, price up < 3% in 30 min 1 0.60% 100%" && sline(/0-1 other coins up/) === "surge 3x+, 0-1 other coins up 0" && sline(/surge < 1\.5x/) === "surge < 1.5x (normal) 0", sg);
  check("breadth: busiest window lists 3 up, 1 down, of 9", /up 3\s+down 1\s+of 9/.test(out));
  fs.rmSync(dir, {recursive: true, force: true});
}
console.log(pass ? "PASS  replay fixtures: runlen legs, run age/gain buckets, dedup; breadth counts, surge, windows" : "FAIL  replays");
process.exit(pass ? 0 : 1);
