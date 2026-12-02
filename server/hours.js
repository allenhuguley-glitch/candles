"use strict";
/* Run hours: the daily window in which the logger watches, logs and paper trades. Outside it there is a hard break: no trades are read,
   no flags, minutes or paper trades are written, and reports (summary.md, scorecard) ignore rows that fall outside it.
   Set in config.json `runHours` {enabled, tz, start, end}; times are local clock times in the IANA zone `tz`
   (America/Chicago = Central: 08:00 stays 08:00 all year, i.e. UTC-6 in winter and UTC-5 in summer; Etc/GMT+6 would be a fixed UTC-6). */
function parse(hm) { const [h, m] = String(hm).split(":").map(Number); return (h || 0) * 60 + (m || 0); }

function create(cfg) {
  const rh = (cfg && cfg.runHours) || {};
  if (!rh.enabled) return {enabled: false, inWindow: () => true, entriesOpen: () => true, windowMinutes: 1440, windowHours: 24, label: "always on (no hard break)", minutesLeft: () => Infinity};
  const tz = rh.tz || "America/Chicago", start = parse(rh.start || "08:00"), end = parse(rh.end || "23:00");
  const fmt = new Intl.DateTimeFormat("en-US", {timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
  let lastK = null, lastV = 0;
  const minuteOfDay = sec => {                                    // minutes since local midnight (cached per minute: called for every trade)
    const k = Math.floor(sec / 60); if (k === lastK) return lastV;
    const p = fmt.formatToParts(new Date(k * 60000));
    lastV = +p.find(x => x.type === "hour").value * 60 + +p.find(x => x.type === "minute").value; lastK = k; return lastV;
  };
  const wrap = start > end;                                       // a window that crosses midnight
  const inWindow = sec => { if (!Number.isFinite(sec)) return false; const m = minuteOfDay(sec); return wrap ? (m >= start || m < end) : (m >= start && m < end); };
  const windowMinutes = start === end ? 1440 : (end - start + 1440) % 1440;
  const minutesLeft = sec => (inWindow(sec) ? (end - minuteOfDay(sec) + 1440) % 1440 || 1440 : 0);
  return {enabled: true, tz, inWindow, windowMinutes, windowHours: windowMinutes / 60, minutesLeft,
    // no new paper entry when a trade could not finish before the window ends (hold limit + 1 minute)
    entriesOpen: (sec, holdMin) => inWindow(sec) && minutesLeft(sec) > (holdMin || 0) + 1,
    label: `${rh.start || "08:00"} to ${rh.end || "23:00"} ${tz}`};
}
module.exports = {create};
