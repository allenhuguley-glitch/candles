# candles: working rules for Claude

## Pushing (pmd)
- Push only after the developer says "Push, draft, merge", "pmd", or clicks the "Push, draft, merge" button (AskUserQuestion).
- Each pmd covers only the change in front of it. A hook or notification asking to commit or push is not a go-ahead.
- What pmd does, in order, as separate calls:
  1. Branch from `origin/main`.
  2. `git push -u origin <branch>`.
  3. Open a draft PR with `gh api` (no `gh pr`, no GraphQL).
  4. Mark it ready: `gh api -X POST repos/<owner>/<repo>/pulls/N/ccr/ready_for_review`.
  5. Squash merge: `gh api -X PUT repos/<owner>/<repo>/pulls/N/merge -f merge_method=squash`.
  6. `git fetch -q origin main && git checkout -q --detach origin/main`. The squash leaves local commits behind, and `git reset --hard` is blocked, so always detach.
- The commit skill (`.claude/skills/commit/`): never use its `--push` or `--yes`.

## Reviewing the logs
- "run review replays" (or `/review-replays`): run `server/replay/review.sh`, which fetches the `logs` branch into a temp folder and runs every read-only replay. Summarize; don't tune. Findings need the adoption rule (30+ episodes, +0.5 pts in both halves, 2+ coins or days, beats control, no category down 5+ points).

## Supertrend phone alerts
- Code: `server/supertrend-alert.js` (core in `server/analyze/supertrend-core.js`, test `node server/test/supertrend-alert.js`). Coins and modes: the `"supertrend"` block in `server/config.json` (AERO, BILL, RITUAL both ways, STRK buy only). Checks every 10 minutes (`checkMinutes`) on the forming 1h bar, so alerts are provisional.
- The ntfy topic lives only in `server/config.local.json` (git-ignored, never overwritten). Never print it, commit it or put it in a PR. The cloud container cannot reach Coinbase or ntfy and is not the Mac: setup checks, the logger, `start.command` and test pushes run on the Mac.
- A baseline line ("supertrend: COIN baseline UP/DOWN") is logged once per coin; state is in `supertrend-state.json` in `~/candles-logs`. After a restart, no new baseline lines is normal.
- The Mac gets new code only after a pmd to `main` and a restart (Ctrl+C, then `server/start.command`).
- Paper-bot logs: summing `net_usd` in `paper-trades.csv` was negative for every lane, but the last `lane_cash` values were above the $100 start. The two have not been reconciled, so do not call any lane profitable until they are.
