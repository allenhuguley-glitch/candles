#!/usr/bin/env node
"use strict";
/* Historical backfill: download a coin's full trade history from Coinbase's public API and replay it through the same engine the live logger
   uses, writing flags.csv / dumps.csv / near-misses.csv / missed-moves.csv / minute-*.csv in the logger's own format (live = 0). Read-only
   toward the live logs: it writes only to --out. No keys, no dependencies.
   Usage: node server/history/backfill.js RITUAL-USD [--cache <dir>] [--out <dir>] [--from 2026-11-01] [--to 2026-12-01] [--no-download] [--no-replay]
   Download: newest to oldest, 1000 trades per call, one file per page in <cache>/<coin>/ (resumable: pages already there are kept).
   Replay: oldest to newest through createEngine, ticking every second like the logger does.
   Limits (so nobody over-reads it): there is no historical bid/ask, so spread columns stay blank; Bitcoin is not replayed, so the btc_* columns stay blank
   (the flag rule itself does not use Bitcoin). Trades carry the exchange's timestamp, the live feed uses receipt time: compare.js measures the difference. */
const fs = require("fs"), os = require("os"), path = require("path");
const {getJson, REST} = require("../feed");
const {createEngine} = require("../engine"), {createStore} = require("../logstore");

const argv = process.argv.slice(2), opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const prod = argv.find((a, i) => !a.startsWith("--") && (i === 0 || !["--cache", "--out", "--from", "--to"].includes(argv[i - 1])));
if (!prod || !/^[A-Z0-9]+-USD$/.test(prod)) { console.error("usage: node server/history/backfill.js COIN-USD [--cache dir] [--out dir] [--from date] [--to date] [--no-download] [--no-replay]"); process.exit(1); }
const CACHE = opt("--cache", path.join(process.env.TMPDIR || os.tmpdir(), "candles-history")), OUT = opt("--out", path.join(CACHE, "out-" + prod));
const FROM = opt("--from") ? Date.parse(opt("--from")) / 1000 : 0, TO = opt("--to") ? Date.parse(opt("--to")) / 1000 : Infinity;
const dir = path.join(CACHE, prod); fs.mkdirSync(dir, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = m => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

// ---- download ------------------------------------------------------------------------------------------------------------
const pageFiles = () => fs.readdirSync(dir).filter(f => /^p-\d+\.csv$/.test(f)).map(f => +f.slice(2, -4)).sort((a, b) => a - b);   // named by the page's lowest trade id
async function page(after) {
  for (let k = 0; k < 6; k++) {
    try { return await getJson(`${REST}/products/${prod}/trades?limit=1000${after ? `&after=${after}` : ""}`); }
    catch (e) { await sleep(500 * 2 ** k); if (k === 5) throw e; }      // 429 or a blip: back off and retry
  }
}
const save = r => {                                                      // r is newest-first; the taker side is the opposite of the listed (maker) side, as in feed.js
  const lo = r[r.length - 1].trade_id;
  fs.writeFileSync(path.join(dir, `p-${lo}.csv`), r.slice().reverse().map(x => [x.trade_id, (Date.parse(x.time) / 1000).toFixed(3), x.price, x.size, x.side === "buy" ? "sell" : "buy"].join(",")).join("\n") + "\n");
};
const readPage = id => fs.readFileSync(path.join(dir, `p-${id}.csv`), "utf8").trim().split("\n").map(l => { const c = l.split(","); return {id: +c[0], t: +c[1], p: +c[2], size: +c[3], side: c[4]}; });
async function download() {
  const have = pageFiles(); let calls = 0, trades = 0;
  const newest = have.length ? readPage(have[have.length - 1]).pop().id : 0;
  log(`Download ${prod}: ${have.length} pages cached${have.length ? ` (up to trade ${newest})` : ""}.`);
  // 1) from the latest trade downward, saving each page as it arrives: until the cached top (or, with no cache, until the start or --from)
  let r = await page(""), low = Infinity; calls++;
  while (r && r.length) {
    const fresh = r.filter(x => x.trade_id > newest);
    if (fresh.length) { save(fresh); trades += fresh.length; low = Math.min(low, fresh[fresh.length - 1].trade_id); }
    if (calls % 50 === 0) log(`  ${calls} calls, ${trades} trades, back to ${r[r.length - 1].time}`);
    if (fresh.length < r.length || r[r.length - 1].trade_id <= 1) break;
    if (!have.length && FROM && Date.parse(r[r.length - 1].time) / 1000 < FROM) break;
    await sleep(110); r = await page(r[r.length - 1].trade_id); calls++;      // 110 ms: inside the public limit (10 requests a second)
  }
  // 2) older than the cache: continue below the lowest cached page
  let cursor = have.length ? have[0] : 0, old = false;
  while (cursor > 1 && !old) {
    r = await page(cursor); calls++; if (!r.length) break;
    save(r); trades += r.length; cursor = r[r.length - 1].trade_id;
    if (FROM && Date.parse(r[r.length - 1].time) / 1000 < FROM) old = true;
    if (calls % 50 === 0) log(`  ${calls} calls, ${trades} trades, back to ${r[r.length - 1].time}`);
    await sleep(110);
  }
  log(`Download done: ${calls} calls, ${trades} new trades.`);
}

// ---- replay --------------------------------------------------------------------------------------------------------------
function replay() {
  fs.rmSync(OUT, {recursive: true, force: true}); fs.mkdirSync(OUT, {recursive: true});
  const cfg = {push: false, logDir: OUT, runHours: {enabled: false}, coins: [prod]}; cfg.rulesSet = require("../rules").load(cfg).set;
  const store = createStore(cfg, () => {});
  const eng = createEngine({
    onFlag: e => store.appendOpen(e),
    onFlagDone: e => (e.dump ? store.appendDump(e) : e.move ? store.appendMove(e) : e.near ? store.appendNear(e) : store.appendFlag(e)),
    onMinute: r => store.appendMinute(r),
  });
  let next = null, n = 0, first = null, last = null;
  for (const id of pageFiles()) {
    for (const x of readPage(id)) {
      if (x.t < FROM || x.t > TO) continue;
      if (next == null) { next = Math.floor(x.t) + 1; first = x.t; }
      while (next <= x.t) { eng.tick(next, false); next++; }
      eng.ingest(prod, x, false); n++; last = x.t;
    }
  }
  if (next != null) { for (const end = next + 20 * 60; next <= end; next++) eng.tick(next, false); eng.flush(); }   // let the last flags finish their 15-minute outcomes
  const rows = f => { try { return fs.readFileSync(path.join(OUT, f), "utf8").trim().split("\n").length - 1; } catch (e) { return 0; } };
  log(`Replayed ${n} trades (${first ? new Date(first * 1000).toISOString() : "-"} to ${last ? new Date(last * 1000).toISOString() : "-"}) -> ${OUT}`);
  log(`flags.csv ${rows("flags.csv")} rows, dumps.csv ${rows("dumps.csv")}, near-misses.csv ${rows("near-misses.csv")}, missed-moves.csv ${rows("missed-moves.csv")}`);
}

(async () => {
  if (!argv.includes("--no-download")) await download();
  if (!argv.includes("--no-replay")) replay();
})().catch(e => { console.error("backfill stopped: " + (e && e.stack || e)); process.exit(1); });
