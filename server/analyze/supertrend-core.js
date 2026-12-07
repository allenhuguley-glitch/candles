"use strict";
/* Supertrend (TradingView definition), shared by replay/supertrend.js and analyze/supertrend-watch.js.
   R: bars [{h, l, c}] oldest first. ATR = Wilder average of the true range over P bars; bands = (high+low)/2 +/- M x ATR; the upper band only moves down and the lower band only moves up until the close crosses the other.
   Uptrend when the close is above the previous upper band, downtrend when below the previous lower band, otherwise unchanged.
   Returns {dir: Int8Array (+1 up, -1 down, 0 not yet defined), line: Float64Array (the Supertrend line: lower band in an uptrend, upper band in a downtrend)}. */
function supertrend(R, P = 10, M = 3) {
  const n = R.length, dir = new Int8Array(n), line = new Float64Array(n).fill(NaN); let atr = NaN, fu = NaN, fl = NaN, d = 0, trSum = 0;
  for (let i = 1; i < n; i++) {
    const tr = Math.max(R[i].h - R[i].l, Math.abs(R[i].h - R[i - 1].c), Math.abs(R[i].l - R[i - 1].c));
    if (i <= P) { trSum += tr; if (i === P) atr = trSum / P; else continue; } else atr = (atr * (P - 1) + tr) / P;
    const hl2 = (R[i].h + R[i].l) / 2, bu = hl2 + M * atr, bl = hl2 - M * atr, pu = fu, pl = fl;
    if (!(pu === pu)) { fu = bu; fl = bl; d = R[i].c >= hl2 ? 1 : -1; dir[i] = d; line[i] = d === 1 ? fl : fu; continue; }
    fu = bu < pu || R[i - 1].c > pu ? bu : pu; fl = bl > pl || R[i - 1].c < pl ? bl : pl;
    d = R[i].c > pu ? 1 : R[i].c < pl ? -1 : d; dir[i] = d; line[i] = d === 1 ? fl : fu;
  }
  return {dir, line};
}
/* Closed hourly bars from Coinbase's public candles (hours with no trades are missing), oldest first, plus the bar open right now (its open is the fill price of a signal made at the last close).
   getJson(url) and REST are passed in (feed.js has both). nowMs and the 250 ms pause between calls are injectable for tests. */
async function fetchHourly(getJson, REST, coin, nBars = 700, nowMs = Date.now(), pauseMs = 250) {
  const H = 3600, end = Math.floor(nowMs / 1000 / H) * H, out = new Map(), iso = s => new Date(s * 1000).toISOString();
  for (let from = end - nBars * H; from < end; from += 300 * H) { const to = Math.min(end, from + 300 * H), r = await getJson(`${REST}/products/${coin}/candles?granularity=3600&start=${iso(from)}&end=${iso(to)}`); for (const c of r) if (c[0] < end) out.set(c[0], {t: c[0], l: +c[1], h: +c[2], o: +c[3], c: +c[4]}); if (pauseMs) await new Promise(res => setTimeout(res, pauseMs)); }
  const cur = await getJson(`${REST}/products/${coin}/candles?granularity=3600&start=${iso(end)}&end=${iso(end + H)}`);
  const now = cur.find(c => c[0] === end);   // pick this hour by its time: Coinbase can also return an empty row for the next hour, listed first
  return {closed: [...out.values()].sort((a, b) => a.t - b.t), open: now ? {t: now[0], l: +now[1], h: +now[2], o: +now[3], c: +now[4]} : null};
}
module.exports = {supertrend, fetchHourly};
