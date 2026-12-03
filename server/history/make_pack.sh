#!/bin/bash
# Builds one self-contained document for outside reviewers: the review text, the findings ledger and the source of the analysis scripts.
# Usage: bash server/history/make_pack.sh [output file]   (default: server/history/REVIEW_PACK.md)
set -e
H="$(cd "$(dirname "$0")" && pwd)"; S="$(dirname "$H")"; OUT="${1:-$H/REVIEW_PACK.md}"
{
  cat "$H/REVIEW.md"
  printf '\n\n---\n\n# Appendix A: findings ledger (`server/history/LEDGER.md`)\n\n'
  cat "$H/LEDGER.md"
  printf '\n\n---\n\n# Appendix B: source of the analysis scripts\n\nNode 22, no dependencies. File paths are relative to the repository root.\n'
  for f in replay/stats.js replay/progress.js replay/hold.js replay/luck.js replay/trend.js replay/meter4h.js history/features.js history/backfill.js history/candles.js history/compare.js history/merge.js; do
    printf '\n\n## server/%s\n\n```js\n' "$f"; cat "$S/$f"; printf '\n```\n'
  done
} > "$OUT"
echo "Wrote $OUT ($(wc -c < "$OUT") bytes)"
