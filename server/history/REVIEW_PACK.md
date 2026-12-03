# Strategy review pack: crypto flag rule and trend following

Written 2026-12-03 for independent review and re-testing. Everything below was produced in one working session on one codebase (`allenhuguley-glitch/candles`, branch `claude/history-ledger`, not yet merged). Treat every number as unreviewed. The aim is to find mistakes, not to confirm results.

## 1. What we are asking reviewers to do

1. Check the **method** (sections 2 and 6): is the way results are scored sound, and where could it mislead?
2. Re-implement or re-run **one or more strategies** from section 3 from the rule text alone, without reading our code, and compare to our numbers. A mismatch is the most useful finding.
3. Answer the **specific questions** in section 7.
4. Point out **biases we did not name** (section 6 lists the ones we know).

The bundle `REVIEW_PACK.md` (same folder) contains this file, the full findings ledger and the source of the analysis scripts, so it can be handed over as a single document.

## 2. Setup and how results are scored

**Account and fees.** Coinbase spot, Intro tier: maker 0.5%, taker 0.9%, charged by order type (checked against the account's fills). Studies use a flat **1.4% per round trip** (e.g. limit buy + market sell, or market buy + limit sell). Sensitivity runs use 1.0% and 1.8%. No spread or slippage is added anywhere, so every result is optimistic on cost. Long-only: spot cannot be shorted.

**Net %** of a trade = (exit / entry − 1) × 100 − fee. **Expectancy** = mean net % per trade = win% × average win − loss% × average loss. A strategy is allowed to lose most trades. The questions are whether expectancy is above zero and whether the winners recur.

**Scoring rules used throughout** (all in `replay/stats.js`, `replay/progress.js`):
- **Interval over days:** 95% bootstrap interval of the expectancy, resampling whole UTC days (trades inside one day or one run are not independent). Passing needs the low end above 0.
- **Break-even win rate:** the win rate the strategy's own payoff ratio needs to break even, shown next to the actual win rate. Payoff = average win / average loss. PF = gross wins / gross losses.
- **Recurrence (`days50`):** how many winning days supply half of all winnings. A small share means a few lucky days.
- **Luck factor (`replay/luck.js`, and inside `trend.js`):** random-entry baseline. Same coins, same trade counts (or same holding lengths), same fee, random start times, repeated 1,000-2,000 times. "Edge" = strategy minus average random run. p = share of random runs at least as good. **Adjusted p** = 1 − (1 − p)^T for T variants tried (Sidak). Adopting anything with an adjusted p above 0.05 is not allowed.
- **Leave-coins-out:** a bucket's result must stay positive (its own mean, and its lead over the rest) after dropping any one coin and any pair of coins.
- **Regime splits:** results are reported by period; a result that lives in one market regime is not an edge.
- **Approximate count of comparisons made in the whole session:** about 170 (buckets, hold rules, 36 single-feature slices, 10 trend rules, 12 small-account configs). Read isolated "nominally significant" rows with that in mind.

**Episode** (flag studies) = the first early or confirmed flag of a coin in any 15-minute window. Outcome = price change 15 minutes after the flag (and 1 hour, 4 hours where stated), minus the fee.

## 3. Strategies and tests

### 3.1 The flag rule (baseline)

**Rule.** A live pump detector on trade ticks (code: `engine.js` `pumpCheck`, FAST/BUILD meters). It marks a coin when buying pressure and speed jump: "early" and "confirmed" flags; dedup 30 s. Rule detail is in `engine.js`; reviewers who cannot read it can treat the flag as a black-box "a coin just started pumping" signal fired at the flag price and time.
**Test.** Buy at the flag price, hold for a fixed time, sell. History replay: public Coinbase trades downloaded per coin and replayed through the same engine (fidelity vs the live logger: 98% of RITUAL and 99% of FIGHT flags matched, identical prices and outcomes; the other 10 coins have no live log to compare to).
**Data.** 12 coins: RITUAL (38 days), FIGHT (102 days), and 10 more over 60 days (PEARL, LIGHTER, SENT, ASTER, DRV, ALIGN, ZAMA, BNKR, EDGE, RARE). 2,245 episodes.
**Results (net of 1.4%).**

| Group | Hold | Expectancy | Win vs needed | Edge over random entries (adjusted p) |
|---|---|---|---|---|
| All 12 | 15 min | −1.47% | 21% vs 41% | −0.10 (1.0) |
| All 12 | 1 h | −1.31% | 28% vs 39% | −0.03 (1.0) |
| All 12 | 4 h | −0.22% | 32% vs 33% | +0.46 (1.0), interval −2.45 to +2.86 |
| 10 new coins | 15 min / 1 h / 4 h | −1.74 / −1.85 / −2.58% | 16-25% vs 45-50% | −0.32 / −0.38 / −0.95 (the flag is worse than random timing) |
| RITUAL + FIGHT | 4 h | +2.39% | 39% vs 31% | +2.00 (raw p 0.04, adjusted ≈ 1) |

Gross (before fee) 15-minute mean on 12 coins: **−0.07%**. The flag has no directional information at 15 minutes.
**Verdict.** No edge on ordinary coins. The only positive cell (RITUAL + FIGHT, 4 h) comes from a few days (half the winnings from 1 of 24 winning days) and does not repeat on the other 10 coins.

### 3.2 Exit rules applied to flag trades (`replay/hold.js`)

One position per coin at a time, entry at the flag price, minute-bar exits, fee 1.4%.
Rules: fixed hold (5 min to 8 h); trailing stop (1-12% below the highest high since entry, max hold 8 h; filled at the stop price, or the bar's open if it gapped); trailing stop only after a minimum hold; stop + target (1-5% stop, 2-10% target; stop assumed first when one minute touches both).
**Results (12 coins).** Fixed holds ≤ 2 h: expectancy −1.37% to −1.55%, intervals below 0. 4 h: −0.39% (win 28% vs 30% needed, payoff 2.29, interval −2.22 to +2.36); 8 h: −0.24%. Trailing stops: −1.6% to −2.4%. Stop + target: −1.65% to −1.78%; arithmetic: after the fee a 1% stop / 2% target needs an 80% win rate (stop −2.4% and target +0.6% net: 2.4 / 3.0).
**Verdict.** 4-8 h holds are near break-even and unproven; everything else has intervals below zero.

### 3.3 Entry filters on flags (all failed)

| Filter | Result |
|---|---|
| DUMP bounce (buy after a ≥ 2% sell-off) | RITUAL +1.04% mean but median −0.5%, 102 episodes; FIGHT −0.67%. Rejected. |
| Run age / run gain at the flag | No effect over 100 days (every bucket within ±0.4 pts in both halves). |
| 4-hour meter buckets (bullish / bearish / position in range / net flow) | No bucket passes; "4h bearish" is the only one with the right sign in both halves (84 episodes, +0.35 / +0.70) and fails the interval test. |
| **Within 0.5% of the 4-hour high** | On RITUAL + FIGHT: 41 episodes, +2.07% mean, carried by +87%, +34%, +20% trades (RITUAL alone: 14 episodes at +7.9%). On the other 10 coins: 57 episodes, **−1.31%** (replay definition) or 65 episodes, −2.68%, 14% win (feature-table definition). The lead's sign flips with how the 4-hour high is measured. Rejected. |
| Breadth (number of other coins up) and volume surge ≥ 3x | Breadth within noise; surge ≥ 3x is worse than average (interval −2.46 to +0.02). |
| Spread < 0.5% (live log only) | Not an edge (RITUAL only; other coins equal their controls). |
| Time of day | Noise. |
| Single-feature scan: 18 features × top/bottom 20%, threshold fitted on the first 60% of time, scored on the last 40% | Of 36 slices, 1 has a positive test mean (+0.23%); the top six by training lead scored −0.6% to −2.1%. A first run reported a 41% win rate: that was a look-ahead bug (`range15` used the 15 minutes after the flag). Fixed; a test now fails if any feature changes when only later bars change. |

### 3.4 Trend following on daily candles (`replay/trend.js`)

**Data.** Coinbase public daily candles, 355 coins with ≥ 250 days, 2021-01-01 to 2026-12-03, only coins listed today (survivorship bias). Signals use the close of day t and the position starts at that close (a one-day-delay run is reported).
**Rules (10 set in advance).**
- `SMA n` (n = 50, 100, 200): long while the close is above its n-day simple average.
- `Donchian A/B`: buy a close above the highest high of the previous A days; sell a close below the lowest low of the previous B days (20/10 and 55/20).
- Each of the five again with a **Bitcoin filter**: enter only while BTC's close is above its own 200-day average; leave when it falls below.
**Portfolio.** Equal weight over every coin with history; cash earns nothing; each switch costs half the round trip on that day.
**Results (full market, 1.4% fee).**

| Rule | Trades | Expectancy | Win vs needed | Payoff | Interval | Adjusted p (T = 10) | Portfolio |
|---|---|---|---|---|---|---|---|
| SMA 50 / 100 / 200 | 13,028 / 8,901 / 5,107 | −0.57 / −1.27 / −2.82% | 14 / 11 / 7% vs 15 / 13 / 10% | 5.7-8.7 | all include 0 or are below | 0.1-1.0 | +7 / −44 / −38% total |
| Donchian 20/10 | 4,482 | +0.42% | 28% vs 28% | 2.62 | −2.29 to +3.45 | 0.096-0.118 | +110% total, CAGR 13.3%, Sharpe 0.56, drawdown −52% |
| Donchian 55/20 | 1,809 | +0.40% | 29% vs 28% | 2.54 | −5.16 to +6.59 | 0.96 | +38% |
| **Donchian 20/10 + BTC filter** | 3,074 | **+3.84%** | 33% vs 26% | 2.85 | **+0.47 to +7.68** | **0.005** | +49% total, CAGR 6.9%, Sharpe 0.42, drawdown −38% |
| Donchian 55/20 + BTC filter | 1,473 | +4.28% | 31% vs 26% | 2.87 | −2.39 to +11.31 | ≤ 0.033 (floor of a 300-run test) | +30% |
| Benchmarks | | | | | | | BTC buy & hold +89% (CAGR 11.3%, Sharpe 0.47, drawdown −77%); equal-weight basket of all coins −40% |

**Robustness of Donchian 20/10 + BTC filter.** One-day delay: +3.99% (interval +0.39 to +8.57). Fee 1.0% / 1.8%: +4.24% / +3.44% (low end +0.87 / +0.07). **By period (the problem):**

| Period | Expectancy | Interval | Portfolio |
|---|---|---|---|
| 2021 to mid-2023 | −2.12% | −6.02 to +2.35 | −10% |
| Mid-2023 to 2024 | **+11.78%** | +4.70 to +19.58 | +88% |
| 2025 to 2026 | −3.01% | −5.80 to +0.02 | −12% |

**Verdict.** The whole gain comes from one bull market. It is a candidate for a forward test, not a strategy.

### 3.5 Trend following for a small account

Same rules, but at most K positions (each 1/K of the account), chosen only from the M most liquid coins that day (trailing 30-day average dollar volume, known before the day); new signals taken in liquidity order while a slot is free; signals that fire when all slots are full are skipped. Unlimited slots reproduce the full-market trade list (4,439 vs 4,482 trades), so the simulation is consistent.
**Results.** Top-30 universe, 5-10 slots: expectancy −0.7% to +0.9% (with the BTC filter −0.05% to +0.2%), intervals about ±4-5 points around zero, portfolios −26% to −75% total, drawdowns −57% to −91%. Universe 100-300: −3.5% to −6.6% per trade, intervals below zero. 2025: −27% to −59% in every configuration.
**Verdict.** No evidence of an edge a small account can use. The result swings by tens of points with the arbitrary choice of universe size, slot count and priority order, which is itself the warning (researcher freedom).

### 3.6 Considered and not built

Grid trading, cross-exchange and triangular arbitrage, pairs trading and funding-rate carry (need shorting or derivatives, or are killed by 0.5-0.9% per leg); market making (needs historical order-book data, which Coinbase does not publish); mean reversion (RSI/Bollinger): not tested beyond the DUMP-bounce idea; volatility targeting (a sizing overlay, relevant only once an edge exists). **Planned fallback test:** predict the next three one-minute candles from volume, trade imbalance and (live-recorded) top-of-book depth; needs a live logger change.

## 4. Statistical tooling written or changed (code in the pack)

- `replay/stats.js`: median, trimmed means, day-clustered bootstrap, **expectancy report** (win rate, payoff, break-even win rate, PF, Kelly ceiling, recurrence), seeded random generator.
- `replay/progress.js`: the adoption-rule table used by the replays. Added after a false pass: judged by expectancy, fails only on own mean ≤ 0, interval over days including 0, or lead vanishing when any single coin or pair of coins is dropped; median, trimmed lead and win rate are informational (a first version compared the best 3 trades of a 100-trade bucket with the best 3 of 1,700, which was unfair; it now trims the same share).
- `replay/hold.js`: exit-rule study. `replay/luck.js`: random-entry luck factor. `replay/trend.js`: trend following (full market and small account). `history/features.js`: one row per flag episode with features known at the flag and outcomes (`y_*`), with a leak test.
- `history/backfill.js`, `compare.js`, `merge.js`, `candles.js`: trade backfill and replay through the live engine, fidelity check vs the live logger, merge, universe candle downloader.
- `paper.js` / `scorecard/scorecard.js`: the entry fee now follows the order type (`paper.entryOrder` market | limit); the limit mode still buys at the ask, so fill risk is not modelled.

## 5. Data integrity checks done

All cached trade pages (about 7.2M trades, 13 coins): no malformed lines, no missing or duplicated trade ids, ids in order. Merged flag file: no duplicate keys. Hourly (397 coins, 1 year) and daily (397 coins, up to 6 years) candle downloads finished with no failed requests. An early double write to one replay folder (DRV) was found and fixed by re-running that replay alone.

## 6. Known weaknesses (please add to this list)

1. **Survivorship bias.** Candle data covers only coins listed today. It flatters every long strategy, "buy the winners" most.
2. **One market regime per test.** The trade replay covers about 60 days for 10 coins; the daily test is 6 years but its profit sits in 2023-24.
3. **No spread, slippage or market impact.** Entry is at the flag price or close with no delay in most tests. Real costs are higher.
4. **Multiple comparisons.** About 170 comparisons; adjusted p-values only count the variants within one study (T = 10 for trend, 150 assumed for flag studies).
5. **Out of sample is cross-sectional.** The "10 new coins" are different coins in the same weeks, not a later period. Only the filter scan used a time split.
6. **Fee assumption.** 1.4% fixed. The account's fee depends on order type and 30-day volume (about $200 so far; next tier needs about $10,000).
7. **Two definitions of "near the 4-hour high" disagree** (replay vs feature table); the effect flips sign between them. Not reconciled beyond showing it is fragile.
8. **Random-entry baseline** samples uniformly in each coin's data; it ignores that flags cluster in volatile periods.

## 7. Specific questions for reviewers

1. Is the random-entry luck test the right null for a long-only breakout rule in a trending market? What would you replace it with (block bootstrap of returns, circular shift, matched-volatility entries)?
2. Is a Sidak correction over only the variants within one study adequate, or should the whole-session count (about 170) apply? Would a reality-check or SPA test be more appropriate than a bootstrap over days?
3. Does the day-clustered bootstrap understate uncertainty when many coins move on the same day (cross-sectional correlation)? Should the unit be the week or the market regime?
4. The Donchian 20/10 + BTC-filter result lives in 2023-24. What is the minimum evidence you would want before a forward test with real money: how many regimes, how many independent trades?
5. For a small account, is a liquidity-ranked slot rule the right way to cap positions, or does the priority order bias the result? (Results swing widely with it.)
6. Are the hold and stop assumptions realistic: fills at the stop price, bar-open fills on gaps, stop-first when a bar touches both?
7. The flag rule fires after the move starts and shows worse-than-random timing on ordinary coins. Is there a standard way to turn a detector like this into a predictor of the next 1-60 minutes, or is it only an activity detector?

## 8. Reproduce

```
node server/history/backfill.js COIN-USD --from 2026-10-04        # trades -> flags/minute files (public API, no key)
node server/history/merge.js <into> <backfill out folders...>
node server/replay/hold.js <merged folder>                          # exit rules
node server/replay/luck.js <merged folder> --trials 150             # random-entry luck factor
node server/replay/meter4h.js <merged folder>                       # 4h meter buckets with the adoption table
node server/history/features.js <merged folder> --out features.csv  # per-episode feature table
node server/history/candles.js --gran 86400 --days 2190 --out <dir> # daily candles for the whole USD market
node server/replay/trend.js <daily folder>                          # full-market trend following
node server/replay/trend.js <daily folder> --slots 10 --universe 30 # small account
```

Tests: `npm test` in `server/` (offline, no dependencies, includes fixtures for every script above).


---

# Appendix A: findings ledger (`server/history/LEDGER.md`)

# Findings ledger

One row per idea tested. Nothing here is a rule: an idea needs the adoption rule in `CLAUDE.md` (30+ independent episodes, +0.5 pts mean net in both time halves, 2+ coins or days, beats control, no category down 5+ pts), then a live shadow lane, before it changes anything.

All figures are net after the 1.4% round-trip fee and **before spread** (history has no bid/ask). "Episode" = first flag of a coin per 15 minutes. Mean is outlier-fragile, so each row also gives the median and, where it mattered, the mean without the top 3.

Stages: **H** = tested on replayed history · **L** = live log only · **S** = live shadow lane (none yet).

| Date | Idea | Data | Episodes | Mean net / median | Halves (pts vs all) | Coins | Control | Verdict |
|---|---|---|---|---|---|---|---|---|
| 12-03 | **Baseline: the flag rule as is** | H: RITUAL 38 d, FIGHT 102 d | 495 + 572 | RITUAL −1.00% / −1.96%; FIGHT −1.29% / −1.52% (27-29% win) | n/a | 2 | n/a | **Loses after fees**, on essentially every day (RITUAL was positive on 12-02 and 11-03 only) |
| 12-03 | DUMP bounce, drop ≥ 2% (buy the dump) | H: RITUAL, FIGHT | 102 (RITUAL), 24 (FIGHT) | RITUAL +1.04% / −0.5%; FIGHT −0.67% / | +0.60 then +4.29 (RITUAL) | 2 | RITUAL no-flag 15-min mean +0.29% | **Rejected**: 24 of RITUAL's 102 are one day (12-02); without it net ≈ −0.9%; FIGHT does not replicate; spread (~1.7% on RITUAL) not even subtracted |
| 12-03 | Run age / run gain filters | H: RITUAL + FIGHT | 1,067 | all-episode mean −1.16% | every bucket within ±0.4 pts in both halves | 2 | n/a | **No effect** over 100 days. The live-log "late run is worse" lead was noise |
| 12-03 | 4h bullish as a skip filter | H | 181 | | live: −4.4 / −2.4; history: +0.21 / +1.33 | 2 | n/a | **Rejected**: sign flipped between the 2-day log and 100 days |
| 12-03 | Flag within 0.5% of its 4h high | H | 42 | +1.44% / −1.56% (33% win) | −0.14 then +3.01 | 2 | no-flag RITUAL 0.01%, FIGHT −1.50% | **Rejected**: one +87% episode (and +34%, +13%) carry the mean; without the top 3 the mean is −1.89%; FIGHT −0.93% |
| 12-03 | 4h bearish (net selling) | H | 84 (29 days) | | +0.35 / +0.70 | 2 | not yet | **Watch**: right sign in both halves but under +0.5 in one; needs more coins |
| 12-03 | Spread under 0.5% | L only (spread is live-only) | 63 | −0.50% / −1.48% (28% win) | +2.95 / +1.06 | 6 | RITUAL flags beat control, FIGHT and BILL do not | **Not an edge**: RITUAL only; the rest equal their own no-flag baseline |
| 12-03 | Breadth: 0-1 / 2+ other coins up; surge 3x+ | H: 12 coins, 60-152 days | 562 / 126 / 78 | all-episode median −1.9%; surge 3x+ median −2.49% | ±0.1 to ±0.5 in both halves for breadth; surge −1.18 / −1.28 | 9-11 | n/a | **Rejected**: breadth buckets sit within noise (intervals span 0); surge 3x+ is worse than average (interval −2.46 to +0.02) |
| 12-03 | **Baseline on 12 coins** (10 added: PEARL, LIGHTER, SENT, ASTER, DRV, ALIGN, ZAMA, BNKR, EDGE, RARE; 60 days) | H | 2,245 | all −1.47% / −1.93%; the 10 new coins alone −1.90% / −2.03% (15% win) | n/a | 12 | n/a | **Loses harder on ordinary coins**: RITUAL and FIGHT were the best case, not a typical one |
| 12-03 | Hold study on 12 coins | H, `replay/hold.js` (expectancy lens) | 741 (4 h) to 4,359 | 4 h: expectancy −0.39%, win 28% vs 30% needed, payoff 2.3, PF 0.89; 8 h: −0.24%, 29% vs 30%, PF 0.94; shorter holds −1.4% to −1.55%, PF 0.26-0.58; trailing stops and stop+target −1.6% to −2.4% (payoff 0.3-1.7, never enough for their break-even win rate) | n/a | 12 | n/a | **4-8 h holds are near break-even, not proven or rejected** (interval −2.2 to +2.4; half the winnings come from 1-2 days of 40-46 winning days). Everything shorter and every stop/target/trail variant has an interval below 0. Tight stop+target fails on arithmetic: after a 1.4% fee a 1% stop / 2% target needs an 80% win rate (stop −2.4% and target +0.6% net: 2.4 / 3.0) |
| 12-03 | Hold length (5 min to 8 h), one trade per coin at a time | H: RITUAL + FIGHT, `replay/hold.js` | 1,598 (5 min) down to 207 (8 h) | 15 min −1.26% / −1.72%; 4 h +1.87% / −2.90%; 8 h +2.25% / −3.48% | n/a | 2 | n/a | **Not an edge**: the long-hold means come from a few huge runs (win 32-35%, median worse than short holds, no-top-3 mean −1.9% to −2.1%, interval over days spans −2.5 to +8.9) |
| 12-03 | Trailing stop 1-12%, with or without a minimum hold | H | 410 to 2,206 | −1.3% to −2.6% | n/a | 2 | n/a | **Worse than fixed holds**: stops cut winners at the first pullback; every interval is below 0 except the 8% after 1 h (−3.0 to +0.4) |
| 12-03 | Stop + target (1-5% stop, 2-10% target) | H | 800-2,101 | −1.6% to −1.8% | n/a | 2 | n/a | **Rejected**: the 1.4% fee exceeds the typical target gain; win rate up to 45% still loses |
| 12-03 | Near 4h high, re-tested on 10 coins not used to find it | H: `meter4h.js --dump` and `features.js` | 57 (replay definition) / 65 (feature table) | replay: mean −1.31% (lead +0.54 vs all new episodes); feature table: −2.68% / 14% win (lead −0.8) | n/a | 10 | n/a | **Rejected**: still loses after fees on the new coins under both measurements, and the lead's sign flips with how the 4h high is measured (a fragile effect). On RITUAL + FIGHT: 41 episodes, +2.07%, carried by +87, +34, +20; RITUAL alone 14 episodes at +7.9% |
| 12-03 | Flag-as-filter, single features (18 features x top/bottom 20%, thresholds from the first 60% of time, scored on the last 40%) | H: 12 coins | test 895 (baseline −1.37% / −2.05%, 21% win) | best of 36 slices: test mean +0.23%; 1 of 36 above 0; the top 6 by training lead scored −0.6% to −2.1% | n/a | 12 | n/a | **No filter survives out of sample.** A first run seemed to find one (41% win): `range15` in `features.js` used the 15 minutes AFTER the flag. Fixed and covered by a leak test |
| 12-03 | Expectancy of a flag by horizon (all flags, 12 coins) | H | 2,236 | 15 min −1.47% (win 21%, needs 41%, PF 0.38); 1 h −1.31% (28% vs 39%); 4 h −0.22% (32% vs 33%, PF 0.95, interval −2.45 to +2.86). 10 new coins alone: 15 min −1.74%, 1 h −1.85%, 4 h −2.58% (interval −3.25 to −1.94). RITUAL + FIGHT: 4 h +2.39% (39% vs 31%, half the winnings from 1 of 24 winning days) | n/a | 12 | n/a | **Negative expectancy at every horizon on ordinary coins.** The only positive cell is RITUAL + FIGHT at 4 h, one lucky stretch, not repeated on the other 10 |
| 12-03 | **Luck factor**: flags vs random entries (same coins, same trade counts, same hold, same fee), `replay/luck.js` | H: 12 coins; 1,000 random runs | 2,267 (15 min) | All 12: 15 min edge −0.10, 1 h −0.03, 4 h +0.46 (p 0.17). 10 new coins: edge −0.32 / −0.38 / −0.95 (p 1.0: the flag is WORSE than random timing). RITUAL + FIGHT: +0.14 / +0.35 / +2.00 (4 h p 0.04) | n/a | 12 | random entries | **No timing information on ordinary coins; the only nominal signal (RITUAL + FIGHT, 4 h, p 0.04) is not significant after allowing for ~150 ideas tried (adjusted p ≈ 1)** |
| 12-03 | **Trend following on daily candles** (355 coins, 2021-2026; SMA 50/100/200, Donchian 20/10 and 55/20, each with and without a Bitcoin > 200-day filter), `replay/trend.js` | H, 10 variants | 508-13,028 trades per rule | **Donchian 20/10 + BTC filter**: expectancy +3.84% per trade (win 33% vs 26% needed, payoff 2.85, PF 1.38, interval +0.47 to +7.68), adjusted p 0.005; portfolio +49% (CAGR 6.9%, drawdown −38%) vs BTC buy & hold +89% (CAGR 11.3%, drawdown −77%). Unfiltered Donchian 20/10: portfolio +110% (CAGR 13.3%, Sharpe 0.56) but expectancy interval −2.3 to +3.5. All SMA rules lose or are within noise | by period: 2021-mid-2023 −2.12% (interval −6.0 to +2.4), mid-2023-2024 **+11.78%** (+4.7 to +19.6), 2025-26 −3.01% (−5.8 to +0.02) | 355 | random start dates | **Regime-dependent, not an edge yet**: the whole gain comes from the 2023-24 bull market; it is negative in the other two periods. Survives a 1-day delay and fees 1.0-1.8%. Survivorship bias flatters it. Worth a forward test, nothing more |\n| 12-03 | **Trend following, small account**: 5-10 slots, most liquid 15-300 coins, signals taken in liquidity order (`trend.js --slots K --universe M`) | H, 12 configs | 97-678 trades | Donchian 20/10 (+ BTC filter), top-30 universe: expectancy −0.7% to +0.9% (+BTC: −0.05% to +0.2%), every interval spans 0 (about ±4-5 pts); portfolios −26% to −75% total, drawdowns −57% to −91%; universe 100-300: −3.5% to −6.6% per trade, intervals below 0. Unlimited slots reproduce the broad-market trade list (4,439 vs 4,482 trades), so the simulation is consistent | 2025: −27% to −59% in every config | 15-300 | random start dates, p ≈ 1 | **No evidence of an edge a small account can use.** The broad-market gain does not survive a position limit, a liquidity ranking or a wider universe; results swing by tens of points with the arbitrary choice of universe size and slot count (researcher freedom), which is itself the warning |\n| 12-03 | **Corrections after an external code review** (8 code defects fixed, each with a regression fixture that fails on the old code) | n/a | n/a | Fixed: 1% stop / 2% target needs **80%** wins after the fee, not 75% (the 75% was my arithmetic error); `features.js` features used the flag minute's own bar (trades after the flag), now only complete earlier minutes; `trend.js` and the small-account sim dropped a position still open on the last candle, now closed with its exit fee; `hold.js` trailing stop raised its stop with the same bar's high (now prior bars only) and now uses the shared 15-minute episode rule; small-account liquidity rank used the same day's volume (now the 30 days before); `progress.js` pair removal now runs from 3 coins (was 4); `merge.js` refuses a destination that overlaps an input. Not a defect: daily candles have 0 missing days in all 397 files | Re-run: trend Donchian 20/10 + BTC unchanged (3,074 trades, +3.84%, interval +0.47 to +7.68; unfiltered 4,490 trades, was 4,482). Hold: trailing stops now −1.5% to −1.9% (were −1.6% to −2.4%), fixed holds and stop+target unchanged, all intervals still below 0 except 4-8 h | | | | **No conclusion changes.** The Donchian adjusted p is now computed for 170 comparisons (`--trials`): with 20,000 random runs none beat it, so the raw p is below 0.00005 and the adjusted p is below 0.009. The reviewer's 0.082 came from the 2,000-run resolution floor, not from the data. Still true: the random control is not volatility- or regime-matched, and the gain sits in 2023-24, so it stays paper-only. The single-feature filter slices (all negative) were built with the leaking features and should be re-run before they are cited |
| 12-03 | Time of day / session | H | 1,067 | hourly means −2.9% to +1.6% on 33-59 episodes | | 2 | n/a | **Noise** (no hour or session stands apart) |

## Notes
- **Luck factor.** `replay/luck.js` compares a trade list with random entries on the same coins (same count, hold and fee) and reports the edge over luck, the p-value, and a p-value adjusted for how many ideas were tried (`--trials`, default 150). Adopt nothing with an adjusted p above 0.05.
- **Lens: expectancy, not hit rate.** A strategy may lose most trades and still pay: what matters is win% x average win - loss% x average loss (the mean net per trade), shown with the win rate it needs to break even (`b/e`), the payoff ratio, profit factor, and whether the winning days recur (`days50`). Medians, win rates and "without the best trades" are information only; a bucket fails on its own mean not being above 0, an interval over days that includes 0, or a lead that vanishes without one coin or pair of coins. Earlier rows that said "median −2%" or "without the top 3" were reading the wrong thing; their verdicts were rechecked here by expectancy.
- Fees: Coinbase Intro tier, maker 0.5% / taker 0.9%, by order type not side (checked against the account's fills: buys and sells are a mix of both). History studies use a fixed 1.4% round trip (market buy + limit sell, or limit buy + market sell). A limit buy plus limit sell would be 1.0% and a market round trip 1.8%, but the 12-coin gross 15-minute mean is −0.07%, so no fee level in reach makes the flag rule profitable.
- The first two live days were RITUAL's best days. History puts the baseline at about −1.0% to −1.3% per episode before spread, and no filter tried so far lifts any group clear of zero over 100 days.
- Adoption statistics use means. One outlier produced a "meets the numbers" result for the 4h-high idea. `progress.js` now prints the median, the mean without the top 3 and a day-resampled 95% interval, and a candidate fails if it is outlier-driven or its interval includes 0 (the 4h-high idea fails the first only when it is measured on a different definition; see its row), and the lead must survive dropping any one coin or any pair of coins. `replay/hold.js` uses the same statistics.
- Regenerate: `node server/history/backfill.js COIN-USD`, `node server/history/merge.js <into> <backfill folders>`, then the replays in `server/replay/` on the merged folder.


---

# Appendix B: source of the analysis scripts

Node 22, no dependencies. File paths are relative to the repository root.


## server/replay/stats.js

```js
"use strict";
/* Small robust-statistics helpers shared by the replays. Means are outlier-fragile (one +87% episode made a "meets the numbers" result), so look at the
   median, the mean without the top few, and an interval that resamples whole DAYS (episodes inside one run are not independent). Deterministic: seeded. */
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
const median = a => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const meanWithoutTop = (a, k = 3) => a.length > k ? mean([...a].sort((x, y) => x - y).slice(0, a.length - k)) : NaN;
/* drop the best max(minK, ceil(frac*n)) values: the same SHARE of winners from a small bucket and from the whole set (dropping 3 from 100 and 3 from 1,700 is not a fair comparison) */
const meanTrimmed = (a, frac = 0.03, minK = 3) => { const k = Math.max(minK, Math.ceil(frac * a.length)); return a.length > k ? mean([...a].sort((x, y) => x - y).slice(0, a.length - k)) : NaN; };
const rng = seed => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const dayOf = t => new Date(t).toISOString().slice(0, 10);
/* 95% interval of mean(rows with inSet) - mean(all rows), resampling days with replacement. rows: [{t (ms), v}]; inSet: row -> bool. Without inSet: interval of the plain mean. */
function dayBootstrap(rows, inSet, iters = 1000, seed = 1) {
  const days = new Map();
  for (const r of rows) { const d = dayOf(r.t), e = days.get(d) || {n: 0, s: 0, cn: 0, cs: 0}; e.n++; e.s += r.v; if (!inSet || inSet(r)) { e.cn++; e.cs += r.v; } days.set(d, e); }
  const D = [...days.values()]; if (D.length < 3) return null;
  const rnd = rng(seed), out = [];
  for (let i = 0; i < iters; i++) {
    let n = 0, s = 0, cn = 0, cs = 0;
    for (let k = 0; k < D.length; k++) { const e = D[Math.floor(rnd() * D.length)]; n += e.n; s += e.s; cn += e.cn; cs += e.cs; }
    if (!cn || !n) continue; out.push(inSet ? cs / cn - s / n : cs / cn);
  }
  if (out.length < iters / 2) return null; out.sort((a, b) => a - b);
  return {lo: out[Math.floor(out.length * 0.025)], hi: out[Math.floor(out.length * 0.975)]};
}
/* What a trader actually lives on: expectancy, not hit rate. rows: [{t (ms), v (net % per trade)}].
   expectancy = win% x average win - loss% x average loss (= the mean). payoff = average win / average loss. breakEvenWin = the win rate this payoff needs to break even.
   profitFactor = gross wins / gross losses. kelly = the growth-optimal bet size as a share of capital (p - q/payoff; 0 when there is no edge, shown as a ceiling, never a size).
   Where the profit comes from: days50 = how many of the winning days supply half of all winnings (small = a few lucky days; large = it recurs). A strategy may lose on most trades and still be fine,
   so the question is whether the mean is above zero (interval over days) and whether the winners recur, not whether most trades win. */
function expectancy(rows) {
  const v = rows.map(r => r.v), W = v.filter(x => x > 0), Ls = v.filter(x => x <= 0), gw = W.reduce((a, b) => a + b, 0), gl = -Ls.reduce((a, b) => a + b, 0);
  const aw = W.length ? gw / W.length : 0, al = Ls.length ? gl / Ls.length : 0, p = v.length ? W.length / v.length : 0, payoff = al > 0 ? aw / al : Infinity;
  const day = new Map(); for (const r of rows) day.set(dayOf(r.t), (day.get(dayOf(r.t)) || 0) + r.v);
  const pos = [...day.values()].filter(x => x > 0).sort((a, b) => b - a), tot = pos.reduce((a, b) => a + b, 0); let acc = 0, d50 = 0; for (const x of pos) { acc += x; d50++; if (acc >= tot / 2) break; }
  return {n: v.length, win: p, avgWin: aw, avgLoss: al, payoff, expectancy: mean(v), profitFactor: gl > 0 ? gw / gl : Infinity, breakEvenWin: aw + al > 0 ? al / (aw + al) : NaN,
    kelly: isFinite(payoff) && payoff > 0 ? Math.max(0, p - (1 - p) / payoff) : NaN, days50: d50, winDays: pos.length, days: day.size};
}
module.exports = {rng, expectancy, mean, median, meanWithoutTop, meanTrimmed, dayBootstrap, dayOf};

```


## server/replay/progress.js

```js
"use strict";
/* Shared by the replays: how far a candidate bucket is from the adoption rule. Prints, never decides.
   Rule: at least 30 independent episodes, beats the current rule (all episodes) by 0.5 pts mean net in BOTH time halves,
   seen on 2+ coins and 2+ UTC days. "Beats control" and "no category drops more than 5 points" are not checked here (see the scorecard).
   Robustness (added after one outlier faked a pass). Judged on EXPECTANCY (mean net per trade), not on hit rate: most trades may lose if the winners are big enough and recur, so nothing here fails a bucket for a low win rate, a negative median or big winners. What does fail it: its own mean net not above 0 (beating a losing average is not a profit), an interval over whole days that includes 0 (a few lucky days), and a lead that vanishes when any one coin or pair of coins is dropped (one coin's result, not a rule). The trimmed lead is shown for information only: the candidate must also still lead all episodes with the best 3% of each side removed (at least 3), and the 95% interval of
   its lead, resampling whole days, must sit above zero, and the lead must stay above zero when any one coin, or any pair of coins, is removed (a pooled result carried by one coin is that coin's result, not a rule). The ROBUSTNESS table under the progress table shows the median, the mean without the best 3% and that interval. */
const {mean, median, meanTrimmed, dayBootstrap} = require("./stats");
function progress(title, eps, cands, val) {          // eps: [{t (ms), prod}], cands: [[name, fn]], val(r) = net outcome in %
  console.log("\nPROGRESS TO ADOPTION: " + title + "  (needs 30+ episodes, +0.5 pts vs all episodes in both halves, 2+ coins, 2+ UTC days)");
  console.log("  candidate".padEnd(38) + "episodes".padStart(10) + "  days".padStart(6) + "  coins".padStart(7) + "  half1 vs all".padStart(15) + "  half2 vs all".padStart(15) + "  status");
  if (eps.length < 4) { console.log("  (too few episodes to split into halves)"); return; }
  const sorted = [...eps].sort((a, b) => a.t - b.t), mid = sorted[Math.floor(sorted.length / 2)].t, half = (s, k) => s.filter(r => (k === 1 ? r.t < mid : r.t >= mid));
  const lead = (s, k) => { const a = half(s, k), b = half(eps, k); return a.length && b.length ? mean(a.map(val)) - mean(b.map(val)) : null; };
  const fmt = v => (v == null ? "n/a" : (v >= 0 ? "+" : "") + v.toFixed(2) + " pts");
  const rob = [];
  for (const [name, fn] of cands) {
    const s = eps.filter(fn), days = new Set(s.map(r => new Date(r.t).toISOString().slice(0, 10))).size, coins = new Set(s.map(r => r.prod)).size, l1 = lead(s, 1), l2 = lead(s, 2), need = [];
    if (s.length < 30) need.push(`${30 - s.length} more episodes`);
    if (days < 2) need.push("a 2nd day");
    if (coins < 2) need.push("a 2nd coin");
    if (l1 == null || l1 < 0.5 || l2 == null || l2 < 0.5) need.push("+0.5 in both halves");
    const v = s.map(val), t3 = meanTrimmed(v) - meanTrimmed(eps.map(val)), ci = dayBootstrap(eps.map(r => ({t: r.t, v: val(r), r})), x => fn(x.r));
    let worst = null;                                                  // leave-coins-out: the lead over all episodes after dropping every single coin, and (with 4+ coins) every PAIR of coins, from both sides; the lowest one counts
    const cs = [...new Set(s.map(r => r.prod))], drops = cs.length > 1 ? cs.map(c => [c]) : [];
    if (cs.length >= 3) for (let x = 0; x < cs.length; x++) for (let y = x + 1; y < cs.length; y++) drops.push([cs[x], cs[y]]);
    for (const d of drops) { const s2 = s.filter(r => !d.includes(r.prod)), a2 = eps.filter(r => !d.includes(r.prod)); if (!s2.length || !a2.length) continue; const own = mean(s2.map(val)), l = Math.min(own - mean(a2.map(val)), own); if (worst == null || l < worst.lead) worst = {coin: d.map(c => c.replace("-USD", "")).join("+"), lead: l}; }     // the lower of: its lead over the rest, and its own mean net (a lead over a losing average is not a profit)
    if (s.length && !(mean(v) > 0)) need.push(`still loses after fees (${mean(v).toFixed(2)}%)`);     // beating the other episodes is not enough: the bucket itself has to make money
    if (worst && !(worst.lead > 0)) need.push(`lead or profit gone without ${worst.coin}`);
    if (ci && !(ci.lo > 0)) need.push("interval over days includes 0");
    rob.push({name, n: s.length, med: median(v), t3, ci, worst});
    console.log("  " + name.padEnd(36) + String(s.length).padStart(10) + String(days).padStart(6) + String(coins).padStart(7) + fmt(l1).padStart(15) + fmt(l2).padStart(15) + "  " + (need.length ? "not yet: " + need.join(", ") : "meets the numbers and the robustness checks (still check control and categories)"));
  }
  const f = v => (v == null || !isFinite(v) ? "n/a" : (v >= 0 ? "+" : "") + v.toFixed(2));
  console.log("\n  ROBUSTNESS (net %, information except the interval and the coin check): median, trimmed lead (best 3% of each side removed), 95% interval of the lead (days resampled), lowest lead after dropping any one or two coins");
  for (const r of rob) console.log("  " + r.name.padEnd(36) + ("median " + f(r.med)).padStart(16) + ("  trimmed lead " + f(r.t3)).padStart(22) + ("  interval " + (r.ci ? "[" + f(r.ci.lo) + ", " + f(r.ci.hi) + "]" : "n/a")).padStart(30) + ("  lead w/o " + (r.worst ? r.worst.coin + " " + f(r.worst.lead) : "n/a")).padStart(26));
}
module.exports = {progress};

```


## server/replay/hold.js

```js
#!/usr/bin/env node
"use strict";
/* Offline replay: hold lengths, trailing stops and letting winners run. Read-only; changes and logs nothing.
   Usage: node server/replay/hold.js <logs folder> [--fee 1.4]
   Trades: every early/conf flag, entered at the flag price, held one position per coin at a time (a flag that fires while that coin is already in a trade is skipped, so the
   trades do not overlap). Exits use minute bars (a minute with no trades keeps the last close): fixed holds; a trailing stop that sells when price falls T% below the highest
   high since entry (filled at the stop, or at the bar's open if it gapped through); stop+target; trailing stop that only starts after a minimum hold. Net = gross minus the fee
   (default 1.4, before spread). Every row shows the expectancy (mean net per trade), win rate and the win rate it needs to break even, payoff ratio, profit factor, how concentrated the winning days are, and a 95% interval of the expectancy that resamples whole days (trades in one run are not
   independent). A variant is "interesting" only if the interval's low end is above zero; most trades losing is fine if the winners are big enough and recur. */
const fs = require("fs"), path = require("path");
const {expectancy, dayBootstrap} = require("./stats");
const dir = process.argv[2], fee = process.argv.includes("--fee") ? +process.argv[process.argv.indexOf("--fee") + 1] : 1.4;
if (!dir || !fs.existsSync(dir)) { console.error("usage: node hold.js <logs folder> [--fee 1.4]"); process.exit(1); }
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };
const px = {};
for (const f of fs.readdirSync(dir).filter(n => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)).sort())
  for (const r of read(f)) { const m = Math.floor(Date.parse(r.time_utc) / 60000); if (m === m && +r.close > 0) (px[r.prod] = px[r.prod] || {})[m] = {o: +r.open, h: +r.high, l: +r.low, c: +r.close}; }
const flags = read("flags.csv").filter(r => (r.flag === "early" || r.flag === "conf") && +r.price > 0).map(r => ({t: Date.parse(r.time_utc), prod: r.prod, p: +r.price})).filter(r => r.t === r.t).sort((a, b) => a.t - b.t);
const H = m => m * 60e3;
// a rule: (bar, state) -> exit price or null; state = {entry, hi, minutes}. Bars after the entry minute, in order, up to maxMin; at maxMin sell at the close.
const fixed = mins => ({maxMin: mins, step: () => null});
const trail = (T, minHold = 0, maxMin = 480) => ({maxMin, step: (b, s) => { if (s.minutes < minHold) return null; const stop = s.hi * (1 - T / 100);   // s.hi = highest high of the bars BEFORE this one (a bar's own high may come after its low)
    return b.l <= stop ? Math.min(stop, b.o) : null; }});
const stopTarget = (S, G, maxMin = 480) => ({maxMin, step: (b, s) => { const st = s.entry * (1 - S / 100), tg = s.entry * (1 + G / 100); if (b.o <= st) return b.o; if (b.l <= st) return st; if (b.h >= tg) return Math.max(tg, b.o); return null; }});   // stop first when one bar touches both: the cautious order
function run(rule) {
  const out = [], busy = {}, lastEp = {};
  for (const f of flags) {
    const P = px[f.prod]; if (!P || (busy[f.prod] || 0) > f.t) continue;
    if (f.t - (lastEp[f.prod] || -1e18) < 9e5) continue; lastEp[f.prod] = f.t;   // same episode rule as features.js, luck.js, meter4h.js: first flag per coin per 15 minutes
    const m0 = Math.floor(f.t / 60000); let hi = f.p, last = f.p, exit = null, em = m0;
    for (let k = 1; k <= rule.maxMin; k++) {
      const b = P[m0 + k]; em = m0 + k;
      if (!b) continue;
      const x = rule.step(b, {entry: f.p, hi: Math.max(hi, f.p), minutes: k});
      last = b.c; hi = Math.max(hi, b.h);
      if (x != null) { exit = x; break; }
    }
    if (exit == null) exit = last;
    busy[f.prod] = (em + 1) * 60e3;
    out.push({t: f.t, prod: f.prod, v: (exit / f.p - 1) * 100 - fee});
  }
  return out;
}
const f2 = v => (v == null || !isFinite(v) ? "n/a" : (v >= 0 ? "+" : "") + v.toFixed(2));
function row(name, rule) {
  const tr = run(rule), E = expectancy(tr), ci = dayBootstrap(tr), ok = ci && ci.lo > 0;
  console.log("  " + name.padEnd(28) + String(E.n).padStart(6) + f2(E.expectancy).padStart(9) + (Math.round(E.win * 100) + "%").padStart(6) + (Math.round(E.breakEvenWin * 100) + "%").padStart(6) + (isFinite(E.payoff) ? E.payoff.toFixed(2) : "inf").padStart(8) +
    (isFinite(E.profitFactor) ? E.profitFactor.toFixed(2) : "inf").padStart(7) + (E.days50 + "/" + E.winDays).padStart(9) + ("  [" + f2(ci && ci.lo) + ", " + f2(ci && ci.hi) + "]").padStart(18) + (ok ? "  <- check" : ""));
}
console.log(`HOLD STUDY: ${flags.length} early/conf flags, ${Object.keys(px).length} coins, fee ${fee}% round trip, one trade per coin at a time, entered at the flag price (net %, before spread)`);
console.log("  " + "rule".padEnd(28) + "trades".padStart(6) + "expect.".padStart(9) + "win".padStart(6) + "b/e".padStart(6) + "payoff".padStart(8) + "PF".padStart(7) + "days50".padStart(9) + "  95% interval of expectancy (days)");
console.log("\n  FIXED HOLD"); for (const m of [5, 15, 30, 60, 120, 240, 480]) row("hold " + (m < 60 ? m + " min" : m / 60 + " h"), fixed(m));
console.log("\n  TRAILING STOP (from the highest high since entry; max hold 8 h)"); for (const T of [1, 2, 3, 5, 8, 12]) row("trail " + T + "%", trail(T));
console.log("\n  TRAILING STOP AFTER A MINIMUM HOLD"); for (const [T, mh] of [[3, 15], [5, 15], [5, 60], [8, 60]]) row(`trail ${T}% after ${mh < 60 ? mh + " min" : mh / 60 + " h"}`, trail(T, mh));
console.log("\n  STOP + TARGET (stop first if one minute touches both; max hold 8 h)"); for (const [S, G] of [[1, 2], [2, 3], [2, 6], [3, 3], [3, 10], [5, 10]]) row(`stop ${S}% target ${G}%`, stopTarget(S, G));
console.log("\nReading guide: expectancy = the mean net % per trade (win% x avg win - loss% x avg loss); a strategy may lose most trades and still pay. 'b/e' = the win rate its payoff ratio needs to break even; payoff = avg win / avg loss; PF = gross wins / gross losses.\n  days50 = winning days that supply half the winnings, out of all winning days (a small share = a few lucky days). 'check' = the interval's low end is above 0: still only a lead; it needs more coins and the live log.");

```


## server/replay/luck.js

```js
#!/usr/bin/env node
"use strict";
/* Luck factor for flag trades. Read-only. Usage: node server/replay/luck.js <logs folder> [--fee 1.4] [--sims 2000] [--trials 150] [--hold 15,60,240]
   For each hold length: the flags' expectancy (mean net % per trade, fixed hold, one episode per coin per 15 minutes) against a RANDOM-ENTRY null: the same coins and the same number of trades
   per coin, entered at random minutes inside that coin's data, same hold, same fee, repeated --sims times. Reports
     edge over luck = observed - average random run (what the flag adds beyond just being in this market for this long)
     p            = share of random runs that did at least as well as the flags (small = unlikely to be luck)
     p adjusted   = p corrected for --trials ideas tried (Sidak: 1-(1-p)^trials); with 150 tries a raw 0.02 is not evidence
   A 1-in-20 result among 150 tries is expected by chance alone, so only the adjusted p counts. Random entries keep the market's drift, so a rising market does not flatter the flags. */
const fs = require("fs"), path = require("path");
const {mean, rng} = require("./stats"), argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const dir = argv[0], FEE = +opt("--fee", 1.4), SIMS = +opt("--sims", 2000), TRIALS = +opt("--trials", 150), HOLDS = String(opt("--hold", "15,60,240")).split(",").map(Number);
if (!dir || !fs.existsSync(dir)) { console.error("usage: node luck.js <logs folder> [--fee 1.4] [--sims 2000] [--trials 150] [--hold 15,60,240]"); process.exit(1); }
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };
const C = {}; let lo = Infinity, hi = -Infinity;
for (const f of fs.readdirSync(dir).filter(n => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)).sort()) for (const r of read(f)) { const m = Math.floor(Date.parse(r.time_utc) / 60000); if (m === m && +r.close > 0) { (C[r.prod] = C[r.prod] || new Map()).set(m, +r.close); if (m < lo) lo = m; if (m > hi) hi = m; } }
const at = (p, m) => { for (let k = 0; k <= 10; k++) { const v = C[p].get(m - k); if (v) return v; } return NaN; };
const flags = read("flags.csv").filter(r => (r.flag === "early" || r.flag === "conf") && +r.price > 0 && C[r.prod]).map(r => ({t: Date.parse(r.time_utc), prod: r.prod, p: +r.price})).sort((a, b) => a.t - b.t), last = {}, eps = [];
for (const f of flags) { if (last[f.prod] && f.t - last[f.prod] < 9e5) continue; last[f.prod] = f.t; eps.push(f); }
const keys = {}; for (const p of Object.keys(C)) keys[p] = [...C[p].keys()];
const rnd = rng(11);
console.log(`LUCK FACTOR: ${eps.length} flag episodes on ${new Set(eps.map(e => e.prod)).size} coins, fee ${FEE}%, ${SIMS} random-entry runs, ${TRIALS} ideas assumed tried`);
console.log("  hold".padEnd(10) + "trades".padStart(7) + "flags".padStart(9) + "random".padStart(9) + "sd".padStart(7) + "edge".padStart(8) + "  p".padStart(8) + "  p adjusted".padStart(13) + "  reading");
for (const H of HOLDS) {
  const obs = [], per = {};
  for (const e of eps) { const m0 = Math.floor(e.t / 60000), x = at(e.prod, m0 + H); if (m0 + H > hi || !(x > 0)) continue; obs.push((x / e.p - 1) * 100 - FEE); per[e.prod] = (per[e.prod] || 0) + 1; }
  if (obs.length < 30) { console.log(`  ${H} min: too few trades`); continue; }
  const o = mean(obs), sims = [];
  for (let s = 0; s < SIMS; s++) { let tot = 0, n = 0; for (const [p, k] of Object.entries(per)) { const ks = keys[p]; for (let j = 0; j < k; j++) { let tries = 0, m, x, y; do { m = ks[Math.floor(rnd() * ks.length)]; x = C[p].get(m); y = at(p, m + H); tries++; } while (!(y > 0) && tries < 20); if (y > 0) { tot += (y / x - 1) * 100 - FEE; n++; } } } if (n) sims.push(tot / n); }
  const mu = mean(sims), sd = Math.sqrt(mean(sims.map(v => (v - mu) ** 2))), p = sims.filter(v => v >= o).length / sims.length, pa = 1 - Math.pow(1 - Math.max(p, 1 / SIMS), TRIALS);
  const f = v => (v >= 0 ? "+" : "") + v.toFixed(2), pf = v => v < 0.001 ? "<0.001" : v.toFixed(3);
  console.log(("  " + (H < 60 ? H + " min" : H / 60 + " h")).padEnd(10) + String(obs.length).padStart(7) + f(o).padStart(9) + f(mu).padStart(9) + sd.toFixed(2).padStart(7) + f(o - mu).padStart(8) + pf(p).padStart(8) + pf(pa).padStart(13) + "  " + (pa < 0.05 && o > mu ? "beyond luck" : o > mu ? "better than random, but could be luck" : "no better than random"));
}
console.log("\nReading guide: 'edge' is what the flags add over entering at random times on the same coins. Both columns are net of the fee, so a negative 'random' just says holding costs the fee on a flat market.\n  A flag that is 'no better than random' has no timing information, whatever its win rate.");

```


## server/replay/trend.js

```js
#!/usr/bin/env node
"use strict";
/* Trend following on daily candles across the whole market. Read-only. Usage: node server/replay/trend.js <daily candles folder> [--fee 1.4] [--sims 1000] [--from 2021-01-01] [--to 2026-12-31] [--delay 0] [--min-days 250] [--only "Donchian 20/10"] [--slots 5 --universe 30]
   Rules (set in advance; 10 variants in all, so judge the adjusted p-value for 10 tries):
     SMA n      long while the close is above its n-day average (n = 50, 100, 200)
     Donchian   buy a close above the highest high of the last a days, sell a close below the lowest low of the last b days (a/b = 20/10, 55/20)
     + BTC filter   each of the five again, but only while Bitcoin is above its own 200-day average (enter only then; leave when it falls below)
   --slots K --universe M = SMALL ACCOUNT: at most K positions at once (each 1/K of the account), chosen only from the M most liquid coins that day (trailing 30-day average dollar volume, known before the day), new signals taken in order of liquidity while a slot is free; a signal that fires while all slots are full is skipped (never entered mid-trend).
   --delay N acts on each signal N days late (a check that no result depends on trading at the very close that triggered it); --from/--to limit the period; --only runs the rules whose name contains the text.
   Signals use the close of day t and the position is held from that close, so no day looks ahead. Each switch costs --fee % per round trip (half on entry, half on exit).
   Per rule: TRADES (each in-and-out of one coin): expectancy, win rate vs break-even win rate, payoff, profit factor, interval over exit days, share of winning days that supplies half the winnings,
   and the LUCK check (random start dates on the same coins with the same holding lengths, same fee); then the PORTFOLIO (equal weight over every coin with history, cash earns nothing):
   yearly return, CAGR, worst drawdown, Sharpe, against buying and holding Bitcoin and the equal-weight basket.
   Limits: only coins listed today are in the data (survivorship bias flatters every long strategy and a "buy the winners" idea most); no spread or slippage beyond the fee. */
const fs = require("fs"), path = require("path"), {expectancy, dayBootstrap, mean, rng} = require("./stats");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const dir = argv[0], FEE = +opt("--fee", 1.4), SIMS = +opt("--sims", 1000), FROM = Date.parse(opt("--from", "2021-01-01")), TO = Date.parse(opt("--to", "2100-01-01")), DELAY = +opt("--delay", 0), ONLY = opt("--only", ""), SLOTS = +opt("--slots", 0), UNIV = +opt("--universe", 30), MINROWS = +opt("--min-days", 250), TRIALS = +opt("--trials", 170);
if (!dir || !fs.existsSync(dir)) { console.error("usage: node trend.js <daily candles folder> [--fee 1.4] [--sims 1000] [--from 2021-01-01] [--min-days 250]"); process.exit(1); }
const D = {};
for (const f of fs.readdirSync(dir).filter(n => /-USD\.csv$/.test(n))) {
  const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n").slice(1).map(x => { const c = x.split(","); return {t: Date.parse(c[0]), h: +c[2], l: +c[3], c: +c[4], v: +c[5]}; }).filter(r => r.c > 0 && r.t === r.t);
  if (l.length >= MINROWS) D[f.replace(".csv", "")] = l;
}
const coins = Object.keys(D), BTC = D["BTC-USD"]; if (!BTC) { console.error("BTC-USD missing"); process.exit(1); }
const sma = (a, i, n) => { if (i < n - 1) return NaN; let s = 0; for (let k = i - n + 1; k <= i; k++) s += a[k].c; return s / n; };
const hiN = (a, i, n) => { let m = -Infinity; for (let k = i - n; k < i; k++) m = Math.max(m, a[k].h); return m; }, loN = (a, i, n) => { let m = Infinity; for (let k = i - n; k < i; k++) m = Math.min(m, a[k].l); return m; };
const btcOk = new Map(); BTC.forEach((r, i) => { const s = sma(BTC, i, 200); if (s === s) btcOk.set(r.t, r.c > s); });
// position series per coin for a rule: pos[i] = 1 if long after the close of day i
let RULES = [];
for (const n of [50, 100, 200]) RULES.push({name: `SMA ${n}`, f: (a, i, p) => (i >= n ? (p ? a[i].c > sma(a, i, n) : a[i].c > sma(a, i, n)) : false)});
for (const [A, B] of [[20, 10], [55, 20]]) RULES.push({name: `Donchian ${A}/${B}`, f: (a, i, p) => (i >= A ? (p ? a[i].c >= loN(a, i, B) : a[i].c > hiN(a, i, A)) : false)});
for (const r of RULES.slice()) RULES.push({name: r.name + " + BTC>200d", f: r.f, filter: true});
function positions(a, rule) { const raw = new Uint8Array(a.length); let p = 0; for (let i = 0; i < a.length; i++) { let want = rule.f(a, i, p); if (rule.filter) { const ok = btcOk.get(a[i].t); if (!ok) want = false; } p = want ? 1 : 0; raw[i] = p; } if (!DELAY) return raw; const pos = new Uint8Array(a.length); for (let i = DELAY; i < a.length; i++) pos[i] = raw[i - DELAY]; return pos; }
function trades(rule) {
  const out = [];   // a position still open on the last candle is closed (marked) there, with its exit fee
  for (const c of coins) { const a = D[c], pos = positions(a, rule); let e = -1;
    for (let i = 0; i < a.length; i++) { if (pos[i] && e < 0) e = i; if (e >= 0 && (!pos[i] || i === a.length - 1)) { if (a[e].t >= FROM && a[i].t <= TO) out.push({t: a[i].t, prod: c, v: (a[i].c / a[e].c - 1) * 100 - FEE, days: i - e, e, open: !!pos[i]}); e = -1; } } }
  return out.sort((x, y) => x.t - y.t);
}
function portfolio(rule) {
  const dates = new Map(); // date -> {sum, n}
  for (const c of coins) { const a = D[c], pos = rule ? positions(a, rule) : null;
    for (let i = 1; i < a.length; i++) { if (a[i].t < FROM || a[i].t > TO) continue; const held = rule ? pos[i - 1] : 1, sw = rule ? (pos[i] !== pos[i - 1] ? 1 : 0) : 0, r = (held ? a[i].c / a[i - 1].c - 1 : 0) - sw * FEE / 200;   // half the round trip per switch; cost drawn on the switch day
      const e = dates.get(a[i].t) || {s: 0, n: 0}; e.s += r; e.n++; dates.set(a[i].t, e); } }
  return [...dates.entries()].sort((x, y) => x[0] - y[0]).map(([t, e]) => [t, e.s / e.n]);
}
function stats(series) {
  let eq = 1, pk = 1, dd = 0; const yr = {}, r = series.map(x => x[1]);
  for (const [t, x] of series) { eq *= 1 + x; pk = Math.max(pk, eq); dd = Math.min(dd, eq / pk - 1); const y = new Date(t).getUTCFullYear(); yr[y] = (yr[y] || 1) * (1 + x); }
  const m = mean(r), sd = Math.sqrt(mean(r.map(x => (x - m) ** 2))), yrs = series.length / 365;
  return {cagr: (Math.pow(eq, 1 / yrs) - 1) * 100, dd: dd * 100, sharpe: sd ? m / sd * Math.sqrt(365) : 0, yr, total: (eq - 1) * 100};
}
// ---- small account: K slots, liquidity-ranked universe ----------------------------------------------------------------
function slotSim(rule, K, M) {   // dv[c][i] = mean dollar volume of the 30 days BEFORE day i (day i's own volume is not known at its open)
  const pos = {}, idx = {}, dv = {}, T = new Set();
  for (const c of coins) { const a = D[c]; pos[c] = positions(a, rule); idx[c] = new Map(a.map((r, i) => [r.t, i])); const d = new Float64Array(a.length); let s = 0; for (let i = 0; i < a.length; i++) { d[i] = i >= 30 ? s / 30 : NaN; s += a[i].c * a[i].v; if (i >= 30) s -= a[i - 30].c * a[i - 30].v; } dv[c] = d; for (const r of a) T.add(r.t); }
  const days = [...T].sort((x, y) => x - y), held = new Map(), trs = [], ser = [];
  for (const t of days) {
    if (t < FROM || t > TO) continue;
    let ret = 0, cost = 0;
    for (const [c, e] of [...held]) { const i = idx[c].get(t); if (i == null || i < 1) continue; ret += D[c][i].c / D[c][i - 1].c - 1; if (!pos[c][i]) { trs.push({t, prod: c, v: (D[c][i].c / D[c][e].c - 1) * 100 - FEE, days: i - e}); held.delete(c); cost += FEE / 200; } }
    const cand = [];
    for (const c of coins) { if (held.has(c)) continue; const i = idx[c].get(t); if (i == null || i < 1 || !pos[c][i] || pos[c][i - 1]) continue; const d = dv[c][i]; if (d === d) cand.push([c, i, d]); }
    if (cand.length) { const rankOf = day => { const r = []; for (const c of coins) { const i = idx[c].get(day); if (i != null && dv[c][i] === dv[c][i]) r.push([c, dv[c][i]]); } return r.sort((x, y) => y[1] - x[1]).slice(0, M).map(x => x[0]); }, top = new Set(rankOf(t));
      for (const [c, i] of cand.filter(x => top.has(x[0])).sort((x, y) => y[2] - x[2])) { if (held.size >= K) break; held.set(c, i); cost += FEE / 200; } }
    ser.push([t, (ret - cost) / K]);
  }
  for (const [c, e] of held) { const a = D[c], i = a.length - 1; if (a[i].t <= TO) trs.push({t: a[i].t, prod: c, v: (a[i].c / a[e].c - 1) * 100 - FEE, days: i - e, open: true}); }   // still held at the end: marked at the last close, with the exit fee
  return {trs, ser};
}
const btcSeries = BTC.slice(1).map((r, i) => [r.t, r.c / BTC[i].c - 1]).filter(x => x[0] >= FROM && x[0] <= TO), f2 = v => (v >= 0 ? "+" : "") + v.toFixed(2), f0 = v => (v >= 0 ? "+" : "") + v.toFixed(0);
if (ONLY) RULES = RULES.filter(r => r.name.includes(ONLY));
const rnd = rng(5);
function luck(tr) {   // random start dates on the same coins with the same holding lengths, inside the same period (--from/--to)
  const win = {}; for (const c of coins) { const a = D[c]; let i0 = a.findIndex(r => r.t >= FROM), i1 = a.length - 1; while (i1 >= 0 && a[i1].t > TO) i1--; win[c] = [i0, i1]; }
  const obs = mean(tr.map(t => t.v)), sims = [];
  for (let s = 0; s < SIMS; s++) { let tot = 0, n = 0; for (const t of tr) { const [i0, i1] = win[t.prod]; if (i0 < 0 || i1 - t.days <= i0) continue; const i = i0 + Math.floor(rnd() * (i1 - t.days - i0)), a = D[t.prod]; tot += (a[i + t.days].c / a[i].c - 1) * 100 - FEE; n++; } if (n) sims.push(tot / n); }
  const mu = mean(sims), p = sims.filter(v => v >= obs).length / sims.length; return {mu, p, pa: 1 - Math.pow(1 - Math.max(p, 1 / SIMS), TRIALS)};
}
console.log(`TREND FOLLOWING: ${coins.length} coins with 250+ days, from ${new Date(FROM).toISOString().slice(0, 10)} to ${new Date(Math.min(TO, Date.now())).toISOString().slice(0, 10)}, delay ${DELAY} d, fee ${FEE}% per round trip, ${TRIALS} rule variants, ${SIMS} random runs`);
const sb = stats(btcSeries), sw = stats(portfolio(null));
console.log(`\nBENCHMARKS  buy & hold BTC: total ${f0(sb.total)}%, CAGR ${f2(sb.cagr)}%, worst drawdown ${f0(sb.dd)}%, Sharpe ${sb.sharpe.toFixed(2)}   |   equal-weight basket of all coins: total ${f0(sw.total)}%, CAGR ${f2(sw.cagr)}%, drawdown ${f0(sw.dd)}%, Sharpe ${sw.sharpe.toFixed(2)}`);
const years = Object.keys(sb.yr);
console.log("  by year  " + years.map(y => y + " BTC " + f0((sb.yr[y] - 1) * 100) + "% basket " + f0((sw.yr[y] - 1) * 100) + "%").join(" | "));
if (SLOTS) {
  console.log(`\nSMALL ACCOUNT: ${SLOTS} slots (each ${(100 / SLOTS).toFixed(0)}% of the account), the ${UNIV} most liquid coins, signals taken in liquidity order; cash earns nothing`);
  console.log("  " + "rule".padEnd(26) + "trades".padStart(7) + "expect.".padStart(9) + "win".padStart(6) + "b/e".padStart(6) + "payoff".padStart(8) + "  95% interval".padEnd(20) + "edge".padStart(7) + "adj p".padStart(8) + "total %".padStart(9) + "CAGR %".padStart(8) + "drawdown".padStart(9) + "Sharpe".padStart(8) + "  by year");
  for (const rule of RULES) { const {trs, ser} = slotSim(rule, SLOTS, UNIV), st = stats(ser); if (trs.length < 20) { console.log("  " + rule.name.padEnd(26) + "too few trades (" + trs.length + ")"); continue; }
    const E = expectancy(trs), ci = dayBootstrap(trs), L = luck(trs.map(t => ({...t, days: Math.max(1, t.days)})));
    console.log("  " + rule.name.padEnd(26) + String(E.n).padStart(7) + f2(E.expectancy).padStart(9) + (Math.round(E.win * 100) + "%").padStart(6) + (Math.round(E.breakEvenWin * 100) + "%").padStart(6) + E.payoff.toFixed(2).padStart(8) + ("  [" + f2(ci ? ci.lo : NaN) + ", " + f2(ci ? ci.hi : NaN) + "]").padEnd(20) + f2(E.expectancy - L.mu).padStart(7) + (L.pa < 0.001 ? "<0.001" : L.pa.toFixed(3)).padStart(8) + f0(st.total).padStart(9) + f2(st.cagr).padStart(8) + (f0(st.dd) + "%").padStart(9) + st.sharpe.toFixed(2).padStart(8) + "  " + Object.keys(st.yr).map(y => y + " " + f0((st.yr[y] - 1) * 100) + "%").join(" ")); }
  console.log("\nReading guide: same rules as the full-market table, but only what an account of a few positions could actually hold. Compare with the BTC line above. Small samples: one lucky coin matters.");
  process.exit(0);
}
console.log("\n  TRADES".padEnd(26) + "n".padStart(6) + "expect.".padStart(9) + "win".padStart(6) + "b/e".padStart(6) + "payoff".padStart(8) + "PF".padStart(6) + "avg days".padStart(9) + "  95% interval (exit days)".padEnd(28) + "edge vs random".padStart(15) + "  adj p".padStart(8));
const rep = [];
for (const rule of RULES) {
  const tr = trades(rule); if (tr.length < 30) { console.log("  " + rule.name.padEnd(24) + "too few trades (" + tr.length + ")"); continue; }
  const E = expectancy(tr), ci = dayBootstrap(tr), L = luck(tr), win = Math.round(E.win * 100);
  console.log("  " + rule.name.padEnd(24) + String(E.n).padStart(6) + f2(E.expectancy).padStart(9) + (win + "%").padStart(6) + (Math.round(E.breakEvenWin * 100) + "%").padStart(6) + E.payoff.toFixed(2).padStart(8) + E.profitFactor.toFixed(2).padStart(6) + mean(tr.map(t => t.days)).toFixed(0).padStart(9) + ("  [" + f2(ci ? ci.lo : NaN) + ", " + f2(ci ? ci.hi : NaN) + "]").padEnd(28) + f2(E.expectancy - L.mu).padStart(15) + (L.pa < 0.001 ? "<0.001" : L.pa.toFixed(3)).padStart(8));
  rep.push({rule, tr, E});
}
console.log("\n  PORTFOLIO (equal weight over every coin with history; cash earns nothing)");
console.log("  " + "rule".padEnd(24) + "total %".padStart(9) + "CAGR %".padStart(9) + "drawdown".padStart(10) + "Sharpe".padStart(8) + "  by year");
for (const rule of RULES) { const st = stats(portfolio(rule)); console.log("  " + rule.name.padEnd(24) + f0(st.total).padStart(9) + f2(st.cagr).padStart(9) + (f0(st.dd) + "%").padStart(10) + st.sharpe.toFixed(2).padStart(8) + "  " + Object.keys(st.yr).map(y => y + " " + f0((st.yr[y] - 1) * 100) + "%").join(" ")); }
console.log("\nReading guide: a rule is only interesting if its expectancy interval's low end is above 0, its edge over random start dates is positive with an adjusted p under 0.05, the winners recur (not one year), and its portfolio\n  beats buying Bitcoin or the basket after the drawdown it asks you to sit through. Survivorship bias (only today's listed coins) overstates every row.");

```


## server/replay/meter4h.js

```js
#!/usr/bin/env node
"use strict";
/* Offline replay: does a 4-hour, per-coin-adaptive meter (and the price's place in its 4-hour range) say anything about what a flag did next?
   Reads CSVs from the logs folder (minute-*.csv, flags.csv, near-misses.csv, missed-moves.csv). Changes nothing, logs nothing.
   Usage: node server/replay/meter4h.js <logs folder> [--fee 1.4]
   Meter (4 hours before the event, from minute rows):
     flow  = trade-count-weighted buy share, scaled -1..+1
     slope = 4h price change / (this coin's own 1-minute volatility x sqrt(240)), clipped to +-3, scaled -1..+1   (the adaptive part)
     m4h   = mean of the two      pos = where price sits in its 4h range (0 = low, 1 = high)      dhi = % below the 4h high
   Outcome = the flag's 15-minute change minus the round-trip fee (default 1.4 = taker in + maker out). Independent episode = first flag of a coin; later flags of
   that coin within 15 minutes are the same episode. */
const fs = require("fs"), path = require("path");
const dir = process.argv[2], fi = process.argv.indexOf("--fee"), fee = fi > 0 ? +process.argv[fi + 1] : 1.4;
if (!dir || !fs.existsSync(dir)) { console.error("usage: node meter4h.js <logs folder> [--fee 1.4]"); process.exit(1); }
const WIN = 4 * 3600e3, EP_S = 900;
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };

const mins = {};
for (const f of fs.readdirSync(dir).filter(n => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)).sort())
  for (const r of read(f)) (mins[r.prod] = mins[r.prod] || []).push({t: Date.parse(r.time_utc), h: +r.high, l: +r.low, c: +r.close, n: +r.trades, b: +r.buy_pct});
for (const k of Object.keys(mins)) mins[k].sort((a, b) => a.t - b.t);

function meter(prod, T) {
  const a = mins[prod]; if (!a) return null;
  const w = a.filter(r => r.t >= T - WIN && r.t < T);
  if (w.length < 120 || w[0].t > T - WIN + 600e3 || T - w[w.length - 1].t > 180e3) return null;            // need near-full coverage right up to the event
  let tot = 0, net = 0, hi = -Infinity, lo = Infinity; const rets = [];
  for (let i = 0; i < w.length; i++) {
    tot += w[i].n; net += w[i].n * (w[i].b - 50) / 50; hi = Math.max(hi, w[i].h); lo = Math.min(lo, w[i].l);
    if (i && w[i - 1].c > 0 && w[i].c > 0) rets.push(Math.log(w[i].c / w[i - 1].c));
  }
  if (!tot || rets.length < 60 || hi <= lo) return null;
  const mean = rets.reduce((x, y) => x + y, 0) / rets.length, sd = Math.sqrt(rets.reduce((x, y) => x + (y - mean) ** 2, 0) / rets.length);
  const c = w[w.length - 1].c, ret = Math.log(c / w[0].c), z = sd > 0 ? Math.max(-3, Math.min(3, ret / (sd * Math.sqrt(240)))) / 3 : 0, flow = net / tot;
  return {flow, slope: z, m4h: (flow + z) / 2, pos: (c - lo) / (hi - lo), dhi: (hi / c - 1) * 100};
}

const mean = a => { a = a.filter(Number.isFinite); return a.reduce((x, y) => x + y, 0) / a.length; };
function table(title, rows, buckets) {
  console.log("\n" + title);
  console.log("  bucket".padEnd(26) + "n".padStart(4) + "  mean net15  win%  mean net5");
  for (const [name, fn] of buckets) { const s = rows.filter(fn); if (!s.length) { console.log("  " + name.padEnd(24) + "0".padStart(4)); continue; }
    console.log("  " + name.padEnd(24) + String(s.length).padStart(4) + (mean(s.map(r => r.n15)).toFixed(2) + "%").padStart(12) + (Math.round(100 * s.filter(r => r.n15 > 0).length / s.length) + "%").padStart(7) + (mean(s.map(r => r.n5)).toFixed(2) + "%").padStart(11)); }
}
const BK = [["all", () => true],
  ["m4h < -0.2 (4h bearish)", r => r.m.m4h < -0.2], ["m4h -0.2..0.2", r => r.m.m4h >= -0.2 && r.m.m4h <= 0.2], ["m4h > 0.2 (4h bullish)", r => r.m.m4h > 0.2],
  ["pos < 0.33 (low in range)", r => r.m.pos < 0.33], ["pos 0.33..0.67", r => r.m.pos >= 0.33 && r.m.pos <= 0.67], ["pos > 0.67 (high in range)", r => r.m.pos > 0.67],
  ["within 0.5% of 4h high", r => r.m.dhi <= 0.5], ["flow < 0 (4h net selling)", r => r.m.flow < 0], ["flow >= 0 (4h net buying)", r => r.m.flow >= 0]];

// ---- flags ----
const flags = read("flags.csv").filter(r => r.chg_15m_pct !== "" && r.chg_15m_pct != null), seen = new Set(), rows = [];
for (const r of flags) { const key = r.time_utc + r.prod + r.flag; if (seen.has(key)) continue; seen.add(key);
  const t = Date.parse(r.time_utc), m = meter(r.prod, t); if (!m) continue;
  rows.push({t, prod: r.prod, lvl: r.flag, m, n15: +r.chg_15m_pct - fee, n5: (r.chg_5m_pct === "" ? NaN : +r.chg_5m_pct) - fee}); }
rows.sort((a, b) => a.t - b.t);
const lastEp = {}, eps = [];
for (const r of rows) { if (lastEp[r.prod] != null && r.t - lastEp[r.prod] < EP_S * 1000) continue; lastEp[r.prod] = r.t; eps.push(r); }
if (process.argv.includes("--dump")) fs.writeFileSync(process.argv[process.argv.indexOf("--dump") + 1], JSON.stringify(eps.map(r => ({t: r.t, prod: r.prod, n15: r.n15, dhi: r.m.dhi, m4h: r.m.m4h, pos: r.m.pos, flow: r.m.flow}))));   // the episodes behind every table, for checks by coin
console.log(`Flags with a complete 4h window: ${rows.length} of ${flags.length} finished flags; independent episodes: ${eps.length} (coins: ${[...new Set(eps.map(r => r.prod))].map(c => c.replace("-USD", "") + " " + eps.filter(r => r.prod === c).length).join(", ")}). Fee ${fee}%.`);
table("ALL FLAGS (rows overlap in time: do not read as independent)", rows, BK);
table("INDEPENDENT EPISODES (first flag of each coin per 15 min)", eps, BK);
if (eps.length >= 8) {
  const mid = eps[Math.floor(eps.length / 2)].t, h1 = eps.filter(r => r.t < mid), h2 = eps.filter(r => r.t >= mid);
  console.log(`\nTIME HALVES (episodes): first half n=${h1.length}, second half n=${h2.length}`);
  for (const [name, fn] of [["m4h > 0.2", r => r.m.m4h > 0.2], ["m4h < -0.2", r => r.m.m4h < -0.2], ["pos > 0.67", r => r.m.pos > 0.67], ["pos < 0.33", r => r.m.pos < 0.33]]) {
    const a = h1.filter(fn), b = h2.filter(fn); console.log("  " + name.padEnd(14) + "half 1: " + (a.length ? `n=${a.length} mean ${mean(a.map(r => r.n15)).toFixed(2)}%` : "n=0") + "   half 2: " + (b.length ? `n=${b.length} mean ${mean(b.map(r => r.n15)).toFixed(2)}%` : "n=0"));
  }
}

const {progress} = require("./progress");
progress("4-hour meter buckets (net after fee)", eps, BK.slice(1).map(([n, f]) => [n, f]), r => r.n15);

// ---- missed moves: what did the 4h meter say before a 2% move, by direction and by whether a flag existed ----
const mm = [], seenM = new Set();
for (const r of read("missed-moves.csv")) { const key = r.time_utc + r.prod + r.dir; if (seenM.has(key)) continue; seenM.add(key); const t = Date.parse(r.time_utc), m = meter(r.prod, t); if (m) mm.push({dir: r.dir, flag: r.flag, m}); }
if (mm.length) {
  console.log(`\nMISSED-MOVE LOG: ${mm.length} moves with a 4h window. Mean m4h before the move:`);
  for (const [name, fn] of [["up, no flag", r => r.dir === "up" && r.flag === "none"], ["up, flagged/near", r => r.dir === "up" && r.flag !== "none"], ["down, no flag", r => r.dir === "down" && r.flag === "none"], ["down, flagged/near", r => r.dir === "down" && r.flag !== "none"]]) {
    const s = mm.filter(fn); console.log("  " + name.padEnd(22) + (s.length ? `n=${s.length}  m4h ${mean(s.map(r => r.m.m4h)).toFixed(2)}  pos ${mean(s.map(r => r.m.pos)).toFixed(2)}` : "n=0")); }
}
console.log("\nReading guide: nothing here is a rule. Adoption needs 30+ independent episodes, +0.5 pts mean net in both time halves and on 2+ coins/days, beats control.");

```


## server/history/features.js

```js
#!/usr/bin/env node
"use strict";
/* Episode feature table for the "flag as a filter" study. Read-only. Usage: node server/history/features.js <logs folder> [--out features.csv]
   One row per episode (first early/conf flag of a coin per 15 minutes). Columns: what the flag itself said, what price/volume did before it (from minute bars),
   what other coins were doing (breadth), and what happened after (gross %, before any fee): 5 min, 15 min, 1 h, 4 h, and the best/worst point inside 15 min.
   Only information available AT the flag goes in the feature columns; outcome columns start with "y_". A minute with no trades is a gap, not a price (last close within 30 min is used). */
const fs = require("fs"), path = require("path");
const dir = process.argv[2], out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : path.join(dir, "features.csv");
if (!dir || !fs.existsSync(dir)) { console.error("usage: node features.js <logs folder> [--out file]"); process.exit(1); }
const read = f => { try { const l = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };
const bars = {}; let lo = Infinity, hi = -Infinity;
for (const f of fs.readdirSync(dir).filter(n => /^minute-\d{4}-\d{2}-\d{2}\.csv$/.test(n)).sort()) for (const r of read(f)) { const m = Math.floor(Date.parse(r.time_utc) / 60000); if (m !== m || !(+r.close > 0)) continue; (bars[r.prod] = bars[r.prod] || []).push([m, +r.high, +r.low, +r.close, +r.trades, +r.buy_pct]); if (m < lo) lo = m; if (m > hi) hi = m; }
const N = hi - lo + 1, C = {}, T = {}, H = {}, L = {}, B = {};
for (const p of Object.keys(bars)) { C[p] = new Float64Array(N).fill(NaN); T[p] = new Float64Array(N); H[p] = new Float64Array(N).fill(NaN); L[p] = new Float64Array(N).fill(NaN); B[p] = new Float64Array(N).fill(NaN); for (const [m, h, l, c, t, b] of bars[p]) { C[p][m - lo] = c; H[p][m - lo] = h; L[p][m - lo] = l; T[p][m - lo] = t; B[p][m - lo] = b; } }
const at = (p, i, back = 30) => { const a = C[p]; for (let k = 0; k <= back && i - k >= 0; k++) if (a[i - k] === a[i - k]) return a[i - k]; return NaN; };
const pctBack = (p, i, n, px) => { const b = at(p, i - n); return b === b ? (px / b - 1) * 100 : NaN; };
const med = a => { const s = a.filter(x => x === x).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const flags = read("flags.csv").filter(r => r.flag === "early" || r.flag === "conf").map(r => ({t: Date.parse(r.time_utc), r})).sort((a, b) => a.t - b.t), last = {}, rows = [], coins = Object.keys(bars);
const cols = ["time_utc", "prod", "conf", "move_pct", "buy_pct", "building", "fast", "r5", "r15", "r60", "r240", "pos240", "from_hi240", "gain_from_low60", "vol_ratio", "buy_pct_15m", "range15", "up_others", "down_others", "n_others", "hour", "dow", "dhi_prior", "cov_ok", "y_5m", "y_15m", "y_60m", "y_240m", "y_hi15", "y_lo15"];
for (const {t, r} of flags) {
  if (last[r.prod] && t - last[r.prod] < 9e5) continue; last[r.prod] = t; const p = r.prod; if (!C[p]) continue;
  const i = Math.floor(t / 60000) - lo, px = +r.price; if (!(px > 0) || i < 241 || i + 241 > N) continue;
  let h4 = -Infinity, l4 = Infinity, l60 = Infinity; for (let k = 1; k <= 240; k++) { const h = H[p][i - k], l = L[p][i - k]; if (h === h) { if (h > h4) h4 = h; if (l < l4) l4 = l; if (k <= 60 && l < l60) l60 = l; } }
  if (h4 === -Infinity) continue;
  const tr15 = (a, b) => { let s = 0; for (let k = a; k < b; k++) s += T[p][i - k] || 0; return s; }, base = []; for (let k = 16; k < 241; k += 15) base.push(tr15(k, k + 15));
  let bs = 0, bn = 0; for (let k = 1; k <= 15; k++) { const b = B[p][i - k], tt = T[p][i - k]; if (b === b && tt) { bs += b * tt; bn += tt; } }
  let ph15 = -Infinity, pl15 = Infinity; for (let k = 1; k <= 15; k++) { const h = H[p][i - k], l = L[p][i - k]; if (h === h) { if (h > ph15) ph15 = h; if (l < pl15) pl15 = l; } }
  const pr15 = ph15 > -Infinity ? (ph15 / pl15 - 1) * 100 : NaN;     // range of the 15 minutes BEFORE the flag (never use bars after it in a feature column)
  let h15 = -Infinity, l15 = Infinity; for (let k = 1; k <= 15; k++) { const h = H[p][i + k], l = L[p][i + k]; if (h === h && h > h15) h15 = h; if (l === l && l < l15) l15 = l; }
  // every feature uses only COMPLETE minutes before the flag's minute (k >= 1): the flag minute's own bar holds trades after the flag.
  // the 4h window strictly before the flag minute, as replay/meter4h.js measures it: distance of the last close below that window's high, and whether the window is nearly complete
  let ph = -Infinity, pc = NaN, cnt = 0, lastI = -1; for (let k = 1; k <= 240; k++) { const h = H[p][i - k]; if (h === h) { cnt++; if (h > ph) ph = h; if (lastI < 0) { lastI = k; pc = C[p][i - k]; } } }
  const covOk = cnt >= 120 && lastI >= 1 && lastI <= 3 ? 1 : 0;   // at least half of the 240 minutes present, newest bar within 3 minutes of the flag
  let up = 0, dn = 0, n = 0; for (const q of coins) if (q !== p) { const c0 = at(q, i - 1), c30 = at(q, i - 31); if (c0 === c0 && c30 === c30) { n++; const g = (c0 / c30 - 1) * 100; if (g >= 1) up++; else if (g <= -1) dn++; } }
  const y = k => { const f = at(p, i + k, 10); return f === f ? (f / px - 1) * 100 : NaN; }, d = new Date(t), f = v => (v === v && isFinite(v) ? +v.toFixed(4) : "");
  rows.push([d.toISOString().replace(".000", ""), p, r.flag === "conf" ? 1 : 0, r.move_pct, r.buy_pct, r.building, r.fast, f(pctBack(p, i, 5, px)), f(pctBack(p, i, 15, px)), f(pctBack(p, i, 60, px)), f(pctBack(p, i, 240, px)),
    f((px - l4) / (h4 - l4 || 1)), f((px / h4 - 1) * 100), f((px / l60 - 1) * 100), f(tr15(1, 16) / (med(base) || NaN)), f(bn ? bs / bn : NaN), f(pr15),
    up, dn, n, d.getUTCHours(), d.getUTCDay(), f(ph > -Infinity && pc === pc ? (ph / pc - 1) * 100 : NaN), covOk, f(y(5)), f(y(15)), f(y(60)), f(y(240)), f(h15 > -Infinity ? (h15 / px - 1) * 100 : NaN), f(l15 < Infinity ? (l15 / px - 1) * 100 : NaN)].join(","));
}
fs.writeFileSync(out, [cols.join(",")].concat(rows).join("\n") + "\n");
console.log(`${rows.length} episodes, ${coins.length} coins -> ${out}`);

```


## server/history/backfill.js

```js
#!/usr/bin/env node
"use strict";
/* Historical backfill: download a coin's full trade history from Coinbase's public API and replay it through the same engine the live logger
   uses, writing flags.csv / dumps.csv / near-misses.csv / missed-moves.csv / minute-*.csv in the logger's own format (live = 0). Read-only
   toward the live logs: it writes only to --out. No keys, no dependencies.
   Usage: node server/history/backfill.js RITUAL-USD [--cache <dir>] [--out <dir>] [--from 2026-11-01] [--to 2026-12-01] [--no-download] [--no-replay]
   Download: newest to oldest, 1000 trades per call, one file per page in <cache>/<coin>/ (resumable: pages already there are kept).
   Replay: oldest to newest through createEngine, ticking every second like the logger does.
   Limits (so nobody over-reads it): there is no historical bid/ask, so spread columns stay blank; Bitcoin is not replayed, so the btc_* columns stay blank
   (the flag rule itself does not use Bitcoin). Trades carry the exchange's timestamp, the live feed uses receipt time: compare.js measures the difference. */
const fs = require("fs"), os = require("os"), path = require("path");
const {getJson, REST} = require("../feed");
const {createEngine} = require("../engine"), {createStore} = require("../logstore");

const argv = process.argv.slice(2), opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const prod = argv.find((a, i) => !a.startsWith("--") && (i === 0 || !["--cache", "--out", "--from", "--to"].includes(argv[i - 1])));
if (!prod || !/^[A-Z0-9]+-USD$/.test(prod)) { console.error("usage: node server/history/backfill.js COIN-USD [--cache dir] [--out dir] [--from date] [--to date] [--no-download] [--no-replay]"); process.exit(1); }
const CACHE = opt("--cache", path.join(process.env.TMPDIR || os.tmpdir(), "candles-history")), OUT = opt("--out", path.join(CACHE, "out-" + prod));
const FROM = opt("--from") ? Date.parse(opt("--from")) / 1000 : 0, TO = opt("--to") ? Date.parse(opt("--to")) / 1000 : Infinity;
const dir = path.join(CACHE, prod); fs.mkdirSync(dir, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = m => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

// ---- download ------------------------------------------------------------------------------------------------------------
const pageFiles = () => fs.readdirSync(dir).filter(f => /^p-\d+\.csv$/.test(f)).map(f => +f.slice(2, -4)).sort((a, b) => a - b);   // named by the page's lowest trade id
async function page(after) {
  for (let k = 0; k < 6; k++) {
    try { return await getJson(`${REST}/products/${prod}/trades?limit=1000${after ? `&after=${after}` : ""}`); }
    catch (e) { await sleep(500 * 2 ** k); if (k === 5) throw e; }      // 429 or a blip: back off and retry
  }
}
const save = r => {                                                      // r is newest-first; the taker side is the opposite of the listed (maker) side, as in feed.js
  const lo = r[r.length - 1].trade_id;
  fs.writeFileSync(path.join(dir, `p-${lo}.csv`), r.slice().reverse().map(x => [x.trade_id, (Date.parse(x.time) / 1000).toFixed(3), x.price, x.size, x.side === "buy" ? "sell" : "buy"].join(",")).join("\n") + "\n");
};
const readPage = id => fs.readFileSync(path.join(dir, `p-${id}.csv`), "utf8").trim().split("\n").map(l => { const c = l.split(","); return {id: +c[0], t: +c[1], p: +c[2], size: +c[3], side: c[4]}; });
async function download() {
  const have = pageFiles(); let calls = 0, trades = 0;
  const newest = have.length ? readPage(have[have.length - 1]).pop().id : 0;
  log(`Download ${prod}: ${have.length} pages cached${have.length ? ` (up to trade ${newest})` : ""}.`);
  // 1) from the latest trade downward, saving each page as it arrives: until the cached top (or, with no cache, until the start or --from)
  let r = await page(""), low = Infinity; calls++;
  while (r && r.length) {
    const fresh = r.filter(x => x.trade_id > newest);
    if (fresh.length) { save(fresh); trades += fresh.length; low = Math.min(low, fresh[fresh.length - 1].trade_id); }
    if (calls % 50 === 0) log(`  ${calls} calls, ${trades} trades, back to ${r[r.length - 1].time}`);
    if (fresh.length < r.length || r[r.length - 1].trade_id <= 1) break;
    if (!have.length && FROM && Date.parse(r[r.length - 1].time) / 1000 < FROM) break;
    await sleep(110); r = await page(r[r.length - 1].trade_id); calls++;      // 110 ms: inside the public limit (10 requests a second)
  }
  // 2) older than the cache: continue below the lowest cached page
  let cursor = have.length ? have[0] : 0, old = false;
  while (cursor > 1 && !old) {
    r = await page(cursor); calls++; if (!r.length) break;
    save(r); trades += r.length; cursor = r[r.length - 1].trade_id;
    if (FROM && Date.parse(r[r.length - 1].time) / 1000 < FROM) old = true;
    if (calls % 50 === 0) log(`  ${calls} calls, ${trades} trades, back to ${r[r.length - 1].time}`);
    await sleep(110);
  }
  log(`Download done: ${calls} calls, ${trades} new trades.`);
}

// ---- replay --------------------------------------------------------------------------------------------------------------
function replay() {
  fs.rmSync(OUT, {recursive: true, force: true}); fs.mkdirSync(OUT, {recursive: true});
  const cfg = {push: false, logDir: OUT, runHours: {enabled: false}, coins: [prod]}; cfg.rulesSet = require("../rules").load(cfg).set;
  const store = createStore(cfg, () => {});
  const eng = createEngine({
    onFlag: e => store.appendOpen(e),
    onFlagDone: e => (e.dump ? store.appendDump(e) : e.move ? store.appendMove(e) : e.near ? store.appendNear(e) : store.appendFlag(e)),
    onMinute: r => store.appendMinute(r),
  });
  let next = null, n = 0, first = null, last = null;
  for (const id of pageFiles()) {
    for (const x of readPage(id)) {
      if (x.t < FROM || x.t > TO) continue;
      if (next == null) { next = Math.floor(x.t) + 1; first = x.t; }
      while (next <= x.t) { eng.tick(next, false); next++; }
      eng.ingest(prod, x, false); n++; last = x.t;
    }
  }
  if (next != null) { for (const end = next + 20 * 60; next <= end; next++) eng.tick(next, false); eng.flush(); }   // let the last flags finish their 15-minute outcomes
  const rows = f => { try { return fs.readFileSync(path.join(OUT, f), "utf8").trim().split("\n").length - 1; } catch (e) { return 0; } };
  log(`Replayed ${n} trades (${first ? new Date(first * 1000).toISOString() : "-"} to ${last ? new Date(last * 1000).toISOString() : "-"}) -> ${OUT}`);
  log(`flags.csv ${rows("flags.csv")} rows, dumps.csv ${rows("dumps.csv")}, near-misses.csv ${rows("near-misses.csv")}, missed-moves.csv ${rows("missed-moves.csv")}`);
}

(async () => {
  if (!argv.includes("--no-download")) await download();
  if (!argv.includes("--no-replay")) replay();
})().catch(e => { console.error("backfill stopped: " + (e && e.stack || e)); process.exit(1); });

```


## server/history/candles.js

```js
#!/usr/bin/env node
"use strict";
/* Download hourly (or daily) candles from Coinbase's public API for every online USD product, one CSV per coin. Read-only toward the logs; no keys.
   Usage: node server/history/candles.js [--out dir] [--gran 3600] [--days 365] [--only A-USD,B-USD]
   Output: <out>/<COIN-USD>.csv with time_utc,open,high,low,close,volume. Resumable: coins with a finished file are skipped.
   Hours with no trades are missing (the API omits them). 300 candles per call, 250 ms between calls (stays well inside the public limit even next to a trade backfill). */
const fs = require("fs"), os = require("os"), path = require("path");
const {getJson, REST} = require("../feed");
const argv = process.argv.slice(2), opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const OUT = opt("--out", path.join(os.tmpdir(), "candles-universe")), GRAN = +opt("--gran", 3600), DAYS = +opt("--days", 365), ONLY = opt("--only", "");
const sleep = ms => new Promise(r => setTimeout(r, ms)), log = m => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
fs.mkdirSync(OUT, {recursive: true});
async function get(url) { for (let k = 0; k < 6; k++) { try { return await getJson(url); } catch (e) { await sleep(500 * 2 ** k); if (k === 5) throw e; } } }
async function coin(id) {
  const file = path.join(OUT, id + ".csv"); if (fs.existsSync(file)) return "have";
  const end0 = Math.floor(Date.now() / 1000 / GRAN) * GRAN, lo = end0 - DAYS * 86400, rows = new Map(); let end = end0, empty = 0;
  while (end > lo) {
    const start = Math.max(lo, end - 300 * GRAN), r = await get(`${REST}/products/${id}/candles?granularity=${GRAN}&start=${new Date(start * 1000).toISOString()}&end=${new Date(end * 1000).toISOString()}`);
    for (const c of r) rows.set(c[0], c);
    if (!r.length) { if (++empty >= 2 && rows.size === 0) break; if (empty >= 3) break; } else empty = 0;     // before the coin existed: stop
    end = start; await sleep(250);
  }
  const t = [...rows.keys()].sort((a, b) => a - b);
  fs.writeFileSync(file + ".tmp", ["time_utc,open,high,low,close,volume"].concat(t.map(k => { const c = rows.get(k); return [new Date(k * 1000).toISOString().replace(".000", ""), c[3], c[2], c[1], c[4], c[5]].join(","); })).join("\n") + "\n");
  fs.renameSync(file + ".tmp", file); return t.length;
}
(async () => {
  let ps = (await getJson(`${REST}/products`)).filter(p => p.quote_currency === "USD" && p.status === "online" && !p.trading_disabled && !/^(USDC|USDT|DAI|PYUSD|EURC|GUSD|USDS)$/.test(p.base_currency)).map(p => p.id).sort();
  if (ONLY) ps = ps.filter(p => ONLY.split(",").includes(p));
  log(`${ps.length} coins, ${DAYS} days of ${GRAN}s candles -> ${OUT}`);
  let n = 0; for (const id of ps) { try { const r = await coin(id); if (r !== "have") log(`${id}: ${r} candles (${++n}/${ps.length})`); } catch (e) { log(`${id}: failed ${e.message}`); } }
  log("done");
})();

```


## server/history/compare.js

```js
#!/usr/bin/env node
"use strict";
/* Fidelity check: do the flags a historical replay produces match the flags the live logger recorded for the same period?
   Read-only. Usage: node server/history/compare.js <backfill out folder> <live logs folder> [--coin RITUAL-USD] [--tol 3]
   Looks only at the time span both cover. A flag matches when the same coin and level fire within --tol seconds (default 3).
   Reports matched, only-live and only-backfill counts, and for matched flags the difference in flag price and in the 15-minute outcome.
   Why they can differ: the live feed stamps trades with receipt time, history uses the exchange time; live sees the WebSocket, history the REST list; the live logger
   had restarts and run-hours edges. If most live flags are NOT found in the replay, history cannot stand in for the log. */
const fs = require("fs"), path = require("path");
const argv = process.argv.slice(2), opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const [bf, live] = argv.filter((a, i) => !a.startsWith("--") && !["--coin", "--tol"].includes(argv[i - 1]));
if (!bf || !live) { console.error("usage: node compare.js <backfill out folder> <live logs folder> [--coin RITUAL-USD] [--tol 3]"); process.exit(1); }
const coin = opt("--coin", "RITUAL-USD"), TOL = +opt("--tol", 3) * 1000;
const read = (d, f) => { try { const l = fs.readFileSync(path.join(d, f), "utf8").trim().split("\n"), h = l[0].split(","); return l.slice(1).map(x => { const c = x.split(","), o = {}; h.forEach((k, i) => o[k] = c[i]); return o; }); } catch (e) { return []; } };
const flags = d => read(d, "flags.csv").filter(r => r.prod === coin).map(r => ({t: Date.parse(r.time_utc), lvl: r.flag, p: +r.price, c15: r.chg_15m_pct === "" ? null : +r.chg_15m_pct})).sort((a, b) => a.t - b.t);
const B = flags(bf), L = flags(live);
// the span both cover, from each folder's minute rows for this coin; the last 20 minutes are left out so every flag's 15-minute outcome is complete
const span = d => { let lo = Infinity, hi = -Infinity; for (const f of fs.readdirSync(d).filter(n => /^minute-.*\.csv$/.test(n))) for (const r of read(d, f)) if (r.prod === coin) { const t = Date.parse(r.time_utc); if (t < lo) lo = t; if (t > hi) hi = t; } return {lo, hi}; };
const sb = span(bf), sl = span(live);
if (!isFinite(sb.lo) || !isFinite(sl.lo)) { console.log(`Nothing to compare for ${coin}: no minute rows in ${!isFinite(sb.lo) ? "the backfill" : "the live logs"}.`); process.exit(0); }
const lo = Math.max(sb.lo, sl.lo), hi = Math.min(sb.hi, sl.hi) - 20 * 60e3;
if (!(hi > lo)) { console.log(`The two logs overlap by less than 20 minutes for ${coin}: nothing to compare.`); process.exit(0); }
const inSpan = a => a.filter(x => x.t >= lo && x.t <= hi);
const b = inSpan(B), l = inSpan(L), used = new Set(); let matched = 0; const dp = [], dc = [];
for (const x of l) {
  let best = -1, bd = Infinity;
  b.forEach((y, i) => { if (!used.has(i) && y.lvl === x.lvl && Math.abs(y.t - x.t) <= TOL && Math.abs(y.t - x.t) < bd) { best = i; bd = Math.abs(y.t - x.t); } });
  if (best >= 0) { used.add(best); matched++; dp.push((b[best].p / x.p - 1) * 100); if (x.c15 != null && b[best].c15 != null) dc.push(b[best].c15 - x.c15); }
}
const med = a => { a = [...a].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : null; }, f = (v, n = 3) => v == null ? "-" : v.toFixed(n);
console.log(`Span ${new Date(lo).toISOString()} to ${new Date(hi).toISOString()} (${coin}, tolerance ${TOL / 1000} s)`);
console.log(`  live flags in span:      ${l.length}`);
console.log(`  backfill flags in span:  ${b.length}`);
console.log(`  matched:                 ${matched}  (${l.length ? Math.round(100 * matched / l.length) : 0}% of live flags found in the replay)`);
console.log(`  only in live:            ${l.length - matched}`);
console.log(`  only in backfill:        ${b.length - matched}`);
console.log(`  matched flags: median flag-price difference ${f(med(dp.map(Math.abs)), 4)}%, median 15-minute outcome difference ${f(med(dc.map(Math.abs)))} points`);
const byLvl = lv => `${lv}: live ${l.filter(x => x.lvl === lv).length}, backfill ${b.filter(x => x.lvl === lv).length}`;
console.log("  by level  " + byLvl("early") + " | " + byLvl("conf"));

```


## server/history/merge.js

```js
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

```
