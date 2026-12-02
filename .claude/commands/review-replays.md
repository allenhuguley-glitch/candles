---
description: Fetch the logs branch and run every read-only replay, then summarize
---
Run `server/replay/review.sh` (it fetches the `logs` branch, checks the run hours, and runs runlen, breadth, spread and meter4h). Read-only: it changes nothing in the repo. Don't push, commit or tune anything.

Then report, short and in plain words:
1. The run-hours check: are there minute rows between 05Z and 13Z, and what does that say about always-on?
2. The "progress to adoption" tables: which candidates are closest, and what each still lacks (episodes, 2nd day, half-by-half).
3. What changed since the last review, if you remember it. One day of data does not make a pattern; don't call anything a rule.
