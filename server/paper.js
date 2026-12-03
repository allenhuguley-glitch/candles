"use strict";
/* Paper trader: pretend money only. No exchange keys, no orders. It follows the flags the engine finds and records
   what a trade would have cost and returned, fees included.

   Several "lanes" run side by side on the same flags so the log shows which idea (if any) beats the fees:
     early / conf          buy on an Early / Confirmed flag
     ...-b                 only if the Building meter is not bearish (above -0.30)
     ...-bb                only if Building is not bearish and Bitcoin's Building meter is not bearish either
     control               buys, at fixed times with no signal, the coins that flagged in the last few hours (what plain luck earns on the same coins)
   Every lane buys at the ask a couple of seconds after the signal (taker fee), then sells when the first of these happens:
     target   a resting sell order at +target% fills (maker fee)
     stop     price falls to -stop%: market sell at the bid (taker fee)
     bearish  Building turns bearish after the minimum hold: market sell (taker fee)
     time     held for the maximum time: market sell (taker fee) */

const {CUE_ON} = require("./engine");

const LANES = [
  {id: "early", lvl: "early", filter: "none"}, {id: "early-b", lvl: "early", filter: "build"}, {id: "early-bb", lvl: "early", filter: "build+btc"},
  {id: "conf", lvl: "conf", filter: "none"}, {id: "conf-b", lvl: "conf", filter: "build"}, {id: "conf-bb", lvl: "conf", filter: "build+btc"},
  {id: "control", lvl: "control", filter: "none"},
];
const r8 = x => Math.round(x * 1e8) / 1e8;

