# Coin Candles logger and paper trader (for your Mac)

A small program that runs on your Mac while you want it to. It watches the coins in `config.json` (BTC, ETH, FIGHT, ADA, HYPE, VVV, RITUAL, SOL and XRP at the moment) on Coinbase, finds pump flags with the
same rules as the app, and saves them to the `logs` branch of this GitHub repo along with what the price did 1, 5 and 15 minutes afterwards.
It also runs a **paper trader** (pretend money). It uses **no Coinbase keys and cannot place real orders.**

Bitcoin is always recorded. Every flag is saved with Bitcoin's move over the last 5 and 15 minutes and Bitcoin's Building meter, so we can tell
whether the other coins were just following Bitcoin.

## What it saves (all times UTC; you are UTC-6)

| File (on the `logs` branch) | What is in it |
|---|---|
| `flags.csv` | One row per flag, written when its 15-minute outcome is known (the last 3 columns, `btc_chg_1m_pct`, `btc_chg_5m_pct`, `btc_chg_15m_pct`, are Bitcoin's own move over the same windows, so coin move minus Bitcoin move is the part Bitcoin does not explain): price, move, buy share, Building and Fast meters, Bitcoin context, price after 1/5/15 min, best and worst within 15 min, % change at each horizon |
| `paper-trades.csv` | One row per finished paper trade: lane, entry and exit, reason, fees, net result, and `btc_chg_pct` (Bitcoin's move while the trade was open) |
| `flags-open.csv` | One row the moment a flag fires (price, bid, ask, spread, Building, Bitcoin). `flags.csv` only gets its row 15 minutes later, when the outcome is known. The last 7 columns are the trade rate at that moment: `tr10` / `tr30` = trades in the last 10 / 30 seconds, `tr10_prev` / `tr30_prev` = the window just before (10-20 s / 30-60 s ago), `tr10_base` / `tr30_base` = average per window over the earlier part of the last 5 minutes, `buy10_pct` = share of the last 10 seconds' dollar volume that was buys. Blank when the coin has not been watched long enough. The last three columns say how closely the coin followed Bitcoin over the last 2 hours: `btc_corr` (-1 to +1) and `btc_beta` (% the coin moved per 1% of Bitcoin) from its 5-minute returns, `btc_n` = how many 5-minute steps they rest on; blank for Bitcoin itself, for a coin that rarely trades, and for the first 40 minutes after the logger starts Compare them yourself later (for example `tr10 / tr10_base`); nothing in the logger uses them yet |
| `signals.csv` | One row per flag per lane: bought (with fill price, delay and slippage), blocked (with the reason, such as `building_bearish` or `btc_bearish`), missed, or found by a catch-up. Join to `flags.csv` on `time_utc` + `prod` + `flag` to see what a blocked flag did. Lanes that bought together share a `trade_key` |
| `near-misses.csv` | Windows that reached 80% of every flag threshold but were not flags (one per coin per minute, none within a minute of a real flag): the move and the bar it missed, `why` (which of move, buy, volume, high it failed), buy share, volume ratio, Building, Bitcoin context and the 1/5/15-minute outcomes like `flags.csv`. Never traded; for checking how often the phone and the Mac disagree about borderline flags |
| `missed-moves.csv` | Every move of at least 2% inside 5 minutes (up or down, one per coin per direction per 15 minutes, coins with at least 20 trades in the window), flagged or not: price, move, start price and `since_s`, trades, spread, Building, Fast, Bitcoin context and 1/5/15-minute outcomes. `flag` is what the flag rule did around it (early, conf, near-early, near-conf, or `none` = missed) and `flag_s` the seconds from the 2% point (negative = before). Never traded; for finding what the flags miss |
| `dumps.csv` | The app's DUMP flag: a quick, heavy sell-off (last 8 trades within 20 s at least 70% sells by size, price down at least 0.7%, heavy volume; one per coin per minute). Log only, never traded. One row per DUMP with the drop, the sell share, where price sat in its last 5 minutes (`off_5m_high_pct`, `off_5m_low_pct`), the meters, Bitcoin, the spread and the 1/5/15-minute outcomes. `chg_*` is the change from the flag price, so a drop that keeps going is negative |
| `heartbeat.csv` | One row per push: uptime, reconnects, catch-ups, sleeps, open flags and trades, trades per minute per coin. Tells a quiet market from a dead feed |
| `minute-YYYY-MM-DD.csv` | One row per coin per minute: open, high, low, close, trades, buy share, Fast and Building meters. A minute cut by a stop and start is merged into one row |
| `spreads-YYYY-MM-DD.csv` | One row per coin per minute: average and widest bid-ask spread, last bid and ask |
| `rules-history.csv` | One row each time the rules set in `server/rules.json` changes, or when a rule or paper setting number changed without a new set (the `change` column then says `WARNING_numbers_changed_without_new_set`). See "Rules versions" below |
| `summary.md` | Hit rates and results after fees, by flag type, by Building and Bitcoin state, and per paper lane (all time and last 24 h), with each lane's `Won` share next to `Needs to break even`, the win share it must reach to come out level after fees |

## Donchian paper lane (daily candles, separate from the flag lanes)

Once a day after 00:10 UTC the logger runs one more pretend-money lane: **Donchian 20/10 with a Bitcoin filter** on every USD coin with 250+ days of history. After a day closes, with Bitcoin above its 200-day average, it buys a coin whose close is above its highest high of the 20 days before; it sells when the close is below the lowest low of the 10 days before, or when Bitcoin is no longer above its average. Fills are the live ask (buy) and bid (sell); if the Mac was off and the run is more than 6 hours late it uses the day's close and marks it `close`. Coins already in an uptrend when it starts are not bought until they break out again. It uses no keys and places no orders; turn it off with `"donchian": {"enabled": false}` in `config.local.json`.

Files: `donchian-trades.csv` (closed trades: entry and exit signal close, real fill, net after 1.4% on closes and after 1.8% on real fills), `donchian-days.csv` (one row per day), `donchian-state.json` (open positions). Read it with `node server/replay/donchian-score.js <logs folder>`. The verdict rules are fixed in that script before any data exists: nothing is concluded before 200 trades and 365 days; at 12 months the 95% interval of the real-fill net per trade must be above 0 and survive removing the best quarter, otherwise it stays paper-only. The backtest it comes from was positive only in 2023-24 (`history/LEDGER.md`).

## Order-book depth log (for the three-candle test)

Coinbase keeps no order-book history, so once a minute (in the first seconds of it, inside the run hours) the logger takes a Level 2 snapshot of each coin in `config.json` and writes one row to `book-YYYY-MM-DD.csv`: best bid and ask, the size at the top, and the **dollars resting within 10, 25, 50 and 100 basis points** of the middle on each side. It uses the public REST book (no keys), about 10 requests a minute, and adds about 1 MB a day to the `logs` branch. Turn it off with `"book": {"enabled": false}` in `config.local.json`. `node server/replay/threecandle.js <logs folder>` asks whether the minute data (and, once 2,000+ snapshots exist, the book) predicts the next three 1-minute candles well enough to beat the fee; it is run twice, with and without the book, on the same minutes.

For the same test on history, `node server/history/flow.js --cache <trade page folders> --out <folder>` turns the downloaded trade pages into per-minute order-flow files (`flow-*.csv`: dollars bought and sold by takers, the last 10 and 30 seconds, biggest trade, gap since the last trade), and `threecandle.js --flow <folder>` compares the minute data with and without them. `--test-from DATE` fits before a date and scores after it.

The `logs` branch is **public** while the repo is public. The files contain only market data and pretend trades, no keys or personal data.
To keep them private, make a second private repo and put its address in `repoUrl` (see Settings below).

## One-time setup

1. **Install Node.js (version 22 or newer).** Easiest: go to nodejs.org, download the "LTS" installer for macOS and run it. Check in Terminal: `node --version` should say v22 or higher.
2. **Get the code.** In Terminal:
   ```
   cd ~
   git clone https://github.com/allenhuguley-glitch/candles.git
   ```
   (If macOS asks to install the developer tools, accept; it needs them for git.)
3. **Make sure git can push.** The logger pushes with your normal GitHub login. If you have pushed to GitHub from this Mac before, you are set. If not, install
   GitHub's `gh` tool (`brew install gh`, or cli.github.com) and run `gh auth login`, then `gh auth setup-git`.
4. **Test everything.** In Terminal: `cd ~/candles && node server/logger.js --check`. You want PASS on every line. The first run creates the `logs` branch for you.

## Reading the scorecard

`node server/scorecard/scorecard.js <logs folder>` prints an overall score, four pillar scores (Detection, Trading, Execution, Reliability) and a **trading gate**. The gate FAILS when the paper trades lose on average or their profit factor is below 1, and while it fails the overall is capped at 40, so clean data and fast fills cannot hide losing trades. `NOT MEASURED` means too few paper trades yet.

## Running it

- **Easiest:** double-click `server/start.command` in Finder (the first time: right-click it, choose Open, then Open again; macOS asks once because it came from the internet).
  A Terminal window opens and prints what it is doing. Leave it open.
- **Or in Terminal:** `cd ~/candles && caffeinate -i node server/logger.js`
- **Stop:** press **Ctrl+C** in that window (or close it). It saves its place and pushes the logs before it exits.

What you will see: `FLAG ...` lines when a pump flag fires, `PAPER BUY` / `PAPER SELL` lines for pretend trades, a status line every 5 minutes, and `Pushed to the logs branch` every 15 minutes.

## Run hours (hard break)

The logger only watches, logs and trades between **08:00 and 23:00 Central time** (`runHours` in `config.json`; `tz` is `America/Chicago`, so 08:00 stays 08:00 all year, and `Etc/GMT+6` would be a fixed UTC-6). Outside those hours it can stay open, but it reads no trades, writes no flags, minutes or paper trades, and `summary.md` and the scorecard ignore any rows outside the window. At 08:00 it catches up on the first minutes of the window and starts again with cold meters (the 5-minute trade-rate averages and `btc_corr` stay blank for a while). No paper trade is started when it could not finish before 23:00 (the signal is logged as `missed`, reason `outside_run_hours`), and anything still open at 23:00 is sold with reason `window_end`. A flag still waiting for its 15-minute outcome at 23:00 gets a blank outcome. To change the hours put `"runHours": {"start": "09:00", "end": "22:00"}` in `config.local.json`; `"enabled": false` switches the break off. Rows made before this was added are not deleted, but reports skip any that fall outside the hours.

## Keeping the Mac awake (it does not need to run 24/7)

- `caffeinate -i` (already in the launcher) stops the Mac from sleeping while the logger runs. The screen may turn off.
- **Closing a MacBook lid sleeps it** unless it is plugged in with an external display. If you want it to log with the lid shut, use a free tool such as Amphetamine, or just leave the lid open.
- If it does sleep or lose Wi-Fi, it notices when it wakes, reloads the last 10 minutes of trades and carries on. Anything longer than 10 minutes is a hole in the logs; flags caught
  in the hole get blank outcomes. Nothing is recorded while it is not running.

## The paper trader

Seven "lanes" trade pretend money ($1,000 each, $100 per trade, at most 3 open at once) on the same flags, so the results show which idea, if any, beats the fees:

| Lane | Buys when |
|---|---|
| `early`, `conf` | an Early / Confirmed flag fires |
| `early-b`, `conf-b` | same, but only if Building is **not bearish** (above -0.30) |
| `early-bb`, `conf-bb` | same, and Bitcoin's Building is not bearish either |
| `control` | on a timer, about every 10 minutes per coin (`controlEveryMin`), with no signal at all: what luck earns |

Each buy fills at the **ask** 2 seconds after the flag (taker fee 0.9%). Coinbase charges by order type, not by side (Intro tier: maker 0.5%, taker 0.9%): a market buy pays taker, a resting limit buy pays maker. `paper.entryOrder: "limit"` in the config charges the maker fee on entry (and the scorecard follows it), but the lanes still buy at the ask, so a limit entry's fill risk is not modelled: it is a best case, not a result. Default `"market"`. It sells at the first of: **+3%** (resting sell, maker fee 0.5%), **-2%** stop (market sell at the bid),
Building turning bearish after 20 s, or 15 minutes. The numbers are a first guess; the log will show if they need changing. If a lane cannot beat `control`, the flag adds nothing.

## Historical backfill (supplement to the log)
The live log grows one day at a time. `history/backfill.js` fills in the past from Coinbase's public trade history (no keys): it downloads a coin's trades and replays them through the same engine, writing `flags.csv`, `dumps.csv`, `near-misses.csv`, `missed-moves.csv` and `minute-*.csv` in the logger's format (`live` = 0) into its own folder, so every replay and the scorecard can read it.

```
node server/history/backfill.js RITUAL-USD --cache ~/candles-history     # download (resumable) and replay
node server/history/compare.js ~/candles-history/out-RITUAL-USD <live logs folder> --coin RITUAL-USD
```
- It never touches the live logs; the cache and output folders are yours to delete.
- Limits: no historical bid/ask (spread columns stay blank, so results are before spread), Bitcoin is not replayed (the `btc_*` columns stay blank; the flag rule does not use Bitcoin), and no paper trades.
- `compare.js` is the fidelity check: it matches the live flags against the replay's for the period both cover. On 2026-12-02/03 for RITUAL, 98% of live flags were found, with identical flag prices and 15-minute outcomes. Rerun it for each new coin before trusting its history.
- `history/merge.js <into> <backfill folders...>` combines several coins' backfills into one logs-style folder for the replays. Every idea tested goes in `history/LEDGER.md` with its verdict.
- History is for finding and ruling out ideas fast. Spread, fills and the forward test still come only from the live log.

## Market scanner (read-only)

`node analyze/scan.js <logs folder>` reads the logger's minute, spread and book files plus the three-candle model and prints, per coin: moves (5m to 24h), volatility and activity against their own 24h norm, buy share, spread, book imbalance, place in the 24h range, a 5-minute **shock** score (standard deviations), and the model's lean. Each coin gets a verdict: **ACT** only if a shock is on *and* that kind of shock has recorded positive expectancy after the fee and spread (adoption rule: 30+ events, mean > 0, day-resampled interval > 0, median > 0, both halves > 0); **WATCH** if a shock is on without a recorded edge; otherwise **QUIET**. Options: `--fee 1.4 --coin BTC-USD --shock 3 --cool 15 --json`. Fetch the logs first (`git fetch origin logs`, then a worktree), as `replay/review.sh` does. It is a screen for what to look at, not a signal to trade; forward-test any ACT before real money.

## Supertrend signal watcher (read-only)

`node analyze/supertrend-watch.js [--coins RITUAL-USD,AERO-USD,BILL-USD,AMP-USD,STRK-USD] [--fee 1.4] [--json]` pulls closed 1-hour candles from Coinbase's public API and runs Supertrend (10, 3), the rule of the TradingView strategy "Supertrend str 10 3": a flip to up is BUY, a flip to down is SELL (spot, no shorting). It fills at the open of the bar after the flip, as the strategy does. Per coin it shows IN/OUT, hours since the flip, the Supertrend line and the distance to it, and the last completed trades gross and net of the fee. `replay/supertrend.js` tests the same rule on years of history (12 large coins, six variants: no profit after fees on 1-hour bars; see `history/LEDGER.md`). A signal is the rule firing, not a forecast.

## Supertrend phone alerts (ntfy)

The logger can send a phone push when a coin's 1-hour Supertrend (10, 3) flips: up is BUY, down is SELL (spot only, nothing is traded for you). Every 10 minutes (`"checkMinutes"`, default 10), about 75 seconds past the mark, `supertrend-alert.js` reads the hourly candles, including the hour still forming, of the coins in `config.json` `"supertrend"."coins"` (`"both"`, `"buy"` or `"sell"` per coin) and messages when a coin's trend differs from the last one it reported. A flip on the forming hour is provisional: it can reverse before the close, and then the opposite message follows. The message gives the price now and the Supertrend line. A coin is baselined on its first look (no alert for a trend already there) and a baseline line is logged only once; later checks log only on a change. If the Mac was off, the next run reports the change marked LATE. Setup: install the free ntfy app on the phone, subscribe to a long random topic name, put `"ntfy": {"topic": "<that name>"}` in `config.local.json` and restart the logger (the same topic also carries live-flag alerts if enabled). Without a topic, flips are only written to the log. State is kept in `supertrend-state.json` in the log folder. `analyze/supertrend-watch.js` shows the current state of any coins on demand.

## Rules versions

`server/rules.json` names the set of calculation rules in force (`r1` today: flag rule, meters, paper lanes and exits, fee model). The `rules` column of `flags.csv`, `flags-open.csv`, `signals.csv` and `paper-trades.csv` holds the set in force when the row was made (blank = before the registry existed). A flag keeps the set it was born under, even if it finishes after a change. A paper trade carries the set in force when it closed. To change a rule later, add a new set (`r2`) to `rules.json` and point `current` at it; never edit a set that has been used, so old rows stay readable. The logger also fingerprints the actual numbers (flag and meter constants, the `paper` and `fees` settings) and prints a warning at start if they changed while the set name did not. Nothing chooses or changes sets automatically.

## Settings

Defaults are in `server/config.json`. To change something, copy only the lines you want to change into `server/config.local.json` (never overwritten by updates; do not edit `config.json` itself, that blocks the automatic update), for example:

```
{ "coins": ["BTC-USD", "ETC-USD", "FIGHT-USD"], "paper": { "spend": 50, "targetPct": 4 } }
```

Useful settings: `coins` (Coinbase names; BTC is always added), `logDir` (where logs live on the Mac, default `~/candles-logs`), `push` (false = keep logs on the Mac only),
`pushEveryMin`, `repoUrl` (a different repo for the logs), `fees`, and the `paper` block.

## Updating and troubleshooting

- Update: `cd ~/candles && git pull` (the launcher does this for you).
- Logs on the Mac are in `~/candles-logs`; it is a normal git folder on the `logs` branch.
- `Pushing is off for now`: git cannot sign in to GitHub. Fix step 3, then restart; logs are still saved on the Mac and will be pushed later.
- `no data from Coinbase for 40 s`: Wi-Fi dropped; it reconnects by itself.
- A coin shows `0 trades` in `--check`: normal for very quiet coins (VVV, ETC); the live feed is what matters.
- To check the code still matches the app: `node server/test/parity.js trades.json` (needs recorded trades and Playwright); `npm test` in `server/` runs the offline suites (no dependencies); `npm run test:browser` checks the app's DUMP flag and needs Playwright.

Going live with real orders is a separate decision for later; nothing in this folder can do it.
