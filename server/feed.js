"use strict";
/* Coinbase live trades (WebSocket "ticker" channel, one message per trade) plus the recent-trades REST fetch used to
   fill gaps after a start, a dropped connection or a sleep. Same endpoints and side rules as the app. */

const WS_URL = "wss://ws-feed.exchange.coinbase.com", REST = "https://api.exchange.coinbase.com";
const BACKFILL_S = 600;

async function getJson(url, ms = 8000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, {signal: ctl.signal, headers: {"User-Agent": "coin-candles-logger"}});
    if (!r.ok) throw new Error("HTTP " + r.status + " for " + url.replace(REST, ""));
    return await r.json();
  } finally { clearTimeout(t); }
}

// Recent trades for one coin, oldest first: [{id, t (seconds), p, size, side}] where side is the TAKER's side.
// (Coinbase's REST "side" is the maker's side, so the taker is the opposite.)
async function fetchRecent(prod, seconds = BACKFILL_S) {
  const cut = Date.now() - seconds * 1000, out = [];
  let after = "";
  for (let pg = 0; pg < 40; pg++) {
    const r = await getJson(`${REST}/products/${prod}/trades?limit=1000${after}`);
    let done = !r.length;
    for (const x of r) { const t = Date.parse(x.time); if (t < cut) done = true; else out.push({id: x.trade_id, t: t / 1000, p: +x.price, size: +x.size, side: x.side === "buy" ? "sell" : "buy"}); }
    if (done || r.length < 1000) break;
    after = `&after=${r[r.length - 1].trade_id}`;
    await new Promise(res => setTimeout(res, 150));               // stay well inside the public rate limit
  }
  return out.sort((a, b) => a.t - b.t || a.id - b.id);
}

/* Feed: connect(), then call handlers:
     onTrade(prod, {id, t, p, size, side, bid, ask})     live trade
     onGap(prod_list, seconds)                           connection was away: caller should backfill, then call resume()
   While the caller backfills, live trades are held and handed over afterwards in order, skipping ids already seen. */
function createFeed(products, hooks, log) {
  let ws = null, gen = 0, tries = 0, timer = null, lastMsg = Date.now(), watch = null, buffering = true, buf = [], closed = false, connectedAt = 0;
  const lastId = {};                                    // highest trade id handed to the engine, per coin

  function handle(m) {
    if (m.type === "error") { log("Coinbase said: " + (m.message || "error") + " " + (m.reason || "")); return; }
    if (m.type !== "ticker" || !m.trade_id) return;
    const tk = {id: +m.trade_id, t: Date.now() / 1000, p: +m.price, size: +m.last_size || 0, side: m.side || "", bid: +m.best_bid || 0, ask: +m.best_ask || 0};
    if (!(tk.p > 0)) return;
    if (buffering) { buf.push([m.product_id, tk]); return; }
    deliver(m.product_id, tk);
  }
  function deliver(prod, tk) {
    if (tk.id <= (lastId[prod] || 0)) return;           // already seen (backfill overlap)
    lastId[prod] = tk.id; hooks.onTrade(prod, tk);
  }
  // called by the owner after a backfill: record backfilled ids, then release what arrived meanwhile
  function resume(backfilled) {
    for (const [prod, list] of Object.entries(backfilled || {})) for (const x of list) if (x.id > (lastId[prod] || 0)) lastId[prod] = x.id;
    buffering = false;
    const held = buf; buf = [];
    for (const [prod, tk] of held) deliver(prod, tk);
  }

  function connect() {
    if (closed) return;
    const my = ++gen; clearTimeout(timer);
    try { if (ws) { ws.onclose = null; ws.close(); } } catch (e) {}
    buffering = true; buf = [];
    try { ws = new WebSocket(WS_URL); } catch (e) { return later(my); }
    const sock = ws;
    sock.onopen = () => { lastMsg = Date.now(); connectedAt = Date.now(); sock.send(JSON.stringify({type: "subscribe", product_ids: products, channels: ["ticker"]})); };
    sock.onmessage = ev => {
      if (my !== gen) return;
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      lastMsg = Date.now();
      if (m.type === "subscriptions") { if (tries >= 1) log("Coinbase connection is back"); const gapS = tries > 0 ? 1 : 0; tries = 0; hooks.onConnected(gapS); return; }
      handle(m);
    };
    sock.onclose = () => { if (my === gen && !closed) { log("Coinbase connection closed; reconnecting"); hooks.onDown(); later(my); } };
    sock.onerror = () => { try { sock.close(); } catch (e) {} };
  }
  function later(my) {
    if (my !== gen || closed) return;
    const d = Math.min(30, 2 ** tries) * 1000 + Math.random() * 500; tries++;
    timer = setTimeout(connect, d);
  }
  // BTC trades several times a second, so 40 s of silence means the connection is dead even if the socket still looks open
  function startWatchdog() {
    watch = setInterval(() => { if (!closed && Date.now() - lastMsg > 40000) { log("no data from Coinbase for 40 s; reconnecting"); lastMsg = Date.now(); hooks.onDown(); connect(); } }, 5000);
  }
  function stop() { closed = true; clearTimeout(timer); clearInterval(watch); try { if (ws) { ws.onclose = null; ws.close(); } } catch (e) {} }
  return {connect, startWatchdog, resume, stop, lastId, secondsSinceMsg: () => (Date.now() - lastMsg) / 1000};
}

module.exports = {createFeed, fetchRecent, BACKFILL_S, getJson, REST};
