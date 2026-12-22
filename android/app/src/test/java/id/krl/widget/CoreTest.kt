package id.krl.widget

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Calendar
import java.util.TimeZone

/**
 * Mirrors test/core.test.js. Both suites run against the same captured live
 * responses, so the Kotlin and JavaScript widgets cannot drift apart silently.
 */
class CoreTest {

    private fun load(name: String): Any {
        val text = javaClass.classLoader!!.getResourceAsStream(name)!!
            .bufferedReader().use { it.readText() }
        return (JSONTokener(text).nextValue() as JSONObject).get("data")
    }

    private val grouped get() = load("grouped-THB.json") as JSONArray
    private val density get() = load("density-THB.json") as JSONObject
    private val headways get() = load("headway-THB.json") as JSONArray
    private val fare get() = load("fare-THB-BOO.json") as JSONObject
    private val stations get() = Core.parseStations(load("stations.json") as JSONArray)

    private fun at(iso: String): Long {
        // iso is UTC, "yyyy-MM-dd HH:mm"
        val c = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        c.clear()
        c.set(
            iso.substring(0, 4).toInt(), iso.substring(5, 7).toInt() - 1,
            iso.substring(8, 10).toInt(), iso.substring(11, 13).toInt(),
            iso.substring(14, 16).toInt()
        )
        return c.timeInMillis
    }

    // ---- time ----
    @Test fun formatsMinutes() {
        assertEquals("00:00", Core.hhmm(0))
        assertEquals("12:05", Core.hhmm(725))
        assertEquals("23:59", Core.hhmm(1439))
        assertEquals("00:00", Core.hhmm(1440))
        assertEquals("23:50", Core.hhmm(-10))
    }

    @Test fun usesJakartaTimeNotDeviceTime() {
        assertEquals(600, Core.nowMinutes(at("2026-12-22 03:00")))   // 10:00 WIB
        assertEquals(180, Core.nowMinutes(at("2026-12-22 20:00")))   // 03:00 WIB next day
    }

    @Test fun classifiesDays() {
        assertEquals("WD", Core.dayType(at("2026-12-22 03:00")))
        assertEquals("SAT", Core.dayType(at("2026-12-26 03:00")))
        assertEquals("SUN", Core.dayType(at("2026-12-27 03:00")))
    }

    @Test fun formatsCountdown() {
        assertEquals("now", Core.countdown(0))
        assertEquals("now", Core.countdown(-2))
        assertEquals("7m", Core.countdown(7))
        assertEquals("1h05", Core.countdown(65))
    }

    // ---- parsing ----
    @Test fun parsesLiveDirections() {
        val dirs = Core.parseDirections(grouped)
        assertEquals(4, dirs.size)
        assertTrue(dirs.none { it.deps.isEmpty() })
        assertTrue(dirs.all { d -> d.deps.zipWithNext().all { it.first.minute <= it.second.minute } })
        val duri = dirs.first { it.key == "DU:" }
        assertEquals("1", duri.platform)
        assertEquals("C", duri.lineCode)
        assertTrue(duri.label.contains("Angke"))
    }

    // ---- the toward-A vs from-A problem ----
    @Test fun picksTheDirectionThatActuallyGoesThere() {
        val dirs = Core.parseDirections(grouped)
        val hop = fare.getJSONArray("legs").getJSONObject(0)
            .getJSONArray("stops").getJSONObject(1).getString("name")
        assertEquals("BNI City", hop)
        val m = Core.matchDirection(dirs, hop, fare.getJSONObject("to").getString("name"))
        assertNotNull(m)
        assertEquals("SUDB:MRI", m!!.key)
        assertEquals("DU:", Core.matchDirection(dirs, "Angke", "Kampung Bandan")!!.key)
        assertNull(Core.matchDirection(dirs, "Surabaya", null))
        assertEquals("SUDB:MRI", Core.matchDirection(dirs, "bni-city", null)!!.key)
    }

    // ---- departures ----
    @Test fun returnsUpcomingWithinHorizon() {
        val mri = Core.parseDirections(grouped).first { it.key == "SUDB:MRI" }
        val next = Core.nextFrom(mri.deps, 12 * 60, 3)
        assertEquals(3, next.size)
        assertEquals("12:07", Core.hhmm(next[0].minute))
        assertTrue(next.all { it.minute >= 720 })
        assertEquals(1, Core.nextFrom(mri.deps, 12 * 60, 9, 10).size)
        assertEquals(2, Core.nextFrom(mri.deps, 12 * 60, 9, 20).size)
        assertEquals(0, Core.nextFrom(mri.deps, 1439, 3).size)
        assertEquals("23:54", Core.hhmm(mri.deps.last().minute))
    }

