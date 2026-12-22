// ============================================================================
// KRL Commuter Widget  --  Scriptable (iOS)
//
// Jabodetabek Commuter Line (KRL) only.
// Data: Commute Data Platform  https://data.commute.shiorilabs.id  (ODbL-1.0)
//
// Widget parameter (set it in the widget's "Edit Widget" screen):
//   THB            -> all directions at Tanah Abang
//   THB>MRI        -> only the direction that leads toward Manggarai
//   THB<>MRI       -> commute mode: THB->MRI in the morning, MRI->THB after 15:00
//   auto           -> nearest station to you right now
//   auto<>MRI      -> nearest station, commute mode toward Manggarai
// ============================================================================

const API = "https://api.commute.shiorilabs.id";
const OPERATOR = "KCI";
// KAI Commuter also runs the Yogyakarta-Solo line under the same operator code;
// this widget is scoped to the Jabodetabek network only.
const REGION = "CGK";
const EVENING_FLIP_HOUR = 15;      // commute mode flips home<->work at 15:00 WIB
const HORIZON_MIN = 120;           // how far ahead we look
const MAX_DIRECTIONS = 3;          // a phone widget cannot usefully show more

// The official line colours, darkened just enough to clear 3:1 against the
// pink background. Hue and saturation are unchanged, so each line still reads
// as itself; the pale blue and green would otherwise vanish.
const LINE_COLORS = {
  C: "#1086AE", B: "#ED2F36", R: "#648726",
  T: "#C15F28", TP: "#E92781", A: "#262262",
};
const LINE_NAMES = {
  C: "Cikarang", B: "Bogor", R: "Rangkasbitung",
  T: "Tangerang", TP: "Tanjung Priok", A: "Soekarno-Hatta",
};

