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
// ---- robust statistics (progress.js, stats.js) and hold.js
{
  const st = require("../replay/stats"), {progress} = require("../replay/progress");
  check("stats: median, mean without top 3", st.median([1, 2, 100]) === 2 && st.median([1, 2, 3, 4]) === 2.5 && st.meanWithoutTop([1, 2, 3, 4, 100, 200], 3) === 2 && isNaN(st.meanWithoutTop([1, 2], 3)));
  const d1 = st.dayBootstrap(Array.from({length: 40}, (_, i) => ({t: T0 + (i % 10) * 864e5, v: 5})));
  check("stats: a constant series has a zero-width interval at that value", d1 && d1.lo === 5 && d1.hi === 5, JSON.stringify(d1));
  // 60 episodes over 10 days: the candidate (even ids) earns 0 except one +500 outlier, the others +0.5: it leads on the mean through one outlier
  const eps = Array.from({length: 60}, (_, i) => ({t: T0 + (i % 10) * 864e5 + i * 1000, prod: i % 3 ? "A-USD" : "B-USD", id: i, n: i === 0 ? 500 : (i % 2 ? 0.5 : 0)}));
  const lines = []; const log = console.log; console.log = x => lines.push(String(x)); progress("fixture", eps, [["even", r => r.id % 2 === 0]], r => r.n); console.log = log;
  const row = lines.find(l => /^\s+even\s/.test(l)) || "";
  check("progress: a lead from one lucky day is not 'meets the numbers'", /interval over days includes 0|\+0\.5 in both halves/.test(row) && !/meets the numbers/.test(row) && !/outlier-driven/.test(row), row);
  check("progress: robustness table prints median and interval", lines.some(l => /ROBUSTNESS/.test(l)) && lines.some(l => /^\s+even\s+median \+0\.00/.test(l)), lines.slice(-3).join("|"));
  // leave-coins-out: A and B carry the candidate (+5 each), C and D drag it (-1). Pooled it leads; without A+B it trails
  const eps2 = []; for (const [ci, c] of ["A-USD", "B-USD", "C-USD", "D-USD"].entries()) for (let i = 0; i < 40; i++) eps2.push({t: T0 + (i % 10) * 864e5 + i * 1000 + ci, prod: c, cand: i % 2 === 0, n: i % 2 === 0 ? (ci < 2 ? 5 : -1) : 0});
  const l2 = []; console.log = x => l2.push(String(x)); progress("fixture2", eps2, [["carried", r => r.cand]], r => r.n); console.log = log;
  const row2 = l2.find(l => /^\s+carried\s/.test(l)) || "";
  check("progress: a lead carried by two coins fails ('lead or profit gone without A+B')", /lead or profit gone without A\+B/.test(row2) && !/meets the numbers/.test(row2), row2);
  check("progress: robustness table shows the worst coin pair", l2.some(l => /^\s+carried\s.*lead w\/o A\+B -/.test(l)), l2.slice(-2).join("|"));
  const dir = mk(); const X = "X-USD", rows = [HDR]; for (let m = 0; m < 60; m++) rows.push(bar(m, X, 100 + (m >= 10 ? 3 : 0)));
  fs.writeFileSync(path.join(dir, "minute-2026-12-02.csv"), rows.join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "flags.csv"), ["time_utc,prod,flag,price", `${iso(9, 5)},${X},conf,100`].join("\n") + "\n");
  const out = run("hold.js", dir), l5 = (out.split("\n").find(l => /hold 5 min/.test(l)) || "").trim().split(/\s+/).join(" ");
  check("hold: price 100 -> 103 within 5 min, fee 1.4: net +1.60", /^hold 5 min 1 \+1\.60 100%/.test(l5), l5);
  fs.rmSync(dir, {recursive: true, force: true});
}
// ---- features.js: no feature column may change when only the bars AFTER the flag change (a "range15" built from the next 15 minutes once leaked the future)
{
  const build = perturb => { const dir = mk(), rows = [HDR]; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const k of ["X", "Y", "Z"]) { let px = 100; for (let m = 0; m < 600; m++) { px *= 1 + (rnd() - 0.5) * 0.01; const c = m >= 300 && perturb ? px * (1 + (k === "X" ? 0.2 : 0.1) * Math.sin(m)) : px; rows.push(`${iso(m)},${k}-USD,${c},${c * 1.002},${c * 0.998},${c},${5 + Math.floor(rnd() * 20)},${40 + Math.floor(rnd() * 20)},0,0`); } }
    fs.writeFileSync(path.join(dir, "minute-2026-12-02.csv"), rows.join("\n") + "\n");
    fs.writeFileSync(path.join(dir, "flags.csv"), ["time_utc,prod,flag,price,move_pct,buy_pct,building,fast", `${iso(300, 20)},X-USD,conf,100,1,80,0.5,0.5`].join("\n") + "\n");
    const o = path.join(dir, "f.csv"); execFileSync("node", [path.join(__dirname, "..", "history", "features.js"), dir, "--out", o], {encoding: "utf8"});
    const l = fs.readFileSync(o, "utf8").trim().split("\n"); fs.rmSync(dir, {recursive: true, force: true}); return {h: l[0].split(","), r: (l[1] || "").split(",")}; };
  const a = build(false), b = build(true), feat = a.h.map((c, i) => [c, i]).filter(([c]) => !/^y_/.test(c));
  check("features: one episode built", a.r.length === a.h.length && b.r.length === b.h.length);
  const bad = feat.filter(([c, i]) => a.r[i] !== b.r[i]).map(([c]) => c);
  check("features: no feature column depends on bars after the flag", bad.length === 0, bad.join(","));
  check("features: outcome columns do change (the test would catch a leak)", a.h.map((c, i) => [c, i]).filter(([c]) => /^y_/.test(c)).some(([, i]) => a.r[i] !== b.r[i]));
}
// ---- luck.js: flags that fire 5 minutes before every +6% step must beat random entries; the statistic is deterministic (seeded)
{
  const dir = mk(), X = "X-USD", rows = [HDR], fl = ["time_utc,prod,flag,price"];
  for (let m = 0; m < 1200; m++) { const k = m % 20, c = k >= 10 ? 106 : 100; rows.push(bar(m, X, c)); if (k === 9 && m > 30) fl.push(`${iso(m, 5)},${X},conf,100`); }
  fs.writeFileSync(path.join(dir, "minute-2026-12-02.csv"), rows.join("\n") + "\n"); fs.writeFileSync(path.join(dir, "flags.csv"), fl.join("\n") + "\n");
  const out = run("luck.js", dir, "--hold", "5", "--sims", "300", "--trials", "10"), l = (out.split("\n").find(x => /^\s+5 min/.test(x)) || "").trim().split(/\s+/);
  check("luck: well-timed flags: edge above +3 pts, p under 0.01, beyond luck", +l[6] > 3 && /^<0\.001|^0\.00/.test(l[7]) && /beyond luck/.test(out), l.join(" "));
  fs.rmSync(dir, {recursive: true, force: true});
}
// ---- trend.js: runs on made-up daily candles; a steadily rising coin held by a Donchian rule earns what the fixture says, and few trades are reported as too few
{
  const dir = mk(), H = "time_utc,open,high,low,close,volume", d0 = Date.parse("2025-01-01T00:00:00Z");
  for (const k of ["BTC-USD", "X-USD"]) { const rows = [H]; for (let i = 0; i < 400; i++) { const c = i < 100 ? 100 : 100 * Math.pow(1.01, i - 100); rows.push(`${new Date(d0 + i * 864e5).toISOString().replace(".000", "")},${c},${c * 1.005},${c * 0.995},${c},1`); } fs.writeFileSync(path.join(dir, k + ".csv"), rows.join("\n") + "\n"); }
  const out = execFileSync("node", [path.join(__dirname, "..", "replay", "trend.js"), dir, "--sims", "50", "--from", "2025-01-01"], {encoding: "utf8"});
  check("trend: header, benchmarks and the rule table print", /TREND FOLLOWING: 2 coins/.test(out) && /BENCHMARKS\s+buy & hold BTC: total \+\d+%/.test(out) && /Donchian 20\/10 \+ BTC>200d/.test(out), out.split("\n").slice(0, 3).join("|"));
  const outS = execFileSync("node", [path.join(__dirname, "..", "replay", "trend.js"), dir, "--sims", "50", "--from", "2025-01-01", "--slots", "3", "--universe", "5", "--only", "Donchian 20/10"], {encoding: "utf8"});
  check("trend: small-account mode prints its table without crashing", /SMALL ACCOUNT: 3 slots/.test(outS) && /too few trades/.test(outS), outS.split("\n").slice(-4).join("|").slice(0, 200));
  check("trend: the open trades ARE counted (closed at the last candle); too few trades is said", /too few trades \(2\)/.test(out), out.split("\n").filter(l => /Donchian 20\/10 /.test(l)).join("|").slice(0, 160));
  fs.rmSync(dir, {recursive: true, force: true});
}
// ---- review fixes (external code review): each defect gets a fixture that fails on the old code
{
  const holdRow = (flagLines, bars, pat) => { const dir = mk(); fs.writeFileSync(path.join(dir, "minute-2026-12-02.csv"), [HDR].concat(bars).join("\n") + "\n");
    fs.writeFileSync(path.join(dir, "flags.csv"), ["time_utc,prod,flag,price"].concat(flagLines).join("\n") + "\n");
    const out = run("hold.js", dir); fs.rmSync(dir, {recursive: true, force: true}); return (out.split("\n").find(l => pat.test(l)) || "").trim().split(/\s+/).join(" "); };
  // trailing stop: a bar that spans 99-110 must not use its own 110 high to raise the stop above its own 99 low (order inside a minute is unknown)
  const tb = []; for (let m = 0; m < 60; m++) tb.push(m === 10 ? `${iso(m)},X-USD,100,110,99,100,10,50,0,0` : bar(m, "X-USD", m < 10 ? 100 : 108));
  const t5 = holdRow([`${iso(9, 5)},X-USD,conf,100`], tb, /^\s+trail 5%\s+\d/);
  check("hold: trailing stop does not use the current bar's high against its own low (exit at the last close, +6.60 net)", /^trail 5% 1 \+6\.60/.test(t5), t5);
  // episodes: a second flag 7 minutes after the first belongs to the same 15-minute episode, even once the 5-minute trade is over
  const fb = []; for (let m = 0; m < 60; m++) fb.push(bar(m, "X-USD", 100));
  const e5 = holdRow([`${iso(9, 5)},X-USD,conf,100`, `${iso(16, 5)},X-USD,conf,100`], fb, /^\s+hold 5 min\s+\d/);
  check("hold: one trade per 15-minute episode (the same rule as features, luck and meter4h)", /^hold 5 min 1 /.test(e5), e5);
  // merge.js: refuses a destination that is, contains or sits inside an input (it wipes the destination first)
  const md = mk(), ind = path.join(md, "in"); fs.mkdirSync(ind); fs.writeFileSync(path.join(ind, "flags.csv"), "a,b\n1,2\n");
  const tryMerge = (into, ...ins) => { try { execFileSync("node", [path.join(__dirname, "..", "history", "merge.js"), into, ...ins], {encoding: "utf8", stdio: "pipe"}); return 0; } catch (e) { return e.status; } };
  check("merge: destination equal to an input is refused and the input survives", tryMerge(ind, ind) === 1 && fs.existsSync(path.join(ind, "flags.csv")));
  check("merge: destination that is the parent of an input is refused", tryMerge(md, ind) === 1 && fs.existsSync(path.join(ind, "flags.csv")));
  check("merge: a separate destination works", tryMerge(path.join(md, "out"), ind) === 0 && fs.existsSync(path.join(md, "out", "flags.csv")));
  fs.rmSync(md, {recursive: true, force: true});
  // progress: a bucket on THREE coins gets the pair test (A+B carry it; without them only C is left)
  const {progress: prog} = require("../replay/progress"), eps3 = []; for (const [ci, c] of ["A-USD", "B-USD", "C-USD"].entries()) for (let i = 0; i < 40; i++) eps3.push({t: T0 + (i % 10) * 864e5 + i * 1000 + ci, prod: c, cand: i % 2 === 0, n: i % 2 === 0 ? (ci < 2 ? 5 : -1) : 0});
  const l3 = [], log3 = console.log; console.log = x => l3.push(String(x)); prog("fixture3", eps3, [["carried3", r => r.cand]], r => r.n); console.log = log3;
  const row3 = l3.find(l => /^\s+carried3\s/.test(l)) || "";
  check("progress: pair removal is tested for a 3-coin bucket", /gone without A\+B/.test(row3) && !/meets the numbers/.test(row3), row3);
}
console.log(pass ? "PASS  replay fixtures: runlen legs, run age/gain buckets, dedup; breadth counts, surge, windows" : "FAIL  replays");
process.exit(pass ? 0 : 1);
