#!/usr/bin/env node
"use strict";
/* Merge several backfill folders (one per coin) into one logs-style folder, so the replays and the scorecard can read them together.
   Read-only on the inputs. Usage: node server/history/merge.js <into folder> <backfill folder> [<backfill folder> ...]
   flags.csv, flags-open.csv, dumps.csv, near-misses.csv, missed-moves.csv: rows concatenated and sorted by time.  minute-<date>.csv: concatenated per day. */
const fs = require("fs"), path = require("path");
const [into, ...ins] = process.argv.slice(2);
if (!into || !ins.length) { console.error("usage: node merge.js <into folder> <backfill folder> [...]"); process.exit(1); }
const R = x => path.resolve(x), within = (a, b) => { const r = path.relative(a, b); return r === "" || (!r.startsWith("..") && !path.isAbsolute(r)); };   // b is a, or inside a
for (const d of ins) if (within(R(d), R(into)) || within(R(into), R(d))) { console.error(`refusing: "${into}" and input "${d}" overlap (the destination is wiped first)`); process.exit(1); }
fs.rmSync(into, {recursive: true, force: true}); fs.mkdirSync(into, {recursive: true});
const files = new Map();                                       // name -> {head, rows}
for (const d of ins) for (const f of fs.readdirSync(d).filter(n => /\.csv$/.test(n) && !/^(rules-history|heartbeat|signals|paper-trades)/.test(n))) {
  const L = fs.readFileSync(path.join(d, f), "utf8").split("\n").filter(Boolean); if (!L.length) continue;
  const e = files.get(f) || {head: L[0], rows: []};
  if (e.head !== L[0]) { console.error(`header differs in ${d}/${f}: skipped`); continue; }
  e.rows.push(...L.slice(1)); files.set(f, e);
}
for (const [f, e] of files) { e.rows.sort(); fs.writeFileSync(path.join(into, f), e.head + "\n" + e.rows.join("\n") + "\n"); }
console.log(`Merged ${ins.length} folders into ${into}: ${[...files.keys()].filter(f => !/^minute-/.test(f)).map(f => f + " " + files.get(f).rows.length).join(", ")}; ${[...files.keys()].filter(f => /^minute-/.test(f)).length} minute files`);
