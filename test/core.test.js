load("../ios-scriptable/src/krl-core.js");

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; print("  ok   " + name); }
  else { fail++; print("  FAIL " + name + (extra ? "  -> " + extra : "")); }
}
function eq(name, got, want) { ok(name, got === want, "got " + JSON.stringify(got) + ", want " + JSON.stringify(want)); }
function J(p) { return JSON.parse(readFile(p)); }

const grouped  = J("fixtures/grouped-THB.json").data;
const density  = J("fixtures/density-THB.json").data;
const headways = J("fixtures/headway-THB.json").data;
const fare     = J("fixtures/fare-THB-BOO.json").data;
const stations = J("fixtures/stations.json").data;

print("\n-- time helpers --");
eq("hhmm(0)", hhmm(0), "00:00");
eq("hhmm(725)", hhmm(725), "12:05");
eq("hhmm(1439)", hhmm(1439), "23:59");
eq("hhmm wraps 1440", hhmm(1440), "00:00");
eq("hhmm negative is safe", hhmm(-10), "23:50");
// 2026-12-22 is a Monday; 03:00 UTC = 10:00 WIB
eq("dayType Monday", dayType(new Date("2026-12-22T03:00:00Z")), "WD");
eq("dayType Saturday", dayType(new Date("2026-12-26T03:00:00Z")), "SAT");
eq("dayType Sunday", dayType(new Date("2026-12-27T03:00:00Z")), "SUN");
// WIB is UTC+7 regardless of the phone's own timezone
eq("nowMinutes 03:00Z -> 10:00 WIB", nowMinutes(new Date("2026-12-22T03:00:00Z")), 600);
eq("nowMinutes 20:00Z rolls past midnight WIB", nowMinutes(new Date("2026-12-22T20:00:00Z")), 180);

print("\n-- parsing config --");
eq("plain station", JSON.stringify(parseParam("THB")), '{"origin":"THB","toward":null,"commute":false}');
eq("directional", parseParam("THB>MRI").toward, "MRI");
ok("commute flag", parseParam("THB<>MRI").commute === true);
eq("commute a", parseParam("THB<>MRI").a, "THB");
eq("commute b", parseParam("THB<>MRI").b, "MRI");
ok("whitespace tolerated", parseParam("  THB > MRI ").toward === "MRI");

print("\n-- commute auto-flip --");
const cfg = parseParam("THB<>MRI");
eq("08:00 leaves home", resolveCommute(cfg, 8 * 60).origin, "THB");
eq("08:00 heads to work", resolveCommute(cfg, 8 * 60).toward, "MRI");
eq("18:00 leaves work", resolveCommute(cfg, 18 * 60).origin, "MRI");
eq("18:00 heads home", resolveCommute(cfg, 18 * 60).toward, "THB");
eq("14:59 still morning", resolveCommute(cfg, 14 * 60 + 59).origin, "THB");
eq("15:00 flips", resolveCommute(cfg, 15 * 60).origin, "MRI");

print("\n-- grouping real THB data --");
const groups = allGroups(grouped);
eq("live directions at THB", groups.length, 4);
ok("ghost direction dropped", !groups.some(function (g) { return g.deps.length === 0; }));
ok("every direction is time-sorted", groups.every(function (g) {
  for (let i = 1; i < g.deps.length; i++) if (g.deps[i].min < g.deps[i - 1].min) return false;
  return true;
}));
const duri = groups.filter(function (g) { return g.key === "DU:"; })[0];
const mri  = groups.filter(function (g) { return g.key === "SUDB:MRI"; })[0];
ok("Duri direction found", !!duri);
ok("Manggarai direction found", !!mri);
eq("Duri platform", duri.platform, "1");
eq("Duri line", duri.lineCode, "C");
eq("Manggarai line", mri.lineCode, "C");
ok("the two directions are genuinely opposite",
   duri.label.indexOf("Angke") >= 0 && mri.label.indexOf("Manggarai") >= 0);

