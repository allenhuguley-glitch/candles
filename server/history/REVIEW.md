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
