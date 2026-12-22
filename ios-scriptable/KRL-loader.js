// ============================================================================
// KRL widget -- self-updating loader
//
// Paste this ONCE into Scriptable and name it "KRL". It fetches the real
// widget from your repo and keeps a local copy, so every later fix reaches
// this phone on its own: nobody has to paste anything again.
//
// Change SOURCE to your own raw GitHub URL before sending this to anyone.
// ============================================================================

const SOURCE =
  "https://raw.githubusercontent.com/valfeclone/krl-widget/main/ios-scriptable/KRL.js";

const MIN_BYTES = 4000;        // a sane widget is ~18 KB; anything tiny is an error page
const MAX_AGE_SEC = 60 * 60 * 6;

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.cacheDirectory(), "krl-widget-source.js");

function cachedAgeSec() {
  if (!fm.fileExists(cachePath)) return Infinity;
  return (Date.now() - fm.modificationDate(cachePath).getTime()) / 1000;
}

async function download() {
  const r = new Request(SOURCE);
  r.timeoutInterval = 15;
  const text = await r.loadString();
  // A captive portal or a 404 page is still a 200 with a body; reject it
  // rather than cache rubbish over a copy that works.
  if (!text || text.length < MIN_BYTES) throw new Error("source too small");
  if (text.indexOf("function buildModel") < 0) throw new Error("not the widget");
  return text;
}

// Opening the script in Scriptable and pressing play always fetches a fresh
// copy: that is the "update now" button, without waiting out the cache.
const runningInWidget = typeof config !== "undefined" && config.runsInWidget;

let code = null;
if (runningInWidget && cachedAgeSec() < MAX_AGE_SEC) {
  code = fm.readString(cachePath);
} else {
  try {
    code = await download();
    fm.writeString(cachePath, code);
  } catch (e) {
    if (fm.fileExists(cachePath)) code = fm.readString(cachePath);   // keep working
  }
}

if (!code) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#ffcfe0");
  w.setPadding(14, 14, 14, 14);
  const t = w.addText("KRL: tidak bisa mengambil skrip.\nCek koneksi, lalu buka Scriptable sekali.");
  t.font = Font.systemFont(11);
  t.textColor = new Color("#3d2430");
  t.lineLimit = 4;
  if (config.runsInWidget) Script.setWidget(w); else w.presentMedium();
  Script.complete();
} else {
  // Runs in global scope, so the widget sees Scriptable's own globals
  // (args, config, Script, FileManager, ...) exactly as if it were pasted here.
  await new Function("return (async () => {" + code + "\n})()")();
}
