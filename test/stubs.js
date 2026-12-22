// Shared Scriptable stubs for the jsc test suites. Loaded by both
// integration.test.js and loader.test.js so there is one definition of the
// fake iOS surface, not two that can drift.

var LOG = [], FAKE_NOW = null, FILES = {};

// ---- Scriptable stubs ----
var FileManager = {
  local: function () { return this; },
  cacheDirectory: function () { return "/cache"; },
  joinPath: function (a, b) { return a + "/" + b; },
  fileExists: function (p) { return Object.prototype.hasOwnProperty.call(FILES, p); },
  createDirectory: function () {},
  readString: function (p) { return FILES[p]; },
  writeString: function (p, s) { FILES[p] = s; },
  modificationDate: function () { return new Date(Date.now() - 1000); },
};

// Ordered most-specific-first: every timetable URL also contains "/stations".
var FIXTURES = [
  // Station-specific first, so a multi-station widget gets the right data
  // for each stop rather than Tanah Abang three times over.
  ["/KCI/SUD/timetable", "fixtures/grouped-SUD.json"],
  ["/KCI/KPB/timetable", "fixtures/grouped-KPB.json"],
  ["timetable/grouped", "fixtures/grouped-THB.json"],
  ["/density",          "fixtures/density-THB.json"],
  ["/headway",          "fixtures/headway-THB.json"],
  ["/fares/",           "fixtures/fare-THB-BOO.json"],
  ["/stations",         "fixtures/stations.json"],
];
var REQUESTED = [];
function Request(url) { this.url = url; }
Request.prototype.loadJSON = function () {
  REQUESTED.push(this.url);
  for (var i = 0; i < FIXTURES.length; i++) {
    if (this.url.indexOf(FIXTURES[i][0]) >= 0) {
      // Only the THB->BOO pair is actually routable in the fixtures; anything
      // else must fail the way the real API fails, or the test proves nothing.
      if (FIXTURES[i][0] === "/fares/" && this.url.indexOf("KCI-THB/KCI-BOO") < 0) {
        return Promise.reject(new Error("404 no route"));
      }
      return Promise.resolve(JSON.parse(readFile(FIXTURES[i][1])));
    }
  }
  return Promise.reject(new Error("no fixture for " + this.url));
};

// Raw-text fetches (the self-updating loader). Controlled per test.
var SOURCE_TEXT = null, SOURCE_FAILS = false;
Request.prototype.loadString = function () {
  REQUESTED.push(this.url);
  if (SOURCE_FAILS) return Promise.reject(new Error("offline"));
  return Promise.resolve(SOURCE_TEXT);
};

var Location = {
  setAccuracyToHundredMeters: function () {},
  current: function () { return Promise.resolve({ latitude: -6.1857, longitude: 106.8107 }); },
};
function Color(h) { this.h = h; }
var Font = { systemFont: function (s) { return { s: s }; }, boldSystemFont: function (s) { return { s: s, b: 1 }; } };
function Size(w, h) { this.w = w; this.h = h; }
function LinearGradient() {}
var Script = { setWidget: function (w) { LOG.push(w); }, complete: function () {} };
var config = { runsInWidget: true, widgetFamily: "medium" };
var args = { widgetParameter: "THB" };

// A text-rendering widget so the layout is inspectable.
function Stack(depth) { this.kids = []; this.depth = depth || 0; }
Stack.prototype.addStack = function () { var s = new Stack(this.depth + 1); this.kids.push(s); return s; };
Stack.prototype.addText = function (t) {
  var o = {
    text: t,
    rightAlignText: function () {}, leftAlignText: function () {}, centerAlignText: function () {},
  };
  this.kids.push(o);
  return o;
};
Stack.prototype.addSpacer = function (n) { this.kids.push({ spacer: n == null ? "flex" : n }); };
Stack.prototype.centerAlignContent = function () {};
Stack.prototype.setPadding = function () {};
function ListWidget() { Stack.call(this, 0); }
ListWidget.prototype = Object.create(Stack.prototype);
ListWidget.prototype.constructor = ListWidget;
ListWidget.prototype.presentMedium = function () {};
ListWidget.prototype.presentSmall = function () {};
ListWidget.prototype.presentLarge = function () {};

function flatten(node, out) {
  out = out || [];
  for (var i = 0; i < node.kids.length; i++) {
    var k = node.kids[i];
    if (k.text !== undefined) out.push(k.text);
    else if (k.kids) flatten(k, out);
  }
  return out;
}

