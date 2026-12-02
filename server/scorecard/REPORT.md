# Coin Candles logger review, baseline scorecard and plan
Reviewed branch `logs` (commits 1d3f954 and 9583c54, pushed 2026-12-02 04:50Z and 05:09Z). Read-only analysis; nothing pushed.

## 1. Data reviewed (it is tiny)
- flags.csv: 2 rows (both FIGHT-USD, 04:46:41Z conf and 04:46:42Z early, both `live=0`, i.e. found by the startup backfill, never traded). 1 independent episode.
- paper-trades.csv: 7 rows = 2 distinct flag trades (both Confirmed FIGHT, copied identically into conf, conf-b, conf-bb) + 1 control trade. Early lanes: zero trades.
- minute-2026-12-02.csv: 138 rows, 25 minutes (04:44Z to 05:08Z), 6 coins. Total about 25 minutes of logging, 1 real data commit.
- summary.md: 55 lines, consistent with the CSVs.
- Plain statement: this is a smoke-test sample. No conclusion about edge is possible. Every edge metric is "insufficient data" by design.

## 2. What worked
1. Pipeline end to end: flags, outcome fill-in, paper trades, minute bars, summary and push all produced consistent files. Summary stamp 05:09:47Z vs last bar 05:08Z (1 min).
2. Data cleanliness: 0 duplicate rows, 0 malformed lines, 0 impossible OHLC in 138 minute rows; 7/7 trade rows internally consistent (net = gross - fees/cost, exit after entry). Outcome columns filled for both flags.
3. Continuity: BTC, FIGHT, ADA, HYPE had all 25 minutes; ETC (20) and VVV (18) have natural "no trade" minutes (thin coins), not feed gaps. Blank `fast`/`building` cells are correct warm-up/thin-coin behaviour (8 rows).
4. Live flagging and paper trading did fire: two live Confirmed flags (entries 04:56:15 and 05:05:25) became paper trades, both exited at the +3% maker target, net +1.585% each. Control also reached +3% (net +1.585%). Fee maths checks out (fee_in 0.90, fee_out 0.515).
5. Backfill safety: both startup flags are `live=0` and were not traded, as designed. Flags in flags.csv appear only after their 15-min outcome completes, so the two live flags are not yet in flags.csv (expected, not a loss).

## 3. What did not work or cannot be judged
1. The paper result is not evidence. FIGHT rose +12.2% in 25 minutes (0.02465 to 0.02766); the control trade made the same +1.585%. P1 (signal minus control) = +0.0 pts, n = 2 vs 1.
2. The two backfill flags were poor entries on the 1-5 minute view: 0/2 up at 1 min (median -1.71%), 1/2 at 5 min, then 2/2 up at 15 min (median +5.35%, net +3.95%). The flag fired into a spike and dipped first (chg_1m -1.3% and -2.1%; lo_15m was -2.0% and -2.8% below the flag price). A -2% stop would have been hit by both if they had been live. FIGHT's median 1-minute range is 1.5% (mean 1.7%), so a 2% stop is about one minute of ordinary noise. Offline replay on these 2 flags: stop 2 gives about -3.8% mean net, stop 3 gives +1.6% (n = 1 episode: a hint only).
3. Filters could not be tested: in the traded cases Building was +0.11 and BTC Building -0.02 (both not bearish), so conf, conf-b and conf-bb were identical. The three lanes triple-count one trade; use de-duplicated trades (the scorecard does).
4. Early lanes have no trades. We cannot tell whether no live Early flag fired, or one fired and was blocked (maxOpen 3, cash, cooldown): nothing in the logs records blocked signals.
5. Stray files on the `logs` branch (NOTES.md, Oldindex.html, index-pre200.html, index.html, server/, about 4,000 lines) came from the early bug. They distract and are the only operational defect found. O2 = 0.
6. Coverage is unmeasurable: 25 minutes, one session. We do not know uptime by hour, how the Mac behaves overnight, or whether sleep causes holes. Push cadence cannot be measured with 1 data commit (target 15 min).
7. Concentration: FIGHT is the only coin that produced anything (93 trades/min). BTC 478/min; ADA 15, HYPE 12; ETC and VVV often have empty minutes. Four of six coins can hardly raise the flag rule.
8. Not measurable yet: lead time, how much of the move was gone at the flag (needs live flags with outcomes), entry slippage (flag price of live flags is not in any file until their outcome is written, and `paper-trades.csv` has no flag price or ask), per-coin behaviour beyond FIGHT, exit-rule comparison (all exits were "target"; no stop, bearish or time exits), time of day.

