"use strict";
/* book.js and replay/threecandle.js on made-up data. A planted signal must be found; pure noise must not show one; a book that is the signal must be found only when it is in the model. */
const fs = require("fs"), os = require("os"), path = require("path"), {execFileSync} = require("child_process");
const {summarize, createBook, HEAD} = require("../book");
let pass = true; const check = (n, ok, d) => { if (!ok) pass = false; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${ok || !d ? "" : "  " + d}`); };
const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), "cc-3c-"));
// ---- book.js
const c = summarize({bids: [["100", "2"], ["99.95", "3"], ["99.5", "10"]], asks: [["100.1", "1"], ["100.2", "5"], ["101.5", "9"]]});
check("book: best bid/ask, sizes, and dollars within 10/25/50/100 bps of the middle", c && c[0] === 100 && c[1] === 100.1 && c[4] === 499.85 && c[5] === 100.1 && c[6] === 499.85 && c[7] === 601.1 && c[12] === 3, JSON.stringify(c));
check("book: an empty side gives no row", summarize({bids: [], asks: [["1", "1"]]}) === null);
(async () => {
  const dir = mk(), t0 = Date.parse("2026-12-02T10:00:03Z"); let calls = 0;
  const bk = createBook({coins: ["X-USD", "Y-USD"]}, {dir, log: () => {}, now: () => t0, getJson: async url => { calls++; if (/Y-USD/.test(url)) throw new Error("down"); return {bids: [["10", "5"]], asks: [["10.01", "4"]]}; }});
  await bk.snap(); await bk.snap();
  const L = fs.readFileSync(path.join(dir, "book-2026-12-02.csv"), "utf8").trim().split("\n");
  check("book: one row per coin per minute, a failing coin is skipped, the same minute is not taken twice", L[0] === HEAD && L.length === 2 && L[1].startsWith("2026-12-02T10:00:00Z,X-USD,10,10.01") && calls === 2, L.join("|"));
  const ld = mk(), late = createBook({coins: ["X-USD"]}, {dir: ld, log: () => {}, now: () => t0 + 30000, getJson: async () => { throw new Error("must not be called"); }}); await late.snap();
  check("book: a snapshot is only taken in the first 20 seconds of a minute", fs.readdirSync(ld).length === 0);

  // ---- threecandle.js: coin S has a signal (high buy share this minute -> +0.6% over the next minutes), coin N is noise
  const build = (signal, bookSig, flowSig) => { const d = mk(), HDR = "time_utc,prod,open,high,low,close,trades,buy_pct,fast,building"; let seed = 11, seed2 = 987654; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, rnd2 = () => (seed2 = (seed2 * 48271) % 2147483647) / 2147483647;   // consecutive draws of one LCG are functionally linked, so the hidden flag gets its own generator
    const start = Date.parse("2026-11-01T00:00:00Z"), rowsBy = {}, bookBy = {}, flowBy = {};
    for (const prod of ["S-USD", "N-USD"]) { let px = 100, pend = 0; for (let m = 0; m < 4 * 1440; m++) { const buy = 20 + Math.floor(rnd() * 60), trig = buy > 70, hid = rnd2() > 0.8, sg = rnd2() > 0.5 ? 1 : -1; let step = (rnd() - 0.5) * 0.2 + pend; pend = 0; const o = px; px *= 1 + step / 100;
        const iso = t => new Date(t).toISOString().replace(".000", ""), day = iso(start + m * 60000).slice(0, 10); (rowsBy[day] = rowsBy[day] || [HDR]).push(`${iso(start + m * 60000)},${prod},${o},${Math.max(o, px)},${Math.min(o, px)},${px},${20 + Math.floor(rnd() * 30)},${buy},0,0`);
        const sig = prod === "S-USD" && ((signal && trig) || ((bookSig || flowSig) && hid)); if (sig) pend = ((bookSig || flowSig) ? sg : 1) * 0.6;   // the move happens in the minute AFTER the one just logged
        if (flowSig) { const hit = prod === "S-USD" && hid, bu = hit && sg > 0 ? 1000 : 100, se = hit && sg < 0 ? 1000 : 100, dd = iso(start + m * 60000); (flowBy[dd.slice(0, 10)] = flowBy[dd.slice(0, 10)] || ["time_utc,prod,n,buy_usd,sell_usd,b10,s10,n10,b30,s30,max_usd,avg_usd,gap_s,r10_pct"]).push(`${dd},${prod},10,${bu * 5},${se * 5},${bu},${se},3,${bu},${se},50,40,2,0`); }
        if (bookSig) { const bd = day2 => day2, bt = iso(start + (m + 1) * 60000), hit = prod === "S-USD" && hid, bb = hit && sg > 0 ? 1000 : 100, aa = hit && sg < 0 ? 1000 : 100; (bookBy[bt.slice(0, 10)] = bookBy[bt.slice(0, 10)] || [HEAD]).push(`${bt},${prod},${px},${px * 1.0001},5,5,${bb},${aa},${bb},${aa},${bb},${aa},${bb},${aa},20`); } } }
    for (const [day, r] of Object.entries(rowsBy)) fs.writeFileSync(path.join(d, `minute-${day}.csv`), r.join("\n") + "\n");
    for (const [day, r] of Object.entries(flowBy)) fs.writeFileSync(path.join(d, `flow-${day}.csv`), r.join("\n") + "\n");
    for (const [day, r] of Object.entries(bookBy)) fs.writeFileSync(path.join(d, `book-${day}.csv`), r.join("\n") + "\n"); return d; };
  const run = d => execFileSync("node", [path.join(__dirname, "..", "replay", "threecandle.js"), d, "--fee", "1.4", "--only", "S-USD,N-USD"], {encoding: "utf8"});
  const ic = (out, k) => { const m = out.match(new RegExp("next " + k + " min: IC ([+-][0-9.]+)")); return m ? +m[1] : NaN; };
  const dS = build(true), oS = run(dS), dN = build(false), oN = run(dN);
  check("threecandle: a planted next-minute signal is found (IC well above the noise band)", ic(oS, 1) > 0.15, oS.split("\n").filter(l => /next 1 min/.test(l)).join("|"));
  check("threecandle: pure noise shows no signal (IC inside 2x the printed noise band)", Math.abs(ic(oN, 1)) < 0.06 && Math.abs(ic(oN, 3)) < 0.06, oN.split("\n").filter(l => /next/.test(l)).join("|"));
  const dB = build(false, true), oB = run(dB), sec = oB.split("==== ORDER BOOK")[1] || "", parts = sec.split("SAME MINUTES, minute + order-book features");
  check("threecandle: a hidden signal that only the order book shows is missed without the book and found with it", parts.length === 2 && ic(parts[0], 1) < 0.05 && ic(parts[1], 1) > 0.15, `without ${ic(parts[0] || "", 1)} with ${ic(parts[1] || "", 1)}`);
  const dF = build(false, false, true), oF = run(dF), fsec = oF.split("==== ORDER FLOW")[1] || "", fparts = fsec.split("SAME MINUTES, minute + order-flow features");
  check("threecandle: a hidden signal that only the trade flow shows is missed without the flow and found with it", fparts.length === 2 && ic(fparts[0], 1) < 0.05 && ic(fparts[1], 1) > 0.15, `without ${ic(fparts[0] || "", 1)} with ${ic(fparts[1] || "", 1)}`);
  // flow.js on a hand-made trade page: exact numbers (one duplicate trade id is counted once)
  const cd = mk(), od = mk(); fs.mkdirSync(path.join(cd, "Q-USD")); const M = Math.floor(Date.parse("2026-12-02T10:00:00Z") / 1000);
  fs.writeFileSync(path.join(cd, "Q-USD", "p-1.csv"), [[1, M + 10, 10, 2, "buy"], [2, M + 55, 10, 1, "sell"], [2, M + 55, 10, 1, "sell"], [3, M + 58, 11, 1, "buy"]].map(r => r.join(",")).join("\n") + "\n");
  execFileSync("node", [path.join(__dirname, "..", "history", "flow.js"), "--cache", cd, "--out", od], {encoding: "utf8"});
  const fl = fs.readFileSync(path.join(od, "flow-2026-12-02.csv"), "utf8").trim().split("\n");
  check("flow.js: counts, dollars bought/sold, last 10 s, biggest trade, gap and last-10-s price change are exact", fl[1] === "2026-12-02T10:00:00Z,Q-USD,3,31,10,11,10,2,11,10,20,13.67,2,10", fl[1]);
  check("threecandle: says the order book is not there yet when no book files exist", /Order book: 0 coin-minutes/.test(oN));
  console.log(pass ? "PASS  book and three-candle fixtures" : "FAIL  book and three-candle"); process.exit(pass ? 0 : 1);
})();
