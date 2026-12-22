// Runs the real widget file end-to-end with the iOS APIs stubbed out and the
// network pointed at the captured fixtures, then renders the widget as text.

load("stubs.js");

// ---- load the shipped widget, minus its top-level invocation ----
var src = readFile("../ios-scriptable/KRL.js").replace(/await main\(\);\s*$/, "");
(0, eval)(src);

// Freeze "now" at 12:00 WIB = 05:00 UTC so assertions are deterministic.
var realNowMinutes = nowMinutes, realDayType = dayType;
nowMinutes = function () { return 12 * 60; };
dayType = function () { return "WD"; };

var pass = 0, fail = 0;
function ok(n, c, x) { if (c) { pass++; print("  ok   " + n); } else { fail++; print("  FAIL " + n + (x ? " -> " + x : "")); } }

function run(param, family, label) {
  LOG = []; REQUESTED = []; FILES = {};
  args = { widgetParameter: param };
  config = { runsInWidget: true, widgetFamily: family };
  var done = false, err = null;
  main().then(function () { done = true; }, function (e) { err = e; done = true; });
  drainMicrotasks();
  if (err) throw err;
  var texts = flatten(LOG[0]);
  print("\n--- " + label + "  [" + param + " / " + family + "] ---");
  print("    " + texts.join(" | "));
  return texts;
}

print("\n=== integration ===");

var t1 = run("THB", "medium", "all directions");
ok("station name shown", t1[0] === "Tanah Abang");
ok("clock shown", t1[1] === "12:00");
ok("shows a destination", t1.indexOf("Bekasi") >= 0 || t1.indexOf("Angke") >= 0);
ok("shows a countdown", t1.some(function (x) { return /^\d+m$/.test(x) || x === "now"; }));
ok("shows platform", t1.some(function (x) { return /^Jalur /.test(x); }));
ok("footer has crowding", t1.some(function (x) { return /Padat/.test(x); }));
ok("footer has last train", t1.some(function (x) { return /^akhir \d\d:\d\d$/.test(x); }));
ok("medium shows two directions", t1.filter(function (x) { return /^Jalur |·/.test(x); }).length >= 2);

var t2 = run("THB>BOO", "medium", "directional, toward Bogor");
ok("heading is the Manggarai side", t2.indexOf("BNI City · Manggarai · Cikarang") >= 0);
ok("the Duri side is filtered out", t2.indexOf("Duri · Angke · Kampung Bandan") < 0);
ok("fare is shown", t2.some(function (x) { return /Rp6\.000|Rp6,000/.test(x); }));
ok("no mismatch warning", !t2.some(function (x) { return /tidak dikenali/.test(x); }));

var t3 = run("THB>Zzzzz", "medium", "destination that does not exist");
ok("falls back to all directions", t3.indexOf("Duri · Angke · Kampung Bandan") >= 0);
ok("no fare invented", !t3.some(function (x) { return /Rp/.test(x); }));
ok("says the station does not exist, not that the direction is odd",
   t3.some(function (x) { return /tidak ada di Jabodetabek/.test(x); }));
ok("does not blame the direction", !t3.some(function (x) { return /tidak dikenali/.test(x); }));

// A real station with no through-route: the API call fails and the widget must
// say so instead of silently showing the wrong platform.
var t3b = run("THB>Tanjung Priok", "medium", "real station, route lookup fails");
ok("warns that the direction is unknown",
   t3b.some(function (x) { return /tidak dikenali/.test(x); }));
ok("still shows usable departures", t3b.indexOf("Duri · Angke · Kampung Bandan") >= 0);

var t3c = run("   ", "medium", "blank parameter");
ok("blank parameter falls back to the default station", t3c[0] === "Tanah Abang");

var t3d = run("THB>Lempuyangan", "medium", "Yogyakarta station is out of scope");
ok("out-of-scope station is reported as not existing",
   t3d.some(function (x) { return /tidak ada di Jabodetabek/.test(x); }));

var t4 = run("auto", "small", "nearest station via GPS");
ok("GPS resolved to Tanah Abang", t4[0] === "Tanah Abang");
ok("small widget shows one direction only",
   t4.filter(function (x) { return /·/.test(x) && !/Padat/.test(x); }).length <= 1);

var t5 = run("THB<>BOO", "medium", "commute mode at 12:00 (morning leg)");
ok("morning leg departs from THB", t5[0] === "Tanah Abang");

nowMinutes = function () { return 18 * 60; };
var t6 = run("THB<>BOO", "medium", "commute mode at 18:00 (evening leg)");
ok("evening leg flips to depart from Bogor", t6[0] === "Bogor");
ok("evening clock", t6[1] === "18:00");
nowMinutes = function () { return 12 * 60; };

// Offline: first call populates the cache, second must not touch the network.
LOG = []; FILES = {};
args = { widgetParameter: "THB" }; config = { runsInWidget: true, widgetFamily: "medium" };
main(); drainMicrotasks();
var firstCount = REQUESTED.length;
REQUESTED = [];
main(); drainMicrotasks();
print("\n--- caching ---");
print("    requests on cold start: " + firstCount + ", on warm refresh: " + REQUESTED.length);
ok("cold start hits the network", firstCount > 0);
ok("warm refresh is fully offline", REQUESTED.length === 0);

print("\n==================================");
print("  " + pass + " passed, " + fail + " failed");
print("==================================");
if (fail) throw new Error(fail + " failed");