## 4. Baseline scorecard (run 1)
### Overall score: 75 / 100 - confidence PROVISIONAL (mostly data-health metrics; edge not measurable yet)
Evidence: 8% of the total weight had enough data to score. The overall is the weighted average of the scored metrics only.

| Category | Weight | Scored weight | Score |
|---|---|---|---|
| Detection | 22 | 0 | insufficient data |
| Timing/Edge | 18 | 0 | insufficient data |
| Filters | 8 | 0 | insufficient data |
| Paper vs control | 20 | 0 | insufficient data |
| Exits | 10 | 0 | insufficient data |
| Data quality | 10 | 4 | 100 |
| Coverage/uptime | 7 | 0 | insufficient data |
| Operations | 5 | 4 | 50 |

### Metrics
| ID | Metric | Weight | Value | Score | Sample (min) | Formula |
|---|---|---|---|---|---|---|
| D1 | Flags still ahead after fees at 15 min | 6 | insufficient data | - | 1 (30) | share of flags with chg_15m_pct > FEE(1.4); 0 pts at 20%, 100 at 55% |
| D2 | Median 15-min move after fees | 6 | insufficient data | - | 1 (30) | median(chg_15m_pct) - FEE; 0 pts at -1.5, 100 at +1.0 |
| D3 | Flags higher after 5 min | 3 | insufficient data | - | 1 (30) | share chg_5m_pct > 0; 0 pts at 40%, 100 at 65% |
| D4 | False-alarm rate | 4 | insufficient data | - | 1 (30) | share of flags whose best price in 15 min (hi_15m) never beat FEE; 0 pts at 70%, 100 at 30% |
| D5 | Flag rate sanity (flags/hour, all coins) | 3 | insufficient data | - | 0.4 (6) | flags per hour of minute-data span; 100 inside 0.5..6/h, falls to 0 at 0 or 20/h; needs >=6 h |
| T1 | Room left after flag (median best price, net of fees) | 5 | insufficient data | - | 1 (30) | median((hi_15m/price-1)*100) - FEE; 0 pts at 0, 100 at +3 |
| T2 | Pain after flag (median worst price in 15 min) | 4 | insufficient data | - | 1 (30) | median((lo_15m/price-1)*100); 0 pts at -3, 100 at -0.5 |
| T3 | Share of the move already gone at the flag | 4 | insufficient data | - | 1 (30) | median(move_pct / (move_pct + max(hi_15m,0))); 0 pts at 0.8, 100 at 0.2 |
| T4 | Minutes from flag to the 15-min high | 3 | insufficient data | - | 1 (30) | median minute index (1..15) of the highest 1-min high after the flag minute; 0 pts at <=1, 100 at >=6 |
| T5 | Chase drift (price 1 min after flag) | 2 | insufficient data | - | 1 (30) | median(chg_1m_pct); negative = flag bought the top; 0 pts at -1.0, 100 at +0.5 |
| F1 | Building filter value | 3 | insufficient data | - | 0 (15) | median net 15m move (Building not bearish) minus (Building <= -0.30); needs 15 episodes each; 0 pts at -1, 50 at 0, 100 at +2 |
| F2 | BTC filter value | 3 | insufficient data | - | 0 (15) | median net 15m move (BTC Building not bearish) minus (BTC Building <= -0.30); needs 15 each |
| F3 | Confirmed vs Early | 2 | insufficient data | - | 1 (15) | median net 15m move Confirmed minus Early; needs 15 each |
| P1 | Signal trades minus control trades (mean net %) | 9 | insufficient data | - | 1 (30) | mean net_pct of de-duplicated flag trades minus mean net_pct of control; needs 30 signal and 30 control trades; 0 pts at -1, 50 at 0, 100 at +1.5; capped at 60 if |Welch t| < 1.0 (not separable from luck) |
| P2 | Mean net per flag trade | 4 | insufficient data | - | 2 (30) | mean net_pct, de-duplicated flag trades; 0 pts at -1.5, 100 at +1.5; needs 30 |
| P3 | Win rate after fees | 3 | insufficient data | - | 2 (30) | share net_usd > 0; 0 pts at 35%, 100 at 65%; needs 30 |
| P4 | Profit factor | 4 | insufficient data | - | 2 (30) | sum(wins $)/sum(losses $); 0 pts at 0.8, 100 at 1.5; needs 30 |
| E1 | Capture ratio | 3 | insufficient data | - | 2 (30) | mean(gross_pct)/mean(mfe_pct) over flag trades; 0 pts at 0, 100 at 0.7; needs 30 |
| E2 | Reward vs pain (MFE / |MAE|) | 2 | insufficient data | - | 2 (30) | median(mfe_pct)/|median(mae_pct)|; 0 pts at 0.5, 100 at 2.5; needs 30 |
| E3 | Bearish-exit damage | 2 | insufficient data | - | 0 (10) | mean net_pct of trades exited by the Building-bearish rule; 0 pts at -2, 100 at 0; needs 10 such exits |
| E4 | Config regret (offline replay) | 3 | insufficient data | - | 1 (30) | best mean net % over target 1.5-6 / stop 1-5 grid minus current 3/2 on the 1-min data (stop assumed first if both in a minute, entry = flag price +0.05%); 0 regret = 100 pts, 1.0+ = 0 pts; needs 30 episodes |
| Q1 | Outcome completeness | 2 | insufficient data | - | 2 (10) | share of flags older than 20 min with p_1m, p_5m and p_15m all present; 0 pts at 80%, 100 at 100%; needs 10 |
| Q2 | Live share of flags | 2 | insufficient data | - | 2 (10) | share of flags with live=1 (backfill flags cannot be paper-traded); 0 pts at 40%, 100 at 90%; needs 10 |
| Q3 | Duplicate rows | 2 | 0 | 100 | 140 (20) | duplicate flag keys (time,prod,flag) + duplicate minute keys (time,prod); 0 = 100, 5 or more = 0; needs 20 rows |
| Q4 | Invalid or malformed rows | 2 | 0.00% (0) | 100 | 138 (100) | malformed lines + minute rows with impossible OHLC, as share of all rows; 0 pts at 1%, 100 at 0%; needs 100 rows |
| Q5 | BTC minute continuity | 1 | insufficient data | - | 25 (60) | BTC minutes present / minutes between first and last BTC row (BTC trades every minute); 0 pts at 90%, 100 at 99.5%; needs 60 minutes |
| Q6 | Flag price matches its minute bar | 1 | insufficient data | - | 2 (10) | share of flags whose price is inside [low,high] +/-0.3% of that minute's bar; 0 pts at 80%, 100 at 100%; needs 10 flags with a bar |
| C1 | Uptime in the recorded span | 3 | insufficient data | - | 25 (60) | BTC minutes present / span minutes from first to last record of any coin; 0 pts at 70%, 100 at 98%; needs a 60-minute span |
| C2 | Longest BTC gap | 2 | insufficient data | - | 25 (60) | longest run of consecutive missing BTC minutes; 0 pts at 30 min, 100 at <=2; needs a 60-minute span |
| C3 | Hours-of-day covered | 2 | insufficient data | - | 25 (1440) | distinct UTC hours-of-day with >=45 BTC minutes / 24; 0 pts at 25%, 100 at 100%; needs a 24 h span |
| O1 | Push cadence | 1 | insufficient data | - | 2 (6) | median minutes between commits (git log); 100 at <=20 min, 0 at >=90; needs 6 commits |
| O2 | Stray files in the logs folder | 2 | 5 (NOTES.md, Oldindex.html, index-pre200.html, index.html, server) | 0 | 1 (0) | count of entries other than flags.csv, paper-trades.csv, minute-*.csv, summary.md, README.md, .gitignore; 0 = 100, 5+ = 0; always counts |
| O3 | Summary freshness | 1 | 1 min | 100 | 1 (0) | minutes between the last minute row and summary.md 'Updated' stamp (absolute); 100 at <=20, 0 at >=120 |
| O4 | Paper-trade row consistency | 1 | 100% | 100 | 7 (5) | share of trades where net_pct = gross_pct - fees/cost (+/-0.05) and exit >= entry; 0 pts at 90%, 100 at 100%; needs 5 |

