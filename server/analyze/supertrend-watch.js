#!/usr/bin/env node
"use strict";
/* Supertrend signal watcher. Read-only, no keys, no dependencies. Usage: node analyze/supertrend-watch.js [--coins RITUAL-USD,AERO-USD,BILL-USD,AMP-USD,STRK-USD] [--fee 1.4] [--bars 700] [--period 10] [--mult 3] [--json]
   Pulls closed 1-hour candles from Coinbase's public API and runs Supertrend (10, 3), the same as the TradingView strategy "Supertrend str 10 3" ("My Long Entry" = flip to up = BUY, "My Short Entry" = flip to down = SELL; spot only, so a short entry is only a sell).
   The strategy fills at the OPEN of the bar after the flip, so a signal is known at the close of the flip bar and the entry price is the next bar's open. For each coin it prints:
     NOW      IN (uptrend: the signal says hold) or OUT (downtrend: the signal says cash); how long ago it flipped; the price now; the Supertrend line and how far price is from it (a close beyond it flips the state);
     SIGNAL   BUY or SELL only when the latest closed bar flipped (the action to take at the new bar's open), otherwise HOLD / STAY OUT;
     TRADES   the last completed flip-to-flip trades (buy at the next open, sell at the next open), gross and net of the round-trip fee.
   The count of 700 bars lets the average true range settle, as on the chart (the chart may start its calculation earlier; values agree after a few dozen bars). Limits: signals are mechanical and the test on 12 large coins (replay/supertrend.js) found no profit after fees on 1-hour bars, so treat a BUY as the rule firing, not as a prediction. */
