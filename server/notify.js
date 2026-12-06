/* Phone alerts through ntfy (https://ntfy.sh). Off unless config.local.json has "ntfy": {"topic": "<long random name>"}.
   Sends the coin, flag type, move and price of a LIVE flag to the ntfy server. Never blocks the logger; failures are logged once per run of failures. */
function createNotifier(cfg, log, fetchImpl) {
  const n = (cfg && cfg.ntfy) || {}, topic = String(n.topic || "").trim();
  if (!topic) return {enabled: false, onFlag() { return false; }, async send() { return false; }};
  const server = String(n.server || "https://ntfy.sh").replace(/\/+$/, ""), levels = new Set(n.levels || ["conf"]), coolS = n.cooldownS == null ? 120 : +n.cooldownS;
  const doFetch = fetchImpl || fetch, last = {}; let failing = false;
  async function send(title, body, tags, priority) {
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
      const r = await doFetch(`${server}/${encodeURIComponent(topic)}`, {method: "POST", body, signal: ctl.signal, headers: Object.assign({Title: title, Tags: tags, "User-Agent": "coin-candles-logger"}, priority ? {Priority: priority} : {})});
      clearTimeout(t);
      if (!r.ok) throw new Error("HTTP " + r.status);
      failing = false; return true;
    } catch (e) { if (!failing) log("ntfy alert failed: " + e.message + " (further failures are not repeated until one works)"); failing = true; return false; }
  }
  function onFlag(e, live) {
    if (!live || e.near || e.move || !levels.has(e.lvl)) return false;
    const key = e.prod + ":" + e.lvl, t = e.w / 1000;
    if (last[key] != null && t - last[key] < coolS) return false;
    last[key] = t;
    const name = e.prod.replace(/-USD$/, ""), kind = e.lvl === "conf" ? "CONFIRMED" : "EARLY";
    send(`${name} ${kind} flag`, `${name} ${kind} up ${e.mv.toFixed(2)}% at $${e.p} - ${e.buy}% buys`, e.lvl === "conf" ? "chart_with_upwards_trend" : "eyes");
    return true;
  }
  return {enabled: true, onFlag, send};
}
module.exports = {createNotifier};
