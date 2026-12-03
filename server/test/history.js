/* Historical backfill: cached trade pages replay through the engine into the logger's CSV format, and compare.js matches them to a live log. Made-up trades, no network. */
const fs = require("fs"), os = require("os"), path = require("path"), {spawnSync} = require("child_process");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-hist-")), cache = path.join(root, "cache"), out = path.join(root, "out"), pd = path.join(cache, "TEST-USD");
fs.mkdirSync(pd, {recursive: true});
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const t0 = 1764000000, rows = []; let id = 1, t = t0;
const tr = (dt, p, size, side) => { t += dt; rows.push([id++, t.toFixed(3), p.toPrecision(8), size, side].join(",")); };
for (let i = 0; i < 1200; i++) tr(0.5, 2 * (1 + (rnd() - 0.5) * 0.0006), 5 + Math.round(rnd() * 10), rnd() < 0.5 ? "buy" : "sell");   // 10 quiet minutes
for (let i = 0; i < 12; i++) tr(1, 2 * (1 + 0.0025 * (i + 1)), 80, "buy");                                                           // the pump
for (let i = 0; i < 40; i++) tr(1.5, 2 * (1.03 + 0.00075 * i), 30, "buy");
for (let i = 0; i < 2400; i++) tr(1, 2 * 1.06 * (1 + (rnd() - 0.5) * 0.0004), 6, rnd() < 0.5 ? "buy" : "sell");                      // quiet again: outcomes complete
for (let k = 0; k < rows.length; k += 1000) fs.writeFileSync(path.join(pd, `p-${rows[k].split(",")[0]}.csv`), rows.slice(k, k + 1000).join("\n") + "\n");
let pass = true; const check = (n, c, x) => { if (!c) { pass = false; console.log("FAIL  " + n + (x ? "  " + x : "")); } };
const run = (...a) => spawnSync("node", a, {encoding: "utf8"});
const r = run(path.join(__dirname, "../history/backfill.js"), "TEST-USD", "--cache", cache, "--out", out, "--no-download");
check("backfill runs", r.status === 0, r.stderr);
const flags = fs.existsSync(path.join(out, "flags.csv")) ? fs.readFileSync(path.join(out, "flags.csv"), "utf8").trim().split("\n") : [];
check("the pump is flagged and logged with its outcomes (live = 0)", flags.length >= 2 && /,TEST-USD,(early|conf),/.test(flags[1]) && flags.slice(1).every(l => l.split(",")[12] === "0"), flags[1]);
check("minute rows are written", fs.readdirSync(out).some(f => /^minute-.*\.csv$/.test(f)));
const c = run(path.join(__dirname, "../history/compare.js"), out, out, "--coin", "TEST-USD");
check("a log compared with itself matches every flag", /matched:\s+(\d+)\s+\(100%/.test(c.stdout), c.stdout.split("\n").slice(0, 6).join(" | "));
fs.rmSync(root, {recursive: true, force: true});
console.log(pass ? "PASS  history backfill: replays cached trades into the log format; compare matches flags" : "FAILED"); process.exit(pass ? 0 : 1);
