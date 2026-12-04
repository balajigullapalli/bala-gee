package com.balagee.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.concurrent.Executors

/** Setup screen + live view of what Bala-Gee hears and says. The listening itself lives in BalaGeeService. */
class MainActivity : Activity() {

    companion object { @Volatile var visible = false }

    private val BG = Color.parseColor("#0B0D12")
    private val PANEL = Color.parseColor("#1B2030")
    private val TEXT = Color.parseColor("#EEF1F7")
    private val MUTED = Color.parseColor("#8D95AA")
    private val ACCENT = Color.parseColor("#FFB547")
    private val OK = Color.parseColor("#4ADE80")

    private lateinit var statusView: TextView
    private lateinit var hearingView: TextView
    private lateinit var startBtn: Button
    private lateinit var permBtn: Button
    private lateinit var overlayBtn: Button
    private lateinit var batteryBtn: Button
    private lateinit var keyInput: EditText
    private lateinit var learnedView: TextView
    private lateinit var aiStatus: TextView
    private lateinit var logView: TextView
    private lateinit var typed: EditText
    private val io = Executors.newSingleThreadExecutor()
    private var startAfterPermissions = false

    private val prefs by lazy { getSharedPreferences("balagee", MODE_PRIVATE) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = BG
        setContentView(buildUi())
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(i: Intent?) {
        if (i == null) return
        if (i.getBooleanExtra("autostart", false)) startAssistant()
        if (BuildConfig.DEBUG) { // test hooks used by the emulator test only
            i.getStringExtra("say")?.let { sendToService(BalaGeeService.ACTION_TEXT, it) }
            i.getStringExtra("wav")?.let { sendToService(BalaGeeService.ACTION_WAV, it) }
            i.getStringExtra("trainwav")?.let { sendToService(BalaGeeService.ACTION_TRAIN_WAV, it) }
            i.removeExtra("say"); i.removeExtra("wav"); i.removeExtra("trainwav")
        }
    }

    override fun onResume() {
        super.onResume()
        visible = true
        BalaGeeService.listener = { render() }
        render()
    }

    override fun onPause() {
        visible = false
        BalaGeeService.listener = null
        super.onPause()
    }

    // ------------------------------------------------------------------ actions
    private fun neededPermissions(): Array<String> {
        val p = mutableListOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.READ_CONTACTS, Manifest.permission.CALL_PHONE)
        if (Build.VERSION.SDK_INT >= 33) p.add(Manifest.permission.POST_NOTIFICATIONS)
        return p.toTypedArray()
    }
    private fun missingPermissions() = neededPermissions().filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
    private fun hasMic() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    private fun hasOverlay() = Settings.canDrawOverlays(this)
    private fun batteryFree() = (getSystemService(POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(packageName)

    private fun startAssistant() {
        if (!hasMic()) { startAfterPermissions = true; requestPermissions(neededPermissions(), 1); return }
        sendToService(BalaGeeService.ACTION_START, null)
    }

    private fun sendToService(action: String, text: String?) {
        val i = Intent(this, BalaGeeService::class.java).setAction(action)
        if (text != null) i.putExtra(BalaGeeService.EXTRA_TEXT, text)
        if (action == BalaGeeService.ACTION_STOP) startService(i) else startForegroundService(i)
        statusView.postDelayed({ render() }, 300)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        render()
        if (BalaGeeService.running) sendToService(BalaGeeService.ACTION_RELOAD, null)
        if (startAfterPermissions && hasMic()) { startAfterPermissions = false; sendToService(BalaGeeService.ACTION_START, null) }
    }

    // ------------------------------------------------------------------ UI
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun text(s: String, size: Float = 15f, color: Int = TEXT, bold: Boolean = false) = TextView(this).apply {
        text = s; textSize = size; setTextColor(color); if (bold) typeface = Typeface.DEFAULT_BOLD
        setPadding(0, dp(4), 0, dp(4))
    }

    private fun button(label: String, primary: Boolean = false, onClick: () -> Unit) = Button(this).apply {
        text = label; isAllCaps = false; textSize = 15f
        setTextColor(if (primary) Color.parseColor("#1A0F00") else TEXT)
        background = GradientDrawable().apply { cornerRadius = dp(14).toFloat(); setColor(if (primary) ACCENT else PANEL) }
        setPadding(dp(16), dp(12), dp(16), dp(12))
        layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(8) }
        setOnClickListener { onClick() }
    }

    private fun input(hint: String) = EditText(this).apply {
        this.hint = hint; setHintTextColor(MUTED); setTextColor(TEXT); textSize = 15f
        background = GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(PANEL) }
        setPadding(dp(14), dp(12), dp(14), dp(12))
    }

    private fun section(title: String) = text(title.uppercase(), 12f, MUTED, true).apply { setPadding(0, dp(22), 0, dp(2)) }

