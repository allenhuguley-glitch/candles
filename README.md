# candles
Live Coinbase and Binance.US prices, candles and signals in one page. Current version: v2.0.1.

## Three-candle watcher (beta)

`three.html` is a live page (open it from GitHub Pages next to `index.html`, or as a local file). Meter 1 is the forecast of the next three 1-minute candles from a small model; meter 2 is what the price is actually doing since the close the forecast was made from; a scoreboard (saved in the browser) scores every finished forecast. The model is fitted by `node server/live/train.js` (public Coinbase candles only, ridge fit on the first 60% of time, scored on the last 40%) and written into the page with `node server/live/build.js`. It is a weaker cousin of `server/replay/threecandle.js`: the candle feed has no trade counts or buy share. Out of sample it shows correlation about 0.03, far below the 1.4% fee.
