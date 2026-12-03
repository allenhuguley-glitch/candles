#!/usr/bin/env node
"use strict";
/* Download hourly (or daily) candles from Coinbase's public API for every online USD product, one CSV per coin. Read-only toward the logs; no keys.
   Usage: node server/history/candles.js [--out dir] [--gran 3600] [--days 365] [--only A-USD,B-USD]
   Output: <out>/<COIN-USD>.csv with time_utc,open,high,low,close,volume. Resumable: coins with a finished file are skipped.
   Hours with no trades are missing (the API omits them). 300 candles per call, 250 ms between calls (stays well inside the public limit even next to a trade backfill). */
const fs = require("fs"), os = require("os"), path = require("path");
const {getJson, REST} = require("../feed");
const argv = process.argv.slice(2), opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const OUT = opt("--out", path.join(os.tmpdir(), "candles-universe")), GRAN = +opt("--gran", 3600), DAYS = +opt("--days", 365), ONLY = opt("--only", "");
const sleep = ms => new Promise(r => setTimeout(r, ms)), log = m => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
fs.mkdirSync(OUT, {recursive: true});
async function get(url) { for (let k = 0; k < 6; k++) { try { return await getJson(url); } catch (e) { await sleep(500 * 2 ** k); if (k === 5) throw e; } } }
async function coin(id) {
  const file = path.join(OUT, id + ".csv"); if (fs.existsSync(file)) return "have";
  const end0 = Math.floor(Date.now() / 1000 / GRAN) * GRAN, lo = end0 - DAYS * 86400, rows = new Map(); let end = end0, empty = 0;
  while (end > lo) {
    const start = Math.max(lo, end - 300 * GRAN), r = await get(`${REST}/products/${id}/candles?granularity=${GRAN}&start=${new Date(start * 1000).toISOString()}&end=${new Date(end * 1000).toISOString()}`);
    for (const c of r) rows.set(c[0], c);
    if (!r.length) { if (++empty >= 2 && rows.size === 0) break; if (empty >= 3) break; } else empty = 0;     // before the coin existed: stop
    end = start; await sleep(250);
  }
  const t = [...rows.keys()].sort((a, b) => a - b);
  fs.writeFileSync(file + ".tmp", ["time_utc,open,high,low,close,volume"].concat(t.map(k => { const c = rows.get(k); return [new Date(k * 1000).toISOString().replace(".000", ""), c[3], c[2], c[1], c[4], c[5]].join(","); })).join("\n") + "\n");
  fs.renameSync(file + ".tmp", file); return t.length;
}
(async () => {
  let ps = (await getJson(`${REST}/products`)).filter(p => p.quote_currency === "USD" && p.status === "online" && !p.trading_disabled && !/^(USDC|USDT|DAI|PYUSD|EURC|GUSD|USDS)$/.test(p.base_currency)).map(p => p.id).sort();
  if (ONLY) ps = ps.filter(p => ONLY.split(",").includes(p));
  log(`${ps.length} coins, ${DAYS} days of ${GRAN}s candles -> ${OUT}`);
  let n = 0; for (const id of ps) { try { const r = await coin(id); if (r !== "have") log(`${id}: ${r} candles (${++n}/${ps.length})`); } catch (e) { log(`${id}: failed ${e.message}`); } }
  log("done");
})();