function createPaper(cfg, eng, hooks = {}) {
  const P = Object.assign({enabled: true, startCash: 1000, spend: 100, maxOpen: 3, targetPct: 3, stopPct: 2, maxHoldMin: 15, exitOnBearish: true,
    minHoldS: 20, entryDelayS: 2, entryMaxWaitS: 60, controlEveryMin: 10, controlMaxOpen: 6, controlPoolH: 12, slipPct: 0.05}, cfg.paper || {});
  const fee = kind => (cfg.fees[kind]) / 100;
  let lanes = {}, nextControl = {}, flagSeen = {}, seeded = false;        // flagSeen: when each coin last produced a flag (any kind, found live or by a catch-up)
  const fresh = () => { lanes = {}; for (const L of LANES) lanes[L.id] = {cash: P.startCash, pos: {}, pend: [], closed: 0, missed: 0}; };
  fresh();

  const bearish = x => x != null && x <= CUE_ON;
  // why a filter lane refuses a flag (null = it passes)
  const refusal = (L, ctx) => {
    if (L.filter === "none") return null;
    if (ctx.bl == null) return "building_unknown";
    if (bearish(ctx.bl)) return "building_bearish";
    if (L.filter === "build+btc") { if (ctx.btcBl == null) return "btc_unknown"; if (bearish(ctx.btcBl)) return "btc_bearish"; }
    return null;
  };
  const say = (L, pd, result, reason, extra) => { if (hooks.onSignal) hooks.onSignal(Object.assign({signalT: pd.signalT, prod: pd.prod, lvl: pd.lvl, lane: L.id, group: L.lvl, result, reason, flagPx: pd.flagPx, bl: pd.bl, btcBl: pd.btcBl}, extra || {})); };
  const openCount = ln => Object.keys(ln.pos).length + ln.pend.length;

  function signal(L, prod, now, lvl, ctx) {
    const ln = lanes[L.id], pd = {prod, signalT: now, lvl, bl: ctx.bl, btcBl: ctx.btcBl, flagPx: ctx.px};
    const cap = L.lvl === "control" ? P.controlMaxOpen : P.maxOpen;
    const why = refusal(L, ctx) || (ln.pos[prod] || ln.pend.some(x => x.prod === prod) ? "already_open" : openCount(ln) >= cap ? "max_open" : ln.cash < P.spend ? "no_cash" : null);
    if (why) { if (L.lvl !== "control") say(L, pd, "blocked", why); return; }
    ln.pend.push(pd);
  }

  function onFlag(f, live) {
    if (!P.enabled) return;
    flagSeen[f.prod] = Math.max(flagSeen[f.prod] || 0, f.w / 1000);
    const ctx = {bl: f.bl, btcBl: f.btc ? f.btc.bl : null, px: f.p};
    for (const L of LANES) {
      if (L.lvl !== f.lvl) continue;
      if (!live) { say(L, {signalT: f.w / 1000, prod: f.prod, lvl: f.lvl, flagPx: f.p, bl: ctx.bl, btcBl: ctx.btcBl}, "backfill", "found_by_catch_up"); continue; }   // never trade a flag found by a backfill: it is already old
      signal(L, f.prod, f.w / 1000, f.lvl, ctx);
    }
  }

  function enter(L, ln, pd, tk) {
    if (hooks.entriesOpen && !hooks.entriesOpen(tk.t)) { ln.missed++; if (L.lvl !== "control") say(L, pd, "missed", "outside_run_hours"); return; }     // too close to the end of the run hours for the trade to finish inside them
    const px = tk.ask > 0 ? tk.ask : tk.p * (1 + P.slipPct / 100);
    const qty = r8(P.spend / px), feeIn = qty * px * fee(P.entryOrder === "limit" ? "maker" : "taker");     // entryOrder "limit" = what a resting limit buy costs (maker 0.5%); it still buys at the ask here, so a limit entry's fill risk is NOT modelled: treat it as a best case
    if (!(qty > 0) || ln.cash < qty * px + feeIn) { ln.missed++; if (L.lvl !== "control") say(L, pd, "missed", "no_cash"); return; }
    ln.cash -= qty * px + feeIn;
    ln.pos[pd.prod] = {prod: pd.prod, lvl: pd.lvl, t: tk.t, px, qty, feeIn, bl: pd.bl, btcBl: pd.btcBl, btc0: eng.S["BTC-USD"] && eng.S["BTC-USD"].price != null ? eng.S["BTC-USD"].price : null, hi: px, lo: px, targetPx: px * (1 + P.targetPct / 100), stopPx: px * (1 - P.stopPct / 100)};
    say(L, pd, "entered", "", {entryT: tk.t, entryPx: px, bid: tk.bid, ask: tk.ask, delayS: tk.t - pd.signalT, slipPct: pd.flagPx > 0 ? (px / pd.flagPx - 1) * 100 : null});
    if (hooks.onEnter) hooks.onEnter(L.id, ln.pos[pd.prod]);
  }
  function exit(L, ln, pos, t, px, reason, kind) {
    const feeOut = pos.qty * px * fee(kind);
    ln.cash += pos.qty * px - feeOut;
    delete ln.pos[pos.prod]; ln.closed++;
    const net = pos.qty * (px - pos.px) - pos.feeIn - feeOut, cost = pos.qty * pos.px;
    const row = {lane: L.id, prod: pos.prod, lvl: pos.lvl, entryT: pos.t, entryPx: pos.px, exitT: t, exitPx: px, reason, qty: pos.qty, heldS: t - pos.t,
      feeIn: pos.feeIn, feeOut, grossPct: (px / pos.px - 1) * 100, netUsd: net, netPct: net / cost * 100, mfePct: (pos.hi / pos.px - 1) * 100,
      maePct: (pos.lo / pos.px - 1) * 100, bl: pos.bl, btcBl: pos.btcBl, cash: ln.cash,
      btcChgPct: pos.btc0 > 0 && eng.S["BTC-USD"] && eng.S["BTC-USD"].price > 0 ? (eng.S["BTC-USD"].price / pos.btc0 - 1) * 100 : null};   // Bitcoin's move while the trade was open
    if (hooks.onClosed) hooks.onClosed(row);
  }
  const sellPx = (tk, st) => (tk.bid > 0 ? tk.bid : (st && st.bid > 0 ? st.bid : tk.p * (1 - P.slipPct / 100)));

  function onTrade(prod, tk, live) {
    if (!P.enabled) return;
    for (const L of LANES) {
      const ln = lanes[L.id];
      for (let i = ln.pend.length - 1; i >= 0; i--) {
        const pd = ln.pend[i];
        if (pd.prod !== prod || !live || tk.t < pd.signalT + P.entryDelayS || tk.t - pd.signalT > P.entryMaxWaitS) continue;     // too late: the tick expires it as missed
        ln.pend.splice(i, 1); enter(L, ln, pd, tk);
      }
      const pos = ln.pos[prod]; if (!pos) continue;
      if (tk.p > pos.hi) pos.hi = tk.p; if (tk.p < pos.lo) pos.lo = tk.p;
      if (tk.p <= pos.stopPx) exit(L, ln, pos, tk.t, Math.min(sellPx(tk, eng.S[prod]), pos.stopPx), "stop", "taker");
      else if (tk.p > pos.targetPx) exit(L, ln, pos, tk.t, pos.targetPx, "target", "maker");
      else if (P.exitOnBearish && tk.t - pos.t >= P.minHoldS && bearish(eng.build(prod))) exit(L, ln, pos, tk.t, sellPx(tk, eng.S[prod]), "bearish", "taker");
    }
  }

  function onTick(now, live) {
    if (!P.enabled) return;
    for (const L of LANES) {
      const ln = lanes[L.id];
      for (let i = ln.pend.length - 1; i >= 0; i--) if (now - ln.pend[i].signalT > P.entryMaxWaitS) { const pd = ln.pend[i]; ln.pend.splice(i, 1); ln.missed++; if (L.lvl !== "control") say(L, pd, "missed", "no_trade_in_time"); }
      for (const pos of Object.values(ln.pos)) {
        const st = eng.S[pos.prod];
        if (now - pos.t >= P.maxHoldMin * 60 && st && st.price != null) exit(L, ln, pos, now, sellPx({p: st.price, bid: st.bid}, st), "time", "taker");
        else if (P.exitOnBearish && now - pos.t >= P.minHoldS && bearish(eng.build(pos.prod)) && st && st.price != null) exit(L, ln, pos, now, sellPx({p: st.price, bid: st.bid}, st), "bearish", "taker");
      }
    }
    if (live && P.controlEveryMin > 0 && (!hooks.entriesOpen || hooks.entriesOpen(now))) {                  // control lane: a buy per coin every controlEveryMin minutes, staggered, no signal
      // Control buys only coins that flagged within the last controlPoolH hours, so it faces the same coins and markets as the flag lanes
      // (a quiet coin like BTC can never reach +3% and would only add fee drag to the comparison).
      if (!seeded) { seeded = true; for (const e of (eng.recentKeys ? eng.recentKeys() : [])) if (e.lvl === "early" || e.lvl === "conf") flagSeen[e.prod] = Math.max(flagSeen[e.prod] || 0, e.w / 1000); }
      const L = LANES[LANES.length - 1], prods = Object.keys(eng.S).filter(p => flagSeen[p] && now - flagSeen[p] <= P.controlPoolH * 3600);
      prods.forEach((prod, i) => {
        if (nextControl[prod] == null) nextControl[prod] = now + (i + 1) * (P.controlEveryMin * 60 / (prods.length + 1));
        if (now >= nextControl[prod]) {
          nextControl[prod] = now + P.controlEveryMin * 60;
          const b = eng.build(prod), btc = eng.btcContext(now);
          signal(L, prod, now, "control", {bl: b, btcBl: btc ? btc.bl : null, px: eng.S[prod].price});
        }
      });
    }
  }

  function closeAll(now) {                                  // end of the run hours: sell anything still open at the bid
    for (const L of LANES) { const ln = lanes[L.id];
      for (const pos of Object.values(ln.pos)) { const st = eng.S[pos.prod]; if (st && st.price != null) exit(L, ln, pos, now, sellPx({p: st.price, bid: st.bid}, st), "window_end", "taker"); } }
  }

  return {
    LANES, params: P, onFlag, onTrade, onTick, closeAll,
    lanes: () => lanes,
    snapshot: () => ({lanes, nextControl, flagSeen}),
    restore(s) { if (s && s.lanes) { fresh(); for (const id of Object.keys(s.lanes)) if (lanes[id]) lanes[id] = Object.assign(lanes[id], s.lanes[id]); nextControl = s.nextControl || {}; flagSeen = s.flagSeen || {}; } },
    equity() {   // cash plus open positions at the last price, per lane
      const out = {};
      for (const L of LANES) { const ln = lanes[L.id]; let v = ln.cash; for (const p of Object.values(ln.pos)) { const st = eng.S[p.prod]; v += p.qty * (st && st.price != null ? st.price : p.px); } out[L.id] = v; }
      return out;
    },
  };
}

module.exports = {createPaper, LANES};
