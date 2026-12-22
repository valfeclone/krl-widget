// Exercises the self-updating loader: it must fetch the widget, cache it,
// survive being offline, and refuse to cache a bad download over a good copy.
load("stubs.js");

var pass = 0, fail = 0;
function ok(n, c, x) { if (c) { pass++; print("  ok   " + n); } else { fail++; print("  FAIL " + n + (x ? " -> " + x : "")); } }

var LOADER = readFile("../ios-scriptable/KRL-loader.js");
var WIDGET = readFile("../ios-scriptable/KRL.js");

// Scriptable allows top-level await; jsc scripts do not, so wrap it the same
// way Scriptable effectively does.
function runLoader() {
  LOG = []; REQUESTED = [];
  args = { widgetParameter: "THB" };
  config = { runsInWidget: true, widgetFamily: "medium" };
  var done = false, err = null;
  new Function("return (async () => {" + LOADER + "\n})()")()
    .then(function () { done = true; }, function (e) { err = e; done = true; });
  drainMicrotasks();
  if (err) throw err;
  return flatten(LOG[0]);
}

function flatten(node, out) {
  out = out || [];
  for (var i = 0; i < node.kids.length; i++) {
    var k = node.kids[i];
    if (k.text !== undefined) out.push(k.text);
    else if (k.kids) flatten(k, out);
  }
  return out;
}

function rendered(texts) { return texts.indexOf("Tanah Abang") >= 0; }
function errored(texts) { return texts.join(" ").indexOf("tidak bisa mengambil") >= 0; }

print("\n=== loader ===");

// 1. cold start, network available
FILES = {}; SOURCE_TEXT = WIDGET; SOURCE_FAILS = false;
var t1 = runLoader();
ok("downloads and runs the widget", rendered(t1));
ok("fetched the source once", REQUESTED.filter(function (u) { return u.indexOf("KRL.js") >= 0; }).length === 1);
ok("cached the source", Object.keys(FILES).some(function (k) { return k.indexOf("krl-widget-source") >= 0; }));

// 2. second run inside the cache window: no re-download
var t2 = runLoader();
ok("warm run still renders", rendered(t2));
ok("warm run does not re-download",
   REQUESTED.filter(function (u) { return u.indexOf("KRL.js") >= 0; }).length === 0);

// 2b. opening it in Scriptable (not as a widget) must fetch a fresh copy, so
// there is a way to pull an update without waiting out the cache.
LOG = []; REQUESTED = [];
args = { widgetParameter: "THB" };
config = { runsInWidget: false, widgetFamily: "medium" };
new Function("return (async () => {" + LOADER + "\n})()")().then(function(){}, function(){});
drainMicrotasks();
ok("running it in-app re-downloads",
   REQUESTED.filter(function (u) { return u.indexOf("KRL.js") >= 0; }).length === 1);

// 3. offline, but a cached copy exists
SOURCE_FAILS = true;
var t3 = runLoader();
ok("offline run still renders from cache", rendered(t3));

// 4. a bad download must not overwrite a good cache
var before = FILES[Object.keys(FILES).filter(function (k) {
  return k.indexOf("krl-widget-source") >= 0;
})[0]];
SOURCE_FAILS = false; SOURCE_TEXT = "<html>Wi-Fi login required</html>";
// force the cache to look stale so a download is attempted
FileManager.modificationDate = function () { return new Date(Date.now() - 999999999); };
var t4 = runLoader();
var after = FILES[Object.keys(FILES).filter(function (k) {
  return k.indexOf("krl-widget-source") >= 0;
})[0]];
ok("captive-portal page is rejected", after === before);
ok("still renders the last good widget", rendered(t4));

// 5. truncated but plausible-looking source is also rejected
SOURCE_TEXT = WIDGET.substring(0, 2000);
var t5 = runLoader();
ok("short download rejected", FILES[Object.keys(FILES).filter(function (k) {
  return k.indexOf("krl-widget-source") >= 0; })[0]] === before);
ok("still renders", rendered(t5));

// 6. nothing cached and nothing reachable: a readable message, not a crash
FILES = {}; SOURCE_FAILS = true;
var t6 = runLoader();
ok("cold start with no network shows a message", errored(t6));
ok("message is not a stack trace", t6.join(" ").indexOf("Error:") < 0);

print("\n==================================");
print("  " + pass + " passed, " + fail + " failed");
print("==================================");
if (fail) throw new Error(fail + " failed");
