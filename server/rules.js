"use strict";
/* Rules registry. rules.json names the set of calculation rules in force ("r1"); every flag, signal and paper-trade row is stamped with it,
   and rules-history.csv records each change. This module also fingerprints the actual numbers (engine constants + the paper and fees
   settings), so a number changed by hand without a new set is noticed and reported instead of silently mixing two rule versions. */
const fs = require("fs"), path = require("path"), crypto = require("crypto");

function load(cfg) {
  let reg = null;
  try { reg = JSON.parse(fs.readFileSync(path.join(__dirname, "rules.json"), "utf8")); } catch (e) { /* reported below */ }
  const fingerprint = crypto.createHash("sha1").update(JSON.stringify({engine: require("./engine").PARAMS, paper: cfg.paper || {}, fees: cfg.fees || {}})).digest("hex").slice(0, 10);
  const set = reg && reg.current, entry = reg && reg.sets && reg.sets[set];
  const problems = [];
  if (!reg) problems.push("rules.json is missing or unreadable");
  else if (!entry) problems.push(`rules.json says current set '${set}' but no such set is listed`);
  else for (const c of entry.components || []) if (!(reg.components || {})[c]) problems.push(`set ${set} names component ${c} that is not described in rules.json`);
  return {set: entry ? set : "unregistered", fingerprint, components: entry ? (entry.components || []).join(" ") : "", note: entry ? entry.note || "" : "", problems};
}

// Append to rules-history.csv when the set or its fingerprint differs from the last row. Returns what was written (or null) so the logger can say so.
function record(store, rules) {
  let last = null;
  try { const rows = fs.readFileSync(store.file("rules-history.csv"), "utf8").split("\n").filter(Boolean).slice(1); if (rows.length) last = rows[rows.length - 1].split(","); } catch (e) { /* first run */ }
  let change = null;
  if (!last) change = "first_record";
  else if (last[1] !== rules.set) change = "new_set";
  else if (last[2] !== rules.fingerprint) change = "WARNING_numbers_changed_without_new_set";
  if (!change) return null;
  store.appendRules({t: Date.now() / 1000, rules: rules.set, fingerprint: rules.fingerprint, components: rules.components, change, note: rules.note});
  return change;
}
module.exports = {load, record};
