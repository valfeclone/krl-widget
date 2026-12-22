package id.krl.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.location.LocationManager
import android.os.Build
import android.view.View
import android.widget.RemoteViews
import java.util.Locale
import java.util.concurrent.Executors

class KrlWidgetProvider : AppWidgetProvider() {

    companion object {
        const val ACTION_TICK = "id.krl.widget.TICK"
        const val ACTION_REFRESH = "id.krl.widget.REFRESH"
        private const val TICK_MS = 60_000L
        private val EXEC = Executors.newSingleThreadExecutor()

        fun ids(context: Context): IntArray =
            AppWidgetManager.getInstance(context).getAppWidgetIds(
                ComponentName(context, KrlWidgetProvider::class.java)
            )

        private fun pi(context: Context, action: String): PendingIntent {
            val i = Intent(context, KrlWidgetProvider::class.java).setAction(action)
            var flags = PendingIntent.FLAG_UPDATE_CURRENT
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags = flags or PendingIntent.FLAG_IMMUTABLE
            }
            return PendingIntent.getBroadcast(context, action.hashCode(), i, flags)
        }

        /**
         * One-shot alarms, re-armed each tick. Inexact on purpose: an exact
         * alarm every minute needs a special permission on Android 12+ and is
         * not worth it for a countdown that is already accurate to the minute
         * whenever the screen is actually on.
         */
        fun scheduleTick(context: Context) {
            if (ids(context).isEmpty()) return
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            am.set(
                AlarmManager.RTC,
                System.currentTimeMillis() + TICK_MS,
                pi(context, ACTION_TICK)
            )
        }

