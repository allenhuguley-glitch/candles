"use strict";
/* Donchian paper lane: made-up daily candles and a fake exchange (no network). Fixtures fail on a lane that looks ahead, double-counts a day, ignores the Bitcoin filter or hides stale fills. */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync} = require("child_process");
const {createDonchian, decide} = require("./../donchian");
let pass = true; const check = (n, ok, d) => { if (!ok) pass = false; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${ok || !d ? "" : "  " + d}`); };
const DAY = 864e5, T = s => Date.parse(s);
const mkdir = () => fs.mkdtempSync(path.join(os.tmpdir(), "cc-donchian-"));
// candles for `n` days ending with the day that STARTS at `lastStart`; close(i, daysFromEnd) -> price
const candles = (lastStart, n, close) => { const out = []; for (let k = n - 1; k >= 0; k--) { const t = lastStart - k * DAY, c = close(k), o = k === 0 && false ? c : c; out.push([t / 1000, c * 0.995, c * 1.005, o, c, 1000]); } return out.reverse().reverse(); };
function world(nowIso, {btc, x, ask = 111, bid = 89}) {
  const todayStart = Math.floor(T(nowIso) / DAY) * DAY;   // today's candle is in progress and must be ignored
  const data = {"BTC-USD": candles(todayStart, 300, btc), "X-USD": candles(todayStart, 300, x)};
  return async url => {
    if (/\/products$/.test(url)) return [{id: "BTC-USD", base_currency: "BTC", quote_currency: "USD", status: "online"}, {id: "X-USD", base_currency: "X", quote_currency: "USD", status: "online"}, {id: "USDC-USD", base_currency: "USDC", quote_currency: "USD", status: "online"}];
    const m = url.match(/products\/([A-Z-]+)\/candles/); if (m) { if (!data[m[1]]) throw new Error("no " + m[1]); return data[m[1]].slice().reverse(); }
    if (/ticker/.test(url)) return {bid: String(bid), ask: String(ask), price: "100"};
    throw new Error("unexpected " + url);
  };
}
const logs = []; const mk = (dir, getJson, nowIso) => createDonchian({}, {dir, log: m => logs.push(m), getJson, now: () => T(nowIso), sleep: async () => {}});
const rows = (dir, f) => { const L = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"); const h = L[0].split(","); return L.slice(1).map(l => Object.fromEntries(l.split(",").map((v, i) => [h[i], v]))); };
const rising = k => 100 + (300 - k) * 0.5, flatThenJump = k => (k >= 2 ? 100 : 110);   // k = days before the in-progress day: k=0 is today (ignored), k=1 is the last closed day

(async () => {
  // decide(): pure rule
  const base = Array.from({length: 40}, (_, i) => ({t: i * DAY, h: 101, l: 99, c: 100})), up = base.concat([{t: 40 * DAY, h: 112, l: 100, c: 110}]);
  check("rule: close above the 20-day high buys; not held and BTC below its average does not", decide(up, false, true) === "buy" && decide(up, false, false) === "hold");
  check("rule: held, close above the 10-day low holds; below it sells; BTC filter off sells", decide(up, true, true) === "hold" && decide(base.concat([{t: 40 * DAY, h: 100, l: 90, c: 95}]), true, true) === "sell" && decide(up, true, false) === "sell");
  check("rule: the breakout level excludes the day being tested (a day cannot break its own high)", decide(base.concat([{t: 40 * DAY, h: 101, l: 99, c: 101}]), false, true) === "hold");

  // day 1: breakout on the last closed day, BTC rising -> buy at the live ask
  const dir = mkdir(), now1 = "2026-12-01T00:20:00Z";
  let dc = mk(dir, world(now1, {btc: rising, x: flatThenJump}), now1); await dc.maybeRun();
  let st = JSON.parse(fs.readFileSync(path.join(dir, "donchian-state.json"), "utf8"));
  check("lane: breakout day buys X at the live ask (111), not at the close (110); stablecoin ignored", st.held["X-USD"] && st.held["X-USD"].fill === 111 && st.held["X-USD"].close === 110 && st.held["X-USD"].src === "ticker" && !st.held["USDC-USD"], JSON.stringify(st));
  check("lane: a steadily rising coin without a close above the prior 20-day high is not bought (BTC)", !st.held["BTC-USD"]);
  await dc.maybeRun(); check("lane: running again the same day does nothing (one days row)", rows(dir, "donchian-days.csv").length === 1);

  // day 2: X falls through its 10-day low -> sell at the live bid, trade row written with both nets
  const now2 = "2026-12-02T00:20:00Z";
  dc = mk(dir, world(now2, {btc: rising, x: k => (k >= 2 ? (k === 2 ? 110 : 100) : 90), bid: 89}), now2); await dc.maybeRun();
  const tr = rows(dir, "donchian-trades.csv").find(r => r.coin === "X-USD");
  check("lane: sell on the next day at the live bid; reason donchian_low", tr && tr.exit_fill === "89" && tr.exit_reason === "donchian_low" && tr.days === "1", JSON.stringify(tr));
  check("lane: nets: close-based after 1.4 and real-fill after 1.8", tr && Math.abs(+tr["net_close_1.4_pct"] - ((90 / 110 - 1) * 100 - 1.4)) < 0.01 && Math.abs(+tr["net_fill_1.8_pct"] - ((89 / 111 - 1) * 100 - 1.8)) < 0.01, JSON.stringify(tr));

  // Bitcoin filter: BTC falling below its 200-day average blocks entries and forces exits
  const dir2 = mkdir(); dc = mk(dir2, world(now1, {btc: k => 100 + k * 0.5 + (k === 0 ? 0 : 0), x: flatThenJump}), now1); await dc.maybeRun();
  check("lane: no buys while BTC is below its 200-day average", !Object.keys(JSON.parse(fs.readFileSync(path.join(dir2, "donchian-state.json"), "utf8")).held).length);
  const dir3 = mkdir(); fs.writeFileSync(path.join(dir3, "donchian-state.json"), JSON.stringify({lastDay: "2026-11-30", held: {"X-USD": {day: "2026-11-20", t: "2026-11-21T00:10:00Z", close: 100, fill: 101, src: "ticker"}}}));
  dc = mk(dir3, world(now2, {btc: k => 100 + k * 0.5, x: flatThenJump, bid: 109}), now2); await dc.maybeRun();
  const tf = rows(dir3, "donchian-trades.csv")[0]; check("lane: Bitcoin below its average sells an open position, reason btc_filter", tf && tf.exit_reason === "btc_filter", JSON.stringify(tf));

  // stale run (logger was off): closing prices are used and marked
  const dir4 = mkdir(), late = "2026-12-01T10:00:00Z"; dc = mk(dir4, world(late, {btc: rising, x: flatThenJump}), late); await dc.maybeRun();
  const s4 = JSON.parse(fs.readFileSync(path.join(dir4, "donchian-state.json"), "utf8")).held["X-USD"];
  check("lane: a run more than 6 h after the close uses the close and says src=close", s4 && s4.fill === 110 && s4.src === "close" && rows(dir4, "donchian-days.csv")[0].src === "close", JSON.stringify(s4));
  check("lane: a run before 00:10 UTC does not start", await (async () => { const d5 = mkdir(), early = "2026-12-01T00:05:00Z"; const c5 = mk(d5, world(early, {btc: rising, x: flatThenJump}), early); await c5.maybeRun(); return !fs.existsSync(path.join(d5, "donchian-days.csv")); })());

  // scorecard runs and says TOO EARLY
  const out = execFileSync("node", [path.join(__dirname, "..", "replay", "donchian-score.js"), dir], {encoding: "utf8"});
  check("scorecard: prints the lane and a TOO EARLY verdict", /DONCHIAN 20\/10 \+ BTC>200d PAPER LANE: 2 days processed, 1 closed trades/.test(out) && /TOO EARLY/.test(out), out.slice(0, 300));
  console.log(pass ? "PASS  donchian lane fixtures" : "FAIL  donchian lane"); process.exit(pass ? 0 : 1);
})();
