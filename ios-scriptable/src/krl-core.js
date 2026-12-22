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

const LINE_COLORS = {
  C: "#25B8EB", B: "#EE3D43", R: "#96C83E",
  T: "#C15F28", TP: "#ED4F98", A: "#262262",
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
function matchDirection(groups, nextStopName, finalName) {
  if (!nextStopName) return null;
  const want = norm(nextStopName);
  const wantFinal = finalName ? norm(finalName) : null;
  for (const g of groups) {
    if ((g.label || []).some((l) => norm(l) === want)) return g;
  }
  // Fall back to the eventual destination appearing as a boundFor or label.
  if (wantFinal) {
    for (const g of groups) {
      if ((g.label || []).some((l) => norm(l) === wantFinal)) return g;
      if ((g.destinations || []).some((d) => norm(d.boundFor) === wantFinal)) return g;
    }
  }
  return null;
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
  let shown = groups;
  let matched = null;
  if (toward) {
    matched = matchDirection(groups, toward.nextStop, toward.finalName);
    if (matched) shown = [matched];
  }
  const horizon = input.horizon == null ? HORIZON_MIN : input.horizon;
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
