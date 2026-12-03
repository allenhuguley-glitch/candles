"use strict";
/* Coin Candles server engine.
   A Node port of the app's (index.html) trade-flow rules, so the logger sees exactly what the app sees:
   pump flags (Early / Confirmed), the Fast and Building lean meters, and the flag outcome tracking.
   Time is passed in as seconds ("now"), never read from a clock, so the same code runs live and on replays.
   server/test/parity.js checks it against the real app on recorded trades; if you change a rule in index.html, change it here too. */

const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---- constants copied from index.html ----
const RECENT_S = 10, BASELINE_S = 60, VOL_ACCEL = 1.8, VOL_MIN_TRADES = 6, VOL_TYPICAL = 10;
const MOVE_PCT = 0.10;
const PUMP_BUY = 0.7, PUMP_SPAN = 20, PUMP_MULT = 3.3, PUMP_FLOOR = 0.01, PUMP_CONF = 0.7, PUMP_COOL = 60;
const NEAR_REL = 0.8;   // near-miss log only: a window that reaches 80% of every flag threshold but is not a flag (not part of the flag rule, so not in PARAMS)
const MOVE_LOG_PCT = 2, MOVE_LOG_S = 300, MOVE_LOG_COOL = 900, MOVE_MIN_TRADES = 20;   // missed-move log only (not part of the flag rule, so not in PARAMS)
const FAST = {k: "fast", flowS: 15, moveS: 30, minN: 4, minSpan: 12, tau: 4};
const BUILD = {k: "slow", flowS: 90, moveS: 180, minN: 10, minSpan: 60, tau: 20};
const CUE_ON = -0.30, CUE_OFF = -0.15;                       // Building "bearish" at or below -0.30
const FL_H = [60, 300, 900], FL_GAP = 600, DEDUP_S = 30;     // outcome horizons (s), feed-gap limit (s), duplicate window (s)

function newState(prod) {
  return {prod, price: null, bid: 0, ask: 0, first: null, lastT: -1e9, flow: [], tape: [], hist: [], p5: [], mins: [], lean: {}, pump: {}, bar: null, fastNow: null, buildNow: null, dump: null};
}

