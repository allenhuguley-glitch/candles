"use strict";
/* Offline checks: (1) the control lane buys only coins that flagged lately, (2) the two halves of a minute cut by a restart are merged into one row,
   (3) start.command recovers when config.json was edited by hand. */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync, spawnSync} = require("child_process");
const {createPaper} = require("../paper"), {createStore} = require("../logstore");
let fails = 0; const check = (n, ok, note) => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  (" + note + ")" : ""}`); };
const cfg0 = JSON.parse(fs.readFileSync(path.join(__dirname, "../config.json")));

// ---- 1. control pool
{
  const cfg = JSON.parse(JSON.stringify(cfg0)); cfg.paper.controlEveryMin = 1;
  const mk = recent => ({S: {"A-USD": {price: 1}, "B-USD": {price: 1}, "C-USD": {price: 1}}, build: () => 0, btcContext: () => null, recentKeys: () => recent});
  const asked = p => { const seen = new Set(); for (let t = 100000; t < 100400; t++) { p.onTick(t, true); for (const x of p.lanes().control.pend) seen.add(x.prod); for (const x of Object.values(p.lanes().control.pos)) seen.add(x.prod); } return seen; };
  const p = createPaper(cfg, mk([]), {});
  p.onFlag({prod: "A-USD", lvl: "conf", w: 100000 * 1000, p: 1, bl: 0, btc: {bl: 0}}, false);          // a backfilled flag still puts A in the pool
  const s1 = asked(p);
  check("Control signals only on the coin that flagged (A), not B or C", s1.has("A-USD") && !s1.has("B-USD") && !s1.has("C-USD"), [...s1].join(","));
  const s2 = asked(createPaper(cfg, mk([{prod: "C-USD", lvl: "conf", w: 1000 * 99000}]), {}));
  check("A recent flag known only to the engine seeds the pool after a restart", s2.has("C-USD") && !s2.has("B-USD"), [...s2].join(","));
  const s3 = asked(createPaper(cfg, mk([{prod: "C-USD", lvl: "conf", w: 1000 * (100000 - 13 * 3600)}]), {}));
  check("A flag older than the pool window (12 h) does not count", s3.size === 0, [...s3].join(","));
  const snap = JSON.parse(JSON.stringify(p.snapshot())), p3 = createPaper(cfg, mk([]), {}); p3.restore(snap);
  check("The pool survives a save and restore", p3.snapshot().flagSeen["A-USD"] === 100000);
}

// ---- 2. minute merge
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-min-")), cfg = {logDir: dir, push: false}, m = 1764644040;
  let s = createStore(cfg, () => {});
  s.appendMinute({prod: "X-USD", m, o: 10, h: 12, l: 9, c: 11, n: 30, buyPct: 60, fast: 0.1, build: 0.2});
  s.appendMinute({prod: "Y-USD", m, o: 1, h: 1, l: 1, c: 1, n: 5, buyPct: 50, fast: 0, build: 0});
  s.appendMinute({prod: "X-USD", m, o: 11, h: 13, l: 10.5, c: 12.5, n: 10, buyPct: 100, fast: 0.3, build: 0.4});          // the rest of the same minute after a restart
  const f = fs.readdirSync(dir).find(n => n.startsWith("minute-")), rows = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n");
  const x = rows.find(r => r.includes("X-USD")).split(",");
  check("Two halves of a minute become one row per coin", rows.length === 3 && rows.filter(r => r.includes("X-USD")).length === 1, rows.length - 1 + " rows");
  check("Merged: open of first, high 13, low 9, close of second, 40 trades, buy share 70, meters of second", x[2] === "10" && x[3] === "13" && x[4] === "9" && x[5] === "12.5" && x[6] === "40" && x[7] === "70.0" && x[8] === "0.30" && x[9] === "0.40", x.join(","));
  fs.appendFileSync(path.join(dir, f), "2026-12-02T05:54:00Z,Z-USD,5,6,4,5.5,3,50.0,0.00,0.00\n2026-12-02T05:54:00Z,Z-USD,5.5,7,5,6,2,50.0,0.10,0.10\n");        // an old file that already has a duplicate
  s = createStore(cfg, () => {});
  check("A duplicate left by an earlier restart is merged when the logger starts", fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(r => r.includes("Z-USD")).length === 1);
  fs.rmSync(dir, {recursive: true, force: true});
}

// ---- 3. start.command with a hand-edited config.json
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sc-")), origin = path.join(root, "o.git"), a = path.join(root, "a"), b = path.join(root, "b");
  const g = (cwd, ...x) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...x], {cwd, stdio: ["ignore", "pipe", "ignore"]}).toString();
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]); execFileSync("git", ["clone", "-q", origin, a], {stdio: "ignore"});
  fs.mkdirSync(path.join(a, "server")); fs.writeFileSync(path.join(a, "server/config.json"), '{"coins":["v1"]}\n');
  fs.writeFileSync(path.join(a, "server/start.command"), fs.readFileSync(path.join(__dirname, "../start.command"), "utf8").replace(/^exec caffeinate.*$/m, "echo STARTED"));
  g(a, "checkout", "-q", "-b", "main"); g(a, "add", "-A"); g(a, "commit", "-qm", "v1"); g(a, "push", "-q", "-u", "origin", "main");
  execFileSync("git", ["clone", "-q", origin, b], {stdio: "ignore"});
  fs.writeFileSync(path.join(b, "server/config.json"), '{"coins":["MINE"]}\n');                        // the hand edit
  fs.writeFileSync(path.join(a, "server/config.json"), '{"coins":["v2"]}\n'); g(a, "commit", "-qam", "v2"); g(a, "push", "-q");
  const r = spawnSync("bash", [path.join(b, "server/start.command")], {encoding: "utf8"});
  check("start.command updates the code and says why", /Code is up to date/.test(r.stdout) && /config\.edited\.txt/.test(r.stdout) && /STARTED/.test(r.stdout), r.stdout.trim().split("\n")[0]);
  check("config.json is now the new version", fs.readFileSync(path.join(b, "server/config.json"), "utf8").includes("v2"));
  check("Your edit is kept in config.edited.txt", fs.readFileSync(path.join(b, "server/config.edited.txt"), "utf8").includes("MINE"));
  fs.rmSync(root, {recursive: true, force: true});
}
process.exit(fails ? 1 : 0);
