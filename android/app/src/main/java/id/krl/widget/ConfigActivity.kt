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

    /** Insertion-ordered, so the widget lists stations the way they were tapped. */
    private val selected = LinkedHashSet<String>()

    private lateinit var list: ListView
    private lateinit var pickedLabel: TextView
    private lateinit var towardField: EditText
    private lateinit var commuteBox: CheckBox
    private lateinit var nearestBox: CheckBox

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setResult(Activity.RESULT_CANCELED)   // leave the widget unplaced unless saved
        setContentView(R.layout.activity_config)

        widgetId = intent?.extras?.getInt(
            AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) { finish(); return }

        list = findViewById(R.id.list)
        pickedLabel = findViewById(R.id.picked)
        towardField = findViewById(R.id.toward)
        commuteBox = findViewById(R.id.commute)
        nearestBox = findViewById(R.id.nearest)
        val search: EditText = findViewById(R.id.search)
        val save: Button = findViewById(R.id.save)

        list.choiceMode = ListView.CHOICE_MODE_MULTIPLE
        pickedLabel.text = getString(R.string.loading)

        search.addTextChangedListener(object : TextWatcher {
            override fun afterTextChanged(s: Editable?) = filter(s?.toString() ?: "")
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })

        list.setOnItemClickListener { _, _, position, _ ->
            val st = shown.getOrNull(position) ?: return@setOnItemClickListener
            if (selected.contains(st.code)) selected.remove(st.code)
            else if (selected.size >= Core.MAX_STATIONS) {
                Toast.makeText(
                    this, "Maksimal ${Core.MAX_STATIONS} stasiun.", Toast.LENGTH_SHORT
                ).show()
            } else selected.add(st.code)
            nearestBox.isChecked = false
            syncChecks()
            updateLabel()
        }

        nearestBox.setOnCheckedChangeListener { _, checked ->
            if (checked) {
                selected.clear()
                syncChecks()
                updateLabel()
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
                    return@runOnUiThread
                }
                restore()
                filter("")
                updateLabel()
            }
        }
    }

    /** Re-open an existing widget's settings rather than starting from blank. */
    private fun restore() {
        val specs = Core.parseConfig(Prefs.config(this, widgetId))
        if (specs.isEmpty()) return
        if (specs.size == 1 && specs[0].origin == NEAREST) {
            nearestBox.isChecked = true
        } else {
            specs.forEach { sp ->
                Core.findStation(all, sp.origin)?.let { selected.add(it.code) }
            }
        }
        specs.firstOrNull()?.toward?.let { towardField.setText(it) }
        commuteBox.isChecked = specs.any { it.commute }
    }

    private fun filter(query: String) {
        val q = Core.norm(query)
        shown = if (q.isEmpty()) all
        else all.filter { Core.norm(it.name).contains(q) || Core.norm(it.code) == q }
        list.adapter = ArrayAdapter(
            this, android.R.layout.simple_list_item_multiple_choice,
            shown.map { "${it.name}  (${it.code})" }
        )
        syncChecks()
    }

    /** Checked state follows the selected codes, not list positions, so it
     *  survives filtering. */
    private fun syncChecks() {
        for (i in shown.indices) list.setItemChecked(i, selected.contains(shown[i].code))
    }

    private fun updateLabel() {
        pickedLabel.text = when {
            nearestBox.isChecked -> getString(R.string.use_nearest)
            selected.isEmpty() -> "Pilih satu stasiun atau lebih."
            else -> selected.joinToString(", ") { code ->
                all.firstOrNull { it.code == code }?.name ?: code
            }
        }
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
        val origins: List<String> = when {
            nearestBox.isChecked -> listOf(NEAREST)
            selected.isNotEmpty() -> selected.toList()
            else -> {
                Toast.makeText(this, "Pilih stasiun dulu ya.", Toast.LENGTH_SHORT).show()
                return
            }
        }

        val toward = towardField.text.toString().trim()
        // Reject a typo here, in a screen with a keyboard, rather than on the
        // home screen where the only feedback is a line of small grey text.
        if (toward.isNotEmpty() && Core.findStation(all, toward) == null) {
            Toast.makeText(
                this, "Stasiun tujuan \"$toward\" tidak ada di Jabodetabek.", Toast.LENGTH_LONG
            ).show()
            return
        }
        if (commuteBox.isChecked && toward.isEmpty()) {
            Toast.makeText(this, "Mode pulang-pergi butuh stasiun tujuan.", Toast.LENGTH_LONG).show()
            return
        }
        if (commuteBox.isChecked && origins.size > 1) {
            Toast.makeText(
                this, "Mode pulang-pergi hanya untuk satu stasiun.", Toast.LENGTH_LONG
            ).show()
            return
        }

        // Same syntax the iOS widget takes, so one explanation covers both.
        val sep = if (commuteBox.isChecked) "<>" else ">"
        val config = origins.joinToString(",") { o ->
            if (toward.isEmpty()) o else "$o$sep$toward"
        }
        Prefs.saveConfig(this, widgetId, config)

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
