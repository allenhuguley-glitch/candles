"use strict";
/* Supertrend phone alerts (ntfy). No orders, no keys: it only tells you. Every 10 minutes (config "checkMinutes"), shortly after the mark, it reads the 1-hour candles of the chosen coins from Coinbase's public API,
   INCLUDING the hour still forming, runs Supertrend (period 10, multiplier 3, the TradingView strategy "Supertrend str 10 3") and sends one ntfy message when a coin's trend differs from the last trend it reported:
     flip to UP = BUY signal, flip to DOWN = SELL signal (spot only; "short entry" is just a sell). A flip on the forming hour is PROVISIONAL: it can reverse before the hour closes, and then you get the opposite message.
   Config (config.json "supertrend"): {"enabled": true, "period": 10, "mult": 3, "checkMinutes": 10, "coins": {"AERO-USD": "both", "STRK-USD": "buy"}}  ("both" = BUY and SELL, "buy" or "sell" = only that one).
   A coin is baselined on its first look (no alert for a trend that is already there). If the Mac was off or asleep, the next run reports the trend change and marks it LATE.
   State: supertrend-state.json in the log folder (per coin: last bar seen, last reported trend, when checked). Needs "ntfy": {"topic": ...} in config.local.json to reach the phone; without it flips are only written to the log. A failing fetch retries next minute. */
const fs = require("fs"), path = require("path"), {supertrend, fetchHourly} = require("./analyze/supertrend-core");
const REST = "https://api.exchange.coinbase.com", SETTLE_S = 75, LATE_S = 5400;
const DEFAULT_COINS = {"AERO-USD": "both", "BILL-USD": "both", "RITUAL-USD": "both", "STRK-USD": "buy"};
const px = v => (v >= 1 ? v.toFixed(4) : v.toPrecision(4));

function createSupertrendAlert(cfg, io) {   // io: {dir, log, getJson, send(title, body, tags, priority), now() ms}
  const C = Object.assign({enabled: true, period: 10, mult: 3, checkMinutes: 10, coins: DEFAULT_COINS}, cfg.supertrend), {dir, log, getJson} = io, now = io.now || Date.now, send = io.send || (async () => false);
  const stateF = path.join(dir, "supertrend-state.json"); let state = {lastSlot: 0, coins: {}}, running = false;
  try { state = Object.assign(state, JSON.parse(fs.readFileSync(stateF, "utf8"))); } catch (e) { if (e.code !== "ENOENT") log("supertrend: could not read its state: " + e.message); }
  const save = () => { fs.writeFileSync(stateF + ".tmp", JSON.stringify(state)); fs.renameSync(stateF + ".tmp", stateF); };
  const wants = (mode, d) => mode === "both" || (mode === "buy" && d === 1) || (mode === "sell" && d === -1);
  async function check(coin, mode) {
    const {closed: R, open} = await fetchHourly(getJson, REST, coin, 400, now(), 0); if (R.length < 60) throw new Error(coin + ": only " + R.length + " closed bars");
    const forming = open && open.h !== undefined, S = forming ? R.concat([{t: open.t, h: open.h, l: open.l, c: open.c}]) : R;   // the forming hour is the last bar, so a cross is seen as it happens
    const {dir: dr, line} = supertrend(S, C.period, C.mult), n = S.length - 1, d = dr[n], prev = state.coins[coin], nowS = now() / 1000;
    if (!d) return null;
    state.coins[coin] = {lastBarT: S[n].t, dir: d, at: nowS};
    if (!prev) { log(`supertrend: ${coin} baseline ${d === 1 ? "UP (buy state)" : "DOWN (sell state)"}`); return null; }
    if (d === prev.dir) return null;
    if (!wants(mode, d)) { log(`supertrend: ${coin} flipped ${d === 1 ? "UP" : "DOWN"} (not alerted: mode ${mode})`); return null; }
    const verb = d === 1 ? "BUY" : "SELL", name = coin.replace(/-USD$/, ""), price = open ? open.c : S[n].c, lateS = prev.at ? nowS - prev.at : 0;
    const body = `${name} Supertrend (10, 3) 1h flipped ${d === 1 ? "UP" : "DOWN"}${forming ? " on the forming " + new Date(open.t * 1000).toISOString().slice(11, 16) + " UTC bar (provisional: it can reverse before the close)" : ""}. ${verb} near ${px(price)}; line ${px(line[n])}.` + (lateS > LATE_S ? ` LATE: last checked ${(lateS / 3600).toFixed(1)} h ago.` : "");
    log("supertrend: " + body); await send(`${verb} ${name}`, body, d === 1 ? "chart_with_upwards_trend" : "chart_with_downwards_trend", "high"); return {coin, verb, price};
  }
  async function maybeRun() {
    if (!C.enabled || running) return; const T = Math.max(1, C.checkMinutes) * 60, t = now() / 1000, slot = Math.floor(t / T) * T; if (state.lastSlot >= slot || t - slot < SETTLE_S) return;
    running = true; const sent = []; let failed = 0;
    try { for (const [coin, mode] of Object.entries(C.coins)) { try { const r = await check(coin, mode); if (r) sent.push(r); } catch (e) { failed++; log("supertrend: " + e.message); } }
      if (!failed) state.lastSlot = slot; save(); } finally { running = false; }
    return sent;
  }
  return {maybeRun, state: () => state};
}
module.exports = {createSupertrendAlert, DEFAULT_COINS};
