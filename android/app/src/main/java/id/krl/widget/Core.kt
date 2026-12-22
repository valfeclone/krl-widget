package id.krl.widget

import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Pure logic for the KRL widget. Deliberately free of Android imports so it can
 * be unit-tested on a plain JVM. This mirrors ios-scriptable/src/krl-core.js —
 * the two must stay in step.
 */
object Core {

    const val API = "https://api.commute.shiorilabs.id"
    const val OPERATOR = "KCI"

    /**
     * KAI Commuter runs the Yogyakarta-Solo line under the same operator code.
     * This widget is scoped to the Jabodetabek network only.
     */
    const val REGION = "CGK"

    const val HORIZON_MIN = 120
    const val MAX_DIRECTIONS = 3
    const val EVENING_FLIP_HOUR = 15

    /**
     * The official line colours, darkened just enough to clear 3:1 against the
     * pink background. Hue and saturation are unchanged, so each line still
     * reads as itself; the pale blue and green would otherwise vanish.
     */
    val LINE_COLORS = mapOf(
        "C" to "#1086AE", "B" to "#ED2F36", "R" to "#648726",
        "T" to "#C15F28", "TP" to "#E92781", "A" to "#262262"
    )

    // ---------------------------------------------------------------------
    // Time. Jabodetabek is WIB = UTC+7 all year with no DST, so a fixed offset
    // is exact and independent of the phone's own timezone setting.
    // ---------------------------------------------------------------------
    private fun wibCalendar(millis: Long): Calendar {
        val c = Calendar.getInstance(TimeZone.getTimeZone("GMT+07:00"))
        c.timeInMillis = millis
        return c
    }

    @JvmStatic
    fun nowMinutes(millis: Long = System.currentTimeMillis()): Int {
        val c = wibCalendar(millis)
        return c.get(Calendar.HOUR_OF_DAY) * 60 + c.get(Calendar.MINUTE)
    }

    @JvmStatic
    fun dayType(millis: Long = System.currentTimeMillis()): String =
        when (wibCalendar(millis).get(Calendar.DAY_OF_WEEK)) {
            Calendar.SUNDAY -> "SUN"
            Calendar.SATURDAY -> "SAT"
            else -> "WD"
        }

    @JvmStatic
    fun hhmm(minute: Int): String {
        val m = ((minute % 1440) + 1440) % 1440
        return String.format(Locale.US, "%02d:%02d", m / 60, m % 60)
    }

    fun countdown(m: Int): String = when {
        m <= 0 -> "now"
        m < 60 -> "${m}m"
        else -> "${m / 60}h${String.format(Locale.US, "%02d", m % 60)}"
    }

    fun norm(s: String?): String =
        (s ?: "").lowercase(Locale.US).filter { it in 'a'..'z' || it in '0'..'9' }

    // ---------------------------------------------------------------------
    // Model types
    // ---------------------------------------------------------------------
    data class Station(
        val id: String, val code: String, val name: String,
        val operator: String, val regionCode: String,
        val lat: Double?, val lon: Double?
    )

    data class Departure(val trip: String, val minute: Int, val boundFor: String, val via: String?)

    data class Direction(
        val line: String, val lineCode: String, val key: String,
        val label: List<String>, val platform: String?, val deps: List<Departure>
    )

    data class ShownDeparture(val boundFor: String, val time: String, val inMin: Int, val trip: String)

    data class LastTrain(val time: String, val boundFor: String, val inMin: Int)

    data class ShownDirection(
        val heading: String, val lineCode: String, val lineColor: String,
        val platform: String?, val departures: List<ShownDeparture>,
        val last: LastTrain?, val headway: String?
    )

    data class Fare(val total: Int, val transfers: Int)

    data class Toward(val nextStop: String, val finalName: String)

    data class Model(
        val stationName: String, val clock: String,
        val directions: List<ShownDirection>, val density: String?,
        val fare: Fare?, val matchedDirection: Boolean
    )

