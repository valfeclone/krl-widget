// Renders the widget model from live data captured moments ago, at the real
// current Jakarta time, for several stations.
load("../ios-scriptable/src/krl-core.js");
function J(p) { return JSON.parse(readFile(p)); }
const stations = J("live/stations.json").data;
const nowMin = nowMinutes();
print("Jakarta now: " + hhmm(nowMin) + "   dayType=" + dayType() + "\n");

[["THB", null], ["THB", "BOO"], ["MRI", "BKS"], ["BKS", null], ["DP", "Jakarta Kota"]]
.forEach(function (pair) {
  const code = pair[0], towardTok = pair[1];
  const groups = allGroups(J("live/tt-" + code + ".json").data);
  const origin = findStation(stations, code);
  let toward = null;
  if (towardTok) {
    const dest = findStation(stations, towardTok);
    if (dest) toward = { nextStop: dest.name, finalName: dest.name };
  }
  const m = buildModel({
    stationName: origin.name, groups: groups, nowMin: nowMin, toward: toward,
    density: J("live/dens-" + code + ".json").data,
    headways: J("live/hw-" + code + ".json").data,
    fare: null,
  });
  print("=".repeat(58));
  print(" " + m.stationName + (towardTok ? "  →  " + towardTok : "  (semua arah)") + "        " + m.clock);
  print("=".repeat(58));
  if (towardTok && !m.matchedDirection) print("  [arah tidak cocok - menampilkan semua arah]");
  m.directions.forEach(function (d) {
    print("  " + d.heading + (d.platform ? "   [Jalur " + d.platform + "]" : "") + "   (" + d.lineCode + ")");
    if (!d.departures.length) print("      - tidak ada lagi hari ini -");
    d.departures.forEach(function (x) {
      print("      " + pad(x.boundFor, 20) + x.time + "   " + (x.inMin <= 0 ? "now" : x.inMin + "m"));
    });
    if (d.last) print("      terakhir: " + d.last.time + " ke " + d.last.boundFor);
  });
  print("  ----");
  print("  " + [m.density, m.directions.length ? m.directions[0].headway : null]
                 .filter(Boolean).join("  ·  "));
  print("");
});
function pad(s, n) { s = String(s); while (s.length < n) s += " "; return s; }
