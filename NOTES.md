# Coin Candles: project notes
Single-file vanilla-JS `index.html` (Coinbase + Binance.US candles, ticker, paper trading, lean meters). Hosted on GitHub Pages from `main`. User watches coins in heavy movement (incl. thin ones like FIGHT-USD) and uses meters as a buy/sell timing aid that should describe what happened and how it may be heading.

## Shipped (all squash-merged)
v2.3.0 chip show/hide per window (#14) · v2.3.1 Building gauge shading (#15) · v2.4.0 red "Building bearish: don't buy into it" cue (#16; CUE_ON -0.30, CUE_OFF -0.15, st.cue) · v2.5.0 warm start (#17): on open / coin add, fetch last BACKFILL_S=600 s of trades (Coinbase /products/X/trades paged by `after`, side=maker so taker=opposite; Binance.US aggTrades startTime, m=true -> taker sell), replay via updateState with original timestamps plus warmMeters each 1 s (leanAt/adaptAt/slowAt/trendTint/buildCue). Skipped if live ticks started; 4 s race timeout in startFeeds(); no log lines/paper fills from backfill. Tested FIGHT/HYPE/VVV/BUS:BTC: ready ~0.7 s. · v2.5.1: page cap raised to 12 (busy coins like BTC get the full 10 min, ~7.9k trades), and refillAll() rebuilds each coin's rolling history from fresh trades after hidden >=30 s, a feed drop (2+ reconnect tries) or network back. Tested by cutting a 60 s hole and refilling. · v2.5.2: bigger pump flags (Meters-tab flag name + move large, buys/age under it; chip tag larger and shows the flag's own move). Flags also show their age and turn grey with STALE at 90 s old or when Building <= -0.30 (pumpStale). Note the % under a chip's price is the chart-window change (vs first visible candle open), not the pump size.

**v2.6.0 (unshipped until pushed)**: Flags tab = flag/outcome logger. flagLog() on each pumpCheck mark, flagTrack() per trade; saved in localStorage cc.flags.v1 (max 600, deduped +-30 s so backfill replays do not double-log); outcomes at +1/+5/+15 min = last trade price before the horizon, best/worst within 15 min, "gap" if feed away >600 s; summary by Early/Confirmed/Building bearish with up% and net% after taker-in/maker-out fees; Copy CSV, Clear log.

**Mac logger (server/, unshipped until pushed)**: Node 22, no dependencies. engine.js = port of the app's flag/meter rules (parity checked: server/test/parity.js reproduced all 122 FIGHT flags exactly, 0 differences on FET/ADA/DOGE/ETH/SOL/BTC samples); paper.js = 7 lanes (early/conf x none/-b/-bb + control) on live flags only, entry at ask +2 s (taker), exit target (maker) / stop / Building bearish / 15 min; feed.js = Coinbase WS ticker + REST 10-min backfill (ids dedup, buffer while backfilling); logstore.js = CSVs + `logs` branch (local clone in ~/candles-logs, orphan branch created if missing); summary.js; logger.js (--check, graceful Ctrl+C push). Coins: BTC (always) ETC FIGHT ADA HYPE VVV (all on Coinbase; FIGHT and VVV are not on Binance.US). Logs branch of a public repo is public. Offline test: node server/test/sim.js.

## Workflow rules
- Branch from `origin/main` per feature (`claude/<name>`). Push only after the user says "Push, draft, merge" (classifier denies otherwise; don't work around it). Then: push, draft PR via `gh api repos/allenhuguley-glitch/candles/pulls ... -F draft=true`, `gh api -X POST .../pulls/N/ccr/ready_for_review`, `gh api -X PUT .../pulls/N/merge -f merge_method=squash`. No GraphQL / `gh pr`.
- Commit trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` + `Claude-Session: https://claude.ai/code/session_01TRwRadJT2evvXesiG4Ndm2`. PR body ends `🤖 Generated with [Claude Code](https://claude.com/claude-code)` + session URL.
- Stop-hook "N unpushed commits, no remote branch" after a squash merge is a FALSE positive: verify with `git ls-remote origin <branch>` and `git diff origin/main <branch>`. Genuine only if never pushed.

## Meter design
Lean score [-1,1] = mean of taker-flow imbalance and price-move score, EMA-smoothed. Fast {flowS15,moveS30,minN4,minSpan12,tau4}; Medium (flow 25 s, trend 60 s); Building {90,180,minN10,minSpan60,tau20} (HORIZONS[2], key "slow"). Adaptive Fast/Building (ADAPT). Slow tab 5 min/15 min/1 h from 10 s buckets st.b10. Building tint: TINT_LAG60/REV20/MIN0.25/HOLD30. Meters are computed in render, so history only accumulated with Meters tab open (backfill now pre-warms it). Pump flags and MA cross live in pumpCheck/computeSignals.

## Findings
- Meters describe the past window well (90-96% agreement on FIGHT) but have no forward skill; Building steadiest, best as "don't buy against it" filter; flips bearish late.
- Mechanical rule-following loses to fees (Building ±0.3: 67 trades, +52% gross, -69% net; ±0.5: 45 trades, +59% gross, -22% net) and to buy-and-hold (FIGHT +87% over 10 h).
- Cue is on ~36% of the time (~14 episodes/h on FIGHT, busy); missed the 23:04 buy (Building -0.13); sample tiny (4 buys), hindsight.
- Thin coins (HYPE, VVV): few trades/min; Fast meter may stay empty (needs 4 trades in 12 s) - correct behavior.

## Test tooling
Playwright against the local index.html; real Coinbase public REST trades replayed through the app's own functions; analysis in Python. Scratch files are not kept in the repo.

## Open ideas (none requested)
Calmer cue (trigger -0.5 or longer hold; needs go-ahead); extend shading/cue to other meters/tabs; adaptive vs fixed decision; 5-min relative-volume line; RSI 60-85 + 3 green "testing" line; dump flag; alerts/sound; persist history across reloads; 180 s meter; follow Coinbase fills cursor for older fills; longer backfill for the 1 h Slow meter.