    // ---------------------------------------------------------------------
    // Parsing
    // ---------------------------------------------------------------------
    fun parseStations(data: JSONArray): List<Station> {
        val out = ArrayList<Station>(data.length())
        for (i in 0 until data.length()) {
            val o = data.getJSONObject(i)
            out.add(
                Station(
                    id = o.optString("id"),
                    code = o.optString("code"),
                    name = o.optString("name"),
                    operator = o.optString("operator"),
                    regionCode = o.optString("regionCode"),
                    lat = if (o.isNull("latitude")) null else o.optDouble("latitude"),
                    lon = if (o.isNull("longitude")) null else o.optDouble("longitude")
                )
            )
        }
        return out
    }

    /** Flattens the API's line -> direction -> destination nesting into directions. */
    fun parseDirections(data: JSONArray): List<Direction> {
        val out = ArrayList<Direction>()
        for (i in 0 until data.length()) {
            val lineObj = data.getJSONObject(i)
            val lineId = lineObj.optString("line")
            val tt = lineObj.optJSONArray("timetable") ?: continue
            for (j in 0 until tt.length()) {
                val t = tt.getJSONObject(j)
                val deps = ArrayList<Departure>()
                val dests = t.optJSONArray("destinations") ?: JSONArray()
                for (k in 0 until dests.length()) {
                    val d = dests.getJSONObject(k)
                    val boundFor = d.optString("boundFor")
                    val via = if (d.isNull("via")) null else d.optString("via")
                    val schedules = d.optJSONArray("schedules") ?: JSONArray()
                    for (n in 0 until schedules.length()) {
                        val s = schedules.get(n)
                        // compact=1 yields [tripNumber, minutesAfterMidnight]
                        if (s is JSONArray) {
                            deps.add(Departure(s.optString(0), s.optInt(1), boundFor, via))
                        } else if (s is JSONObject) {
                            deps.add(
                                Departure(
                                    s.optString("tripNumber"),
                                    toMinutes(s.optString("estimatedDeparture")),
                                    boundFor, via
                                )
                            )
                        }
                    }
                }
                if (deps.isEmpty()) continue          // drop dead/ghost directions
                deps.sortBy { it.minute }
                val labels = ArrayList<String>()
                val la = t.optJSONArray("label") ?: JSONArray()
                for (n in 0 until la.length()) labels.add(la.optString(n))
                out.add(
                    Direction(
                        line = lineId,
                        lineCode = lineId.substringAfter(':', ""),
                        key = t.optString("key"),
                        label = labels,
                        platform = if (t.isNull("platformCode")) null else t.optString("platformCode"),
                        deps = deps
                    )
                )
            }
        }
        return out
    }

    fun toMinutes(hms: String): Int {
        val p = hms.split(":")
        if (p.size < 2) return 0
        return (p[0].toIntOrNull() ?: 0) * 60 + (p[1].toIntOrNull() ?: 0)
    }

    // ---------------------------------------------------------------------
    // Selection
    // ---------------------------------------------------------------------
    fun inScope(s: Station) = s.operator == OPERATOR && s.regionCode == REGION

    /**
     * Resolve a user-typed token to a station. An empty or near-empty token
     * must resolve to nothing rather than to whichever station sorts first.
     */
    fun findStation(stations: List<Station>, token: String?): Station? {
        val t = norm(token)
        if (t.isEmpty()) return null
        val scoped = stations.filter { inScope(it) }
        scoped.firstOrNull { norm(it.code) == t }?.let { return it }
        scoped.firstOrNull { norm(it.name) == t }?.let { return it }
        if (t.length < 3) return null      // "A" must not prefix-match half the network
        return scoped.firstOrNull { norm(it.name).startsWith(t) }
    }

    fun nextFrom(deps: List<Departure>, nowMin: Int, limit: Int, horizon: Int = HORIZON_MIN):
        List<Departure> {
        val end = nowMin + horizon
        return deps.filter { it.minute in nowMin..end }.take(limit)
    }

    /**
     * Which direction at this station heads toward [nextStopName]? The label
     * holds the next few stations down that direction, so a name match there
     * is what distinguishes "toward A" from "coming from A" on a line that
     * serves both.
     */
    fun matchDirections(
        dirs: List<Direction>, nextStopName: String?, finalName: String?
    ): List<Direction> {
        val want = norm(nextStopName)
        val wantFinal = norm(finalName)
        val hit = LinkedHashSet<Direction>()
        if (want.isNotEmpty()) {
            dirs.filter { d -> d.label.any { norm(it) == want } }.forEach { hit.add(it) }
        }
        if (wantFinal.isNotEmpty()) {
            dirs.filter { d -> d.label.any { norm(it) == wantFinal } }.forEach { hit.add(it) }
            dirs.filter { d -> d.deps.any { norm(it.boundFor) == wantFinal } }.forEach { hit.add(it) }
        }
        return hit.toList()
    }

