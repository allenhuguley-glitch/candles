#!/bin/bash
# Double-click this file on a Mac to start the Coin Candles logger. Close the window or press Ctrl+C to stop it
# (it saves and pushes the logs first). caffeinate keeps the Mac awake while the logger runs; the screen can still turn off.
cd "$(dirname "$0")/.." || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install it first (see server/README.md, step 1), then double-click this again."
  read -r -p "Press Enter to close." _; exit 1
fi
git pull --ff-only >/dev/null 2>&1 && echo "Code is up to date." || echo "(Skipped updating the code; continuing with what is here.)"
exec caffeinate -i node server/logger.js