    private fun buildUi(): View {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(40))
        }
        col.addView(text("Bala-Gee", 30f, ACCENT, true))
        col.addView(text("Say “Hey Balagee” any time — even with the screen off.", 14f, MUTED))

        statusView = text("", 16f, TEXT, true).apply { setPadding(0, dp(16), 0, 0) }
        hearingView = text("", 14f, MUTED)
        col.addView(statusView); col.addView(hearingView)
        startBtn = button("Start Bala-Gee", true) {
            if (BalaGeeService.running) sendToService(BalaGeeService.ACTION_STOP, null) else startAssistant()
        }
        col.addView(startBtn)

        col.addView(section("Setup (one time)"))
        permBtn = button("") { requestPermissions(neededPermissions(), 1) }
        overlayBtn = button("") {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        }
        batteryBtn = button("") {
            try {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            } catch (e: Exception) {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            }
        }
        col.addView(permBtn); col.addView(overlayBtn); col.addView(batteryBtn)
        col.addView(text("Samsung: also open Settings → Apps → Bala-Gee → Battery → Unrestricted, so the phone never puts Bala-Gee to sleep.", 13f, MUTED))

        col.addView(section("Teach Bala-Gee your voice"))
        col.addView(text("Do this once. Bala-Gee learns how YOUR “Hey Balagee” sounds to the phone, so it wakes reliably. Start Bala-Gee first, tap Teach, then say “Hey Balagee” each time it asks (3 times).", 13f, MUTED))
        col.addView(button("🎓 Teach my wake word", true) {
            if (!BalaGeeService.running) { startAssistant(); statusView.postDelayed({ sendToService(BalaGeeService.ACTION_TRAIN, null) }, 2500) }
            else sendToService(BalaGeeService.ACTION_TRAIN, null)
        })
        learnedView = text("", 13f, MUTED)
        col.addView(learnedView)
        col.addView(button("Forget my wake word training") { sendToService(BalaGeeService.ACTION_TRAIN_RESET, null) })

        col.addView(section("AI brain"))
        col.addView(text("Answers questions that aren't phone commands. FREE option (no card): Groq.\n" +
            "1. Open console.groq.com/keys and sign in with Google.\n" +
            "2. Tap Create API Key, name it Bala-Gee, copy it (starts with gsk_).\n" +
            "3. Paste it below and tap Save key & test AI.\n" +
            "Also works: Google Gemini key (AIza…, free tier) or Claude key (sk-ant-…, paid).", 13f, MUTED))
        col.addView(button("Open Groq to get a free key") {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://console.groq.com/keys")))
        })
        keyInput = input("Paste key: gsk_… (Groq, free)").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setText(prefs.getString("api_key", ""))
            layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(6) }
        }
        col.addView(keyInput)
        aiStatus = text("", 13f, MUTED)
        col.addView(button("Save key & test AI") { saveAndTestKey() })
        col.addView(aiStatus)

        col.addView(section("Type a command"))
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        typed = input("e.g. Hey Balagee what time is it").apply { layoutParams = LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f) }
        row.addView(typed)
        row.addView(Button(this).apply {
            text = "Send"; isAllCaps = false; setTextColor(Color.parseColor("#1A0F00"))
            background = GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(ACCENT) }
            layoutParams = LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { leftMargin = dp(8) }
            setOnClickListener {
                val t = typed.text.toString(); typed.setText("")
                if (t.isNotBlank()) sendToService(BalaGeeService.ACTION_TEXT, t)
            }
        })
        col.addView(row)

        col.addView(section("What Bala-Gee heard and said"))
        logView = text("", 14f, TEXT).apply {
            background = GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(Color.parseColor("#141821")) }
            setPadding(dp(12), dp(10), dp(12), dp(10))
            setTextIsSelectable(true)
        }
        col.addView(logView)

        return ScrollView(this).apply { setBackgroundColor(BG); addView(col) }
    }

    private fun saveAndTestKey() {
        val key = keyInput.text.toString().replace(Regex("\\s+"), "")
        prefs.edit().putString("api_key", key).apply()
        if (key.isEmpty()) { aiStatus.text = "Key removed."; return }
        val provider = AiClient.providerFor(key)
        if (provider == null) { aiStatus.text = "⚠️ Key not recognised. A free Groq key starts with gsk_ (Gemini: AIza…, Claude: sk-ant-…)."; return }
        aiStatus.text = "Testing ${provider.label}…"
        io.execute {
            val msg = try {
                "✅ ${provider.label} works! The AI said: " + AiClient.ask(key, "Reply briefly.", "[{\"role\":\"user\",\"content\":\"Reply with exactly: Bala-Gee AI is working.\"}]")
            } catch (e: AiClient.AiException) { "❌ " + e.message } catch (e: Exception) { "❌ " + e.message }
            runOnUiThread { aiStatus.text = msg }
        }
    }

    private fun render() {
        if (!::statusView.isInitialized) return
        val on = BalaGeeService.running
        statusView.text = if (on) "🎤 " + BalaGeeService.status else "⏹ Bala-Gee is off"
        statusView.setTextColor(if (on) OK else TEXT)
        hearingView.text = if (on && BalaGeeService.partial.isNotEmpty()) "Hearing: " + BalaGeeService.partial + "…" else ""
        startBtn.text = if (on) "Stop Bala-Gee" else "Start Bala-Gee"
        val missing = missingPermissions()
        permBtn.text = if (missing.isEmpty()) "✅ Microphone, contacts, calls, notifications allowed" else "1 · Allow microphone, contacts, calls & notifications"
        overlayBtn.text = if (hasOverlay()) "✅ Can open apps & calls from background" else "2 · Allow “Display over other apps” (to open apps hands-free)"
        batteryBtn.text = if (batteryFree()) "✅ Battery: not restricted" else "3 · Don't restrict battery (keeps listening when screen is off)"
        val learned = BalaGeeService.learnedPhrases(this)
        learnedView.text = if (learned.isEmpty()) "Not trained yet — Bala-Gee is guessing by sound." else "✅ Wakes on your voice. Learned: " + learned.joinToString(" · ") { "“$it”" }
        logView.text = BalaGeeService.logLines().takeLast(60).reversed().joinToString("\n").ifEmpty { "Nothing yet. Tap Start, then say “Hey Balagee”." }
    }
}
