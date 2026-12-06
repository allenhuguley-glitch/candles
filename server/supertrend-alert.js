"use strict";
/* Supertrend phone alerts (ntfy). No orders, no keys: it only tells you. Once an hour, shortly after the hour, it reads the closed 1-hour candles of the chosen coins from Coinbase's public API,
   runs Supertrend (period 10, multiplier 3, the TradingView strategy "Supertrend str 10 3") and sends one ntfy message when a coin's trend FLIPPED on a bar it has not looked at yet:
     flip to UP = BUY signal, flip to DOWN = SELL signal (spot only; "short entry" is just a sell). The strategy fills at the open of the bar after the flip, so the message gives that open as the price.
   Config (config.json "supertrend"): {"enabled": true, "period": 10, "mult": 3, "coins": {"AERO-USD": "both", "STRK-USD": "buy"}}  ("both" = BUY and SELL, "buy" or "sell" = only that one).
   A coin is baselined on its first look (no alert for a flip that is already history). If the Mac was off or asleep, the next run reports only the LATEST flip it missed, marked "late" with when it happened.
   State: supertrend-state.json in the log folder (per coin: last bar seen, trend). Needs "ntfy": {"topic": ...} in config.local.json to reach the phone; without it flips are only written to the log. A failing fetch retries next minute. */
const fs = require("fs"), path = require("path"), {supertrend, fetchHourly} = require("./analyze/supertrend-core");
const REST = "https://api.exchange.coinbase.com", H = 3600, SETTLE_S = 75, LATE_S = 5400;
const DEFAULT_COINS = {"AERO-USD": "both", "BILL-USD": "both", "RITUAL-USD": "both", "STRK-USD": "buy"};
const px = v => (v >= 1 ? v.toFixed(4) : v.toPrecision(4));

function createSupertrendAlert(cfg, io) {   // io: {dir, log, getJson, send(title, body, tags, priority), now() ms}
  const C = Object.assign({enabled: true, period: 10, mult: 3, coins: DEFAULT_COINS}, cfg.supertrend), {dir, log, getJson} = io, now = io.now || Date.now, send = io.send || (async () => false);
  const stateF = path.join(dir, "supertrend-state.json"); let state = {lastHour: 0, coins: {}}, running = false;
  try { state = Object.assign(state, JSON.parse(fs.readFileSync(stateF, "utf8"))); } catch (e) { if (e.code !== "ENOENT") log("supertrend: could not read its state: " + e.message); }
  const save = () => { fs.writeFileSync(stateF + ".tmp", JSON.stringify(state)); fs.renameSync(stateF + ".tmp", stateF); };
  const wants = (mode, d) => mode === "both" || (mode === "buy" && d === 1) || (mode === "sell" && d === -1);
  async function check(coin, mode) {
    const {closed: R, open} = await fetchHourly(getJson, REST, coin, 400, now(), 0); if (R.length < 60) throw new Error(coin + ": only " + R.length + " closed bars");
    const {dir: dr, line} = supertrend(R, C.period, C.mult), n = R.length - 1, last = R[n], prev = state.coins[coin];
    state.coins[coin] = {lastBarT: last.t, dir: dr[n]};
    if (!prev) { log(`supertrend: ${coin} baseline ${dr[n] === 1 ? "UP (buy state)" : "DOWN (sell state)"}`); return null; }
    let flip = -1; for (let i = n; i >= 0 && R[i].t > prev.lastBarT; i--) if (i > 0 && dr[i] !== 0 && dr[i - 1] !== 0 && dr[i] !== dr[i - 1]) { flip = i; break; }   // newest flip on a bar not yet seen
    if (flip < 0) return null;
    const d = dr[flip], fill = flip + 1 < R.length ? R[flip + 1].o : open ? open.o : null, lateS = now() / 1000 - (R[flip].t + H), name = coin.replace(/-USD$/, "");
    if (!wants(mode, d)) { log(`supertrend: ${coin} flipped ${d === 1 ? "UP" : "DOWN"} (not alerted: mode ${mode})`); return null; }
    const verb = d === 1 ? "BUY" : "SELL", when = new Date((R[flip].t + H) * 1000).toISOString().slice(11, 16) + " UTC", price = open ? open.c : last.c;
    const body = `${name} Supertrend (10, 3) 1h flipped ${d === 1 ? "UP" : "DOWN"} at the ${when} close. ${verb} at the open${fill ? " (" + px(fill) + ")" : ""}; price now ${px(price)}, line ${px(line[n])}.` + (lateS > LATE_S ? ` LATE: the flip was ${(lateS / 3600).toFixed(1)} h ago.` : "");
    log("supertrend: " + body); await send(`${verb} ${name}`, body, d === 1 ? "chart_with_upwards_trend" : "chart_with_downwards_trend", "high"); return {coin, verb, fill};
  }
  async function maybeRun() {
    if (!C.enabled || running) return; const t = now() / 1000, hourEnd = Math.floor(t / H) * H; if (state.lastHour >= hourEnd || t - hourEnd < SETTLE_S) return;
    running = true; const sent = []; let failed = 0;
    try { for (const [coin, mode] of Object.entries(C.coins)) { try { const r = await check(coin, mode); if (r) sent.push(r); } catch (e) { failed++; log("supertrend: " + e.message); } }
      if (!failed) state.lastHour = hourEnd; save(); } finally { running = false; }
    return sent;
  }
  return {maybeRun, state: () => state};
}
module.exports = {createSupertrendAlert, DEFAULT_COINS};
