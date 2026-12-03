#!/usr/bin/env bash
# Fetch the logs branch and run every read-only replay on it. Changes nothing in the repo; writes only to the output folder.
# Usage: server/replay/review.sh [output folder]      (default: $TMPDIR/candles-review-logs, or /tmp/candles-review-logs)
# Needs: git, node 22+, and a clone of the repo (any machine). The full report is also saved to <output folder>/review.txt.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="${1:-${TMPDIR:-/tmp}/candles-review-logs}"
cd "$ROOT"
git fetch -q --depth=1 origin +logs:refs/remotes/origin/logs
case "$OUT" in ""|"/"|"$HOME"|"$HOME/"|".") echo "Refusing to empty $OUT: give a dedicated folder." >&2; exit 1;; esac
rm -rf "$OUT"; mkdir -p "$OUT"
git archive origin/logs | tar -x -C "$OUT"
{
  echo "=== LOGS: fetched $(date -u +%FT%TZ); last push to the logs branch $(git log -1 --format=%cI origin/logs)"
  echo "files: $(ls "$OUT" | tr '\n' ' ')"
  echo
  echo "=== RUN HOURS CHECK (is the logger always on?)"
  if [ -f "$OUT/heartbeat.csv" ]; then
    echo "latest heartbeat (time, started): $(tail -1 "$OUT/heartbeat.csv" | cut -d, -f1,2)"
  fi
  for f in "$OUT"/minute-*.csv; do
    [ -f "$f" ] || continue
    echo "$(basename "$f"): rows per UTC hour"
    awk -F, 'NR>1 {h[substr($1,12,2)]++} END {for (i=0;i<24;i++){k=sprintf("%02d",i); if (k in h) printf "  %sZ %d", k, h[k]} printf "\n"}' "$f"
    echo "  overnight rows (05Z-13Z, the old break): $(awk -F, 'NR>1 {h=substr($1,12,2)+0; if (h>=5 && h<=13) n++} END {print n+0}' "$f")"
  done
  echo "(The old window ended at 05:00Z = 23:00 Central. Rows in 05Z-13Z on a day that started after the setting changed mean always-on works.)"
  for r in runlen breadth spread meter4h; do
    echo; echo "=================== $r.js ==================="
    node "$ROOT/server/replay/$r.js" "$OUT" || echo "($r.js failed)"
  done
} 2>&1 | tee "$OUT/review.txt"
