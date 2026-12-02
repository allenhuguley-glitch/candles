"use strict";
/* Checks that server/engine.js finds exactly the same flags as the real app (index.html) on the same recorded trades.
   Usage: node server/test/parity.js file1.json [file2.json ...]
   Each file: [{t (seconds), p, size, side ("buy"/"sell" = taker)}] oldest first. Needs Playwright (chromium) installed. */
const fs = require("fs"), path = require("path");
const {createEngine} = require("../engine");

async function main() {
  const files = process.argv.slice(2); if (!files.length) { console.log("give at least one trades file"); process.exit(2); }
  const {chromium} = require("playwright");
  const b = await chromium.launch(), p = await b.newPage(), errs = [];
  p.on("pageerror", e => errs.push(e.message));
  await p.addInitScript(() => localStorage.setItem("cc.settings.v1", JSON.stringify({products: ["BTC-USD"]})));
  await p.goto("file://" + path.resolve(__dirname, "../../index.html")); await p.waitForTimeout(500);
  let bad = 0;
  for (const f of files) {
    const T = JSON.parse(fs.readFileSync(f)).sort((a, c) => a.t - c.t), name = path.basename(f, ".json");
    const app = await p.evaluate(T => {
      FLAGS.length = 0; const key = "PAR-USD", st = newState(); st.prod = key; S[key] = st; st.first = T[0].t;
      let next = T[0].t + 1;
      for (const x of T) {
        while (next <= x.t) { warmMeters(st, next); next += 1; }
        updateState(st, {price: x.p, size: x.size, side: x.side, decimals: 6, bid: 0, ask: 0}, x.t);
      }
      return FLAGS.map(e => ({lvl: e.lvl, p: e.p, mv: e.mv, buy: e.buy, bl: e.bl}));
    }, T);
    const srv = []; const eng = createEngine({onFlag: e => srv.push({lvl: e.lvl, p: e.p, mv: e.mv, buy: e.buy, bl: e.bl})});
    let next = T[0].t + 1;
    for (const x of T) { while (next <= x.t) { eng.tick(next, false); next++; } eng.ingest("PAR-USD", {t: x.t, p: x.p, size: x.size, side: x.side}, false); }
    const same = app.length === srv.length && app.every((a, i) => JSON.stringify(a) === JSON.stringify(srv[i]));
    console.log(`${same ? "SAME" : "DIFFERENT"}  ${name}: app ${app.length} flags, server ${srv.length} flags (${T.length} trades)`);
    if (!same) { bad++; for (let i = 0; i < Math.max(app.length, srv.length); i++) if (JSON.stringify(app[i]) !== JSON.stringify(srv[i])) { console.log("  first difference at", i, "app", JSON.stringify(app[i]), "server", JSON.stringify(srv[i])); break; } }
  }
  await b.close(); if (errs.length) console.log("page errors:", errs.slice(0, 3)); process.exit(bad ? 1 : 0);
}
main();
