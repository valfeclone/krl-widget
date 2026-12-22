package id.krl.widget

import android.content.Context

/**
 * Per-widget configuration. Each placed widget stores one config string in the
 * same syntax the iOS widget takes, so the two stay explainable with one set
 * of instructions: "SUD", "SUD>BOO", "SUD<>BOO", "SUD>BOO,KPB>BOO".
 */
object Prefs {
    private const val FILE = "krl_widget_prefs"

    private fun sp(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun saveConfig(c: Context, id: Int, config: String) =
        sp(c).edit().putString("config_$id", config).apply()

    fun config(c: Context, id: Int): String = sp(c).getString("config_$id", "") ?: ""

    fun clear(c: Context, id: Int) {
        sp(c).edit()
            .remove("config_$id")
            // keys written by older versions
            .remove("origin_$id").remove("toward_$id").remove("commute_$id")
            .apply()
    }

    /** Remembered for the "nearest station" option when location is unavailable. */
    fun rememberNearest(c: Context, code: String) =
        sp(c).edit().putString("last_nearest", code).apply()

    fun lastNearest(c: Context): String? =
        sp(c).getString("last_nearest", null)?.takeIf { it.isNotBlank() }
}
