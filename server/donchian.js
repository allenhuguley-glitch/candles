"use strict";
/* Donchian 20/10 + Bitcoin filter, PAPER ONLY (pretend money, no orders, no keys). Daily candles, every USD coin with 250+ closed days.
   Rule (the same as replay/trend.js "Donchian 20/10 + BTC>200d"): after the close of UTC day D, with Bitcoin's close above its 200-day average:
     not held: buy if the close is above the highest HIGH of the 20 days before D.   held: sell if the close is below the lowest LOW of the 10 days before D, or if Bitcoin is not above its 200-day average.
   The study assumed the fill at that close. Here the fill is the live ask (buy) / bid (sell) when this runs, with `src` "ticker"; if it runs more than MAX_DELAY_H after the close
   (the Mac was off) the fill is the close itself, `src` "close", so the scorecard can leave those out. Every day processed is logged, so a day cannot be done twice.
   Files in the log folder: donchian-state.json (open positions, last day done), donchian-trades.csv (closed trades), donchian-days.csv (one row per day). */
const fs = require("fs"), path = require("path");
const REST = "https://api.exchange.coinbase.com", DAY = 86400e3, MAX_DELAY_H = 6, MIN_DAYS = 250, STABLE = /^(USDC|USDT|DAI|PYUSD|EURC|GUSD|USDS)$/;
const TRADE_HEAD = "coin,entry_day,entry_t,entry_close,entry_fill,entry_src,exit_day,exit_t,exit_close,exit_fill,exit_src,exit_reason,days,gross_close_pct,gross_fill_pct,net_close_1.4_pct,net_fill_1.8_pct";
const DAY_HEAD = "day,processed_at,delay_h,btc_close,btc_sma200,btc_ok,universe,entries,exits,open_after,src";
const dayStr = t => new Date(t).toISOString().slice(0, 10), r4 = x => (x == null || !isFinite(x) ? "" : +(+x).toFixed(x >= 100 ? 2 : x >= 1 ? 4 : 8)), p2 = x => (x == null || !isFinite(x) ? "" : +x.toFixed(3));

// candles: [{t (ms, day start), h, l, c}] oldest first, CLOSED days only. Returns "buy" | "sell" | "hold" | null (not enough history).
function decide(a, held, btcOk) {
  const i = a.length - 1; if (i < 20) return null;
  const hi = n => Math.max(...a.slice(i - n, i).map(r => r.h)), lo = n => Math.min(...a.slice(i - n, i).map(r => r.l));
  if (held) return btcOk && a[i].c >= lo(10) ? "hold" : "sell";
  return btcOk && a[i].c > hi(20) ? "buy" : "hold";
}
const sma = (a, n) => (a.length < n ? NaN : a.slice(-n).reduce((s, r) => s + r.c, 0) / n);