print("\n-- direction matching (the toward-A vs from-A problem) --");
const legs = fare.legs;
const nextStop = legs[0].stops[1].name;          // BNI City
eq("second stop of leg 1", nextStop, "BNI City");
const m = matchDirection(groups, nextStop, fare.to.name);
ok("matched a direction toward Bogor", !!m);
eq("matched the Manggarai side, not Duri", m.key, "SUDB:MRI");
const m2 = matchDirection(groups, "Angke", "Kampung Bandan");
eq("the reverse direction matches the Duri side", m2.key, "DU:");
ok("unknown station matches nothing", matchDirection(groups, "Yogyakarta", null) === null);
ok("matching ignores case and punctuation", matchDirection(groups, "bni-city", null).key === "SUDB:MRI");

print("\n-- choosing between directions that share a destination --");
var kpb = allGroups(J("fixtures/grouped-KPB.json").data);
var jakkDirs = matchDirections(kpb, "Jakarta Kota", "Jakarta Kota");
ok("Kampung Bandan really does have more than one Jakarta Kota direction", jakkDirs.length > 1);
var noon = 12 * 60;
var picked = pickDirection(kpb, { nextStop: "Jakarta Kota", finalName: "Jakarta Kota" }, noon, 120);
ok("a direction is chosen", !!picked);
ok("the chosen one actually has a train due",
   nextFrom(picked.deps, noon, 1, 120).length === 1);
ok("a once-a-day working does not win over a running service",
   jakkDirs.some(function (g) { return nextFrom(g.deps, noon, 1, 120).length === 0; })
   ? nextFrom(picked.deps, noon, 1, 120).length === 1 : true);
ok("falls back to the first match when none are running",
   !!pickDirection(kpb, { nextStop: "Jakarta Kota", finalName: "Jakarta Kota" }, 1439, 120));
ok("no match gives null", pickDirection(kpb, { nextStop: "Surabaya", finalName: "Surabaya" }, noon, 120) === null);
ok("no toward gives null", pickDirection(kpb, null, noon, 120) === null);

print("\n-- next departures --");
const atNoon = nextFrom(mri.deps, 12 * 60, 3);
eq("three upcoming returned", atNoon.length, 3);
ok("all are in the future", atNoon.every(function (d) { return d.min >= 720; }));
eq("first after 12:00", hhmm(atNoon[0].min), "12:07");
ok("ordered", atNoon[0].min <= atNoon[1].min && atNoon[1].min <= atNoon[2].min);
eq("nothing left near midnight", nextFrom(mri.deps, 1439, 3).length, 0);
eq("horizon excludes a train 2h away", nextFrom(mri.deps, 12 * 60, 3, 120).length, 3);
eq("a 10-min horizon keeps only the 12:07", nextFrom(mri.deps, 12 * 60, 9, 10).length, 1);
eq("a 20-min horizon also catches the 12:17", nextFrom(mri.deps, 12 * 60, 9, 20).length, 2);
const lastTrain = lastOf(mri.deps);
ok("last train exists", !!lastTrain);
eq("last train toward Manggarai side", hhmm(lastTrain.min), "23:54");

print("\n-- density + headway --");
eq("headway on line C", headwayWord(headways, "C"), "tiap ~4 mnt");
eq("headway on line R", headwayWord(headways, "R"), "tiap ~10 mnt");
ok("unknown line has no headway", headwayWord(headways, "ZZ") === null);
eq("level 3 reads as busy", densityWord({ min: 3, max: 3 }), "Padat");
eq("level 2 reads as moderate", densityWord({ min: 2, max: 2 }), "Sedang");
ok("null level is tolerated", densityWord(null) === null);

