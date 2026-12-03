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
| 12-03 | Hold study on 12 coins | H, `replay/hold.js` | 741 (4 h) to 4,359 | 4 h −0.39% / −2.45%; 8 h −0.24% / −2.78%; every trailing and stop+target row −1.6% to −2.4% | n/a | 12 | n/a | **Not an edge**: the +2% long-hold means on 2 coins fall to about −0.3% with 10 more coins; no row has an interval above 0 |
| 12-03 | Hold length (5 min to 8 h), one trade per coin at a time | H: RITUAL + FIGHT, `replay/hold.js` | 1,598 (5 min) down to 207 (8 h) | 15 min −1.26% / −1.72%; 4 h +1.87% / −2.90%; 8 h +2.25% / −3.48% | n/a | 2 | n/a | **Not an edge**: the long-hold means come from a few huge runs (win 32-35%, median worse than short holds, no-top-3 mean −1.9% to −2.1%, interval over days spans −2.5 to +8.9) |
| 12-03 | Trailing stop 1-12%, with or without a minimum hold | H | 410 to 2,206 | −1.3% to −2.6% | n/a | 2 | n/a | **Worse than fixed holds**: stops cut winners at the first pullback; every interval is below 0 except the 8% after 1 h (−3.0 to +0.4) |
| 12-03 | Stop + target (1-5% stop, 2-10% target) | H | 800-2,101 | −1.6% to −1.8% | n/a | 2 | n/a | **Rejected**: the 1.4% fee exceeds the typical target gain; win rate up to 45% still loses |
| 12-03 | Near 4h high, re-tested out of sample | H: the 10 coins not used to find it | 65 (of 814) | mean −2.68% / −2.20%, 14% win vs 15% for all | n/a | 10 | n/a | **Rejected for good**: on RITUAL + FIGHT it is 29 episodes with +4.5% mean carried by three runs (+27, +32, +91%); `progress.js` called the 98-episode pooled version a pass until it was fixed to trim the same share from both sides |
| 12-03 | Flag-as-filter, single features (18 features x top/bottom 20%, thresholds from the first 60% of time, scored on the last 40%) | H: 12 coins | test 895 (baseline −1.37% / −2.05%, 21% win) | best of 36 slices: test mean +0.23%; 1 of 36 above 0; the top 6 by training lead scored −0.6% to −2.1% | n/a | 12 | n/a | **No filter survives out of sample.** A first run seemed to find one (41% win): `range15` in `features.js` used the 15 minutes AFTER the flag. Fixed and covered by a leak test |
| 12-03 | Time of day / session | H | 1,067 | hourly means −2.9% to +1.6% on 33-59 episodes | | 2 | n/a | **Noise** (no hour or session stands apart) |

## Notes
- The first two live days were RITUAL's best days. History puts the baseline at about −1.0% to −1.3% per episode before spread, and no filter tried so far lifts any group clear of zero over 100 days.
- Adoption statistics use means. One outlier produced a "meets the numbers" result for the 4h-high idea. `progress.js` now prints the median, the mean without the top 3 and a day-resampled 95% interval, and a candidate fails if it is outlier-driven or its interval includes 0 (the 4h-high idea now fails both). `replay/hold.js` uses the same statistics.
- Regenerate: `node server/history/backfill.js COIN-USD`, `node server/history/merge.js <into> <backfill folders>`, then the replays in `server/replay/` on the merged folder.