function createDonchian(cfg, io) {         // io: {dir, log, getJson, now() ms, sleep(ms)}
  const D = Object.assign({enabled: true, runAfterUtc: "00:10"}, cfg.donchian), {dir, log, getJson} = io, now = io.now || Date.now, sleep = io.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const F = n => path.join(dir, n), stateF = F("donchian-state.json");
  let state = {lastDay: null, held: {}}, running = false;
  try { state = Object.assign(state, JSON.parse(fs.readFileSync(stateF, "utf8"))); } catch (e) { if (e.code !== "ENOENT") log("donchian: could not read its state: " + e.message); }
  const head = (f, h) => { if (!fs.existsSync(f)) fs.writeFileSync(f, h + "\n"); };
  const save = () => { fs.writeFileSync(stateF + ".tmp", JSON.stringify(state)); fs.renameSync(stateF + ".tmp", stateF); };
  const candles = async id => (await getJson(`${REST}/products/${id}/candles?granularity=86400`)).map(x => ({t: x[0] * 1000, l: +x[1], h: +x[2], c: +x[4]})).sort((x, y) => x.t - y.t);
  const closedBefore = (a, tMs) => a.filter(r => r.t + DAY <= tMs);
  const due = () => { const n = now(), [hh, mm] = D.runAfterUtc.split(":").map(Number), day0 = Math.floor(n / DAY) * DAY, lastClosed = dayStr(day0 - DAY); return n >= day0 + (hh * 60 + mm) * 60e3 && state.lastDay !== lastClosed ? lastClosed : null; };

  async function runDay(dayS) {            // process the closed UTC day `dayS` (the latest one)
    const dayT = Date.parse(dayS), closeT = dayT + DAY, delayH = (now() - closeT) / 3600e3, live = delayH <= MAX_DELAY_H, src = live ? "ticker" : "close";
    const prods = (await getJson(`${REST}/products`)).filter(p => p.quote_currency === "USD" && p.status === "online" && !p.trading_disabled && !STABLE.test(p.base_currency)).map(p => p.id).sort();
    const data = {}; let fails = 0;
    for (const id of prods) { try { const a = closedBefore(await candles(id), closeT); if (a.length >= MIN_DAYS && a[a.length - 1].t === dayT) data[id] = a; } catch (e) { fails++; } await sleep(250); }
    const btc = data["BTC-USD"]; if (!btc) throw new Error("no Bitcoin daily candles (" + fails + " calls failed)");
    const s200 = sma(btc, 200), btcOk = btc[btc.length - 1].c > s200;
    const price = async (id, side) => { if (!live) return null; try { const t = await getJson(`${REST}/products/${id}/ticker`); const v = +(side === "buy" ? t.ask : t.bid); return v > 0 ? v : +t.price; } catch (e) { return null; } };
    head(F("donchian-trades.csv"), TRADE_HEAD); head(F("donchian-days.csv"), DAY_HEAD);
    let entries = 0, exits = 0;
    for (const id of Object.keys(state.held)) if (!data[id]) {   // a held coin that vanished from the data (delisted, API gap): keep it, say so, do not guess
      log(`donchian: ${id} is held but has no data for ${dayS}; left open`); }
    for (const id of Object.keys(data)) {
      const a = data[id], held = state.held[id], act = decide(a, !!held, btcOk), close = a[a.length - 1].c; if (act === "buy") {
        const f = await price(id, "buy"); state.held[id] = {day: dayS, t: new Date(live ? now() : closeT).toISOString(), close, fill: f || close, src: f ? "ticker" : "close"}; entries++;
      } else if (act === "sell" && held) {
        const f = await price(id, "sell"), fill = f || close, esrc = f ? "ticker" : "close", g = (x, y) => (y / x - 1) * 100, days = Math.round((dayT - Date.parse(held.day)) / DAY);
        fs.appendFileSync(F("donchian-trades.csv"), [id, held.day, held.t, r4(held.close), r4(held.fill), held.src, dayS, new Date(live ? now() : closeT).toISOString(), r4(close), r4(fill), esrc, btcOk ? "donchian_low" : "btc_filter", days,
          p2(g(held.close, close)), p2(g(held.fill, fill)), p2(g(held.close, close) - 1.4), p2(g(held.fill, fill) - 1.8)].join(",") + "\n");
        delete state.held[id]; exits++;
      }
    }
    fs.appendFileSync(F("donchian-days.csv"), [dayS, new Date(now()).toISOString(), p2(delayH), r4(btc[btc.length - 1].c), r4(s200), btcOk ? 1 : 0, Object.keys(data).length, entries, exits, Object.keys(state.held).length, src].join(",") + "\n");
    state.lastDay = dayS; save();
    log(`donchian ${dayS}: Bitcoin ${btcOk ? "above" : "below"} its 200-day average, ${Object.keys(data).length} coins, ${entries} paper buys, ${exits} paper sells, ${Object.keys(state.held).length} open (${src}${fails ? `, ${fails} coin fetches failed` : ""})`);
  }
  // Process every closed day since lastDay. Older missed days cannot be rebuilt from today's candle fetch (it holds the days up to the latest), so only the latest day is run; the gap is logged.
  async function maybeRun() {
    if (!D.enabled || running) return; const d = due(); if (!d) return; running = true;
    try {
      if (state.lastDay && Date.parse(d) - Date.parse(state.lastDay) > DAY) log(`donchian: ${Math.round((Date.parse(d) - Date.parse(state.lastDay)) / DAY) - 1} day(s) were missed (the logger was off); continuing from ${d}. Positions carry over.`);
      await runDay(d);
    } catch (e) { log("donchian: " + e.message + " (will try again)"); } finally { running = false; }
  }
  return {maybeRun, due, state: () => state};
}
module.exports = {createDonchian, decide, sma, TRADE_HEAD, DAY_HEAD};