print("\n-- station lookup --");
eq("by code", findStation(stations, "THB").name, "Tanah Abang");
eq("by lowercase code", findStation(stations, "thb").name, "Tanah Abang");
eq("by exact name", findStation(stations, "Bogor").code, "BOO");
eq("by prefix", findStation(stations, "Manggar").code, "MRI");
ok("empty token resolves to nothing, not to the first station",
   findStation(stations, "") === null);
ok("blank token resolves to nothing", findStation(stations, "   ") === null);
ok("null token resolves to nothing", findStation(stations, null) === null);
ok("a one-letter token does not prefix-match", findStation(stations, "A") === null);
ok("nonsense resolves to nothing", findStation(stations, "Zzzzz") === null);
ok("Yogyakarta-Solo stations are out of scope", findStation(stations, "Lempuyangan") === null);
ok("Yogyakarta itself is out of scope", findStation(stations, "Yogyakarta") === null);
ok("Jabodetabek stations still resolve", findStation(stations, "Bekasi").code === "BKS");
ok("nearest ignores the Yogyakarta network",
   nearestStation(stations, -7.789, 110.371).station.regionCode === "CGK");

print("\n-- nearest station --");
const near = nearestStation(stations, -6.1857, 106.8107);   // standing at Tanah Abang
eq("nearest to THB coords", near.station.code, "THB");
ok("distance is ~0", near.km < 0.2);
const nearB = nearestStation(stations, -6.595, 106.79);      // Bogor
eq("nearest to Bogor coords", nearB.station.code, "BOO");
ok("only KCI stations considered", near.station.operator === "KCI");

print("\n-- full model --");
const model = buildModel({
  stationName: "Tanah Abang",
  groups: groups,
  nowMin: 12 * 60,
  toward: { nextStop: nextStop, finalName: fare.to.name },
  density: density, headways: headways,
  fare: { total: fare.totalFare, transfers: fare.transferCount },
});
eq("station name", model.stationName, "Tanah Abang");
eq("clock", model.clock, "12:00");
eq("filtered to one direction", model.directions.length, 1);
ok("direction was matched", model.matchedDirection === true);
eq("heading names the onward stations", model.directions[0].heading, "BNI City · Manggarai · Cikarang");
eq("density at noon", model.density, "Padat");
eq("fare carried through", model.fare.total, 6000);
eq("countdown in minutes", model.directions[0].departures[0].inMin, 7);
ok("every departure has a destination",
   model.directions[0].departures.every(function (d) { return !!d.boundFor; }));
eq("last train surfaced", model.directions[0].last.time, "23:54");

const all = buildModel({
  stationName: "Tanah Abang", groups: groups, nowMin: 12 * 60,
  toward: null, density: density, headways: headways, fare: null,
});
eq("no filter shows the directions running now", all.directions.length, 3);
ok("unmatched flag is false", all.matchedDirection === false);
ok("directions are ordered soonest-first", all.directions[0].departures[0].inMin
   <= all.directions[1].departures[0].inMin);
ok("the once-a-day 14:15 Angke run is not cluttering noon",
   !all.directions.some(function (d) { return d.heading === "Angke"; }));

// ...but it is a real service, so it must appear when it genuinely is next up.
const earlyAfternoon = buildModel({
  stationName: "Tanah Abang", groups: groups, nowMin: 14 * 60,
  toward: null, density: density, headways: headways, fare: null, horizon: 120,
});
ok("the rare Angke run is reachable when it is actually due",
   groups.some(function (g) { return g.label[0] === "Angke"; }) &&
   nextFrom(groups.filter(function (g) { return g.key === "SYN:Angke:"; })[0].deps,
            14 * 60, 3, 120).length === 1);
ok("but it still ranks below the frequent directions",
   earlyAfternoon.directions.length === 3);

const lateNight = buildModel({
  stationName: "Tanah Abang", groups: groups, nowMin: 23 * 60 + 58,
  toward: null, density: density, headways: headways, fare: null,
});
ok("after the last train the list is empty, not broken",
   lateNight.directions.every(function (d) { return d.departures.length === 0; }));
