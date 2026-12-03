/* DUMP flag in the app: a quick heavy sell-off flags and vibrates (live only); calm trading and a buy burst do not. */
const path = require("path");
(async () => {
  const {chromium} = require("playwright");
  const b = await chromium.launch(), p = await b.newPage(), errs = [];
  p.on("pageerror", e => errs.push(e.message));
  await p.addInitScript(() => { localStorage.setItem("cc.settings.v1", JSON.stringify({products: ["BTC-USD"]})); window.__v = []; Object.defineProperty(navigator, "vibrate", {value: pat => { window.__v.push(pat); return true; }, configurable: true}); });
  await p.goto("file://" + path.resolve(__dirname, "../../index.html")); await p.waitForTimeout(500);
  const r = await p.evaluate(() => {
    const out = {};
    const run = (name, live, side, step) => {
      const key = name + "-USD", st = newState(); st.prod = key; S[key] = st; window.__v.length = 0;
      let t = nowS() - (live ? 250 : 4000), px = 100; st.first = t;
      const tr = (dt, sz, sd, mul) => { t += dt; px *= mul; updateState(st, {price: px, size: sz, side: sd, decimals: 4, bid: 0, ask: 0}, t); };
      for (let i = 0; i < 200; i++) tr(1.2, 1, i % 2 ? "buy" : "sell", i % 2 ? 1.0001 : 0.9999);   // calm
      for (let i = 0; i < 12; i++) tr(1, 40, side, step);                                                 // burst
      st.price = px;                                                                                  // the live feed sets st.price; this test feeds updateState directly
      const html = pumpHtml(st, t), since = dumpSince(st);
      out[name] = {flag: !!dumpNow(st, t), vib: window.__v.length};
      if (name === "LIVE") {                                                                        // badge: age, price now vs the flag price, goes stale when old or when price is back above the flag
        out.badge = {fresh: /DUMP[\s\S]*s ago · now -?\d/.test(html) && !/STALE/.test(html) && !dumpStale(st, t) && since <= 0};
        out.badge.old = dumpStale(st, t + 61) && /STALE/.test(pumpHtml(st, t + 61)) ? true : false;
        px *= 1.05; st.price = px; updateState(st, {price: px, size: 1, side: "buy", decimals: 4, bid: 0, ask: 0}, t + 1);
        out.badge.back = dumpStale(st, t + 1) && /STALE/.test(pumpHtml(st, t + 1)) && dumpSince(st) > 0;
      }
    };
    run("LIVE", true, "sell", 0.9985); run("OLD", false, "sell", 0.9985); run("BUY", true, "buy", 1.0015); run("MILD", true, "sell", 0.99995);
    return out;
  });
  console.log(JSON.stringify(r));
  const ok = r.badge && r.badge.fresh && r.badge.old && r.badge.back && r.LIVE.flag && r.LIVE.vib === 1 && r.OLD.flag && r.OLD.vib === 0 && !r.BUY.flag && !r.MILD.flag && !errs.length;
  console.log(ok ? "PASS  DUMP flags a quick heavy sell-off, vibrates only when live, ignores buys and mild drift" : "FAIL  DUMP " + JSON.stringify(r) + errs.join(";"));
  await b.close(); process.exit(ok ? 0 : 1);
})();