#### Details
### Per coin (flags with 15-min outcome)
| Coin | Flags | Episodes | Up at 15m | Median net 15m | Median best (hi) | Median worst (lo) |
|---|---|---|---|---|---|---|
| FIGHT-USD | 2 | 1 | 100% | +3.95% | +5.97% | -2.40% |

### Paper lanes
| Lane | Trades | Win | Mean net % | Mean MFE % | Mean MAE % | target/stop/bearish/time |
|---|---|---|---|---|---|---|
| conf | 2 | 100% | +1.58 | 3.12 | -0.89 | 2/0/0/0 |
| conf-b | 2 | 100% | +1.58 | 3.12 | -0.89 | 2/0/0/0 |
| conf-bb | 2 | 100% | +1.58 | 3.12 | -0.89 | 2/0/0/0 |
| control | 1 | 100% | +1.58 | 3.03 | -1.18 | 1/0/0/0 |

### Offline exit replay (mean net % per flag, 2 flags, in-sample, informational)
| target \ stop | 1 | 1.5 | 2 | 3 | 5 |
|---|---|---|---|---|---|
| 1.5 | -2.80 | -3.30 | -3.80 | 0.10 | 0.10 |
| 2 | -2.80 | -3.30 | -3.80 | 0.60 | 0.60 |
| 3 | -2.80 | -3.30 | -3.80 | 1.60 | 1.60 |
| 4 | -2.80 | -3.30 | -3.80 | 2.60 | 2.60 |
| 5 | -2.80 | -3.30 | -3.80 | 3.60 | 3.60 |
| 6 | -2.80 | -3.30 | -3.80 | 4.19 | 4.19 |

