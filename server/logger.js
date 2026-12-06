#!/usr/bin/env node
"use strict";
/* Coin Candles logger + paper trader.
   Watches your coins on Coinbase, finds pump flags with the same rules as the app, logs each flag and what the price did
   next, runs a paper (pretend-money) trader, and saves everything to the `logs` branch on GitHub.
   Run:   node server/logger.js            (or double-click server/start.command on a Mac)
   Check: node server/logger.js --check    (tests the feed, the logs folder and GitHub, then exits)
   No exchange keys are used or needed. It cannot place real orders. */

const fs = require("fs"), path = require("path");
const {createEngine, CUE_ON} = require("./engine");
const {createPaper} = require("./paper");
const {acquireLock, createStore, git, iso} = require("./logstore");
const {createFeed, fetchRecent, getJson, REST} = require("./feed");
const summary = require("./summary");
const rulesReg = require("./rules");
const hoursMod = require("./hours");
const {createNotifier} = require("./notify");
const {createDonchian} = require("./donchian");
const {createBook} = require("./book");
const {createSupertrendAlert} = require("./supertrend-alert");

const argv = process.argv.slice(2), has = f => argv.includes(f), val = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const ts = () => new Date().toISOString().slice(11, 19) + "Z";
const log = m => console.log(`[${ts()}] ${m}`);

function loadConfig() {
  const read = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { if (e.code !== "ENOENT") { console.error("Problem reading " + f + ": " + e.message); process.exit(1); } return {}; } };
  const base = read(path.join(__dirname, "config.json")), local = read(val("--config") || path.join(__dirname, "config.local.json"));
  const cfg = Object.assign({}, base, local, {fees: Object.assign({}, base.fees, local.fees), paper: Object.assign({}, base.paper, local.paper), runHours: Object.assign({}, base.runHours, local.runHours)});
  if (has("--no-push")) cfg.push = false;
  cfg.coins = [...new Set((cfg.coins || []).map(c => String(c).trim().toUpperCase().replace(/^([A-Z0-9]+)$/, "$1-USD")))];
  if (!cfg.coins.includes("BTC-USD")) cfg.coins.unshift("BTC-USD");          // Bitcoin is always recorded: the other coins are measured against it
  cfg.rulesInfo = rulesReg.load(cfg); cfg.rulesSet = cfg.rulesInfo.set;      // stamped on every flag, signal and trade row
  return cfg;
}

const pctS = x => (x >= 0 ? "+" : "") + x.toFixed(2) + "%";
const fmtP = p => (p >= 100 ? p.toFixed(2) : p >= 1 ? p.toFixed(4) : p.toFixed(6));

