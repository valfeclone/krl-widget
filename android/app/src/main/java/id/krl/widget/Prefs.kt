package id.krl.widget

import android.content.Context

/** Per-widget configuration. Each placed widget gets its own station. */
object Prefs {
    private const val FILE = "krl_widget_prefs"

    private fun sp(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun save(c: Context, id: Int, origin: String, toward: String?, commute: Boolean) {
        sp(c).edit()
            .putString("origin_$id", origin)
            .putString("toward_$id", toward ?: "")
            .putBoolean("commute_$id", commute)
            .apply()
    }

    fun origin(c: Context, id: Int): String = sp(c).getString("origin_$id", "") ?: ""
    fun toward(c: Context, id: Int): String? =
        sp(c).getString("toward_$id", "")?.takeIf { it.isNotBlank() }
    fun commute(c: Context, id: Int): Boolean = sp(c).getBoolean("commute_$id", false)

    fun clear(c: Context, id: Int) {
        sp(c).edit()
            .remove("origin_$id").remove("toward_$id").remove("commute_$id")
            .apply()
    }

    /** Remembered for the "nearest station" option when location is unavailable. */
    fun rememberNearest(c: Context, code: String) =
        sp(c).edit().putString("last_nearest", code).apply()

    fun lastNearest(c: Context): String? =
        sp(c).getString("last_nearest", null)?.takeIf { it.isNotBlank() }
}
