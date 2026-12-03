"use strict";
/* Order-book depth log (read-only public data, no keys): once a minute, for each coin, a Level 2 snapshot (the top 50 price levels each side) from Coinbase,
   boiled down to one row: best bid and ask, and how many DOLLARS rest within 10, 25, 50 and 100 basis points of the middle on each side.
   Coinbase keeps no order-book history, so this is the only way to get it. File: book-YYYY-MM-DD.csv (UTC day), one row per coin per minute, taken in the first seconds of the minute.
   Used by replay/threecandle.js to ask whether the book predicts the next three 1-minute candles. */
const fs = require("fs"), path = require("path");
const REST = "https://api.exchange.coinbase.com", HEAD = "time_utc,prod,bid,ask,bid_sz,ask_sz,bid_usd10,ask_usd10,bid_usd25,ask_usd25,bid_usd50,ask_usd50,bid_usd100,ask_usd100,levels";
const BPS = [10, 25, 50, 100], r = (x, d) => (x == null || !isFinite(x) ? "" : +x.toFixed(d));

// book: {bids: [[price, size, n], ...] best first, asks: [...] best first}  ->  CSV cells after time and prod, or null if a side is empty
function summarize(book) {
  const bids = (book.bids || []).map(x => [+x[0], +x[1]]).filter(x => x[0] > 0 && x[1] > 0), asks = (book.asks || []).map(x => [+x[0], +x[1]]).filter(x => x[0] > 0 && x[1] > 0);
  if (!bids.length || !asks.length) return null;
  const bid = bids[0][0], ask = asks[0][0], mid = (bid + ask) / 2; if (!(ask >= bid)) return null;
  const depth = (side, sign) => BPS.map(b => { const lim = mid * (1 + sign * b / 1e4); let s = 0; for (const [p, q] of side) { if (sign > 0 ? p <= lim : p >= lim) s += p * q; else break; } return s; });
  const bd = depth(bids, -1), ad = depth(asks, 1);
  return [r(bid, 8), r(ask, 8), r(bids[0][1], 4), r(asks[0][1], 4), ...[0, 1, 2, 3].flatMap(i => [r(bd[i], 2), r(ad[i], 2)]), Math.min(bids.length, asks.length)];
}

function createBook(cfg, io) {          // io: {dir, log, getJson, now()}
  const B = Object.assign({enabled: true}, cfg.book), {dir, log, getJson} = io, now = io.now || Date.now;
  let lastMin = -1, busy = false, fails = 0;
  async function snap() {               // call about once a second; collects once per minute in the first seconds of it
    if (!B.enabled || busy) return; const n = now(), min = Math.floor(n / 60000); if (min === lastMin || n % 60000 > 20000) return;
    lastMin = min; busy = true; const t = new Date(min * 60000).toISOString().replace(".000", ""), rows = [];
    try {
      for (const prod of cfg.coins) { try { const c = summarize(await getJson(`${REST}/products/${prod}/book?level=2`)); if (c) rows.push([t, prod, ...c].join(",")); else fails++; } catch (e) { fails++; } await new Promise(res => setTimeout(res, 120)); }
      if (rows.length) { const f = path.join(dir, `book-${t.slice(0, 10)}.csv`); if (!fs.existsSync(f)) fs.writeFileSync(f, HEAD + "\n"); fs.appendFileSync(f, rows.join("\n") + "\n"); }
      if (fails >= 20 && fails % 20 === 0) log(`book: ${fails} snapshots failed so far (the minute is skipped for that coin)`);
    } finally { busy = false; }
  }
  return {snap};
}
module.exports = {createBook, summarize, HEAD};
