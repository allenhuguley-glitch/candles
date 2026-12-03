/* Coin chips are hidden by default (every coin shows); a setting brings them back; release notes have their own button. */
const path = require("path");
(async () => {
  const {chromium} = require("playwright");
  const b = await chromium.launch(), p = await b.newPage(), errs = [];
  p.on("pageerror", e => errs.push(e.message));
  await p.addInitScript(() => { if (!localStorage.getItem("cc.settings.v1")) localStorage.setItem("cc.settings.v1", JSON.stringify({products: ["BTC-USD", "ETH-USD", "SOL-USD"]})); });
  await p.goto("file://" + path.resolve(__dirname, "../../index.html")); await p.waitForTimeout(500);
  const r = {};
  r.hiddenByDefault = await p.evaluate(() => { paint(); return document.getElementById("strip").hidden && !document.querySelector("#strip .chip") && getComputedStyle(document.getElementById("strip")).display === "none"; });   // really not displayed, not just the attribute
  r.allShown = await p.evaluate(() => { hiddenBy.rank = ["ETH-USD"]; hiddenBy.meters = ["BTC-USD"]; return cfg.products.every(x => vis(x, "rank") && vis(x, "meters")); });
  await p.click("#gear");
  r.notesNotInline = await p.evaluate(() => !/2\.9\.1:/.test(document.getElementById("s-ver").textContent) && /Version 2\.9\.1/.test(document.getElementById("s-ver").textContent));
  await p.click("#s-notes");
  r.notes = await p.evaluate(() => document.getElementById("notes").classList.contains("open") && /Rank tab/.test(document.getElementById("n-body").textContent) && /chips across the top/.test(document.getElementById("n-body").textContent));
  await p.click("#n-close");
  r.notesClosed = await p.evaluate(() => !document.getElementById("notes").classList.contains("open") && document.getElementById("sheet").classList.contains("open"));
  await p.selectOption("#s-chips", "1"); await p.click("#s-save");
  r.chipsOn = await p.evaluate(() => !document.getElementById("strip").hidden && document.querySelectorAll("#strip .chip").length === 3 && !vis("ETH-USD", "rank"));
  r.chipWidth = await p.evaluate(() => {      // a DUMP flag on a chip must not make it far wider than its neighbours
    const st = S["BTC-USD"]; st.dump = {t: nowS() - 20, mv: 4.2, sell: 90, p: st.price || 1}; dirty.strip = true; renderStrip();
    const w = [...document.querySelectorAll("#strip .chip")].map(c => c.getBoundingClientRect().width); return Math.max(...w) <= 195 && w.length === 3;
  });
  await p.click("#gear"); await p.selectOption("#s-chips", "0"); await p.click("#s-save");
  r.chipsOff = await p.evaluate(() => document.getElementById("strip").hidden && cfg.products.every(x => vis(x, "rank")));
  console.log(JSON.stringify(r));
  const ok = Object.values(r).every(Boolean) && !errs.length;
  console.log((ok ? "PASS" : "FAIL") + "  Chips hidden by default, setting brings them back, release notes in their own sheet" + (errs.length ? "  " + errs.join("; ") : ""));
  await b.close(); process.exit(ok ? 0 : 1);
})();
