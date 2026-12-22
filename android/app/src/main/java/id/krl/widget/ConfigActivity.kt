package id.krl.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ListView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import java.util.concurrent.Executors

/** Shown when the widget is placed, and again from "Ubah" on a long press. */
class ConfigActivity : AppCompatActivity() {

    companion object {
        /** Sentinel stored instead of a station code when she wants GPS. */
        const val NEAREST = "@nearest"
        private const val REQ_LOCATION = 41
    }

    private val exec = Executors.newSingleThreadExecutor()
    private var widgetId = AppWidgetManager.INVALID_APPWIDGET_ID
    private var all: List<Core.Station> = emptyList()
    private var shown: List<Core.Station> = emptyList()
    private var picked: Core.Station? = null

    private lateinit var list: ListView
    private lateinit var pickedLabel: TextView
    private lateinit var towardField: EditText
    private lateinit var commuteBox: CheckBox
    private lateinit var nearestBox: CheckBox

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Leave the widget unplaced unless Save is actually pressed.
        setResult(Activity.RESULT_CANCELED)
        setContentView(R.layout.activity_config)

        widgetId = intent?.extras?.getInt(
            AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }

        list = findViewById(R.id.list)
        pickedLabel = findViewById(R.id.picked)
        towardField = findViewById(R.id.toward)
        commuteBox = findViewById(R.id.commute)
        nearestBox = findViewById(R.id.nearest)
        val search: EditText = findViewById(R.id.search)
        val save: Button = findViewById(R.id.save)

        pickedLabel.text = getString(R.string.loading)

        // Pre-fill when re-editing an existing widget.
        Prefs.toward(this, widgetId)?.let { towardField.setText(it) }
        commuteBox.isChecked = Prefs.commute(this, widgetId)
        nearestBox.isChecked = Prefs.origin(this, widgetId) == NEAREST

        search.addTextChangedListener(object : TextWatcher {
            override fun afterTextChanged(s: Editable?) = filter(s?.toString() ?: "")
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })

        list.setOnItemClickListener { _, _, position, _ ->
            picked = shown.getOrNull(position)
            nearestBox.isChecked = false
            pickedLabel.text = picked?.let { "Stasiun: ${it.name}" } ?: ""
        }

        nearestBox.setOnCheckedChangeListener { _, checked ->
            if (checked) {
                picked = null
                pickedLabel.text = getString(R.string.use_nearest)
                ensureLocationPermission()
            }
        }

        save.setOnClickListener { save() }

        exec.execute {
            val loaded = runCatching { Api(this).stations().filter { Core.inScope(it) } }
                .getOrDefault(emptyList())
            runOnUiThread {
                all = loaded.sortedBy { it.name }
                if (all.isEmpty()) {
                    pickedLabel.text = "Gagal memuat daftar stasiun. Cek koneksi."
                } else {
                    val existing = Prefs.origin(this, widgetId)
                    if (existing.isNotBlank() && existing != NEAREST) {
                        picked = Core.findStation(all, existing)
                        pickedLabel.text = picked?.let { "Stasiun: ${it.name}" } ?: ""
                    } else if (existing != NEAREST) {
                        pickedLabel.text = "Pilih stasiun di daftar."
                    }
                    filter("")
                }
            }
        }
    }

    private fun filter(query: String) {
        val q = Core.norm(query)
        shown = if (q.isEmpty()) all
        else all.filter { Core.norm(it.name).contains(q) || Core.norm(it.code) == q }
        list.adapter = ArrayAdapter(
            this, android.R.layout.simple_list_item_1,
            shown.map { "${it.name}  (${it.code})" }
        )
    }

    private fun ensureLocationPermission() {
        val granted = ActivityCompat.checkSelfPermission(
            this, android.Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            ActivityCompat.requestPermissions(
                this, arrayOf(android.Manifest.permission.ACCESS_COARSE_LOCATION), REQ_LOCATION
            )
        }
    }

    private fun save() {
        val origin = when {
            nearestBox.isChecked -> NEAREST
            picked != null -> picked!!.code
            else -> {
                Toast.makeText(this, "Pilih stasiun dulu ya.", Toast.LENGTH_SHORT).show()
                return
            }
        }

        val towardRaw = towardField.text.toString().trim()
        // Reject a typo now, in a screen with a keyboard, rather than on the
        // home screen where the only feedback is a line of small grey text.
        if (towardRaw.isNotEmpty() && Core.findStation(all, towardRaw) == null) {
            Toast.makeText(
                this, "Stasiun tujuan \"$towardRaw\" tidak ada di Jabodetabek.",
                Toast.LENGTH_LONG
            ).show()
            return
        }
        if (commuteBox.isChecked && towardRaw.isEmpty()) {
            Toast.makeText(
                this, "Mode pulang-pergi butuh stasiun tujuan.", Toast.LENGTH_LONG
            ).show()
            return
        }

        Prefs.save(this, widgetId, origin, towardRaw.ifEmpty { null }, commuteBox.isChecked)

        sendBroadcast(
            Intent(this, KrlWidgetProvider::class.java)
                .setAction(KrlWidgetProvider.ACTION_REFRESH)
        )
        KrlWidgetProvider.scheduleTick(this)

        setResult(
            Activity.RESULT_OK,
            Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
        )
        finish()
    }
}
