
// ============================================================================
// Scriptable layer: fetching, caching, drawing. The logic above is pure and
// unit-tested; everything below talks to iOS.
// ============================================================================

const FM = FileManager.local();
const CACHE_DIR = (() => {
  const d = FM.joinPath(FM.cacheDirectory(), "krl-widget");
  if (!FM.fileExists(d)) FM.createDirectory(d, true);
  return d;
})();

function cachePath(key) { return FM.joinPath(CACHE_DIR, key.replace(/[^\w.-]/g, "_") + ".json"); }

function cacheRead(key, maxAgeSec) {
  const p = cachePath(key);
  if (!FM.fileExists(p)) return null;
  try {
    const age = (Date.now() - FM.modificationDate(p).getTime()) / 1000;
    if (age > maxAgeSec) return null;
    return JSON.parse(FM.readString(p));
  } catch (e) { return null; }
}

function cacheWrite(key, value) {
  try { FM.writeString(cachePath(key), JSON.stringify(value)); } catch (e) {}
}

// Network first, cache as the safety net. A train widget that goes blank in a
// tunnel is worse than one showing a schedule it already knows.
async function getJSON(url, key, maxAgeSec) {
  const fresh = cacheRead(key, maxAgeSec);
  if (fresh) return fresh;
  try {
    const r = new Request(url);
    r.timeoutInterval = 12;
    const body = await r.loadJSON();
    if (body && body.status === 200) { cacheWrite(key, body.data); return body.data; }
    throw new Error("bad status " + (body && body.status));
  } catch (e) {
    const stale = cacheRead(key, 60 * 60 * 24 * 14);   // anything rather than nothing
    if (stale) return stale;
    throw e;
  }
}

const api = {
  stations: () => getJSON(API + "/stations", "stations", 60 * 60 * 24 * 7),
  // The whole day for one station is ~2 KB in compact form, so we fetch it once
  // and every refresh after that is local arithmetic: no network, no battery.
  day: (code, day) => getJSON(
    `${API}/stations/${OPERATOR}/${code}/timetable/grouped?compact=1&from=00:00&to=23:59&day=${day}`,
    `tt-${code}-${day}`, 60 * 60 * 12),
  density: (code, day) => getJSON(
    `${API}/stations/${OPERATOR}/${code}/density?day=${day}`, `dens-${code}-${day}`, 60 * 60 * 24),
  headway: (code) => getJSON(
    `${API}/stations/${OPERATOR}/${code}/headway`, `hw-${code}`, 60 * 60 * 6),
  route: (from, to) => getJSON(
    `${API}/fares/${OPERATOR}-${from}/${OPERATOR}-${to}`, `route-${from}-${to}`, 60 * 60 * 24 * 30),
};