ok("last-train info still shown when nothing is upcoming",
   lateNight.directions.every(function (d) { return d.last !== null; }));

print("\n-- multi-station config --");
eq("single station", parseConfig("THB").length, 1);
eq("three stations", parseConfig("SUD,KPB,THB").length, 3);
eq("whitespace tolerated", parseConfig(" SUD , KPB ")[1].origin, "KPB");
eq("empty config", parseConfig("").length, 0);
eq("trailing comma ignored", parseConfig("SUD,KPB,").length, 2);
eq("per-station directions", parseConfig("SUD>BOO,KPB>JAKK")[0].toward, "BOO");
eq("second direction", parseConfig("SUD>BOO,KPB>JAKK")[1].toward, "JAKK");
eq("commute still parses alone", parseConfig("THB<>BOO")[0].commute, true);

print("\n-- one row per station --");
var sudGroups = allGroups(J("fixtures/grouped-SUD.json").data);
var kpbGroups = allGroups(J("fixtures/grouped-KPB.json").data);

var rowAny = buildStationRow({ stationName: "Sudirman", groups: sudGroups, nowMin: 12 * 60, toward: null });
ok("picks a train with no direction given", rowAny.empty === false);
ok("reports where it is going", !!rowAny.boundFor);
ok("countdown is non-negative", rowAny.inMin >= 0);
ok("not flagged as direction-matched", rowAny.matched === false);
ok("it is genuinely the soonest of all directions", (function () {
  var soonest = null;
  sudGroups.forEach(function (g) {
    var n = nextFrom(g.deps, 12 * 60, 1, 120);
    if (n.length && (soonest === null || n[0].min < soonest)) soonest = n[0].min;
  });
  return rowAny.time === hhmm(soonest);
})());

var rowDir = buildStationRow({
  stationName: "Sudirman", groups: sudGroups, nowMin: 12 * 60,
  toward: { nextStop: "Manggarai", finalName: "Bogor" },
});
ok("direction honoured when given", rowDir.matched === true);
ok("heading names the onward stations", rowDir.heading.indexOf("Manggarai") >= 0);
ok("the other direction was not chosen", rowDir.heading.indexOf("BNI City") < 0);

var rowLate = buildStationRow({ stationName: "Sudirman", groups: sudGroups, nowMin: 23 * 60 + 59, toward: null });
ok("after the last train the row is empty, not broken", rowLate.empty === true);
ok("empty row still names the station", rowLate.station === "Sudirman");
ok("empty row has no countdown", rowLate.inMin === null);

print("\n-- multi model --");
var multi = buildMultiModel([
  buildStationRow({ stationName: "Sudirman", groups: sudGroups, nowMin: 12 * 60, toward: null }),
  buildStationRow({ stationName: "Kampung Bandan", groups: kpbGroups, nowMin: 12 * 60, toward: null }),
  null,
], 12 * 60);
eq("nulls dropped", multi.rows.length, 2);
eq("flagged as multi", multi.multi, true);
eq("clock set", multi.clock, "12:00");
eq("configured order kept", multi.rows[0].station, "Sudirman");
eq("second station follows", multi.rows[1].station, "Kampung Bandan");
ok("each row carries a line colour", multi.rows.every(function (r) { return /^#[0-9A-Fa-f]{6}$/.test(r.lineColor); }));

print("\n-- line colours readable on pink --");
ok("no line keeps the washed-out pale blue", LINE_COLORS.C !== "#25B8EB");
ok("every line colour is a hex triplet",
   Object.keys(LINE_COLORS).every(function (k) { return /^#[0-9A-F]{6}$/i.test(LINE_COLORS[k]); }));

print("\n==================================");
print("  " + pass + " passed, " + fail + " failed");
print("==================================");
if (fail) throw new Error(fail + " test(s) failed");