// ---------------------------------------------------------------------------
// Time. Jabodetabek is WIB = UTC+7 all year, no DST, so fixed offset is exact
// and does not depend on the phone's own timezone.
// ---------------------------------------------------------------------------
function wib(d) { return new Date((d || new Date()).getTime() + 7 * 3600 * 1000); }
function nowMinutes(d) { const t = wib(d); return t.getUTCHours() * 60 + t.getUTCMinutes(); }
function dayType(d) { const g = wib(d).getUTCDay(); return g === 0 ? "SUN" : g === 6 ? "SAT" : "WD"; }
function hhmm(m) {
  m = ((Math.round(m) % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
}

// ---------------------------------------------------------------------------
// Pure logic -- no Scriptable APIs below this line until the render section,
// so the same functions are unit-tested under plain node.
// ---------------------------------------------------------------------------

// A direction group -> one flat, time-sorted list of departures.
function flattenGroup(group) {
  const out = [];
  for (const dest of group.destinations || []) {
    for (const s of dest.schedules || []) {
      // compact=1 gives [tripNumber, minutesAfterMidnight]; verbose gives objects.
      const trip = Array.isArray(s) ? s[0] : s.tripNumber;
      const min = Array.isArray(s) ? s[1] : toMin(s.estimatedDeparture);
      out.push({ trip, min, boundFor: dest.boundFor, via: dest.via || null });
    }
  }
  return out.sort((a, b) => a.min - b.min);
}

function toMin(hms) {
  const p = String(hms).split(":");
  return (+p[0]) * 60 + (+p[1]);
}

function nextFrom(deps, nowMin, limit, horizon) {
  const end = nowMin + (horizon == null ? HORIZON_MIN : horizon);
  return deps.filter((d) => d.min >= nowMin && d.min <= end).slice(0, limit);
}

function lastOf(deps) {
  return deps.length ? deps[deps.length - 1] : null;
}

// Which direction group at this station heads toward `nextStopName`?
// `label` holds the next few stations down that direction, so a name match
// there is an unambiguous answer -- this is what distinguishes "toward A"
// from "coming from A" on a line that serves both.
function matchDirections(groups, nextStopName, finalName) {
  const want = norm(nextStopName);
  const wantFinal = finalName ? norm(finalName) : null;
  const hit = [];
  const add = (g) => { if (hit.indexOf(g) < 0) hit.push(g); };
  if (want) {
    for (const g of groups) {
      if ((g.label || []).some((l) => norm(l) === want)) add(g);
    }
  }
  // Fall back to the eventual destination appearing as a boundFor or label.
  if (wantFinal) {
    for (const g of groups) {
      if ((g.label || []).some((l) => norm(l) === wantFinal)) add(g);
      if ((g.destinations || []).some((d) => norm(d.boundFor) === wantFinal)) add(g);
    }
  }
  return hit;
}

function matchDirection(groups, nextStopName, finalName) {
  const hit = matchDirections(groups, nextStopName, finalName);
  return hit.length ? hit[0] : null;
}

// More than one direction can legitimately serve the same destination -- at
// Kampung Bandan two of them are labelled "Jakarta Kota", and one is a single
// working a day. Prefer whichever actually has a train due, so a nominal
// service cannot hide the one that runs.
function pickDirection(groups, toward, nowMin, horizon) {
  if (!toward) return null;
  const matches = matchDirections(groups, toward.nextStop, toward.finalName);
  if (!matches.length) return null;
  let best = null;
  for (const g of matches) {
    const n = nextFrom(g.deps, nowMin, 1, horizon);
    if (n.length && (!best || n[0].min < best.min)) best = { g: g, min: n[0].min };
  }
  return best ? best.g : matches[0];
}

function norm(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, ""); }

// Resolve a user-typed token to a station. An empty or near-empty token must
// resolve to nothing rather than to whichever station happens to sort first --
// a blank widget parameter should fall back to the default, not to Ancol.
function inScope(s) { return s.operator === OPERATOR && s.regionCode === REGION; }

function findStation(stations, token) {
  const t = norm(token);
  if (!t) return null;
  const kci = stations.filter(inScope);
  const exact = kci.find((s) => norm(s.code) === t) || kci.find((s) => norm(s.name) === t);
  if (exact) return exact;
  if (t.length < 3) return null;        // "A" must not prefix-match half the network
  return kci.find((s) => norm(s.name).startsWith(t)) || null;
}


// Flatten the API's line -> direction nesting into one list of directions.
function allGroups(data) {
  const out = [];
  for (const line of data || []) {
    for (const t of line.timetable || []) {
      const deps = flattenGroup(t);
      if (!deps.length) continue;                 // drop dead/ghost directions
      out.push({
        line: line.line,
        lineCode: String(line.line || "").split(":")[1] || "",
        key: t.key,
        label: t.label || [],
        platform: t.platformCode || null,
        destinations: t.destinations || [],
        deps,
      });
    }
  }
  return out;
}

function haversineKm(a, b, c, d) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (c - a) * r, dLon = (d - b) * r;
  const x = Math.sin(dLat / 2) ** 2 +
            Math.cos(a * r) * Math.cos(c * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function nearestStation(stations, lat, lon) {
  let best = null, bestD = Infinity;
  for (const s of stations) {
    if (!inScope(s) || s.latitude == null || s.longitude == null) continue;
    const d = haversineKm(lat, lon, s.latitude, s.longitude);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best ? { station: best, km: bestD } : null;
}

// "THB<>MRI" / "THB>MRI" / "THB" / "auto"
function parseParam(raw) {
  const s = String(raw || "").trim();
  if (!s) return { origin: null, toward: null, commute: false };
  if (s.includes("<>")) {
    const [a, b] = s.split("<>").map((x) => x.trim());
    return { a, b, commute: true };
  }
  if (s.includes(">")) {
    const [a, b] = s.split(">").map((x) => x.trim());
    return { origin: a, toward: b, commute: false };
  }
  return { origin: s, toward: null, commute: false };
}

// A config can name several stations, comma separated: "SUD,KPB,THB", or with
// a direction each: "SUD>BOO,KPB>BOO". Watching a handful of stations at once
// is what you want when you are deciding which one to walk to after work.
function parseConfig(raw) {
  return String(raw || "")
    .split(",")
    .map(function (s) { return s.trim(); })
    .filter(function (s) { return s.length > 0; })
    .map(parseParam);
}

// One line per station: the next train, and where it is going.
function buildStationRow(input) {
  const { stationName, groups, nowMin, toward } = input;
  const horizon = input.horizon == null ? HORIZON_MIN : input.horizon;

  const dir = pickDirection(groups, toward, nowMin, horizon);

  let best = null;
  if (dir) {
    const n = nextFrom(dir.deps, nowMin, 1, horizon);
    if (n.length) best = { dir: dir, dep: n[0] };
  } else {
    // No direction asked for, so the soonest train in any direction wins.
    for (const g of groups) {
      const n = nextFrom(g.deps, nowMin, 1, horizon);
      if (n.length && (!best || n[0].min < best.dep.min)) best = { dir: g, dep: n[0] };
    }
  }

  if (!best) {
    return {
      station: stationName, boundFor: null, time: null, inMin: null,
      lineCode: null, lineColor: "#888888", platform: null,
      heading: null, matched: !!dir, empty: true,
    };
  }
  return {
    station: stationName,
    boundFor: best.dep.boundFor,
    time: hhmm(best.dep.min),
    inMin: best.dep.min - nowMin,
    lineCode: best.dir.lineCode,
    lineColor: LINE_COLORS[best.dir.lineCode] || "#888888",
    platform: best.dir.platform,
    heading: (best.dir.label || []).slice(0, 2).join(" \u00b7 "),
    matched: !!dir,
    empty: false,
  };
}

// Configured order is kept on purpose: the list reads the way it was typed,
// which matters more than sorting when you are scanning for a familiar name.
function buildMultiModel(rows, nowMin) {
  return {
    multi: true,
    clock: hhmm(nowMin),
    rows: (rows || []).filter(function (r) { return !!r; }),
  };
}

// Commute mode: before the flip hour you are leaving A for B, after it you are
// leaving B for A. One short config string covers both halves of her day.
function resolveCommute(cfg, nowMin) {
  if (!cfg.commute) return { origin: cfg.origin, toward: cfg.toward };
  const evening = nowMin >= EVENING_FLIP_HOUR * 60;
  return evening ? { origin: cfg.b, toward: cfg.a } : { origin: cfg.a, toward: cfg.b };
}

function densityWord(level) {
  if (!level) return null;
  const v = Math.max(level.min || 0, level.max || 0);
  return ["", "Lengang", "Sedang", "Padat", "Padat sekali"][v] || null;
}

function headwayWord(headways, lineCode) {
  const h = (headways || []).find((x) => String(x.line).split(":")[1] === lineCode);
  if (!h || !h.headwayS) return null;
  return "tiap ~" + Math.round(h.headwayS / 60) + " mnt";
}

// Build everything the renderer needs. Pure: same inputs -> same output.
function buildModel(input) {
  const { stationName, groups, nowMin, toward, density, headways, fare } = input;
  const horizon = input.horizon == null ? HORIZON_MIN : input.horizon;
  let shown = groups;
  let matched = null;
  if (toward) {
    matched = pickDirection(groups, toward, nowMin, horizon);
    if (matched) shown = [matched];
  }
  const dirs = shown.map((g) => {
    const upcoming = nextFrom(g.deps, nowMin, 3, horizon);
    const last = lastOf(g.deps);
    return {
      heading: (g.label || []).slice(0, 3).join(" \u00b7 ") || g.key,
      lineCode: g.lineCode,
      lineColor: LINE_COLORS[g.lineCode] || "#888888",
      platform: g.platform,
      departures: upcoming.map((d) => ({
        boundFor: d.boundFor,
        time: hhmm(d.min),
        inMin: d.min - nowMin,
        trip: d.trip,
      })),
      last: last ? { time: hhmm(last.min), boundFor: last.boundFor, inMin: last.min - nowMin } : null,
      headway: headwayWord(headways, g.lineCode),
    };
  });
  // Show only directions that are actually running soon, soonest first. This is
  // what keeps a once-a-day working off the widget while she is reading it at
  // rush hour. When nothing at all is left for the day, keep every direction so
  // the last-train line still has something to say.
  let active = dirs.filter((d) => d.departures.length > 0);
  if (!active.length) active = dirs;
  else active.sort((a, b) => a.departures[0].inMin - b.departures[0].inMin);

  return {
    stationName,
    clock: hhmm(nowMin),
    directions: active.slice(0, MAX_DIRECTIONS),
    density: densityWord(densityNow(density, nowMin)),
    fare: fare || null,
    matchedDirection: !!matched,
  };
}

function densityNow(density, nowMin) {
  if (!density || !density.hours) return null;
  const h = Math.floor(nowMin / 60);
  const row = density.hours.find((x) => x.hour === h);
  return row ? row.level : null;
}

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
