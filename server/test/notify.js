/* ntfy alerts: only live real flags of the chosen levels, one per coin and level per cooldown, off without a topic, a failing server never throws. */
const {createNotifier} = require("../notify");
const calls = [], ok = async (u, o) => { calls.push({u, o}); return {ok: true}; };
const f = (lvl, w, x = {}) => Object.assign({prod: "RITUAL-USD", lvl, w, p: 0.25, mv: 2.5, buy: 80}, x);
let pass = true; const check = (n, c) => { if (!c) { pass = false; console.log("FAIL  " + n); } };
(async () => {
  check("off without topic", !createNotifier({}, () => {}, ok).enabled);
  const n = createNotifier({ntfy: {topic: "abc"}}, () => {}, ok);
  check("conf sends", n.onFlag(f("conf", 1000000), true) === true);
  check("early skipped by default", n.onFlag(f("early", 1000000), true) === false);
  check("cooldown", n.onFlag(f("conf", 1060000), true) === false);
  check("after cooldown", n.onFlag(f("conf", 1200000), true) === true);
  check("not live", n.onFlag(f("conf", 9000000), false) === false);
  check("near/move skipped", n.onFlag(f("conf", 9000000, {near: true}), true) === false && n.onFlag(f("conf", 9000000, {move: true}), true) === false);
  await new Promise(r => setTimeout(r, 10));
  check("two posts to topic url", calls.length === 2 && calls[0].u === "https://ntfy.sh/abc" && /RITUAL CONFIRMED up 2.50%/.test(calls[0].o.body));
  const logs = [], bad = createNotifier({ntfy: {topic: "abc", levels: ["early", "conf"]}}, m => logs.push(m), async () => { throw new Error("down"); });
  bad.onFlag(f("early", 1), true); bad.onFlag(f("conf", 1, {prod: "FIGHT-USD"}), true); await new Promise(r => setTimeout(r, 10));
  check("failure logged once", logs.length === 1);
  console.log(pass ? "PASS  ntfy alerts: live real flags only, cooldown, off without topic, failures contained" : "FAIL  ntfy");
  process.exit(pass ? 0 : 1);
})();