### Market context (minute data): buy-and-hold over the span
| Coin | Rows | First open | Last close | Change | Minutes with no trades |
|---|---|---|---|---|---|
| BTC-USD | 25 | 60170 | 60119.51 | -0.08% | 0 |
| FIGHT-USD | 25 | 0.02465 | 0.02766 | +12.21% | 0 |
| ADA-USD | 25 | 0.1489 | 0.14843 | -0.32% | 0 |
| HYPE-USD | 25 | 67.56 | 67.36 | -0.30% | 0 |
| ETC-USD | 20 | 5.721 | 5.718 | -0.05% | 5 |
| VVV-USD | 18 | 24.5482 | 24.6156 | +0.27% | 7 |

Notes: sample gates count independent episodes (same coin within 15 min = one). Control lane and flag lanes ride the same market, so only the difference (P1) is evidence of skill. Flags in flags.csv appear only after their 15-minute outcome completes, so the newest live flags are not here yet.

How to read it: the headline 75 comes from only 8% of the weight (4 of 10 data-quality points, 4 of 5 operations points). It is a data-health score, not an edge score. Every Detection, Timing, Filters, Paper vs control and Exits metric is insufficient. Next real checkpoints: 24 h (coverage, data quality), 1 week (about 30 FIGHT episodes), 2-4 weeks (P1 and filters).

Scorecard design summary: 8 categories, 34 metrics, weights sum to 100 (Detection 22, Timing/Edge 18, Filters 8, Paper vs control 20, Exits 10, Data quality 10, Coverage/uptime 7, Operations 5). Each metric has a formula, a 0-point and a 100-point value (linear between), a minimum sample counted in independent episodes (or trades/rows/minutes), and is left out of the overall when below the minimum. Overall = weighted mean of scored metrics, shown with evidence % (scored weight / total). Confidence: OK >= 70%, LOW 40-70%, PROVISIONAL below 40%. The full formulas are in the metrics table above and in the header comment of `scorecard.js`. P1 (signal minus control, weight 9) is capped at 60 unless |Welch t| >= 1. E4 replays a target/stop grid on the 1-min bars. Each run appends one line to `score-history.csv` (overall, evidence, category scores, every metric score).

Caveats on the scorecard itself: thresholds are my initial judgement (after 1.4% round trip fees, 55% net-positive flags is strong); revise them once 100+ flags exist, but record any change. The replay assumes stop-first inside a minute and entry at flag price +0.05%, so it is optimistic on entry and in-sample.

## 5. PLAN

Baseline (run 1, 25 minutes of data): overall 75 but only 8% evidence. The number is meaningless for edge yet. The first job of the plan is to buy evidence (uptime, flags, trades), the second is to fix cheap defects, the third is to tune rules only when the sample allows.

