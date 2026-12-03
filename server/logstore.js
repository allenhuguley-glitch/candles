"use strict";
/* Log files and the `logs` branch. Everything the logger writes lives in one folder (logDir) that is a git checkout of the
   `logs` branch. Files there:
     flags.csv              one row per finished flag (price 1, 5, 15 minutes later, best/worst in 15 min, Building lean, Bitcoin context)
     paper-trades.csv       one row per finished paper trade
     minute-YYYY-MM-DD.csv  one row per coin per minute (open, high, low, close, trades, buy share, Fast and Building lean)
     summary.md             rewritten before each push
   .state/ (not pushed) holds what the program needs to pick up where it left off. */

const fs = require("fs"), path = require("path"), os = require("os"), {execFile} = require("child_process");

// `rules` (last column of the four flag/trade files) = the rules set in force when the row was made (see rules.json and rules-history.csv). Blank = before the registry existed.
const FLAG_HEAD_V1 = "time_utc,prod,flag,price,move_pct,buy_pct,building,fast,coin_5m_pct,btc_5m_pct,btc_15m_pct,btc_building,live,p_1m,p_5m,p_15m,hi_15m,lo_15m,chg_1m_pct,chg_5m_pct,chg_15m_pct";
const FLAG_HEAD_V2 = FLAG_HEAD_V1 + ",rules";
// btc_chg_*_pct = Bitcoin's own move over the same 1/5/15 minutes after the flag (coin move minus this = the move beyond Bitcoin)
const FLAG_HEAD_V3 = FLAG_HEAD_V2 + ",btc_chg_1m_pct,btc_chg_5m_pct,btc_chg_15m_pct";
const FLAG_HEAD = FLAG_HEAD_V3 + ",bid,ask,spread_pct";            // best bid, best ask and the spread when the flag fired
const TRADE_HEAD_V1 = "lane,prod,flag,entry_utc,entry_price,exit_utc,exit_price,reason,qty,held_s,fee_in,fee_out,gross_pct,net_usd,net_pct,mfe_pct,mae_pct,building,btc_building,lane_cash";
const TRADE_HEAD_V2 = TRADE_HEAD_V1 + ",rules";
const TRADE_HEAD = TRADE_HEAD_V2 + ",btc_chg_pct";                  // btc_chg_pct = Bitcoin's move between this trade's entry and exit
const OPEN_HEAD_V1 = "time_utc,prod,flag,price,move_pct,buy_pct,building,fast,coin_5m_pct,btc_5m_pct,btc_building,live,bid,ask,spread_pct";
// tr10/tr30 = trades in the last 10/30 s; *_prev = the window before that; *_base = average per window over the earlier part of the last 5 min; buy10_pct = dollar buy share, last 10 s
const OPEN_HEAD_V2 = OPEN_HEAD_V1 + ",tr10,tr10_prev,tr10_base,tr30,tr30_prev,tr30_base,buy10_pct";
const OPEN_HEAD_V3 = OPEN_HEAD_V2 + ",rules";
// btc_corr / btc_beta / btc_n = how closely the coin followed Bitcoin over the last 2 h (5-minute returns, n steps); blank if fewer than 8 steps or for Bitcoin itself
const OPEN_HEAD = OPEN_HEAD_V3 + ",btc_corr,btc_beta,btc_n";
const SIGNAL_HEAD_V1 = "time_utc,prod,flag,lane,group,result,reason,flag_price,building,btc_building,entry_utc,entry_price,bid,ask,spread_pct,delay_s,slip_pct,trade_key";
const SIGNAL_HEAD = SIGNAL_HEAD_V1 + ",rules";
const RULES_HEAD = "time_utc,rules,fingerprint,components,change,note";   // rules-history.csv: one row each time the rules set or its numbers change
const BEAT_HEAD = "time_utc,started_utc,uptime_s,reconnects,backfills,sleeps,pending_flags,open_positions,trades_per_min,btc_last_trade_age_s";
const MIN_HEAD = "time_utc,prod,open,high,low,close,trades,buy_pct,fast,building";