    fun matchDirection(dirs: List<Direction>, nextStopName: String?, finalName: String?): Direction? =
        matchDirections(dirs, nextStopName, finalName).firstOrNull()

    /**
     * More than one direction can legitimately serve the same destination -- at
     * Kampung Bandan two of them are labelled "Jakarta Kota", and one is a
     * single working a day. Prefer whichever actually has a train due, so a
     * nominal service cannot hide the one that runs.
     */
    fun pickDirection(
        dirs: List<Direction>, toward: Toward?, nowMin: Int, horizon: Int = HORIZON_MIN
    ): Direction? {
        if (toward == null) return null
        val matches = matchDirections(dirs, toward.nextStop, toward.finalName)
        if (matches.isEmpty()) return null
        return matches
            .mapNotNull { d -> nextFrom(d.deps, nowMin, 1, horizon).firstOrNull()?.let { d to it.minute } }
            .minByOrNull { it.second }?.first
            ?: matches.first()
    }

    fun haversineKm(aLat: Double, aLon: Double, bLat: Double, bLon: Double): Double {
        val r = Math.PI / 180.0
        val dLat = (bLat - aLat) * r
        val dLon = (bLon - aLon) * r
        val x = sin(dLat / 2) * sin(dLat / 2) +
            cos(aLat * r) * cos(bLat * r) * sin(dLon / 2) * sin(dLon / 2)
        return 2 * 6371.0 * asin(sqrt(x))
    }

    fun nearestStation(stations: List<Station>, lat: Double, lon: Double): Station? =
        stations.filter { inScope(it) && it.lat != null && it.lon != null }
            .minByOrNull { haversineKm(lat, lon, it.lat!!, it.lon!!) }

    fun densityWord(level: JSONObject?): String? {
        if (level == null) return null
        val v = maxOf(level.optInt("min", 0), level.optInt("max", 0))
        return listOf("", "Lengang", "Sedang", "Padat", "Padat sekali").getOrNull(v)
            ?.takeIf { it.isNotEmpty() }
    }

    fun densityNow(density: JSONObject?, nowMin: Int): JSONObject? {
        val hours = density?.optJSONArray("hours") ?: return null
        val h = nowMin / 60
        for (i in 0 until hours.length()) {
            val row = hours.getJSONObject(i)
            if (row.optInt("hour", -1) == h) {
                return if (row.isNull("level")) null else row.optJSONObject("level")
            }
        }
        return null
    }

    fun headwayWord(headways: JSONArray?, lineCode: String): String? {
        if (headways == null) return null
        for (i in 0 until headways.length()) {
            val h = headways.getJSONObject(i)
            if (h.optString("line").substringAfter(':', "") == lineCode) {
                val s = h.optInt("headwayS", 0)
                if (s > 0) return "tiap ~${(s / 60.0).roundToInt()} mnt"
            }
        }
        return null
    }

    // ---------------------------------------------------------------------
    // Several stations at once
    // ---------------------------------------------------------------------
    const val MAX_STATIONS = 5

    data class Spec(val origin: String?, val toward: String?, val commute: Boolean)

    data class StationRow(
        val station: String, val boundFor: String?, val time: String?, val inMin: Int?,
        val lineCode: String?, val lineColor: String, val platform: String?,
        val heading: String?, val matched: Boolean, val empty: Boolean
    )

    data class MultiModel(val clock: String, val rows: List<StationRow>)

    /**
     * A config can name several stations, comma separated: "SUD,KPB,THB", or
     * with a direction each: "SUD>BOO,KPB>BOO".
     */
    fun parseConfig(raw: String?): List<Spec> =
        (raw ?: "").split(",")
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .map { part ->
                when {
                    part.contains("<>") -> {
                        val p = part.split("<>")
                        Spec(p[0].trim(), p.getOrNull(1)?.trim(), true)
                    }
                    part.contains(">") -> {
                        val p = part.split(">")
                        Spec(p[0].trim(), p.getOrNull(1)?.trim(), false)
                    }
                    else -> Spec(part, null, false)
                }
            }

