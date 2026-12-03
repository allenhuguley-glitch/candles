#!/usr/bin/env node
"use strict";
/* Order-flow features per coin-minute from the downloaded trade pages (history/backfill.js caches). Read-only on the cache.
   Usage: node server/history/flow.js --cache <dir with COIN-USD folders> --out <folder> [--only A-USD,B-USD]
   Writes flow-YYYY-MM-DD.csv (UTC day), one row per coin per minute that had trades. Everything in a row comes from the trades INSIDE that minute only,
   so it is known the moment the minute closes. Columns (dollars = price x size; "buy"/"sell" = the side of the aggressor, the taker):
     n, buy_usd, sell_usd           trade count and dollars bought / sold by takers in the minute
     b10, s10, n10                  the same for the last 10 seconds of the minute (seconds 50-60); b30, s30: last 30 seconds
     max_usd, avg_usd               the biggest single trade and the average trade in the minute
     gap_s                          seconds from the last trade to the end of the minute
     r10_pct                        price change over the last 10 seconds (first trade at or after second 50 to the last trade), 0 if fewer than 2 trades there */
const fs = require("fs"), path = require("path");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const CACHE = opt("--cache", ""), OUT = opt("--out", ""), ONLY = opt("--only", "");
if (!CACHE || !OUT || !fs.existsSync(CACHE)) { console.error("usage: node flow.js --cache <dir> --out <folder> [--only A-USD,B-USD]"); process.exit(1); }
const HEAD = "time_utc,prod,n,buy_usd,sell_usd,b10,s10,n10,b30,s30,max_usd,avg_usd,gap_s,r10_pct", r = (x, d = 2) => +(+x).toFixed(d);
fs.mkdirSync(OUT, {recursive: true});
const coins = fs.readdirSync(CACHE).filter(n => /^[A-Z0-9]+-USD$/.test(n) && fs.statSync(path.join(CACHE, n)).isDirectory() && (!ONLY || ONLY.split(",").includes(n))).sort();
const byDay = {};         // day -> rows
for (const prod of coins) {
  const dir = path.join(CACHE, prod), pages = fs.readdirSync(dir).filter(f => /^p-\d+\.csv$/.test(f)).map(f => +f.slice(2, -4)).sort((a, b) => a - b);
  let cur = null, nTr = 0, lastId = -1;
  const flush = () => { if (!cur) return; const o = cur, day = new Date(o.m * 60000).toISOString().slice(0, 10);
    (byDay[day] = byDay[day] || []).push([new Date(o.m * 60000).toISOString().replace(".000", ""), prod, o.n, r(o.b), r(o.s), r(o.b10), r(o.s10), o.n10, r(o.b30), r(o.s30), r(o.max), r(o.sum / o.n), r(60 - (o.lastT - o.m * 60), 1), o.p10first > 0 && o.n10 > 1 ? r((o.lastP / o.p10first - 1) * 100, 3) : 0].join(",")); cur = null; };
  for (const id of pages) {
    for (const line of fs.readFileSync(path.join(dir, `p-${id}.csv`), "utf8").split("\n")) {
      if (!line) continue; const c = line.split(","), tid = +c[0]; if (tid <= lastId) continue; lastId = tid;      // pages can overlap by a trade: each trade id once
      const t = +c[1], p = +c[2], usd = p * +c[3], buy = c[4] === "buy", m = Math.floor(t / 60), s = t - m * 60; if (!(usd >= 0) || !(p > 0)) continue;
      if (!cur || cur.m !== m) { flush(); cur = {m, n: 0, b: 0, s: 0, b10: 0, s10: 0, n10: 0, b30: 0, s30: 0, max: 0, sum: 0, lastT: t, lastP: p, p10first: 0}; }
      cur.n++; cur.sum += usd; if (usd > cur.max) cur.max = usd; if (buy) cur.b += usd; else cur.s += usd;
      if (s >= 50) { cur.n10++; if (!cur.p10first) cur.p10first = p; if (buy) cur.b10 += usd; else cur.s10 += usd; }
      if (s >= 30) { if (buy) cur.b30 += usd; else cur.s30 += usd; }
      cur.lastT = t; cur.lastP = p; nTr++;
    }
  }
  flush(); console.log(`${prod}: ${pages.length} pages, ${nTr} trades`);
}
for (const [day, rows] of Object.entries(byDay)) { rows.sort(); fs.writeFileSync(path.join(OUT, `flow-${day}.csv`), HEAD + "\n" + rows.join("\n") + "\n"); }
console.log(`Wrote ${Object.keys(byDay).length} day files to ${OUT}`);