const iso = sec => new Date(sec * 1000).toISOString().replace(/\.\d+Z$/, "Z");
const num = (x, d) => x == null || x === false || Number.isNaN(x) ? "" : String(+(+x).toPrecision(d || 10));
const fix = (x, d) => x == null || x === false || Number.isNaN(x) ? "" : (+x).toFixed(d);
const NEAR_HEAD_V1 = "time_utc,prod,near,why,price,move_pct,bar_pct,buy_pct,vol_ratio,building,fast,coin_5m_pct,btc_5m_pct,btc_15m_pct,btc_building,live,p_1m,p_5m,p_15m,hi_15m,lo_15m,chg_1m_pct,chg_5m_pct,chg_15m_pct,rules,btc_chg_1m_pct,btc_chg_5m_pct,btc_chg_15m_pct";
const NEAR_HEAD = NEAR_HEAD_V1 + ",bid,ask,spread_pct";
const DUMP_HEAD = "time_utc,prod,price,move_pct,sell_pct,off_5m_high_pct,off_5m_low_pct,building,fast,coin_5m_pct,btc_5m_pct,btc_15m_pct,btc_building,live,p_1m,p_5m,p_15m,hi_15m,lo_15m,chg_1m_pct,chg_5m_pct,chg_15m_pct,rules,btc_chg_1m_pct,btc_chg_5m_pct,btc_chg_15m_pct,bid,ask,spread_pct";   // dumps.csv: the app's DUMP flag (a quick heavy sell-off) with outcomes; log only, never traded
const SPREAD_HEAD = "time_utc,prod,spread_avg_pct,spread_max_pct,bid,ask,quotes";   // spreads-YYYY-MM-DD.csv: one row per coin per minute with trades
const MOVE_HEAD = "time_utc,prod,dir,price,move_pct,from_price,since_s,trades_5m,flag,flag_s,building,fast,btc_5m_pct,btc_15m_pct,btc_building,spread_pct,live,p_1m,p_5m,p_15m,hi_15m,lo_15m,chg_1m_pct,chg_5m_pct,chg_15m_pct,rules,btc_chg_1m_pct,btc_chg_5m_pct,btc_chg_15m_pct";
const LOG_FILE = /^(spreads-\d{4}-\d{2}-\d{2}\.csv|missed-moves\.csv|dumps\.csv|near-misses\.csv|flags\.csv|paper-trades\.csv|flags-open\.csv|signals\.csv|heartbeat\.csv|rules-history\.csv|donchian-trades\.csv|donchian-days\.csv|donchian-state\.json|book-\d{4}-\d{2}-\d{2}\.csv|summary\.md|README\.md|\.gitignore|minute-\d{4}-\d{2}-\d{2}\.csv)$/;
const expand = p => p.replace(/^~(?=$|\/)/, os.homedir());

function git(dir, args, opts = {}) {
  return new Promise(resolve => {
    execFile("git", args, {cwd: dir, timeout: opts.timeout || 60000, env: Object.assign({}, process.env, {GIT_TERMINAL_PROMPT: "0"})}, (err, stdout, stderr) => {
      resolve({ok: !err, out: String(stdout || "").trim(), err: String(stderr || (err && err.message) || "").trim()});
    });
  });
}

// One logger at a time per logs folder: a lock file holding the process id. A lock whose process is gone (crash, restart of the Mac) is taken over.
function acquireLock(cfg) {
  const dir = path.resolve(expand(cfg.logDir)), stateDir = path.join(dir, ".state"), f = path.join(stateDir, "logger.lock");
  fs.mkdirSync(stateDir, {recursive: true});
  const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(f, String(process.pid), {flag: "wx"}); break; }
    catch (e) {
      if (e.code !== "EEXIST") return {ok: false, note: "could not create the lock file: " + e.message};
      const pid = parseInt(fs.readFileSync(f, "utf8"), 10);
      if (pid && pid !== process.pid && alive(pid)) return {ok: false, pid, note: `another logger is already running (process ${pid}) and uses the same logs folder`};
      try { fs.unlinkSync(f); } catch (x) { /* raced */ }
      if (i === 1) return {ok: false, note: "could not take over a stale lock file"};
    }
  }
  const release = () => { try { if (parseInt(fs.readFileSync(f, "utf8"), 10) === process.pid) fs.unlinkSync(f); } catch (e) { /* gone */ } };
  process.on("exit", release);
  return {ok: true, release, file: f};
}