    // ---- station lookup ----
    @Test fun resolvesStations() {
        assertEquals("Tanah Abang", Core.findStation(stations, "THB")!!.name)
        assertEquals("Tanah Abang", Core.findStation(stations, "thb")!!.name)
        assertEquals("BOO", Core.findStation(stations, "Bogor")!!.code)
        assertEquals("MRI", Core.findStation(stations, "Manggar")!!.code)
    }

    @Test fun refusesEmptyAndAmbiguousTokens() {
        assertNull(Core.findStation(stations, ""))
        assertNull(Core.findStation(stations, "   "))
        assertNull(Core.findStation(stations, null))
        assertNull(Core.findStation(stations, "A"))
        assertNull(Core.findStation(stations, "Zzzzz"))
    }

    @Test fun staysInsideJabodetabek() {
        assertNull(Core.findStation(stations, "Lempuyangan"))
        assertNull(Core.findStation(stations, "Yogyakarta"))
        assertEquals("BKS", Core.findStation(stations, "Bekasi")!!.code)
        // Standing in Yogyakarta must still not pull in the Yogyakarta network.
        assertEquals("CGK", Core.nearestStation(stations, -7.789, 110.371)!!.regionCode)
    }

    @Test fun findsNearestStation() {
        assertEquals("THB", Core.nearestStation(stations, -6.1857, 106.8107)!!.code)
        assertEquals("BOO", Core.nearestStation(stations, -6.595, 106.79)!!.code)
    }

    // ---- commute flip ----
    @Test fun flipsCommuteDirectionInTheEvening() {
        assertEquals("THB", Core.resolveCommute("THB", "MRI", true, 8 * 60).origin)
        assertEquals("MRI", Core.resolveCommute("THB", "MRI", true, 8 * 60).toward)
        assertEquals("MRI", Core.resolveCommute("THB", "MRI", true, 18 * 60).origin)
        assertEquals("THB", Core.resolveCommute("THB", "MRI", true, 18 * 60).toward)
        assertEquals("THB", Core.resolveCommute("THB", "MRI", true, 14 * 60 + 59).origin)
        assertEquals("MRI", Core.resolveCommute("THB", "MRI", true, 15 * 60).origin)
        assertEquals("THB", Core.resolveCommute("THB", "MRI", false, 18 * 60).origin)
    }

    // ---- density + headway ----
    @Test fun readsCrowdingAndFrequency() {
        assertEquals("tiap ~4 mnt", Core.headwayWord(headways, "C"))
        assertEquals("tiap ~10 mnt", Core.headwayWord(headways, "R"))
        assertNull(Core.headwayWord(headways, "ZZ"))
        assertEquals("Padat", Core.densityWord(Core.densityNow(density, 12 * 60)))
        assertNull(Core.densityWord(Core.densityNow(density, 3 * 60)))   // no data at 03:00
    }

    // ---- model ----
    @Test fun buildsFilteredModel() {
        val dirs = Core.parseDirections(grouped)
        val m = Core.buildModel(
            "Tanah Abang", dirs, 12 * 60,
            Core.Toward("BNI City", "Bogor"), density, headways, Core.Fare(6000, 0)
        )
        assertEquals("12:00", m.clock)
        assertEquals(1, m.directions.size)
        assertTrue(m.matchedDirection)
        assertEquals("BNI City · Manggarai · Cikarang", m.directions[0].heading)
        assertEquals("Padat", m.density)
        assertEquals(7, m.directions[0].departures[0].inMin)
        assertEquals("23:54", m.directions[0].last!!.time)
    }

    @Test fun ranksBusyDirectionsAndHidesTheOncePerDayRun() {
        val dirs = Core.parseDirections(grouped)
        val m = Core.buildModel("Tanah Abang", dirs, 12 * 60, null, density, headways, null)
        assertEquals(3, m.directions.size)
        assertTrue(!m.matchedDirection)
        assertTrue(m.directions[0].departures[0].inMin <= m.directions[1].departures[0].inMin)
        assertTrue(m.directions.none { it.heading == "Angke" })
    }