function createEngine(hooks = {}) {
  const S = {};
  let pending = [];            // flags still waiting for their 15-minute outcome
  let nearSeen = [];           // [{prod, lvl, w}] recent near-misses, so a big move can say whether anything fired before it
  let recent = [];             // [{prod, lvl, w}] recent flag keys, so a replay never logs the same flag twice
  const coin = prod => S[prod] || (S[prod] = newState(prod));

  // ---- meters ----
  function leanAt(st, now, H) {
    const parts = [], tape = st.tape, cut = now - H.flowS;
    let tot = 0, buys = 0, n = 0;
    for (let i = tape.length - 1; i >= 0 && tape[i].t >= cut; i--) { n++; tot += tape[i].size; if (tape[i].side === "buy") buys += tape[i].size; }
    if (n >= H.minN && tot > 0) parts.push((buys / tot - 0.5) * 2);
    const h = st.hist, old = h.find(x => x.t >= now - H.moveS), last = h[h.length - 1];
    if (old && last && last.t - old.t >= H.minSpan) parts.push(Math.max(-1, Math.min(1, (last.p / old.p - 1) * 100 / (MOVE_PCT * 3 * Math.sqrt(H.moveS / 60)))));
    if (!parts.length) return null;
    const raw = parts.reduce((x, y) => x + y, 0) / parts.length, m = st.lean[H.k];
    if (m && now < m.t) return m.v;                                      // a buffered live trade older than the last catch-up tick: a negative step would push the average away from the reading
    const dt = m ? now - m.t : 0;
    st.lean[H.k] = {v: m ? m.v + (raw - m.v) * (1 - Math.exp(-dt / H.tau)) : raw, t: now};
    return st.lean[H.k].v;
  }

  // ---- volume ----
  function volStats(st, now) {
    if (st.first == null || now - st.first < RECENT_S + BASELINE_S) return null;
    const cut = now - RECENT_S, recentF = st.flow.filter(f => f.t >= cut), old = st.flow.filter(f => f.t < cut);
    const prior = old.reduce((a, f) => a + f.size, 0);
    if (prior <= 0) return {ratio: null, recentN: recentF.length, heavy: false};
    const med = median(old.map(f => f.size)), recentVol = recentF.reduce((a, f) => a + f.size, 0);
    const base = Math.max(prior / BASELINE_S, med * 0.5 / RECENT_S);
    const ratio = recentVol / RECENT_S / base;
    const heavy = ratio >= VOL_ACCEL && recentF.length >= VOL_MIN_TRADES && recentVol >= VOL_TYPICAL * med;
    return {ratio, recentN: recentF.length, heavy};
  }
  const volAccelerating = (st, now) => !!(volStats(st, now) || {}).heavy;

  // ---- pump flags (Early / Confirmed) ----
  function pumpCheck(st, now, live) {
    const tp = st.tape; if (tp.length < 28) return;
    const a = tp.slice(-8), mv = a[7].p / a[0].p - 1;
    if (mv < PUMP_FLOOR * PUMP_CONF * NEAR_REL || a[7].t - a[0].t > PUMP_SPAN) return;       // below even the near-miss floor
    let tot = 0, buys = 0; for (const q of a) { tot += q.size; if (q.side === "buy") buys += q.size; }
    if (!(tot > 0 && buys / tot >= PUMP_BUY * NEAR_REL)) return;
    const mvs = []; for (let i = 7; i < tp.length; i++) if (tp[i].t >= now - 100) mvs.push(Math.abs(tp[i].p / tp[i - 7].p - 1));
    const J = Math.max(PUMP_FLOOR, PUMP_MULT * median(mvs)), P = st.pump;
    let hi = 0; for (const h of st.hist) if (h.t >= now - 120 && h.p > hi) hi = h.p;
    const vs = volStats(st, now), heavy = !!(vs && vs.heavy), atHigh = a[7].p >= hi * 0.999, buyOk = buys / tot >= PUMP_BUY;
    const mark = lvl => {
      if (now - (P[lvl] ? P[lvl].t : -1e9) >= PUMP_COOL) { P[lvl] = {t: now, mv: mv * 100, buy: buys / tot * 100, J: J * 100}; flagLog(st, lvl, a[7].p, now, P[lvl], live); }
    };
    const realEarly = mv >= J && buyOk && mv >= PUMP_FLOOR * PUMP_CONF, realConf = mv >= PUMP_CONF * J && buyOk && heavy && atHigh && mv >= PUMP_FLOOR * PUMP_CONF;
    if (realEarly) mark("early");
    if (realConf) mark("conf");
    if (!realEarly && !realConf) nearCheck(st, now, live, a, mv, buys / tot, J, vs, hi);
  }
  // ---- DUMP log: the app's DUMP flag (index.html dumpCheck), logged with the same 1/5/15-minute outcomes. Log only: no paper trade, no flag-rule change, so not in PARAMS.
  // Mirror of Confirmed: the last 8 trades span at most 20 s, at least 70% sells by size, price down at least 0.7x the coin's usual jump scale (and at least 0.7%), heavy volume.
  // Outcomes are measured like a flag's (change from the flag price), so a DUMP that keeps falling reads negative. off_hi/off_lo: where price sat in its last 5 minutes at the flag.
  function dumpCheck(st, now, live) {
    const tp = st.tape; if (tp.length < 28) return;
    const a = tp.slice(-8), mv = 1 - a[7].p / a[0].p;
    if (mv < PUMP_FLOOR * PUMP_CONF || a[7].t - a[0].t > PUMP_SPAN) return;
    let tot = 0, sells = 0; for (const q of a) { tot += q.size; if (q.side === "sell") sells += q.size; }
    if (!(tot > 0 && sells / tot >= PUMP_BUY)) return;
    const mvs = []; for (let i = 7; i < tp.length; i++) if (tp[i].t >= now - 100) mvs.push(Math.abs(tp[i].p / tp[i - 7].p - 1));
    const J = Math.max(PUMP_FLOOR, PUMP_MULT * median(mvs));
    if (mv < PUMP_CONF * J || !volAccelerating(st, now)) return;
    if (st.dump && now - st.dump.t < PUMP_COOL) return;
    const w = Math.round(now * 1000);
    if (recent.some(e => e.prod === st.prod && e.lvl === "dump" && Math.abs(e.w - w) < DEDUP_S * 1000)) return;      // replayed by a backfill
    st.dump = {t: now}; recent.push({prod: st.prod, lvl: "dump", w}); recent = recent.filter(e => e.w > w - 7200e3);
    const p = a[7].p, bl = leanAt(st, now, BUILD), fl = leanAt(st, now, FAST), btc = btcContext(now);
    let hi = null, lo = null; for (const x of st.p5) if (x.t >= now - 300) { if (hi == null || x.p > hi) hi = x.p; if (lo == null || x.p < lo) lo = x.p; }
    const e = {prod: st.prod, lvl: "dump", dump: true, w, p, mv: -+(mv * 100).toFixed(2), sell: Math.round(sells / tot * 100), bl: bl == null ? null : +bl.toFixed(2), fl: fl == null ? null : +fl.toFixed(2),
      m5: moveOver(st, now, 300) == null ? null : +moveOver(st, now, 300).toFixed(3), btc, b0: btcPrice(), bid: st.bid || null, ask: st.ask || null,
      offHi: hi > 0 ? +((p / hi - 1) * 100).toFixed(2) : null, offLo: lo > 0 ? +((p / lo - 1) * 100).toFixed(2) : null,
      rb: [null, null, null], r: [null, null, null], hi: p, lo: p, last: p, lt: w, done: false, live: !!live};
    pending.push(e);
    if (hooks.onDump) hooks.onDump(e, !!live);
  }

  // ---- near-miss log: windows that reach 80% of every threshold of a flag but are not flags. Same outcome tracking, no paper trade, own file. ----
  function nearCheck(st, now, live, a, mv, buy, J, vs, hi) {
    const P = st.pump, N = st.near || (st.near = {t: -1e9});
    if (now - N.t < PUMP_COOL || (P.early && now - P.early.t < PUMP_COOL) || (P.conf && now - P.conf.t < PUMP_COOL)) return;   // one near-miss per coin per minute, and not next to a real flag
    const p = a[7].p, ratio = vs && vs.ratio != null ? vs.ratio : 0, n = vs ? vs.recentN : 0;
    const nearConf = mv >= NEAR_REL * PUMP_CONF * J && ratio >= NEAR_REL * VOL_ACCEL && n >= Math.ceil(VOL_MIN_TRADES * NEAR_REL) && p >= hi * (1 - 0.002);
    const nearEarly = mv >= NEAR_REL * J;
    if (!nearConf && !nearEarly) return;
    const lvl = nearConf ? "conf" : "early", why = [];
    if (mv < (lvl === "conf" ? PUMP_CONF * J : J)) why.push("move"); if (buy < PUMP_BUY) why.push("buy");
    if (lvl === "conf" && !(vs && vs.heavy)) why.push("volume"); if (lvl === "conf" && p < hi * 0.999) why.push("high");
    N.t = now; nearSeen.push({prod: st.prod, lvl: "near-" + lvl, w: Math.round(now * 1000)}); nearSeen = nearSeen.filter(x => x.w > now * 1000 - 7200e3);
    const w = Math.round(now * 1000), bl = leanAt(st, now, BUILD), fl = leanAt(st, now, FAST), btc = btcContext(now);
    pending.push({prod: st.prod, lvl: "near-" + lvl, near: true, why: why.join("+"), w, p, mv: +(mv * 100).toFixed(2), buy: Math.round(buy * 100), bar: +((lvl === "conf" ? PUMP_CONF * J : J) * 100).toFixed(2), vr: +ratio.toFixed(2),
      bl: bl == null ? null : +bl.toFixed(2), fl: fl == null ? null : +fl.toFixed(2), m5: moveOver(st, now, 300) == null ? null : +moveOver(st, now, 300).toFixed(3), btc, b0: btcPrice(), bid: st.bid || null, ask: st.ask || null, rb: [null, null, null],
      r: [null, null, null], hi: p, lo: p, last: p, lt: w, done: false, live: !!live});
  }

  // ---- missed-move log: every coin move of at least 2% inside 5 minutes (up or down), flagged or not, with what fired around it and what price did next ----
  // Logged the moment the 2% is reached (one per coin per direction per 15 minutes, only on coins with at least 20 trades in the window). At the 15-minute
  // outcome, `flag` says what the flag rule did: the first real flag or near-miss on that coin from just before the move began to 15 minutes after it, and
  // `flag_s` how many seconds before (negative) or after the 2% point it came. No flag at all = a missed move.
  function moveCheck(st, now, live) {
    if (st.price == null || now - (st.moveChk || 0) < 1) return; st.moveChk = now;
    const q = st.p5; if (q.length < 6) return;
    let lo = null, hi = null;
    for (let i = q.length - 1; i >= 0 && q[i].t >= now - MOVE_LOG_S; i--) { if (!lo || q[i].p < lo.p) lo = q[i]; if (!hi || q[i].p > hi.p) hi = q[i]; }
    if (!lo) return;
    const up = (st.price / lo.p - 1) * 100 >= MOVE_LOG_PCT, down = (st.price / hi.p - 1) * 100 <= -MOVE_LOG_PCT;
    if (!up && !down) return;
    const dir = up ? "move-up" : "move-down", ext = up ? lo : hi, w = Math.round(now * 1000);
    if (recent.some(e => e.prod === st.prod && e.lvl === dir && Math.abs(e.w - w) < MOVE_LOG_COOL * 1000)) return;
    let n5 = 0; for (let i = st.tape.length - 1; i >= 0 && st.tape[i].t >= now - MOVE_LOG_S; i--) n5++;
    if (n5 < MOVE_MIN_TRADES) return;
    recent.push({prod: st.prod, lvl: dir, w}); recent = recent.filter(e => e.w > w - 7200e3);
    const bl = leanAt(st, now, BUILD), fl = leanAt(st, now, FAST), p = st.price;
    pending.push({prod: st.prod, lvl: dir, move: true, w, p, mv: +((p / ext.p - 1) * 100).toFixed(2), from: ext.p, since: Math.round(now - ext.t), n5,
      bl: bl == null ? null : +bl.toFixed(2), fl: fl == null ? null : +fl.toFixed(2), btc: btcContext(now), b0: btcPrice(), bid: st.bid || null, ask: st.ask || null, rb: [null, null, null],
      r: [null, null, null], hi: p, lo: p, last: p, lt: w, done: false, live: !!live});
  }
  function moveContext(e) {                                      // what the flag rule did around a finished move
    const from = e.w - (e.since + 60) * 1000, to = e.w + FL_H[2] * 1000;
    const hit = [...recent.filter(x => (x.lvl === "early" || x.lvl === "conf")), ...nearSeen].filter(x => x.prod === e.prod && x.w >= from && x.w <= to).sort((a, b) => a.w - b.w)[0];
    e.flag = hit ? hit.lvl : "none"; e.flagS = hit ? Math.round((hit.w - e.w) / 1000) : null;
  }

  // price change over the last `sec` seconds, from the 5-second samples
  function moveOver(st, now, sec) {
    const q = st.p5; if (!q.length || st.price == null) return null;
    const old = q.find(x => x.t >= now - sec - 3); if (!old || now - old.t < sec * 0.6) return null;
    return (st.price / old.p - 1) * 100;
  }
  function btcContext(now) {
    const b = S["BTC-USD"]; if (!b || b.price == null) return null;
    const m5 = moveOver(b, now, 300), m15 = moveOver(b, now, 900);
    return {m5: m5 == null ? null : +m5.toFixed(3), m15: m15 == null ? null : +m15.toFixed(3), bl: b.buildNow == null ? null : +b.buildNow.toFixed(2)};
  }

  // Trade rate around a flag, counted on the tape (trades with a side and a size), looking back from `now`.
  // n10/n30: trades in the last 10/30 s. p10/p30: the window right before that (10-20 s / 30-60 s ago), to see a rise or drop.
  // b10/b30: average trades per 10 s / per 30 s over the earlier part of the last 5 minutes (10-300 s / 30-300 s ago).
  // A value that needs more history than the coin has (5 min for b*, 20/60 s for p*) is null. buy10: dollar buy share in the last 10 s.
  function rateStats(st, now) {
    const tp = st.tape;
    let n10 = 0, p10 = 0, n30 = 0, p30 = 0, c10 = 0, c30 = 0, buyV = 0, totV = 0;
    for (let i = tp.length - 1; i >= 0; i--) {
      const age = now - tp[i].t; if (age >= 300) break; if (age < 0) continue;
      if (age < 10) { n10++; const v = tp[i].size * tp[i].p; totV += v; if (tp[i].side === "buy") buyV += v; } else if (age < 20) p10++;
      if (age < 30) n30++; else if (age < 60) p30++;
      if (age >= 10) c10++;
      if (age >= 30) c30++;
    }
    const seen = st.first == null ? 0 : now - st.first;
    return {n10, p10: seen >= 20 ? p10 : null, b10: seen >= 300 ? c10 / 29 : null,
      n30, p30: seen >= 60 ? p30 : null, b30: seen >= 300 ? c30 / 9 : null, buy10: totV > 0 ? buyV / totV * 100 : null};
  }

  // How closely a coin follows Bitcoin: correlation and beta of 5-minute returns over the last 2 hours (24 steps at most), built from the closes of
  // finished minutes. A step needs both coins to have traded in the minutes at its two ends. Needs at least 8 steps (40 minutes of both feeds),
  // so it is blank for the first while after a start and for coins that rarely trade. beta = how many % the coin moved per 1% of Bitcoin.
  function relStats(prod, now) {
    const st = S[prod], b = S["BTC-USD"]; if (!st || !b || prod === "BTC-USD" || !st.mins.length || !b.mins.length) return null;
    const cb = new Map(b.mins.map(x => [x.m, x.c])), cc = new Map(st.mins.map(x => [x.m, x.c]));
    const end = Math.floor((now - 60 - 240) / 300) * 300 + 240, xs = [], ys = [];            // end = start of the last finished minute that closes a 5-minute block
    for (let k = 0; k < 24; k++) {
      const m = end - 300 * k, a1 = cb.get(m), a0 = cb.get(m - 300), c1 = cc.get(m), c0 = cc.get(m - 300);
      if (a1 > 0 && a0 > 0 && c1 > 0 && c0 > 0) { xs.push((a1 / a0 - 1) * 100); ys.push((c1 / c0 - 1) * 100); }
    }
    if (xs.length < 8) return null;
    const mx = xs.reduce((a, v) => a + v, 0) / xs.length, my = ys.reduce((a, v) => a + v, 0) / ys.length;
    let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
    return {corr: sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null, beta: sxx > 0 ? sxy / sxx : null, n: xs.length};
  }

  // ---- flag log (same dedup and outcome rules as the app) ----
  function flagLog(st, lvl, p, now, f, live) {
    const w = Math.round(now * 1000);
    if (recent.some(e => e.prod === st.prod && e.lvl === lvl && Math.abs(e.w - w) < DEDUP_S * 1000)) return;      // replayed by a backfill
    recent.push({prod: st.prod, lvl, w}); recent = recent.filter(e => e.w > w - 7200e3);
    const bl = leanAt(st, now, BUILD), fl = leanAt(st, now, FAST), btc = btcContext(now);
    const e = {prod: st.prod, lvl, w, p, mv: +f.mv.toFixed(2), buy: Math.round(f.buy), bl: bl == null ? null : +bl.toFixed(2), fl: fl == null ? null : +fl.toFixed(2),
      m5: moveOver(st, now, 300) == null ? null : +moveOver(st, now, 300).toFixed(3), btc, bid: st.bid || null, ask: st.ask || null, rate: rateStats(st, now), rel: relStats(st.prod, now), b0: btcPrice(), rb: [null, null, null], r: [null, null, null], hi: p, lo: p, last: p, lt: w, done: false, live: !!live};
    pending = pending.filter(x => !(x.near && x.prod === st.prod && w - x.w < PUMP_COOL * 1000));      // a near-miss just before a real flag was this flag arriving, not a miss
    pending.push(e);
    if (hooks.onFlag) hooks.onFlag(e, !!live);
  }
  const btcPrice = () => { const b = S["BTC-USD"]; return b && b.price != null ? b.price : null; };       // Bitcoin's last price, to measure its move next to each flag
  function flagTrack(st, price, now, isTrade) {
    if (!pending.length) return;
    const w = now * 1000;
    for (const e of pending) {
      if (e.done || e.prod !== st.prod || w <= e.lt) continue;
      const gap = w - e.lt > FL_GAP * 1000;                       // we were away longer than a backfill can cover
      for (let i = 0; i < FL_H.length; i++) {
        const due = e.w + FL_H[i] * 1000;
        if (!e.rb) e.rb = [null, null, null];                       // flags saved by an older version have no Bitcoin prices
        if (e.r[i] == null && w >= due) { e.r[i] = gap ? false : e.last; e.rb[i] = gap ? false : btcPrice(); }      // price standing at the horizon = last trade before it
      }
      if (isTrade && !gap && w <= e.w + FL_H[2] * 1000) { if (price > e.hi) e.hi = price; if (price < e.lo) e.lo = price; }
      if (isTrade) e.last = price;
      e.lt = w;
      if (e.r.every(x => x != null)) { e.done = true; if (e.move) moveContext(e); if (hooks.onFlagDone) hooks.onFlagDone(e); }
    }
    pending = pending.filter(e => !e.done);
  }

  // ---- minute bars (for the minute CSV) ----
  function closeBar(st) {
    const b = st.bar; if (!b) return; st.bar = null;
    if (b.n > 0) { st.mins.push({m: b.m, c: b.c}); while (st.mins.length > 160) st.mins.shift(); }
    if (hooks.onMinute && b.n > 0) hooks.onMinute({prod: st.prod, m: b.m, o: b.o, h: b.h, l: b.l, c: b.c, n: b.n, buyPct: b.tot > 0 ? b.buy / b.tot * 100 : null,
      fast: st.fastNow, build: st.buildNow, spr: b.sn > 0 ? {avg: b.ss / b.sn, max: b.sm, bid: b.bid, ask: b.ask, n: b.sn} : null});
  }

  // ---- feeding trades in ----
  // tk: {t (seconds), p, size, side ("buy"/"sell" = the taker's side), bid, ask}
  function ingest(prod, tk, live) {
    const st = coin(prod), t = Math.max(tk.t, st.lastT); st.lastT = t;
    if (st.first == null) st.first = t;
    st.price = tk.p; if (tk.bid > 0) st.bid = tk.bid; if (tk.ask > 0) st.ask = tk.ask;
    const m = Math.floor(t / 60) * 60;
    if (st.bar && st.bar.m !== m) closeBar(st);
    if (!st.bar) st.bar = {m, o: tk.p, h: tk.p, l: tk.p, c: tk.p, n: 0, buy: 0, tot: 0, sn: 0, ss: 0, sm: 0, bid: 0, ask: 0};
    const b = st.bar; b.c = tk.p; if (tk.p > b.h) b.h = tk.p; if (tk.p < b.l) b.l = tk.p; b.n++;
    if (st.bid > 0 && st.ask >= st.bid) { const sp = (st.ask / st.bid - 1) * 100; b.sn++; b.ss += sp; if (sp > b.sm) b.sm = sp; b.bid = st.bid; b.ask = st.ask; }
    if (tk.size > 0 && (tk.side === "buy" || tk.side === "sell")) { const d = tk.size * tk.p; b.tot += d; if (tk.side === "buy") b.buy += d; }
    // state, exactly as updateState in the app
    st.hist.push({t, p: tk.p}); while (st.hist.length && st.hist[0].t < t - 200) st.hist.shift();
    if (!st.p5.length || t - st.p5[st.p5.length - 1].t >= 5) { st.p5.push({t, p: tk.p}); while (st.p5[0].t < t - 1900) st.p5.shift(); }
    if (tk.size > 0) st.flow.push({t, size: tk.size, side: tk.side});
    if (tk.size > 0 && (tk.side === "buy" || tk.side === "sell")) {
      st.tape.push({t, size: tk.size, side: tk.side, p: tk.p});
      while (st.tape.length && (st.tape[0].t < t - 320 || st.tape.length > 8000)) st.tape.shift();
    }
    while (st.flow.length && st.flow[0].t < t - (RECENT_S + BASELINE_S)) st.flow.shift();
    if (tk.size > 0 && (tk.side === "buy" || tk.side === "sell")) { pumpCheck(st, t, live); dumpCheck(st, t, live); }
    flagTrack(st, tk.p, t, true);
    moveCheck(st, t, live);
    if (hooks.onTrade) hooks.onTrade(prod, {t, p: tk.p, size: tk.size, side: tk.side, bid: st.bid, ask: st.ask}, !!live);
  }

  // Once a second: advance the meters (like the app's warm-up does), follow flags on quiet coins, close finished minutes.
  function tick(now, live) {
    for (const st of Object.values(S)) {
      if (st.first == null) continue;
      st.fastNow = leanAt(st, now, FAST); st.buildNow = leanAt(st, now, BUILD);
      flagTrackQuiet(st, now);
      if (st.bar && now >= st.bar.m + 60) closeBar(st);
    }
    if (hooks.onTick) hooks.onTick(now, !!live);
  }
  function flagTrackQuiet(st, now) { flagTrack(st, st.price, now, false); }

  return {
    S, coin, ingest, tick, leanAt, FAST, BUILD, btcContext, relStats,
    build: prod => { const st = S[prod]; return st ? st.buildNow : null; },
    pending: () => pending,
    recentKeys: () => recent,
    restore(state) { pending = (state && state.pending) || []; recent = (state && state.recent) || []; nearSeen = (state && state.nearSeen) || []; },
    snapshot() { return {pending, recent, nearSeen}; },
    flush() { for (const st of Object.values(S)) closeBar(st); },
  };
}

// Every number that defines a flag or a meter, so rules.js can fingerprint them (a changed number without a new rules set is reported).
const PARAMS = {RECENT_S, BASELINE_S, VOL_ACCEL, VOL_MIN_TRADES, VOL_TYPICAL, MOVE_PCT, PUMP_BUY, PUMP_SPAN, PUMP_MULT, PUMP_FLOOR, PUMP_CONF, PUMP_COOL, FAST, BUILD, CUE_ON, CUE_OFF, FL_H, FL_GAP, DEDUP_S};
module.exports = {createEngine, median, FL_H, FL_GAP, CUE_ON, CUE_OFF, PUMP_COOL, PARAMS};