    /** One line per station: the next train, and where it is going. */
    fun buildStationRow(
        stationName: String, dirs: List<Direction>, nowMin: Int,
        toward: Toward?, horizon: Int = HORIZON_MIN
    ): StationRow {
        val dir = pickDirection(dirs, toward, nowMin, horizon)
        val best: Pair<Direction, Departure>? = if (dir != null) {
            nextFrom(dir.deps, nowMin, 1, horizon).firstOrNull()?.let { dir to it }
        } else {
            // No direction asked for, so the soonest train in any direction wins.
            dirs.mapNotNull { d -> nextFrom(d.deps, nowMin, 1, horizon).firstOrNull()?.let { d to it } }
                .minByOrNull { it.second.minute }
        }
        if (best == null) {
            return StationRow(
                stationName, null, null, null, null, "#888888", null, null, dir != null, true
            )
        }
        val (g, dep) = best
        return StationRow(
            station = stationName,
            boundFor = dep.boundFor,
            time = hhmm(dep.minute),
            inMin = dep.minute - nowMin,
            lineCode = g.lineCode,
            lineColor = LINE_COLORS[g.lineCode] ?: "#888888",
            platform = g.platform,
            heading = g.label.take(2).joinToString(" \u00b7 "),
            matched = dir != null,
            empty = false
        )
    }

    /** Configured order is kept on purpose: the list reads the way it was typed. */
    fun buildMultiModel(rows: List<StationRow?>, nowMin: Int) =
        MultiModel(hhmm(nowMin), rows.filterNotNull())

    // ---------------------------------------------------------------------
    // Commute mode: before the flip hour she is leaving A for B, after it she
    // is leaving B for A. One short config covers both halves of her day.
    // ---------------------------------------------------------------------
    data class Leg(val origin: String?, val toward: String?)

    fun resolveCommute(a: String?, b: String?, commute: Boolean, nowMin: Int): Leg {
        if (!commute) return Leg(a, b)
        return if (nowMin >= EVENING_FLIP_HOUR * 60) Leg(b, a) else Leg(a, b)
    }

    // ---------------------------------------------------------------------
    fun buildModel(
        stationName: String,
        dirs: List<Direction>,
        nowMin: Int,
        toward: Toward?,
        density: JSONObject?,
        headways: JSONArray?,
        fare: Fare?,
        horizon: Int = HORIZON_MIN
    ): Model {
        var shown = dirs
        var matched: Direction? = null
        if (toward != null) {
            matched = pickDirection(dirs, toward, nowMin, horizon)
            if (matched != null) shown = listOf(matched)
        }

        val mapped = shown.map { g ->
            val upcoming = nextFrom(g.deps, nowMin, 3, horizon)
            val last = g.deps.lastOrNull()
            ShownDirection(
                heading = g.label.take(3).joinToString(" · ").ifEmpty { g.key },
                lineCode = g.lineCode,
                lineColor = LINE_COLORS[g.lineCode] ?: "#888888",
                platform = g.platform,
                departures = upcoming.map {
                    ShownDeparture(it.boundFor, hhmm(it.minute), it.minute - nowMin, it.trip)
                },
                last = last?.let { LastTrain(hhmm(it.minute), it.boundFor, it.minute - nowMin) },
                headway = headwayWord(headways, g.lineCode)
            )
        }

        // Show only directions actually running soon, soonest first — that is
        // what keeps a once-a-day working off the widget at rush hour. If
        // nothing is left for the day, keep them all so the last-train line
        // still has something to say.
        var active = mapped.filter { it.departures.isNotEmpty() }
        active = if (active.isEmpty()) mapped
        else active.sortedBy { it.departures[0].inMin }

        return Model(
            stationName = stationName,
            clock = hhmm(nowMin),
            directions = active.take(MAX_DIRECTIONS),
            density = densityWord(densityNow(density, nowMin)),
            fare = fare,
            matchedDirection = matched != null
        )
    }
}
