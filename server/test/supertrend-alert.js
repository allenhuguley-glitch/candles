"use strict";
/* supertrend-alert.js with a fake Coinbase and a fake clock. First look = baseline (no alert); a flip on the forming hour sends exactly one message marked provisional; the same 10-minute slot is not repeated;
   buy-only coins ignore a sell; after a gap the change is sent marked LATE; failing fetches retry and send nothing; ntfy gets a high-priority post to the topic. */
const fs = require("fs"), os = require("os"), path = require("path");
const {createSupertrendAlert} = require("../supertrend-alert"), {createNotifier} = require("../notify");
let pass = true; const check = (n, ok, d) => { if (!ok) { pass = false; console.log("FAIL  " + n + (d ? "  " + d : "")); } };
const H = 3600, T0 = Date.parse("2026-12-06T00:00:00Z") / 1000;
// price path per coin by hour index: calm decline for 300 bars, then rise; a second leg down after FLIP2
const path_ = (kind, hours) => { const out = []; let px = 100; for (let i = 0; i < hours; i++) { const o = px; let r = kind === "A" ? (i < 300 ? 0.998 : i < 340 ? 1.012 : 0.985) : (i < 300 ? 0.998 : i < 340 ? 1.012 : 0.985); r += ((i * 7919) % 13 - 6) / 20000; px *= r; out.push([T0 - 450 * H + i * H, Math.min(o, px) * 0.999, Math.max(o, px) * 1.001, o, px, 10]); } return out; };
const ALL = {"AAA-USD": path_("A", 480), "BBB-USD": path_("B", 480)};
const fake = (nowSec, hide = 0, fail = false) => async url => { if (fail) throw new Error("HTTP 500"); const m = /products\/([A-Z-]+)\/candles\?granularity=3600&start=([^&]+)&end=(.+)$/.exec(url), s = Date.parse(m[2]) / 1000, e = Date.parse(m[3]) / 1000;
  return ALL[m[1]].filter(c => c[0] >= s && c[0] < e && c[0] + H <= nowSec - hide * H + H).reverse(); };   // `hide` hours of the newest data are not there yet
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sa-")), logs = [], sent = []; let clock = (T0 + 100 * H + 100) * 1000; const setHour = h => { clock = (T0 - 450 * H + h * H + 100) * 1000; };
  const mk = () => createSupertrendAlert({supertrend: {coins: {"AAA-USD": "both", "BBB-USD": "buy"}}}, {dir, log: m => logs.push(m), getJson: (...a) => fake(clock / 1000)(...a), send: async (t, b, tags, pr) => { sent.push({t, b, tags, pr}); return true; }, now: () => clock});
  // find the hours of the flips from the data itself
  const {supertrend} = require("../analyze/supertrend-core"), bars = ALL["AAA-USD"].map(c => ({t: c[0], h: c[2], l: c[1], c: c[4]})), {dir: dr} = supertrend(bars, 10, 3), flips = []; for (let i = 1; i < dr.length; i++) if (dr[i] && dr[i - 1] && dr[i] !== dr[i - 1]) flips.push({i, d: dr[i]});
  const up = flips.find(f => f.d === 1), down = flips.find(f => f.d === -1 && f.i > up.i);
  check("fixture has an up flip and a later down flip", !!up && !!down, JSON.stringify(flips));
  let a = mk(); setHour(up.i - 3); await a.maybeRun(); check("first look baselines both coins without any alert", sent.length === 0 && logs.some(l => /AAA-USD baseline/.test(l)));
  for (let h = up.i - 2; h <= up.i; h++) { setHour(h); await a.maybeRun(); }   // hour by hour; the forming bar `up.i` is the flip
  check("planted flip up: one BUY for AAA and one for BBB (buy mode)", sent.length === 2 && sent.every(s => /^BUY /.test(s.t)) && sent[0].pr === "high" && /chart_with_upwards/.test(sent[0].tags), JSON.stringify(sent));
  check("message is provisional, gives a price and is not marked late", /provisional/.test(sent[0].b) && /BUY near /.test(sent[0].b) && !/LATE/.test(sent[0].b), sent[0] && sent[0].b);
  await a.maybeRun(); check("same 10-minute slot is not repeated", sent.length === 2);
  clock += 10 * 60 * 1000; await a.maybeRun(); check("next slot with no change sends nothing new", sent.length === 2);
  let slots = 0; { const before = logs.length; clock += 10 * 60 * 1000; const r = await a.maybeRun(); slots = Array.isArray(r) ? 1 : 0; check("a check runs every 10 minutes (state.lastSlot advances)", a.state().lastSlot === Math.floor(clock / 1000 / 600) * 600, String(a.state().lastSlot)); }
  for (let h = up.i + 1; h < down.i; h++) { setHour(h); await a.maybeRun(); } sent.length = 0; setHour(down.i); await a.maybeRun();
  check("flip down: SELL for AAA (both) but nothing for BBB (buy only)", sent.length === 1 && /^SELL AAA/.test(sent[0].t) && /chart_with_downwards/.test(sent[0].tags), JSON.stringify(sent));
  // gap: a restarted alerter that last looked long ago (trend was up) reports the change, marked late
  fs.writeFileSync(path.join(dir, "supertrend-state.json"), JSON.stringify({lastSlot: 0, coins: {"AAA-USD": {lastBarT: bars[up.i].t, dir: 1, at: clock / 1000 - 20 * H}, "BBB-USD": {lastBarT: bars[up.i].t, dir: 1, at: clock / 1000 - 20 * H}}}));
  sent.length = 0; const b = mk(); setHour(down.i + 6); await b.maybeRun();
  check("after a gap: AAA reports the change marked LATE, BBB (buy only) stays quiet", sent.length === 1 && /^SELL AAA/.test(sent[0].t) && /LATE/.test(sent[0].b), JSON.stringify(sent));
  // failing fetch: nothing sent, retried the next minute
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sa2-")), s2 = []; let ok = false;
  const c = createSupertrendAlert({supertrend: {coins: {"AAA-USD": "both"}}}, {dir: dir2, log: () => {}, getJson: async (...x) => { if (!ok) throw new Error("HTTP 500"); return fake(clock / 1000)(...x); }, send: async (...x) => { s2.push(x); }, now: () => clock});
  setHour(up.i - 3); await c.maybeRun(); check("failed fetch sends nothing and does not mark the hour done", s2.length === 0 && c.state().lastSlot === 0);
  ok = true; clock += 60000; await c.maybeRun(); check("next minute retries and baselines", c.state().lastSlot > 0 && c.state().coins["AAA-USD"]);
  // ntfy posts to the topic with the priority header
  const posts = []; const n = createNotifier({ntfy: {topic: "tt"}}, () => {}, async (u, o) => { posts.push({u, o}); return {ok: true}; });
  await n.send("SELL AAA", "body", "tag", "high"); check("ntfy send posts to the topic with Priority high", posts.length === 1 && posts[0].u === "https://ntfy.sh/tt" && posts[0].o.headers.Priority === "high" && posts[0].o.headers.Title === "SELL AAA");
  check("ntfy send without a topic does nothing", (await createNotifier({}, () => {}).send("x", "y")) === false);
  console.log(pass ? "PASS  supertrend alerts: baseline, one message per flip, buy-only, late catch-up, retries, ntfy post" : "FAIL  supertrend alerts"); process.exit(pass ? 0 : 1);
})();