const {supertrend} = require("./supertrend-core"), {getJson, REST} = require("../feed");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const COINS = opt("--coins", "RITUAL-USD,AERO-USD,BILL-USD,AMP-USD,STRK-USD").split(","), FEE = +opt("--fee", 1.4), BARS = +opt("--bars", 700), P = +opt("--period", 10), M = +opt("--mult", 3), JSON_OUT = argv.includes("--json");
const H = 3600, sleep = ms => new Promise(r => setTimeout(r, ms)), pc = (v, d = 2) => (v >= 0 ? "+" : "") + v.toFixed(d) + "%", px = v => (v >= 1 ? v.toFixed(4) : v.toPrecision(4));
async function get(url) { for (let k = 0; k < 4; k++) { try { return await getJson(url); } catch (e) { if (k === 3) throw e; await sleep(600 * 2 ** k); } } }
async function bars(coin) {   // closed hourly bars, oldest first (hours with no trades are missing)
  const end = Math.floor(Date.now() / 1000 / H) * H, out = new Map();
  for (let from = end - BARS * H; from < end; from += 300 * H) { const to = Math.min(end, from + 300 * H), r = await get(`${REST}/products/${coin}/candles?granularity=3600&start=${new Date(from * 1000).toISOString()}&end=${new Date(to * 1000).toISOString()}`); for (const c of r) if (c[0] < end) out.set(c[0], {t: c[0], l: +c[1], h: +c[2], o: +c[3], c: +c[4]}); await sleep(250); }
  const cur = await get(`${REST}/products/${coin}/candles?granularity=3600&start=${new Date(end * 1000).toISOString()}&end=${new Date((end + H) * 1000).toISOString()}`);   // the bar open right now (its open is the fill price of a signal)
  return {closed: [...out.values()].sort((a, b) => a.t - b.t), open: cur.length ? {t: cur[0][0], o: +cur[0][3], c: +cur[0][4]} : null};
}
(async () => {
  const rows = [];
  for (const coin of COINS) {
    try {
      const {closed: R, open} = await bars(coin); if (R.length < 60) { rows.push({coin, error: "only " + R.length + " closed bars"}); continue; }
      const {dir, line} = supertrend(R, P, M), n = R.length - 1, flips = []; let prev = 0;
      for (let i = 0; i < R.length; i++) { if (dir[i] !== 0 && prev !== 0 && dir[i] !== prev) flips.push({i, dir: dir[i]}); if (dir[i] !== 0) prev = dir[i]; }
      const openOf = i => (i + 1 < R.length ? R[i + 1].o : open ? open.o : null);   // fill price: the open of the bar after the flip bar
      const trades = []; for (let k = 0; k < flips.length; k++) if (flips[k].dir === 1) { const buy = openOf(flips[k].i), nxt = flips.find(f => f.i > flips[k].i && f.dir === -1), sell = nxt ? openOf(nxt.i) : null; if (buy && sell) trades.push({buyT: R[flips[k].i + 1] ? R[flips[k].i + 1].t : open.t, buy, sellT: R[nxt.i + 1] ? R[nxt.i + 1].t : open.t, sell, gross: (sell / buy - 1) * 100}); }
      const last = flips[flips.length - 1], now = open ? open.c : R[n].c, state = dir[n] === 1 ? "IN" : "OUT", sinceBars = last ? n - last.i : null, justFlipped = last && last.i === n;
      const signal = justFlipped ? (last.dir === 1 ? "BUY" : "SELL") : state === "IN" ? "HOLD" : "STAY OUT";
      rows.push({coin, state, signal, price: now, line: line[n], pctFromLine: (now / line[n] - 1) * 100, sinceHours: sinceBars, lastFlipT: last ? R[last.i].t : null, fill: justFlipped ? openOf(n) : null, barsUsed: R.length, trades: trades.slice(-3).map(t => ({...t, net: t.gross - FEE}))});
    } catch (e) { rows.push({coin, error: String(e.message || e)}); }
  }
  if (JSON_OUT) { console.log(JSON.stringify({asOf: new Date().toISOString(), period: P, mult: M, fee: FEE, rows}, null, 1)); return; }
  console.log(`SUPERTREND (${P}, ${M}) 1-hour, long-only signals | ${new Date().toISOString().slice(0, 16)}Z | round-trip fee ${FEE}% | fills at the open of the bar after a flip`);
  console.log("\ncoin        now  signal     price      line   from line  in state   last flip (UTC)");
  for (const r of rows) {
    if (r.error) { console.log(r.coin.padEnd(10) + "  error: " + r.error); continue; }
    console.log(r.coin.padEnd(10) + r.state.padStart(5) + "  " + r.signal.padEnd(9) + px(r.price).padStart(9) + px(r.line).padStart(10) + pc(r.pctFromLine, 1).padStart(11) + (r.sinceHours + " h").padStart(10) + "   " + (r.lastFlipT ? new Date(r.lastFlipT * 1000).toISOString().slice(0, 16).replace("T", " ") : "n/a"));
  }
  console.log("\nLast completed trades (buy at the open after the flip up, sell at the open after the flip down), gross -> net of the fee:");
  for (const r of rows.filter(x => !x.error)) { console.log(`  ${r.coin}`); if (!r.trades.length) console.log("    none in the window"); for (const t of r.trades) console.log(`    buy ${new Date(t.buyT * 1000).toISOString().slice(5, 16).replace("T", " ")} @ ${px(t.buy)} -> sell ${new Date(t.sellT * 1000).toISOString().slice(5, 16).replace("T", " ")} @ ${px(t.sell)}   ${pc(t.gross, 1)} gross, ${pc(t.net, 1)} net`); }
  const acts = rows.filter(r => r.signal === "BUY" || r.signal === "SELL"); console.log("\n" + (acts.length ? "ACT NOW: " + acts.map(r => `${r.signal} ${r.coin} at the open (${px(r.fill)})`).join("; ") : "No new signal on the last closed bar."));
  console.log("A signal is the rule firing, not a forecast: on 12 large coins this rule lost money after fees on 1-hour bars (see history/LEDGER.md).");
})();
