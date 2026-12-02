"use strict";
/* Offline check of the logs-branch handling with a local stand-in for GitHub: the branch starts empty (nothing from main),
   only log files are committed, and strays that got in by mistake are removed. */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync} = require("child_process");
const {createStore, git} = require("../logstore");
const g = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], {cwd, stdio: ["ignore", "pipe", "ignore"]}).toString().trim();
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-lb-")), origin = path.join(root, "origin.git"), seed = path.join(root, "seed");
  execFileSync("git", ["init", "-q", "--bare", origin]); execFileSync("git", ["clone", "-q", origin, seed], {stdio: "ignore"});
  g(seed, "checkout", "-q", "-b", "main"); fs.writeFileSync(path.join(seed, "index.html"), "app"); fs.mkdirSync(path.join(seed, "server")); fs.writeFileSync(path.join(seed, "server/a.js"), "x");
  g(seed, "add", "-A"); g(seed, "commit", "-qm", "seed"); g(seed, "push", "-q", "origin", "main");
  let fails = 0; const check = (n, ok, note) => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  (" + note + ")" : ""}`); };
  const cfg = {logDir: path.join(root, "logs"), repoUrl: origin, push: true, logsBranch: "logs"};
  let s = createStore(cfg, () => {}); const r = await s.ensureRepo(seed);
  check("Logs branch created", r.ok, r.note);
  fs.writeFileSync(path.join(cfg.logDir, "flags.csv"), "a\n"); fs.writeFileSync(path.join(cfg.logDir, "index.html"), "stray"); fs.writeFileSync(path.join(cfg.logDir, "minute-2026-12-02.csv"), "m\n");
  const p = await s.commitPush("t"); check("Push worked", p.ok);
  const files = () => g(cfg.logDir, "ls-tree", "-r", "--name-only", "HEAD").split("\n").sort().join(",");
  check("Only log files committed (index.html left out)", files() === ".gitignore,README.md,flags.csv,minute-2026-12-02.csv", files());
  g(cfg.logDir, "add", "-f", "index.html"); fs.mkdirSync(path.join(cfg.logDir, "server")); fs.writeFileSync(path.join(cfg.logDir, "server/a.js"), "x"); g(cfg.logDir, "add", "server/a.js"); g(cfg.logDir, "commit", "-qm", "oops, strays");
  s = createStore(cfg, () => {}); const r2 = await s.ensureRepo(seed);
  check("Strays noticed and removed", r2.ok && /removed 2 stray/.test(r2.note), r2.note);
  check("Branch now holds log files only", files() === ".gitignore,README.md,flags.csv,minute-2026-12-02.csv", files());
  const p2 = await s.commitPush("t2"); check("Cleaned branch pushed", p2.ok);
  check("Remote matches", g(origin, "ls-tree", "-r", "--name-only", "logs").split("\n").sort().join(",") === files());
  fs.rmSync(root, {recursive: true, force: true}); process.exit(fails ? 1 : 0);
})();