// ---------------------------------------------------------------- --check
async function check(cfg) {
  const root = path.join(__dirname, ".."), rows = [];
  const add = (name, ok, note) => { rows.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${note ? " — " + note : ""}`); };
  console.log("Checking Coin Candles logger setup...\n");
  const v = +process.versions.node.split(".")[0]; add("Node version", v >= 22, `you have ${process.versions.node}, need 22 or newer`);
  for (const c of cfg.coins) {
    try { const t = await fetchRecent(c, 60); add(`${c} on Coinbase`, true, `${t.length} trades in the last minute`); }
    catch (e) { add(`${c} on Coinbase`, false, e.message); }
  }
  await new Promise(res => {
    let n = 0; const f = createFeed(cfg.coins, {onTrade: () => { n++; }, onConnected: () => { f.resume({}); }, onDown: () => {}}, () => {});
    f.connect(); setTimeout(() => { f.stop(); add("Live feed", n > 0, `${n} live trades in 8 seconds`); res(); }, 8000);
  });
  add("Rules registry", !cfg.rulesInfo.problems.length, cfg.rulesInfo.problems.join("; ") || `set ${cfg.rulesSet} (${cfg.rulesInfo.components})`);
  let store; try { store = createStore(cfg, log); add("Logs folder", true, store.dir); } catch (e) { add("Logs folder", false, e.message); console.log("\nSomething needs fixing (see FAIL lines above)."); process.exit(1); }
  if (cfg.push) {
    const r = await store.ensureRepo(root); add("GitHub logs branch", r.ok, r.note || `branch '${cfg.logsBranch}' ready`);
    if (r.ok) { const p = await git(store.dir, ["push", "--dry-run", "origin", cfg.logsBranch]); add("GitHub push permission", p.ok, p.ok ? "" : p.err.split("\n").slice(-2).join(" ")); }
  } else add("GitHub push", true, "turned off in the config");
  console.log(rows.every(Boolean) ? "\nAll good. Start it with: node server/logger.js" : "\nSomething needs fixing (see FAIL lines above).");
  process.exit(rows.every(Boolean) ? 0 : 1);
}

// ---------------------------------------------------------------- main
async function main() {
  const cfg = loadConfig();
  if (has("--check")) return check(cfg);
  console.log("Coin Candles logger and paper trader (pretend money only, no exchange keys).");
  console.log("Coins: " + cfg.coins.join(", ") + "\nStop it any time with Ctrl+C: it saves and pushes first.\n");

  const lock = acquireLock(cfg);
  if (!lock.ok) { console.error(`\nNot starting: ${lock.note}. Close the other logger window first (check with: pgrep -fl "node server/logger.js").`); process.exit(1); }
  const store = createStore(cfg, log), root = path.join(__dirname, "..");
  const hours = hoursMod.create(cfg); let inBreak = !hours.inWindow(Date.now() / 1000);
  log(`Run hours: ${hours.label}${hours.enabled ? ". Outside them nothing is read, logged or traded (hard break)." : "."}${inBreak ? " It is a break now: waiting for the window to open." : ""}`);
  for (const m of cfg.rulesInfo.problems) log("RULES REGISTRY PROBLEM: " + m);
  const rc = rulesReg.record(store, cfg.rulesInfo);
  log(`Rules set ${cfg.rulesSet} (${cfg.rulesInfo.components || "none listed"})` + (rc === "WARNING_numbers_changed_without_new_set" ? " — WARNING: a rule or paper setting number changed since the last start but the set name did not. Add a new set in server/rules.json so old and new rows are not mixed." : rc ? ` — recorded in rules-history.csv (${rc}).` : "."));
  let pushOk = false;
  if (cfg.push) { const r = await store.ensureRepo(root); pushOk = r.ok; log(r.ok ? `Logs folder: ${store.dir} (branch ${cfg.logsBranch})` : `Pushing is off for now: ${r.note}. Logs are still saved in ${store.dir}.`); if (r.ok && r.note) log(r.note + "."); }
  else log(`Logs folder: ${store.dir} (pushing is turned off)`);

  let paper = null, counts = {flags: 0, trades: 0, wins: 0};
  const startedMs = Date.now(), health = {reconnects: 0, backfills: 0, sleeps: 0}, tradeN = {}; let beatMs = startedMs, btcLastMs = null, btcWarned = false;
  const notifier = createNotifier(cfg, log);
  if (notifier.enabled) log("Phone alerts on (ntfy): " + (cfg.ntfy.levels || ["conf"]).join(", ") + " flags are sent to the ntfy server.");
  const eng = createEngine({
    onFlag: (e, live) => {
      notifier.onFlag(e, live);
      if (live) {
        counts.flags++;
        const c = e.btc || {};
        log(`FLAG ${e.prod} ${e.lvl === "conf" ? "CONFIRMED" : "EARLY"} ▲ ${pctS(e.mv)} at $${fmtP(e.p)} · ${e.buy}% buys · Building ${e.bl == null ? "n/a" : e.bl.toFixed(2)}${e.bl != null && e.bl <= CUE_ON ? " (bearish)" : ""} · Bitcoin ${c.m5 == null ? "n/a" : pctS(c.m5) + " 5m"}`);
      }
      store.appendOpen(e);
      if (paper) paper.onFlag(e, live);
    },
    onDump: (e, live) => { if (live) log(`DUMP ${e.prod} ▼ ${pctS(e.mv)} at $${fmtP(e.p)} · ${e.sell}% sells (logged to dumps.csv, not traded)`); },
    onFlagDone: e => (e.dump ? store.appendDump(e) : e.move ? store.appendMove(e) : e.near ? store.appendNear(e) : store.appendFlag(e)),
    onMinute: r => store.appendMinute(r),
    onTrade: (prod, tk, live) => { if (paper) paper.onTrade(prod, tk, live); },
    onTick: (now, live) => { if (paper) paper.onTick(now, live); },
  });
  paper = createPaper(cfg, eng, {
    onSignal: s => store.appendSignal(s),
    entriesOpen: t => hours.entriesOpen(t, cfg.paper.maxHoldMin),
    onEnter: (lane, p) => log(`PAPER BUY  [${lane}] ${p.prod} $${fmtP(p.px)} · $${(p.qty * p.px).toFixed(2)}`),
    onClosed: r => { counts.trades++; if (r.netUsd > 0) counts.wins++; store.appendTrade(r);
      log(`PAPER SELL [${r.lane}] ${r.prod} $${fmtP(r.exitPx)} (${r.reason}) · ${pctS(r.netPct)} after fees · ${r.netUsd >= 0 ? "+" : "-"}$${Math.abs(r.netUsd).toFixed(2)}`); },
  });

  const saved = store.loadState();
  if (saved) { eng.restore(saved.engine); paper.restore(saved.paper); log(`Picked up where it left off (${(eng.pending() || []).length} flags still being followed).`); }

  // ---- feed, backfill, ticks ----
  let wakePush = false, replaying = true, lastTickT = saved && saved.lastTickT ? saved.lastTickT : null, lastSeenMs = saved && saved.lastSeenMs ? saved.lastSeenMs : null, stopping = false;
  const feed = createFeed(cfg.coins, {
    onTrade: (prod, tk) => { if (!hours.inWindow(tk.t)) return; lastSeenMs = Date.now(); tradeN[prod] = (tradeN[prod] || 0) + 1; if (prod === "BTC-USD") { btcLastMs = lastSeenMs; btcWarned = false; } eng.ingest(prod, tk, true); },
    onConnected: () => queueBackfill(),
    onDown: () => { replaying = true; health.reconnects++; },
  }, log);
  if (saved && saved.lastId) Object.assign(feed.lastId, saved.lastId);

  function replay(list) {
    if (!list.length) return;
    let next = Math.floor(lastTickT != null && lastTickT < list[0].t ? lastTickT : list[0].t) + 1;
    for (const x of list) { while (next <= x.t) { eng.tick(next, false); next++; } eng.ingest(x.prod, x, false); }
  }
  let chain = Promise.resolve();
  const queueBackfill = () => { chain = chain.then(backfill).catch(e => log("backfill problem: " + e.message)); };
  async function backfill() {
    if (stopping) return;
    replaying = true; health.backfills++;
    const away = lastSeenMs ? Math.min(600, Math.max(60, (Date.now() - lastSeenMs) / 1000 + 30)) : 600;
    const fetched = {}, all = [];
    try {
      await Promise.all(cfg.coins.map(async prod => {
        try { const list = (await fetchRecent(prod, away)).filter(x => x.id > (feed.lastId[prod] || 0)); fetched[prod] = list; for (const x of list) all.push(Object.assign({prod}, x)); }
        catch (e) { log(`backfill skipped for ${prod}: ${e.message}`); }
      }));
      all.sort((a, b) => a.t - b.t || a.id - b.id);
      replay(hours.enabled ? all.filter(x => hours.inWindow(x.t)) : all);               // trades from the break are never used, not even to warm up
      const end = Date.now() / 1000; let next = Math.floor(lastTickT != null ? Math.max(lastTickT, all.length ? all[all.length - 1].t : 0) : end) + 1;
      while (next <= end) { eng.tick(next, false); next++; }
      lastTickT = end;
    } finally {                                                          // a catch-up that throws (a full disk, a bug) must still end the replay and release the buffered live trades: otherwise the logger stays alive, keeps sending heartbeats and records nothing
      try { feed.resume(fetched); } finally { replaying = false; }
    }
    log(`Caught up: ${all.length} recent trades replayed${away > 120 ? ` (looked back ${Math.round(away / 60)} min)` : ""}.`);
    if (wakePush) { wakePush = false; pushNow("after sleep"); }
  }
  const tickTimer = setInterval(() => {
    const now = Date.now() / 1000;
    if (!hours.inWindow(now)) {                                          // hard break
      if (!inBreak) {
        inBreak = true; paper.closeAll(now); eng.flush();                // nothing stays open across the break (entries stop a hold limit before it, so this is only a safety net)
        log(`Hard break: ${hours.label} is over. Logging and paper trading are paused until the window opens again.`); pushNow("end of run hours");
      }
      return;
    }
    if (inBreak) { inBreak = false; lastTickT = null; log("Run hours started: logging again (catching up on the first minutes of the window)."); queueBackfill(); return; }
    if (lastTickT != null && now - lastTickT > 8 && !replaying) {        // the Mac slept or the program froze: get what was missed
      log(`Paused for ${Math.round(now - lastTickT)} s (sleep?). Reconnecting and catching up.`); replaying = true; health.sleeps++; wakePush = true; feed.connect(); return;
    }
    if (replaying) return;
    eng.tick(now, true); lastTickT = now;
    if (btcLastMs && !btcWarned && Date.now() - btcLastMs > 60000) { btcWarned = true; log("Warning: no Bitcoin trade for 60 s. Bitcoin trades many times a second, so the feed is probably stuck (the 40 s watchdog will reconnect)."); }
  }, 1000);

  // ---- saving, pushing, status ----
  const snapshot = () => ({engine: eng.snapshot(), paper: paper.snapshot(), lastId: feed.lastId, lastTickT, lastSeenMs});
  const stateTimer = setInterval(() => store.saveState(snapshot()), 30000);
  function heartbeat() {
    if (!hours.inWindow(Date.now() / 1000)) return;
    const nowMs = Date.now(), mins = Math.max(1 / 60, (nowMs - beatMs) / 60000), eq = paper.lanes();
    const tpm = cfg.coins.map(c => `${c.replace("-USD", "")}:${((tradeN[c] || 0) / mins).toFixed(1)}`).join(";");
    store.appendBeat({t: nowMs / 1000, started: startedMs / 1000, uptimeS: (nowMs - startedMs) / 1000, reconnects: health.reconnects, backfills: health.backfills, sleeps: health.sleeps,
      pending: (eng.pending() || []).length, open: Object.values(eq).reduce((a, l) => a + Object.keys(l.pos).length, 0), tpm, btcAge: btcLastMs ? (nowMs - btcLastMs) / 1000 : null});
    for (const k of Object.keys(tradeN)) tradeN[k] = 0; beatMs = nowMs;
  }
  async function pushNow(why) {
    heartbeat();
    store.saveState(snapshot());
    try { fs.writeFileSync(store.file("summary.md"), summary.build(store, cfg)); } catch (e) { log("summary problem: " + e.message); }
    if (!cfg.push) return;
    if (!pushOk) { const r = await store.ensureRepo(root); pushOk = r.ok; if (!r.ok) { log("still cannot reach GitHub: " + r.note); return; } }
    const r = await store.commitPush(`logs ${new Date().toISOString().slice(0, 16)}Z`);
    if (r.ok && !r.skipped) log(`Pushed to the ${cfg.logsBranch} branch${why ? " (" + why + ")" : ""}.`);
    else if (!r.ok) log("Push failed, will retry: " + r.note);
  }
  const pushTimer = setInterval(() => pushNow(), Math.max(1, cfg.pushEveryMin) * 60000);
  const statusTimer = setInterval(() => {
    const eq = paper.equity(), parts = Object.entries(eq).map(([k, v]) => `${k} $${v.toFixed(0)}`).join(" · ");
    const px = cfg.coins.map(c => { const s = eng.S[c]; return s && s.price != null ? `${c.replace("-USD", "")} ${fmtP(s.price)}` : null; }).filter(Boolean).join(" · ");
    log(`Status: ${px}`); log(`        flags since start ${counts.flags} · paper trades ${counts.trades} (${counts.wins} won) · paper accounts: ${parts}`);
  }, 300000);

  // Donchian 20/10 + Bitcoin-filter paper lane on daily candles (donchian.js): once a day after 00:10 UTC; independent of the flag lanes and the run hours
  const dc = createDonchian(cfg, {dir: store.dir, log, getJson}), dcTimer = setInterval(() => dc.maybeRun().catch(e => log("donchian: " + e.message)), 300000);
  setTimeout(() => dc.maybeRun().catch(e => log("donchian: " + e.message)), 30000);

  // Order-book depth, once a minute inside the run hours (book.js): the data for the three-candle prediction test
  // Supertrend (10, 3) 1-hour BUY/SELL phone alerts for chosen coins (supertrend-alert.js): once an hour, shortly after the hour; needs the ntfy topic; independent of the flag lanes and the run hours
  const sa = createSupertrendAlert(cfg, {dir: store.dir, log, getJson, send: notifier.send}), saTimer = setInterval(() => sa.maybeRun().catch(e => log("supertrend: " + e.message)), 60000);
  setTimeout(() => sa.maybeRun().catch(e => log("supertrend: " + e.message)), 45000);
  const bk = createBook(cfg, {dir: store.dir, log, getJson}), bookTimer = setInterval(() => { if (hours.inWindow(Date.now() / 1000)) bk.snap().catch(e => log("book: " + e.message)); }, 1000);

  async function shutdown(sig) {
    if (stopping) process.exit(1);
    stopping = true; console.log(`\n${sig} received: saving and pushing...`);
    clearInterval(tickTimer); clearInterval(stateTimer); clearInterval(pushTimer); clearInterval(statusTimer); clearInterval(dcTimer); clearInterval(saTimer); clearInterval(bookTimer); feed.stop(); eng.flush();
    await Promise.race([pushNow("final"), new Promise(r => setTimeout(r, 30000))]);
    log("Stopped. Safe to close this window."); process.exit(0);
  }
  process.on("SIGINT", () => shutdown("Ctrl+C")); process.on("SIGTERM", () => shutdown("Stop request"));
  process.on("unhandledRejection", e => log("problem (continuing): " + (e && e.message || e)));
  process.on("uncaughtException", e => {                                // a synchronous throw (a failed log write on a full disk, a bug) would otherwise kill the process with nothing saved: save, push what exists, then exit
    console.error("Unexpected error: " + (e && e.stack || e));
    if (stopping) process.exit(1);
    shutdown("Unexpected error").catch(() => process.exit(1));
  });

  feed.connect(); feed.startWatchdog();
  log("Connecting to Coinbase...");
}

main().catch(e => { console.error("The logger stopped: " + (e && e.stack || e)); process.exit(1); });