## Ground rules
- Unit of evidence = independent episode (same coin within 15 min = one), not rows. Lanes conf / conf-b / conf-bb share trades, so 3 lane rows = 1 trade.
- Paper vs control (P1) is the only evidence of skill. FIGHT rose +12% in 25 min and every trade, including control, hit +3%.
- Never tune on fewer than 30 episodes per cell. Prefer changes that are one-sided (log more, filter fewer) over parameter fiddling.

## Adoption rule for any rule/config change
Adopt only if ALL hold: (1) at least 30 independent episodes (>= 15 per arm for A/B) on the arm that changes; (2) beats the current rule by >= 0.5 pts mean net % after fees, AND the sign holds in both halves of the data (split by time) and on at least 2 coins/days; (3) beats control (P1 > 0, |t| >= 1.5); (4) no category drops more than 5 points. Otherwise keep the old value and log the result. Change at most 2 things per run, and never a rule and the data pipeline in the same run.

## Ranked changes

| # | Change | Metric(s) it should move | Expected effect | How to test | Overfit risk | Adopt when |
|---|---|---|---|---|---|---|
| 1 | Keep the Mac awake and the logger running 24/7: `caffeinate -dimsu` in start.command (or pmset sleep 0 on power), launch at login, plug in power, disable Wi-Fi power saving. The logger already catches up after sleep with a 10-min REST backfill, but backfilled flags are never traded and sleeps longer than 10 min leave real holes. | C1, C2, C3, Q5, Q2, evidence % | Largest gain: unlocks every other metric. Reaching 24 h covers all hours of day; 7 days gives about 30+ episodes on FIGHT alone. | Run scorecard after 24 h: C1 >= 98%, C3 = 100%. | none | now |
| 2 | Clean the logs branch: `git rm` NOTES.md, Oldindex.html, index*.html, server/; add them to the logs-branch .gitignore or make logstore only `git add` flags.csv paper-trades.csv minute-*.csv summary.md README.md instead of `add -A`. | O2 (0 -> 100), repo size | +2 overall weight at once, stops the stray-file bug recurring. | Re-run, O2 = 0 stray. | none | now |
| 3 | Log flags at birth, not only at 15-min completion: write a `flag_open` row (or a flags-open.csv) the moment a flag fires, with the paper-entry fill price, ask, spread and signal-to-entry delay; keep the finished row as is. Add columns `entry_price`, `entry_delay_s`, `ask_at_flag`, `slip_pct`, `trade_id`, `lane_blocked_reason` (maxOpen / filter / cash). | Q1, T5, entry slippage (new metric), trades-to-flag join, lets live flags show up in the 15-min push window | Makes slippage and "which flag became which trade" measurable; explains why Early lanes had zero trades so far (no Early flag was blocked or none fired live: today you cannot tell). | Check that every paper trade joins to one flag row. | none | now |
| 4 | Add a trade_id and a `lane_group` column so conf/conf-b/conf-bb duplicates are explicit, and a `blocked` log of signals the -b/-bb filters rejected (with what the outcome would have been). | P1, F1, F2 | Filters can only be valued if rejected flags are tracked; today a rejected flag is invisible in paper-trades.csv (it still exists in flags.csv with building/btc_building, so F1/F2 work from flags.csv, but lane parity is unclear). | Offline: join flags.csv on lanes. | low | now |
| 5 | Stop width: FIGHT median 1-minute range is 1.5% (mean 1.7%), so the -2% stop sits about one minute of normal noise away. Both backfilled flags dipped -1.3% / -2.1% within 1 min before rising +5%, and the replay grid shows stop 2 -> -3.8 vs stop 3 -> +1.6 mean net (1 episode, in-sample, not evidence). Test per-coin noise-scaled stops: stop = max(2%, 2.5 x median 1-min range of the last 30 min) and time-delayed stop (ignore first 60-90 s). | E4, E2, E1, P2, T2 | Fewer premature stop-outs on volatile coins; costs more per losing trade. | First offline replay (scorecard grid, E4) on >= 30 episodes; then add ONE new lane `conf-wide` (stop 3 / 4) next to `conf`, same flags, 2 weeks. | HIGH (stop width is the classic overfit; trending-up sample favors wide stops) | E4 regret >= 0.5 pts on 30+ episodes in both time halves AND the live lane agrees |
| 6 | Target: keep 3% for now. The replay grid supports 4-6% only because FIGHT trended; measure instead a trailing exit (e.g. sell if price falls 1.5% from the high after +2%). Add lane `conf-trail`. | E1, E2, P2 | Better capture when moves run past +3%; protects when they reverse. | offline replay with minute highs, then live lane | HIGH | same as #5 |
| 7 | Entry timing: test entry delay 2 s vs a limit buy at flag price less 0.5% waiting up to 60 s (maker in, 0.5% fee instead of 0.9% taker = saves 0.4%, but misses runners). Both backfill flags dropped 1-2% in the first minute: a pullback entry may buy cheaper. | T5, T3, P2, entry slippage | Saves fee and the chase; risk of missed winners (log fill rate). | New lane `conf-limit`; measure fill rate and net per signal (not per fill) | MEDIUM | 30 signals, net per signal beats `conf` by >= 0.5 pts |
| 8 | Add coins with real activity: FIGHT is the only active coin (93 trades/min; BTC 478; ADA 15, HYPE 12, ETC and VVV often empty minutes). Candidate list from Coinbase 24 h gainers / volume jumps; add 3-4 with 20-200 trades/min. Drop or flag coins with < 3 trades/min (flag rule cannot fire). | D5, evidence %, per-coin table | Several times more independent episodes per day, and tests whether the rule works beyond FIGHT. | Add to config.local.json, scorecard per-coin table | low (it is data collection) | now, max 4 at a time |
| 9 | Log extra fields: bid/ask spread at flag, 5-min volume vs the last hour (relative volume), btc 1-min change, the first-minute high/low after the flag (not only 1/5/15 min), time_to_peak_s, flag-time Building slope. | T3, T4, T1, new filters | Lets you discover a filter offline instead of guessing; no live risk. | Offline analysis on 100+ flags | HIGH if you mine many features on few flags: pre-register 2-3 features, test once | when >= 100 flags |
| 10 | Filters: do not change Building (-0.30) or BTC filter rules until F1/F2 have 15+ episodes in each arm. Then compare -b / -bb to the base lane over the same flags. | F1, F2, P1 | Decide keep or delete filter lanes (each costs nothing but adds noise to read). | Scorecard F1/F2 | HIGH at small n | 15 episodes per arm and diff >= +0.5 pts |
| 11 | Early vs Confirmed: keep both, compare by F3. If Early has 30+ episodes and a lower net than Confirmed by >= 0.5 pts, stop trading Early lanes (still log them). | F3, D1, D2 | Cut weak lanes, simplify reading. | Scorecard F3 | MEDIUM | 30 Early + 30 Conf episodes |
| 12 | Control lane: raise sample by running control every 10 min (today 30 min per coin staggered) so P1 can reach 30 control trades in a day instead of a week. Keep the same exit rules and the same coin mix as flags. | P1 | Faster, less noisy comparison. | n/a | none | now |
| 13 | Ops: push cadence 15 min is fine; add a `heartbeat.csv` row each push (time, uptime s, feed reconnect count, backfill count, trades/min per coin) and a final push on sleep/wake. Print a warning if no BTC trade for 60 s. | C1, C2, O1, Q5 | Distinguishes "market quiet" from "feed down". | Scorecard C2 | none | next run |

## Per-run checklist
1. `git -C <logs> pull` (or clone the `logs` branch fresh); `node scorecard.js <logs-folder>`.
2. Read evidence %, overall, category scores; compare with the previous line in score-history.csv. Do not celebrate a rise if evidence % fell or the sample is under the minimums.
3. Check the data-health rows first (C1, C2, Q1-Q6, O1-O4). Fix anything below 90 before touching rules.
4. Look at P1 and the lanes table: is the signal better than control after fees? Is one coin driving everything (per-coin table)?
5. Pick at most one or two changes from the ranked list (never a rule change together with a pipeline change). Write down: what, which metric, expected effect, and the date.
6. Change one lane or one config value only; leave the rest. Record the change in a CHANGELOG line (date, change, metric, baseline score).
7. Next run: apply the adoption rule. Keep or revert. Record the outcome.
8. Quarterly: sanity check that the scorecard thresholds still make sense (do not move them to flatter the score).
