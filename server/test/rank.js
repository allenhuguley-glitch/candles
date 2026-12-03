/* Rank tab in the app: one row per watched coin with a 35 s lean meter, strongest buying first, hidden coins left out. */
const path = require("path");
(async () => {
  const {chromium} = require("playwright");
  const b = await chromium.launch(), p = await b.newPage(), errs = [];
  p.on("pageerror", e => errs.push(e.message));
  await p.addInitScript(() => { localStorage.setItem("cc.settings.v1", JSON.stringify({products: ["BTC-USD", "ETH-USD", "SOL-USD"]})); });
  await p.goto("file://" + path.resolve(__dirname, "../../index.html")); await p.waitForTimeout(500);
  const r = await p.evaluate(() => {
    const now = nowS(), feed = (prod, side, mul, buyEvery) => {
      const st = newState(); st.prod = prod; S[prod] = st; let t = now - 60, px = 100; st.first = t;
      for (let i = 0; i < 90; i++) { t += 0.6; px *= mul; updateState(st, {price: px, size: 1, side: buyEvery && i % buyEvery === 0 ? (side === "buy" ? "sell" : "buy") : side, decimals: 2, bid: 0, ask: 0}, t); }
      st.price = px;
    };
    feed("BTC-USD", "sell", 0.9996); feed("ETH-USD", "buy", 1.0004); feed("SOL-USD", "buy", 1.00001, 2);
    showTab("rank"); paint();
    const rows = [...document.querySelectorAll("#rankList .rk")].map(x => x.querySelector(".rn").textContent.trim());
    const vals = [...document.querySelectorAll("#rankList .rv")].map(x => parseFloat(x.textContent));
    return {rows, vals, tab: !!document.querySelector('nav button[data-tab="rank"]'), active: document.getElementById("tab-rank").classList.contains("active")};
  });
  console.log(JSON.stringify(r));
  let ok = r.tab && r.active && r.rows.length === 3 && r.rows[0].startsWith("ETH") && r.rows[2].startsWith("BTC") && r.vals[0] > r.vals[1] && r.vals[1] > r.vals[2] && !errs.length;
  console.log((ok ? "PASS" : "FAIL") + "  Rank tab: one row per coin, strongest buying first" + (errs.length ? "  " + errs.join("; ") : ""));
  await b.close(); process.exit(ok ? 0 : 1);
})();