async function resolveOrigin(token, stations) {
  if (norm(token) === "auto") {
    try {
      Location.setAccuracyToHundredMeters();
      const loc = await Location.current();
      const near = nearestStation(stations, loc.latitude, loc.longitude);
      if (near) return near.station;
    } catch (e) { /* location off or denied -- fall through */ }
    const remembered = cacheRead("last-origin", 60 * 60 * 24 * 30);
    if (remembered) return remembered;
    return findStation(stations, "THB");
  }
  return findStation(stations, token);
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------
// Soft pink. Text colours are checked against the darker end of the gradient:
// FG 10.2:1, DIM 4.6:1, ACCENT 5.0:1 -- all clear WCAG AA for small text.
const BG_TOP = new Color("#ffe8f0"), BG_BOT = new Color("#ffcfe0");
const FG = new Color("#3d2430"), DIM = new Color("#7d5465"), ACCENT = new Color("#b0124e");

function bg() {
  const g = new LinearGradient();
  g.colors = [BG_TOP, BG_BOT];
  g.locations = [0, 1];
  return g;
}

function txt(stack, s, size, color, bold) {
  const t = stack.addText(String(s));
  t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  return t;
}

function countdown(m) {
  if (m <= 0) return "now";
  if (m < 60) return m + "m";
  return Math.floor(m / 60) + "h" + String(m % 60).padStart(2, "0");
}

function drawDirection(w, dir, maxRows, compact) {
  const head = w.addStack();
  head.centerAlignContent();
  const bar = head.addStack();
  bar.size = new Size(3, compact ? 12 : 14);
  bar.backgroundColor = new Color(dir.lineColor);
  bar.cornerRadius = 1.5;
  head.addSpacer(6);
  txt(head, dir.heading, compact ? 10 : 11, FG, true);
  head.addSpacer();
  if (dir.platform) txt(head, "Jalur " + dir.platform, compact ? 9 : 10, DIM);
  w.addSpacer(3);

  if (!dir.departures.length) {
    txt(w, dir.last ? "Terakhir sudah lewat (" + dir.last.time + ")" : "Tidak ada jadwal",
        compact ? 10 : 11, DIM);
    return;
  }
  for (const d of dir.departures.slice(0, maxRows)) {
    const row = w.addStack();
    row.centerAlignContent();
    txt(row, d.boundFor, compact ? 11 : 12, FG);
    row.addSpacer();
    txt(row, d.time, compact ? 10 : 11, DIM);
    row.addSpacer(8);
    const c = d.inMin <= 3 ? ACCENT : FG;
    const t = txt(row, countdown(d.inMin), compact ? 11 : 12, c, true);
    t.rightAlignText();
    w.addSpacer(2);
  }
}

function render(model, size, note) {
  const w = new ListWidget();
  w.backgroundGradient = bg();
  w.setPadding(12, 13, 12, 13);

  const top = w.addStack();
  top.centerAlignContent();
  txt(top, model.stationName, size === "small" ? 13 : 15, FG, true);
  top.addSpacer();
  txt(top, model.clock, size === "small" ? 11 : 12, DIM);
  w.addSpacer(size === "small" ? 6 : 8);

  const compact = size === "small";
  const dirs = compact ? model.directions.slice(0, 1)
             : size === "large" ? model.directions
             : model.directions.slice(0, 2);
  const rows = compact ? 3 : size === "large" ? 3 : 2;

  dirs.forEach((d, i) => {
    if (i) { w.addSpacer(7); }
    drawDirection(w, d, rows, compact);
  });

  w.addSpacer();
  const foot = w.addStack();
  foot.centerAlignContent();
  const bits = [];
  if (model.density) bits.push(model.density);
  const hw = dirs.length && dirs[0].headway;
  if (hw) bits.push(hw);
  if (model.fare) bits.push("Rp" + model.fare.total.toLocaleString("id-ID"));
  txt(foot, bits.join(" \u00b7 ") || "Commuter Line", 9, DIM);
  foot.addSpacer();
  if (!compact && dirs.length && dirs[0].last) {
    txt(foot, "akhir " + dirs[0].last.time, 9, DIM);
  }
  if (note) { w.addSpacer(2); txt(w, note, 8, DIM); }

  w.refreshAfterDate = new Date(Date.now() + 60 * 1000);
  return w;
}

// Several stations at once: one line each, so you can see at a glance which
// one is worth walking to.
function renderMulti(model, size, note) {
  const w = new ListWidget();
  w.backgroundGradient = bg();
  w.setPadding(12, 13, 12, 13);

  const compact = size === "small";
  const maxRows = compact ? 3 : size === "large" ? 6 : 4;
  const showTime = size === "large";

  const top = w.addStack();
  top.centerAlignContent();
  txt(top, model.rows.length + " stasiun", compact ? 12 : 14, FG, true);
  top.addSpacer();
  txt(top, model.clock, compact ? 11 : 12, DIM);
  w.addSpacer(compact ? 5 : 7);

  if (!model.rows.length) {
    txt(w, "Tidak ada stasiun yang dikenali.", 11, DIM);
  }

  model.rows.slice(0, maxRows).forEach((r, i) => {
    if (i) w.addSpacer(compact ? 4 : 5);
    const row = w.addStack();
    row.centerAlignContent();

    const bar = row.addStack();
    bar.size = new Size(3, compact ? 11 : 13);
    bar.backgroundColor = new Color(r.lineColor);
    bar.cornerRadius = 1.5;
    row.addSpacer(6);

    txt(row, r.station, compact ? 11 : 12, FG, true);
    row.addSpacer();

    if (r.empty) {
      txt(row, "selesai", compact ? 10 : 11, DIM);
      return;
    }
    if (!compact) {
      txt(row, r.boundFor, 11, DIM);
      row.addSpacer(8);
    }
    if (showTime) { txt(row, r.time, 11, DIM); row.addSpacer(8); }
    const t = txt(row, countdown(r.inMin), compact ? 11 : 12,
                  r.inMin <= 3 ? ACCENT : FG, true);
    t.rightAlignText();
  });

  w.addSpacer();
  txt(w, note || "Commuter Line", 9, DIM);
  w.refreshAfterDate = new Date(Date.now() + 60 * 1000);
  return w;
}

function errorWidget(message) {
  const w = new ListWidget();
  w.backgroundGradient = bg();
  w.setPadding(14, 14, 14, 14);
  txt(w, "KRL", 13, FG, true);
  w.addSpacer(6);
  const t = w.addText(String(message));
  t.font = Font.systemFont(11);
  t.textColor = DIM;
  t.lineLimit = 4;
  return w;
}

// Finding which way is "toward X" needs the real route: its first hop is what
// the direction labels can be matched against.
async function resolveToward(stations, towardTok, originCode) {
  if (!towardTok) return { toward: null, fare: null, destMissing: false };
  const dest = findStation(stations, towardTok);
  if (!dest) return { toward: null, fare: null, destMissing: true };
  try {
    const r = await api.route(originCode, dest.code);
    const leg = r.legs && r.legs[0];
    const hop = leg && leg.stops && leg.stops[1] ? leg.stops[1].name : dest.name;
    return {
      toward: { nextStop: hop, finalName: dest.name },
      fare: { total: r.totalFare, transfers: r.transferCount },
      destMissing: false,
    };
  } catch (e) {
    return { toward: { nextStop: dest.name, finalName: dest.name }, fare: null, destMissing: false };
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const param = (args.widgetParameter || "").trim() || "THB";
  const size = config.widgetFamily || "medium";
  let w;
  try {
    const specs = parseConfig(param);
    const nowMin = nowMinutes();
    const day = dayType();
    const stations = await api.stations();

    if (specs.length > 1) {
      const rows = [];
      for (const spec of specs) {
        const leg = resolveCommute(spec, nowMin);
        const origin = await resolveOrigin(leg.origin, stations);
        if (!origin) { rows.push(null); continue; }
        const grouped = await api.day(origin.code, day);
        const { toward } = await resolveToward(stations, leg.toward, origin.code);
        rows.push(buildStationRow({
          stationName: origin.name, groups: allGroups(grouped), nowMin, toward,
        }));
      }
      const missing = rows.filter((r) => !r).length;
      w = renderMulti(buildMultiModel(rows, nowMin), size,
                      missing ? missing + " stasiun tidak dikenali" : null);
      finish(w, size);
      return;
    }

    const cfg = specs[0] || parseParam("THB");

    const { origin: originTok, toward: towardTok } = resolveCommute(cfg, nowMin);
    const origin = await resolveOrigin(originTok, stations);
    if (!origin) throw new Error("Stasiun \"" + originTok + "\" tidak ketemu.");
    cacheWrite("last-origin", origin);

    const [grouped, density, headways] = await Promise.all([
      api.day(origin.code, day),
      api.density(origin.code, day).catch(() => null),
      api.headway(origin.code).catch(() => null),
    ]);

    const { toward, fare, destMissing } = await resolveToward(stations, towardTok, origin.code);

    const model = buildModel({
      stationName: origin.name,
      groups: allGroups(grouped),
      nowMin, toward, density, headways, fare,
    });

    // Say so rather than quietly showing the wrong platform. A station that does
    // not exist and a station we cannot find a direction to are different
    // mistakes, and the fix for each is different.
    let note = null;
    if (destMissing) {
      note = "Stasiun \"" + towardTok + "\" tidak ada di Jabodetabek";
    } else if (towardTok && !model.matchedDirection) {
      note = "Arah ke " + towardTok + " tidak dikenali \u2014 semua arah ditampilkan";
    }

    w = render(model, size, note);
  } catch (e) {
    w = errorWidget(String(e && e.message ? e.message : e));
  }

  finish(w, size);
}

function finish(w, size) {
  if (config.runsInWidget) Script.setWidget(w);
  else if (size === "small") w.presentSmall();
  else if (size === "large") w.presentLarge();
  else w.presentMedium();
  Script.complete();
}

await main();