        fun cancelTick(context: Context) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            am.cancel(pi(context, ACTION_TICK))
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            ACTION_TICK, ACTION_REFRESH, Intent.ACTION_USER_PRESENT,
            AppWidgetManager.ACTION_APPWIDGET_UPDATE -> {
                val pending = goAsync()
                EXEC.execute {
                    try {
                        refreshAll(context)
                    } catch (_: Throwable) {
                        // never let a widget refresh take the process down
                    } finally {
                        scheduleTick(context)
                        pending.finish()
                    }
                }
            }
            else -> super.onReceive(context, intent)
        }
    }

    override fun onEnabled(context: Context) = scheduleTick(context)

    override fun onDisabled(context: Context) = cancelTick(context)

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        appWidgetIds.forEach { Prefs.clear(context, it) }
    }

    // ---------------------------------------------------------------------

    private fun refreshAll(context: Context) {
        val mgr = AppWidgetManager.getInstance(context)
        for (id in ids(context)) renderOne(context, mgr, id)
    }

    private fun renderOne(context: Context, mgr: AppWidgetManager, widgetId: Int) {
        val views = RemoteViews(context.packageName, R.layout.widget_krl)
        views.setOnClickPendingIntent(R.id.root, pi(context, ACTION_REFRESH))

        val configStr = Prefs.config(context, widgetId)
        if (configStr.isBlank()) {
            views.setTextViewText(R.id.station, "KRL")
            views.setTextViewText(R.id.clock, "")
            showNote(views, "Ketuk & tahan → Ubah, untuk memilih stasiun.")
            mgr.updateAppWidget(widgetId, views)
            return
        }

        try {
            val api = Api(context)
            val nowMin = Core.nowMinutes()
            val day = Core.dayType()
            val stations = api.stations()
            val specs = Core.parseConfig(configStr)

            if (specs.size > 1) {
                bindMulti(context, views, api, stations, specs, nowMin, day)
                mgr.updateAppWidget(widgetId, views)
                return
            }

            val spec = specs.firstOrNull() ?: Core.Spec("THB", null, false)
            val leg = Core.resolveCommute(spec.origin, spec.toward, spec.commute, nowMin)

            val origin = resolveOrigin(context, stations, leg.origin)
                ?: throw IllegalStateException("Stasiun \"${leg.origin}\" tidak ketemu")

            val dirs = api.day(origin.code, day)
            val density = api.density(origin.code, day)
            val headways = api.headway(origin.code)

            var toward: Core.Toward? = null
            var fare: Core.Fare? = null
            var destMissing = false
            val towardTok = leg.toward
            if (!towardTok.isNullOrBlank()) {
                val dest = Core.findStation(stations, towardTok)
                if (dest == null) {
                    destMissing = true
                } else {
                    val route = api.route(origin.code, dest.code)
                    val legs = route?.optJSONArray("legs")
                    val stops = legs?.optJSONObject(0)?.optJSONArray("stops")
                    val hop = stops?.optJSONObject(1)?.optString("name") ?: dest.name
                    toward = Core.Toward(hop, dest.name)
                    if (route != null) {
                        fare = Core.Fare(route.optInt("totalFare"), route.optInt("transferCount"))
                    }
                }
            }

            val model = Core.buildModel(
                origin.name, dirs, nowMin, toward, density, headways, fare
            )

            // Two different mistakes with two different fixes: say which.
            val note = when {
                destMissing -> "Stasiun \"$towardTok\" tidak ada di Jabodetabek"
                towardTok != null && !model.matchedDirection ->
                    "Arah ke $towardTok tidak dikenali — semua arah ditampilkan"
                else -> null
            }

            bind(context, views, model, note)
        } catch (e: Exception) {
            views.setTextViewText(R.id.station, "KRL")
            views.setTextViewText(R.id.clock, Core.hhmm(Core.nowMinutes()))
            showNote(views, e.message ?: "Gagal memuat jadwal")
        }

        mgr.updateAppWidget(widgetId, views)
    }

    private fun resolveOrigin(
        context: Context, stations: List<Core.Station>, token: String?
    ): Core.Station? {
        if (token == ConfigActivity.NEAREST) {
            lastKnown(context)?.let { loc ->
                Core.nearestStation(stations, loc.first, loc.second)?.let {
                    Prefs.rememberNearest(context, it.code)
                    return it
                }
            }
            // Location off or denied: fall back to wherever she was last seen.
            Prefs.lastNearest(context)?.let { code ->
                Core.findStation(stations, code)?.let { return it }
            }
            return null
        }
        return Core.findStation(stations, token)
    }

    private fun lastKnown(context: Context): Pair<Double, Double>? {
        val granted = context.checkSelfPermission(
            android.Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) return null
        return try {
            val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
            val provider = listOf(
                LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER
            ).firstOrNull { lm.isProviderEnabled(it) } ?: return null
            @Suppress("MissingPermission")
            val loc = lm.getLastKnownLocation(provider) ?: return null
            Pair(loc.latitude, loc.longitude)
        } catch (_: SecurityException) {
            null
        }
    }

    // ---------------------------------------------------------------------
    // Binding the model onto a fixed set of views. RemoteViews cannot build a
    // list on the fly, so the layout carries three direction blocks of three
    // rows and anything unused is simply hidden.
    // ---------------------------------------------------------------------
    private fun bind(context: Context, views: RemoteViews, model: Core.Model, note: String?) {
        views.setTextViewText(R.id.station, model.stationName)
        views.setTextViewText(R.id.clock, model.clock)
        showNote(views, note)

        val res = context.resources
        val pkg = context.packageName
        fun id(name: String) = res.getIdentifier(name, "id", pkg)

        val dim = res.getColor(R.color.dim, null)
        val fg = res.getColor(R.color.fg, null)
        val accent = res.getColor(R.color.accent, null)

        for (d in 0 until Core.MAX_STATIONS) {
            val block = id("d$d")
            val dir = model.directions.getOrNull(d)
            if (dir == null) {
                views.setViewVisibility(block, View.GONE)
                continue
            }
            views.setViewVisibility(block, View.VISIBLE)
            views.setTextViewText(id("d${d}_head"), dir.heading)
            views.setTextViewText(id("d${d}_plat"), dir.platform?.let { "Jalur $it" } ?: "")
            views.setInt(
                id("d${d}_bar"), "setBackgroundColor",
                runCatching { Color.parseColor(dir.lineColor) }.getOrDefault(dim)
            )

            for (r in 0 until 3) {
                val row = id("d${d}_r$r")
                val dep = dir.departures.getOrNull(r)
                if (dep == null) {
                    views.setViewVisibility(row, View.GONE)
                    continue
                }
                views.setViewVisibility(row, View.VISIBLE)
                views.setTextViewText(id("d${d}_r${r}_dest"), dep.boundFor)
                views.setTextViewText(id("d${d}_r${r}_time"), dep.time)
                views.setTextViewText(id("d${d}_r${r}_cd"), Core.countdown(dep.inMin))
                views.setTextColor(id("d${d}_r${r}_cd"), if (dep.inMin <= 3) accent else fg)
            }

            val noteId = id("d${d}_note")
            if (dir.departures.isEmpty() && dir.last != null) {
                views.setViewVisibility(noteId, View.VISIBLE)
                views.setTextViewText(noteId, "Terakhir sudah lewat (${dir.last.time})")
            } else if (d == 0 && dir.last != null) {
                views.setViewVisibility(noteId, View.VISIBLE)
                views.setTextViewText(noteId, "Terakhir ${dir.last.time} ke ${dir.last.boundFor}")
            } else {
                views.setViewVisibility(noteId, View.GONE)
            }
        }

        val bits = ArrayList<String>()
        model.density?.let { bits.add(it) }
        model.directions.firstOrNull()?.headway?.let { bits.add(it) }
        // Grouped US-style then re-punctuated, so the result is Indonesian
        // regardless of the phone's locale.
        model.fare?.let {
            bits.add("Rp" + String.format(Locale.US, "%,d", it.total).replace(',', '.'))
        }
        views.setTextViewText(R.id.footer, bits.joinToString(" · ").ifEmpty { "Commuter Line" })
    }

    /**
     * Several stations, one line each: station on the left, the next train and
     * its countdown on the right. Reuses the direction blocks, one per station.
     */
    private fun bindMulti(
        context: Context, views: RemoteViews, api: Api,
        stations: List<Core.Station>, specs: List<Core.Spec>, nowMin: Int, day: String
    ) {
        val rows = ArrayList<Core.StationRow?>()
        var missing = 0
        for (spec in specs.take(Core.MAX_STATIONS)) {
            val leg = Core.resolveCommute(spec.origin, spec.toward, spec.commute, nowMin)
            val origin = resolveOrigin(context, stations, leg.origin)
            if (origin == null) { missing++; continue }
            val dirs = api.day(origin.code, day)
            var toward: Core.Toward? = null
            val t = leg.toward
            if (!t.isNullOrBlank()) {
                val dest = Core.findStation(stations, t)
                if (dest != null) {
                    val route = api.route(origin.code, dest.code)
                    val hop = route?.optJSONArray("legs")?.optJSONObject(0)
                        ?.optJSONArray("stops")?.optJSONObject(1)?.optString("name")
                    toward = Core.Toward(hop ?: dest.name, dest.name)
                }
            }
            rows.add(Core.buildStationRow(origin.name, dirs, nowMin, toward))
        }

        val model = Core.buildMultiModel(rows, nowMin)
        views.setTextViewText(R.id.station, "${model.rows.size} stasiun")
        views.setTextViewText(R.id.clock, model.clock)
        showNote(views, if (missing > 0) "$missing stasiun tidak dikenali" else null)

        val res = context.resources
        val pkg = context.packageName
        fun id(name: String) = res.getIdentifier(name, "id", pkg)
        val dim = res.getColor(R.color.dim, null)

        for (i in 0 until Core.MAX_STATIONS) {
            val block = id("d$i")
            val row = model.rows.getOrNull(i)
            if (row == null) { views.setViewVisibility(block, View.GONE); continue }
            views.setViewVisibility(block, View.VISIBLE)
            // Every per-station line is a heading line; the detail rows below
            // each block stay hidden in this mode.
            for (r in 0 until 3) views.setViewVisibility(id("d${i}_r$r"), View.GONE)
            views.setViewVisibility(id("d${i}_note"), View.GONE)

            views.setTextViewText(id("d${i}_head"), row.station)
            views.setInt(
                id("d${i}_bar"), "setBackgroundColor",
                runCatching { Color.parseColor(row.lineColor) }.getOrDefault(dim)
            )
            views.setTextViewText(
                id("d${i}_plat"),
                if (row.empty) "selesai"
                else "${row.boundFor}  ${Core.countdown(row.inMin ?: 0)}"
            )
        }

        views.setTextViewText(R.id.footer, "Commuter Line")
    }

    private fun showNote(views: RemoteViews, note: String?) {
        if (note.isNullOrBlank()) {
            views.setViewVisibility(R.id.note, View.GONE)
        } else {
            views.setViewVisibility(R.id.note, View.VISIBLE)
            views.setTextViewText(R.id.note, note)
        }
    }
}