    // ---- several stations ----
    private val sud get() = Core.parseDirections(load("grouped-SUD.json") as JSONArray)
    private val kpb get() = Core.parseDirections(load("grouped-KPB.json") as JSONArray)

    @Test fun parsesAMultiStationConfig() {
        assertEquals(1, Core.parseConfig("THB").size)
        assertEquals(3, Core.parseConfig("SUD,KPB,THB").size)
        assertEquals("KPB", Core.parseConfig(" SUD , KPB ")[1].origin)
        assertEquals(0, Core.parseConfig("").size)
        assertEquals(2, Core.parseConfig("SUD,KPB,").size)
        assertEquals("BOO", Core.parseConfig("SUD>BOO,KPB>JAKK")[0].toward)
        assertEquals("JAKK", Core.parseConfig("SUD>BOO,KPB>JAKK")[1].toward)
        assertTrue(Core.parseConfig("THB<>BOO")[0].commute)
        assertEquals("BOO", Core.parseConfig("THB<>BOO")[0].toward)
    }

    @Test fun picksARunningDirectionOverANominalOne() {
        // Kampung Bandan labels two different directions "Jakarta Kota"; one of
        // them is a single working a day.
        val matches = Core.matchDirections(kpb, "Jakarta Kota", "Jakarta Kota")
        assertTrue(matches.size > 1)
        val picked = Core.pickDirection(kpb, Core.Toward("Jakarta Kota", "Jakarta Kota"), 12 * 60)
        assertNotNull(picked)
        assertEquals(1, Core.nextFrom(picked!!.deps, 12 * 60, 1).size)
        assertNotNull(Core.pickDirection(kpb, Core.Toward("Jakarta Kota", "Jakarta Kota"), 1439))
        assertNull(Core.pickDirection(kpb, Core.Toward("Surabaya", "Surabaya"), 12 * 60))
        assertNull(Core.pickDirection(kpb, null, 12 * 60))
    }

    @Test fun buildsOneRowPerStation() {
        val any = Core.buildStationRow("Sudirman", sud, 12 * 60, null)
        assertTrue(!any.empty)
        assertNotNull(any.boundFor)
        assertTrue(any.inMin!! >= 0)
        assertTrue(!any.matched)
        // genuinely the soonest across every direction
        val soonest = sud.mapNotNull { Core.nextFrom(it.deps, 12 * 60, 1).firstOrNull()?.minute }.min()
        assertEquals(Core.hhmm(soonest), any.time)

        val directed = Core.buildStationRow(
            "Sudirman", sud, 12 * 60, Core.Toward("Manggarai", "Bogor")
        )
        assertTrue(directed.matched)
        assertTrue(directed.heading!!.contains("Manggarai"))
        assertTrue(!directed.heading!!.contains("BNI City"))
    }

    @Test fun anEmptyStationRowIsStillUsable() {
        val late = Core.buildStationRow("Sudirman", sud, 23 * 60 + 59, null)
        assertTrue(late.empty)
        assertEquals("Sudirman", late.station)
        assertNull(late.inMin)
    }

    @Test fun buildsTheMultiModel() {
        val m = Core.buildMultiModel(
            listOf(
                Core.buildStationRow("Sudirman", sud, 12 * 60, null),
                Core.buildStationRow("Kampung Bandan", kpb, 12 * 60, null),
                null
            ),
            12 * 60
        )
        assertEquals(2, m.rows.size)
        assertEquals("12:00", m.clock)
        assertEquals("Sudirman", m.rows[0].station)
        assertEquals("Kampung Bandan", m.rows[1].station)
        assertTrue(m.rows.all { Regex("^#[0-9A-Fa-f]{6}$").matches(it.lineColor) })
    }

    @Test fun lineColoursAreTunedForTheLightBackground() {
        assertTrue(Core.LINE_COLORS["C"] != "#25B8EB")
        assertTrue(Core.LINE_COLORS.values.all { Regex("^#[0-9A-Fa-f]{6}$").matches(it) })
    }

    @Test fun survivesTheEndOfService() {
        val dirs = Core.parseDirections(grouped)
        val m = Core.buildModel("Tanah Abang", dirs, 23 * 60 + 58, null, density, headways, null)
        assertTrue(m.directions.all { it.departures.isEmpty() })
        assertTrue(m.directions.all { it.last != null })
    }
}
