package id.krl.widget

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Network access with a disk cache. Network first, cache as the safety net: a
 * train widget that goes blank in a tunnel is worse than one showing the
 * schedule it already knows.
 */
class Api(private val context: Context) {

    private val dir: File by lazy {
        File(context.cacheDir, "krl").also { if (!it.exists()) it.mkdirs() }
    }

    private fun fileFor(key: String) = File(dir, key.replace(Regex("[^A-Za-z0-9._-]"), "_") + ".json")

    private fun readCache(key: String, maxAgeSec: Long): String? {
        val f = fileFor(key)
        if (!f.exists()) return null
        val ageSec = (System.currentTimeMillis() - f.lastModified()) / 1000
        if (ageSec > maxAgeSec) return null
        return runCatching { f.readText() }.getOrNull()
    }

    private fun writeCache(key: String, body: String) {
        runCatching { fileFor(key).writeText(body) }
    }

    /** Returns the `data` member of the envelope, as raw JSON text. */
    private fun get(path: String, key: String, maxAgeSec: Long): String {
        readCache(key, maxAgeSec)?.let { return it }
        try {
            val conn = (URL(Core.API + path).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8_000
                readTimeout = 8_000
                requestMethod = "GET"
                setRequestProperty("Accept", "application/json")
            }
            try {
                if (conn.responseCode !in 200..299) error("HTTP ${conn.responseCode}")
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val env = JSONTokener(body).nextValue() as JSONObject
                if (env.optInt("status") != 200) error("status ${env.optInt("status")}")
                val data = env.get("data").toString()
                writeCache(key, data)
                return data
            } finally {
                conn.disconnect()
            }
        } catch (e: Exception) {
            // Anything rather than nothing: fall back to a stale copy.
            readCache(key, 60L * 60 * 24 * 14)?.let { return it }
            throw e
        }
    }

    private fun getArray(path: String, key: String, maxAge: Long) =
        JSONTokener(get(path, key, maxAge)).nextValue() as JSONArray

    private fun getObject(path: String, key: String, maxAge: Long) =
        JSONTokener(get(path, key, maxAge)).nextValue() as JSONObject

    fun stations(): List<Core.Station> =
        Core.parseStations(getArray("/stations", "stations", 60L * 60 * 24 * 7))

    /**
     * A whole day for one station is only a couple of kilobytes in compact
     * form, so it is fetched once and every refresh afterwards is local
     * arithmetic: no network, no battery.
     */
    fun day(code: String, day: String): List<Core.Direction> = Core.parseDirections(
        getArray(
            "/stations/${Core.OPERATOR}/$code/timetable/grouped" +
                "?compact=1&from=00:00&to=23:59&day=$day",
            "tt-$code-$day", 60L * 60 * 12
        )
    )

    fun density(code: String, day: String): JSONObject? = runCatching {
        getObject("/stations/${Core.OPERATOR}/$code/density?day=$day", "dens-$code-$day", 60L * 60 * 24)
    }.getOrNull()

    fun headway(code: String): JSONArray? = runCatching {
        getArray("/stations/${Core.OPERATOR}/$code/headway", "hw-$code", 60L * 60 * 6)
    }.getOrNull()

    /** Route between two stations: used for the fare and for the first hop. */
    fun route(from: String, to: String): JSONObject? = runCatching {
        getObject(
            "/fares/${Core.OPERATOR}-$from/${Core.OPERATOR}-$to",
            "route-$from-$to", 60L * 60 * 24 * 30
        )
    }.getOrNull()
}
