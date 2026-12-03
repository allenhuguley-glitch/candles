#!/bin/bash
# Double-click this file on a Mac to start the Coin Candles logger. Close the window or press Ctrl+C to stop it
# (it saves and pushes the logs first). caffeinate keeps the Mac awake while the logger runs; the screen can still turn off.
cd "$(dirname "$0")/.." || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install it first (see server/README.md, step 1), then double-click this again."
  read -r -p "Press Enter to close." _; exit 1
fi
if git pull --ff-only >/dev/null 2>&1; then echo "Code is up to date."
elif ! git diff --quiet -- server/config.json 2>/dev/null; then
  # a hand edit of config.json blocks the update: keep a copy, put the original back, and try again
  cp server/config.json server/config.edited.txt && git checkout -- server/config.json
  if git pull --ff-only >/dev/null 2>&1; then
    echo "Code is up to date. Your edit of server/config.json was blocking the update: it is saved as server/config.edited.txt."
    echo "To change your coins, put them in server/config.local.json instead (see server/README.md)."
  else echo "(Skipped updating the code; continuing with what is here.)"; fi
else echo "(Skipped updating the code; continuing with what is here.)"; fi
exec caffeinate -i node server/logger.js