function createStore(cfg, log) {
  const dir = path.resolve(expand(cfg.logDir)), stateDir = path.join(dir, ".state");
  fs.mkdirSync(stateDir, {recursive: true});
  const ensureHead = (file, head) => { const f = path.join(dir, file); if (!fs.existsSync(f)) fs.writeFileSync(f, head + "\n"); return f; };
  let dirtyFiles = false;
  // Safety net: a flag, near-miss, missed move, open row or paper trade whose first `cols` cells already exist in the file is not written twice
  // (two loggers or a replayed state once finished the same flag twice). The key is time, coin and level (for trades: lane, coin, flag, entry time).
  const seen = {};
  const uniq = cols => (f, text) => {
    const key = l => l.split(",").slice(0, cols).join(","), name = path.basename(f);
    if (!seen[name]) { seen[name] = new Set(); try { for (const l of fs.readFileSync(f, "utf8").split("\n").slice(1)) if (l) seen[name].add(key(l)); } catch (e) { /* new file */ } }
    const k = key(text); if (seen[name].has(k)) return; seen[name].add(k);
    fs.appendFileSync(f, text);
  };
  // Older files have a shorter header: give them the current header and pad their rows, so old and new rows line up
  // (rows made before a column existed keep that cell empty).
  const UPGRADES = {"flags-open.csv": [OPEN_HEAD_V1, OPEN_HEAD_V2, OPEN_HEAD_V3], "flags.csv": [FLAG_HEAD_V1, FLAG_HEAD_V2, FLAG_HEAD_V3], "near-misses.csv": [NEAR_HEAD_V1], "paper-trades.csv": [TRADE_HEAD_V1, TRADE_HEAD_V2], "signals.csv": [SIGNAL_HEAD_V1]};
  const NEWEST = {"flags-open.csv": OPEN_HEAD, "flags.csv": FLAG_HEAD, "near-misses.csv": NEAR_HEAD, "paper-trades.csv": TRADE_HEAD, "signals.csv": SIGNAL_HEAD};
  for (const [name, olds] of Object.entries(UPGRADES)) {
    try {
      const fp = path.join(dir, name), lines = fs.readFileSync(fp, "utf8").split("\n");
      if (olds.includes(lines[0])) {
        const pad = ",".repeat(NEWEST[name].split(",").length - lines[0].split(",").length);
        lines[0] = NEWEST[name]; for (let i = 1; i < lines.length; i++) if (lines[i]) lines[i] += pad;
        fs.writeFileSync(fp, lines.join("\n")); dirtyFiles = true;
      }
    } catch (e) { /* no file yet */ }
  }
  const RULES = String(cfg.rulesSet || "");

  const spreadOf = (bid, ask) => (bid > 0 && ask > 0 ? fix((ask / bid - 1) * 100, 3) : "");
  function appendFlag(e) {
    const f = ensureHead("flags.csv", FLAG_HEAD), c = e.btc || {};
    const ch = i => e.r[i] ? fix((e.r[i] / e.p - 1) * 100, 3) : "";
    const bch = i => (e.b0 > 0 && e.rb && e.rb[i] > 0 ? fix((e.rb[i] / e.b0 - 1) * 100, 3) : "");
    uniq(3)(f, [iso(e.w / 1000), e.prod, e.lvl, num(e.p), fix(e.mv, 2), e.buy, fix(e.bl, 2), fix(e.fl, 2), fix(e.m5, 3), fix(c.m5, 3), fix(c.m15, 3), fix(c.bl, 2), e.live ? 1 : 0,
      num(e.r[0] || null), num(e.r[1] || null), num(e.r[2] || null), num(e.hi), num(e.lo), ch(0), ch(1), ch(2), e.rules || RULES, bch(0), bch(1), bch(2), num(e.bid), num(e.ask), spreadOf(e.bid, e.ask)].join(",") + "\n");
    dirtyFiles = true;
  }
  function appendNear(e) {                                 // a window that nearly was a flag (80% of every threshold); same outcome columns as flags.csv, never traded
    const f = ensureHead("near-misses.csv", NEAR_HEAD), c = e.btc || {};
    const ch = i => e.r[i] ? fix((e.r[i] / e.p - 1) * 100, 3) : "";
    const bch = i => (e.b0 > 0 && e.rb && e.rb[i] > 0 ? fix((e.rb[i] / e.b0 - 1) * 100, 3) : "");
    uniq(3)(f, [iso(e.w / 1000), e.prod, e.lvl, e.why, num(e.p), fix(e.mv, 2), fix(e.bar, 2), e.buy, fix(e.vr, 2), fix(e.bl, 2), fix(e.fl, 2), fix(e.m5, 3), fix(c.m5, 3), fix(c.m15, 3), fix(c.bl, 2), e.live ? 1 : 0,
      num(e.r[0] || null), num(e.r[1] || null), num(e.r[2] || null), num(e.hi), num(e.lo), ch(0), ch(1), ch(2), e.rules || RULES, bch(0), bch(1), bch(2), num(e.bid), num(e.ask), spreadOf(e.bid, e.ask)].join(",") + "\n");
    dirtyFiles = true;
  }
  function appendDump(e) {                                 // a DUMP flag (quick heavy sell-off) with its outcomes; chg_* is the change from the flag price, so a drop that continues is negative
    const f = ensureHead("dumps.csv", DUMP_HEAD), c = e.btc || {};
    const ch = i => e.r[i] ? fix((e.r[i] / e.p - 1) * 100, 3) : "";
    const bch = i => (e.b0 > 0 && e.rb && e.rb[i] > 0 ? fix((e.rb[i] / e.b0 - 1) * 100, 3) : "");
    uniq(2)(f, [iso(e.w / 1000), e.prod, num(e.p), fix(e.mv, 2), e.sell, fix(e.offHi, 2), fix(e.offLo, 2), fix(e.bl, 2), fix(e.fl, 2), fix(e.m5, 3), fix(c.m5, 3), fix(c.m15, 3), fix(c.bl, 2), e.live ? 1 : 0,
      num(e.r[0] || null), num(e.r[1] || null), num(e.r[2] || null), num(e.hi), num(e.lo), ch(0), ch(1), ch(2), e.rules || RULES, bch(0), bch(1), bch(2), num(e.bid), num(e.ask), spreadOf(e.bid, e.ask)].join(",") + "\n");
    dirtyFiles = true;
  }
  function appendMove(e) {                                 // a 2% move inside 5 minutes, flagged or not; never traded
    const f = ensureHead("missed-moves.csv", MOVE_HEAD), c = e.btc || {};
    const ch = i => e.r[i] ? fix((e.r[i] / e.p - 1) * 100, 3) : "";
    const bch = i => (e.b0 > 0 && e.rb && e.rb[i] > 0 ? fix((e.rb[i] / e.b0 - 1) * 100, 3) : "");
    uniq(3)(f, [iso(e.w / 1000), e.prod, e.lvl === "move-up" ? "up" : "down", num(e.p), fix(e.mv, 2), num(e.from), e.since, e.n5, e.flag || "none", e.flagS == null ? "" : e.flagS, fix(e.bl, 2), fix(e.fl, 2), fix(c.m5, 3), fix(c.m15, 3), fix(c.bl, 2),
      e.bid > 0 && e.ask > 0 ? fix((e.ask / e.bid - 1) * 100, 3) : "", e.live ? 1 : 0, num(e.r[0] || null), num(e.r[1] || null), num(e.r[2] || null), num(e.hi), num(e.lo), ch(0), ch(1), ch(2), e.rules || RULES, bch(0), bch(1), bch(2)].join(",") + "\n");
    dirtyFiles = true;
  }
  const spread = (bid, ask) => (bid > 0 && ask > 0 ? fix((ask / bid - 1) * 100, 3) : "");
  function appendOpen(e) {                                 // one row the moment a flag fires (the finished row only arrives 15 minutes later)
    const f = ensureHead("flags-open.csv", OPEN_HEAD), c = e.btc || {}, r = e.rate || {}, cnt = x => (x == null ? "" : String(x));
    if (!e.rules) e.rules = RULES;                            // stamped at birth: the finished row, written 15 minutes later, keeps this value
    uniq(3)(f, [iso(e.w / 1000), e.prod, e.lvl, num(e.p), fix(e.mv, 2), e.buy, fix(e.bl, 2), fix(e.fl, 2), fix(e.m5, 3), fix(c.m5, 3), fix(c.bl, 2), e.live ? 1 : 0,
      num(e.bid), num(e.ask), spread(e.bid, e.ask), cnt(r.n10), cnt(r.p10), fix(r.b10, 2), cnt(r.n30), cnt(r.p30), fix(r.b30, 2), fix(r.buy10, 1), e.rules || RULES, fix((e.rel || {}).corr, 2), fix((e.rel || {}).beta, 2), (e.rel ? String(e.rel.n) : "")].join(",") + "\n");
    dirtyFiles = true;
  }
  // one row per flag per lane: bought, blocked (and why), missed, or found by a backfill. Join to flags.csv on time_utc + prod + flag.
  function appendSignal(s) {
    const f = ensureHead("signals.csv", SIGNAL_HEAD);
    uniq(4)(f, [iso(s.signalT), s.prod, s.lvl, s.lane,   // key: time, coin, flag, lane: a replayed flag or a restart that re-enters a pending signal must not add a second row
      s.group, s.result, s.reason || "", num(s.flagPx), fix(s.bl, 2), fix(s.btcBl, 2),
      s.entryT ? iso(s.entryT) : "", num(s.entryPx), num(s.bid), num(s.ask), spread(s.bid, s.ask), s.delayS == null ? "" : fix(s.delayS, 1), s.slipPct == null ? "" : fix(s.slipPct, 3),
      s.entryT ? s.prod + "|" + iso(s.entryT) : "", s.rules || RULES].join(",") + "\n");
    dirtyFiles = true;
  }
  function appendBeat(b) {
    const f = ensureHead("heartbeat.csv", BEAT_HEAD);
    fs.appendFileSync(f, [iso(b.t), iso(b.started), Math.round(b.uptimeS), b.reconnects, b.backfills, b.sleeps, b.pending, b.open, b.tpm, b.btcAge == null ? "" : Math.round(b.btcAge)].join(",") + "\n");
    dirtyFiles = true;
  }
  function appendRules(row) {                              // rules-history.csv
    const f = ensureHead("rules-history.csv", RULES_HEAD), q = x => '"' + String(x == null ? "" : x).replace(/"/g, "'").replace(/,/g, ";") + '"';
    fs.appendFileSync(f, [iso(row.t), row.rules, row.fingerprint, q(row.components), row.change, q(row.note)].join(",") + "\n");
    dirtyFiles = true;
  }
  function appendTrade(r) {
    const f = ensureHead("paper-trades.csv", TRADE_HEAD);
    uniq(4)(f, [r.lane, r.prod, r.lvl, iso(r.entryT), num(r.entryPx), iso(r.exitT), num(r.exitPx), r.reason, num(r.qty), Math.round(r.heldS), fix(r.feeIn, 4), fix(r.feeOut, 4),
      fix(r.grossPct, 3), fix(r.netUsd, 4), fix(r.netPct, 3), fix(r.mfePct, 3), fix(r.maePct, 3), fix(r.bl, 2), fix(r.btcBl, 2), fix(r.cash, 2), r.rules || RULES, fix(r.btcChgPct, 3)].join(",") + "\n");
    dirtyFiles = true;
  }
  // A minute cut in two by a stop and start gives two rows for the same coin: merge them (open of the first, high/low across both,
  // close of the second, trades added, buy share weighted by trades, meters from the second).
  function mergeRows(a, b) {
    const x = a.split(","), y = b.split(","), na = +x[6] || 0, nb = +y[6] || 0, pick = (p, q, f) => (p === "" ? q : q === "" ? p : String(+f(+p, +q).toPrecision(10)));
    const bp = x[7] === "" ? y[7] : y[7] === "" ? x[7] : ((+x[7] * na + +y[7] * nb) / Math.max(1, na + nb)).toFixed(1);
    return [x[0], x[1], x[2] !== "" ? x[2] : y[2], pick(x[3], y[3], Math.max), pick(x[4], y[4], Math.min), y[5] !== "" ? y[5] : x[5], na + nb, bp, y[8] !== "" ? y[8] : x[8], y[9] !== "" ? y[9] : x[9]].join(",");
  }
  function dedupeMinuteFile(f) {                            // returns {lines (head + rows), index: Map key -> position}; rewrites the file if it had duplicates
    let txt; try { txt = fs.readFileSync(f, "utf8"); } catch (e) { return null; }
    const lines = txt.split("\n").filter(Boolean), head = lines.shift() || MIN_HEAD, rows = [], idx = new Map(); let merged = false;
    for (const l of lines) {
      const c = l.split(","); if (c.length !== 10) { rows.push(l); continue; }
      const k = c[0] + "|" + c[1];
      if (idx.has(k)) { rows[idx.get(k)] = mergeRows(rows[idx.get(k)], l); merged = true; } else { idx.set(k, rows.length); rows.push(l); }
    }
    if (merged) fs.writeFileSync(f, [head, ...rows].join("\n") + "\n");
    return {rows, idx};
  }
  const minuteIdx = {};
  function appendSpread(r) {                                // one row per coin per minute: mean and widest spread seen with a trade, and the last bid and ask
    if (!r.spr) return;
    const f = ensureHead(`spreads-${iso(r.m).slice(0, 10)}.csv`, SPREAD_HEAD);
    uniq(2)(f, [iso(r.m), r.prod, fix(r.spr.avg, 3), fix(r.spr.max, 3), num(r.spr.bid), num(r.spr.ask), r.spr.n].join(",") + "\n");
    dirtyFiles = true;
  }
  function appendMinute(r) {
    appendSpread(r);
    const day = iso(r.m).slice(0, 10), name = `minute-${day}.csv`, f = ensureHead(name, MIN_HEAD);
    const row = [iso(r.m), r.prod, num(r.o), num(r.h), num(r.l), num(r.c), r.n, fix(r.buyPct, 1), fix(r.fast, 2), fix(r.build, 2)].join(",");
    const m = minuteIdx[name] || (minuteIdx[name] = dedupeMinuteFile(f) || {rows: [], idx: new Map()}), k = iso(r.m) + "|" + r.prod;
    if (m.idx.has(k)) { m.rows[m.idx.get(k)] = mergeRows(m.rows[m.idx.get(k)], row); fs.writeFileSync(f, [MIN_HEAD, ...m.rows].join("\n") + "\n"); }
    else { m.idx.set(k, m.rows.length); m.rows.push(row); fs.appendFileSync(f, row + "\n"); }
    dirtyFiles = true;
  }
  try { for (const n of fs.readdirSync(dir)) if (/^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)) { const fp = path.join(dir, n); const m = dedupeMinuteFile(fp); if (m) minuteIdx[n] = m; } } catch (e) {}   // tidy duplicates left by earlier stops and starts

  const stateFile = path.join(stateDir, "state.json");
  function saveState(obj) {
    try { fs.writeFileSync(stateFile + ".tmp", JSON.stringify(obj)); fs.renameSync(stateFile + ".tmp", stateFile); } catch (e) { log("could not save state: " + e.message); }
  }
  function loadState() { try { return JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch (e) { return null; } }

  // ---- git ----
  const branch = cfg.logsBranch || "logs";
  const ident = ["-c", "user.name=Coin Candles logger", "-c", "user.email=logger@users.noreply.github.com"];
  async function ensureRepo(sourceDir) {
    if (!cfg.push) return {ok: true, note: "push is off: logs stay in " + dir};
    if (fs.existsSync(path.join(dir, ".git"))) {
      const b = await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
      if (b.ok && b.out === branch) { const n = await cleanStray(); return {ok: true, note: n ? `removed ${n} stray non-log file(s) from the logs branch (they stay in its history)` : ""}; }
      return {ok: false, note: `${dir} is a git folder but not on branch '${branch}' (it is on '${b.out}')`};
    }
    let url = cfg.repoUrl;
    if (!url) { const r = await git(sourceDir, ["remote", "get-url", "origin"]); if (!r.ok) return {ok: false, note: "could not find the repo address (set repoUrl in config.local.json)"}; url = r.out; }
    const had = fs.readdirSync(dir).filter(n => n !== ".state");
    const tmp = dir + ".clone-tmp";
    fs.rmSync(tmp, {recursive: true, force: true});
    const remote = await git(sourceDir, ["ls-remote", "--heads", url, branch]);
    if (!remote.ok) return {ok: false, note: "cannot reach the repo: " + remote.err.split("\n")[0]};
    let r;
    if (remote.out) r = await git(path.dirname(dir), ["clone", "--branch", branch, "--single-branch", url, tmp], {timeout: 180000});
    else {                                              // no logs branch yet: start one from an empty repo so nothing from main can come along
      fs.mkdirSync(tmp, {recursive: true});
      r = await git(tmp, ["init", "-q"]);
      if (r.ok) r = await git(tmp, ["symbolic-ref", "HEAD", "refs/heads/" + branch]);
      if (r.ok) r = await git(tmp, ["remote", "add", "origin", url]);
      if (r.ok) {
        fs.writeFileSync(path.join(tmp, "README.md"), "# Coin Candles logs\n\nWritten by `server/logger.js`. Flags, paper trades, minute data and `summary.md`. Times are UTC.\n");
        fs.writeFileSync(path.join(tmp, ".gitignore"), ".state/\n");
        await git(tmp, ["add", "README.md", ".gitignore"]);
        r = await git(tmp, [...ident, "commit", "-m", "Start the logs branch"]);
        if (r.ok) r = await git(tmp, ["push", "-u", "origin", branch], {timeout: 120000});
      }
    }
    if (!r.ok) { fs.rmSync(tmp, {recursive: true, force: true}); return {ok: false, note: "git said: " + r.err.split("\n").slice(-2).join(" ")}; }
    // move the clone into logDir, keeping any files (and .state) already there
    for (const n of fs.readdirSync(tmp)) { const to = path.join(dir, n); if (!fs.existsSync(to) || n === ".git") fs.renameSync(path.join(tmp, n), to); }
    fs.rmSync(tmp, {recursive: true, force: true});
    if (!fs.existsSync(path.join(dir, ".gitignore"))) fs.writeFileSync(path.join(dir, ".gitignore"), ".state/\n");
    return {ok: true, note: had.length ? "joined existing files in " + dir : ""};
  }

  // The logs branch should hold log files only. If anything else got committed (e.g. source files), take it out again.
  async function cleanStray() {
    const ls = await git(dir, ["ls-files"]); if (!ls.ok) return 0;
    const stray = ls.out.split("\n").filter(f => f && !LOG_FILE.test(f));
    if (!stray.length) return 0;
    await git(dir, ["rm", "-r", "-q", "--ignore-unmatch", "--", ...stray]);
    await git(dir, [...ident, "commit", "-q", "-m", "Remove non-log files from the logs branch"]);
    return stray.length;
  }

  let pushing = false;
  async function commitPush(message) {
    if (!cfg.push || pushing) return {ok: true, skipped: true};
    pushing = true;
    try {
      const mine = fs.readdirSync(dir).filter(n => LOG_FILE.test(n));
      if (mine.length) await git(dir, ["add", "--", ...mine]);
      const st = await git(dir, ["status", "--porcelain"]);
      if (!st.out) return {ok: true, skipped: true};
      const c = await git(dir, [...ident, "commit", "-m", message]);
      if (!c.ok) return {ok: false, note: c.err};
      let p = await git(dir, ["push", "origin", branch], {timeout: 120000});
      if (!p.ok) {                                         // someone else pushed (or a network blip): merge theirs, push again
        const f = await git(dir, [...ident, "pull", "--no-edit", "--no-rebase", "origin", branch], {timeout: 120000});
        if (!f.ok) await git(dir, ["merge", "--abort"]);                // a conflicted merge must not wedge every later push
        p = f.ok ? await git(dir, ["push", "origin", branch], {timeout: 120000}) : f;
      }
      dirtyFiles = false;
      return p.ok ? {ok: true} : {ok: false, note: p.err.split("\n").slice(-2).join(" ")};
    } finally { pushing = false; }
  }

  return {dir, appendMove, appendDump, appendNear, appendOpen, appendSignal, appendBeat, appendFlag, appendTrade, appendRules, rules: RULES, appendMinute, saveState, loadState, ensureRepo, commitPush, file: n => path.join(dir, n), iso};
}

module.exports = {acquireLock, createStore, git, iso, expand, LOG_FILE};
