package com.balagee.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import androidx.core.app.ServiceCompat
import org.json.JSONObject
import org.vosk.LibVosk
import org.vosk.LogLevel
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.android.RecognitionListener
import org.vosk.android.SpeechService
import org.vosk.android.StorageService
import java.io.File
import java.io.FileInputStream
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Always-on assistant. Runs as a foreground service so Android keeps it alive with the screen off.
 * Listening is done fully on the phone by Vosk (offline, no beeps); the text goes to the same
 * tested brain as the web app (core.js), which decides: sleeping / wake word / command / stop.
 */
class BalaGeeService : Service(), RecognitionListener, TextToSpeech.OnInitListener {

    companion object {
        const val TAG = "BalaGee"
        const val ACTION_START = "com.balagee.START"
        const val ACTION_STOP = "com.balagee.STOP"
        const val ACTION_TEXT = "com.balagee.TEXT"
        const val ACTION_WAV = "com.balagee.WAV"
        const val ACTION_RELOAD = "com.balagee.RELOAD"
        const val ACTION_TRAIN = "com.balagee.TRAIN"
        const val ACTION_TRAIN_RESET = "com.balagee.TRAIN_RESET"
        const val ACTION_TRAIN_WAV = "com.balagee.TRAIN_WAV"
        const val TRAIN_SAMPLES = 3
        fun learnedPhrases(ctx: Context): List<String> {
            val j = ctx.getSharedPreferences("balagee", Context.MODE_PRIVATE).getString("wake_phrases", "[]") ?: "[]"
            return try { val a = org.json.JSONArray(j); (0 until a.length()).map { a.getString(it) } } catch (e: Exception) { emptyList() }
        }
        const val EXTRA_TEXT = "text"
        const val CH_STATUS = "status"
        const val CH_ACTIONS = "actions"
        private const val NOTIF_ID = 1

        @Volatile var running = false
        @Volatile var status = "Off"
        @Volatile var partial = ""
        private val log = ArrayDeque<String>()
        var listener: (() -> Unit)? = null
        private val mainHandler = Handler(Looper.getMainLooper())

        fun addLog(line: String) {
            synchronized(log) {
                log.addLast(line)
                while (log.size > 150) log.removeFirst()
            }
            mainHandler.post { listener?.invoke() }
        }
        fun logLines(): List<String> = synchronized(log) { log.toList() }

        private val FILLERS = setOf("the", "a", "uh", "um", "hmm", "huh", "oh", "ah", "and", "i", "it", "you", "yeah", "but", "so", "to", "of", "in", "is")
    }

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    @Volatile private var engine: Engine? = null
    private var model: Model? = null
    private var speech: SpeechService? = null
    private var mode = ""          // "wake" (only listens for the wake phrase) or "free" (any words, during a session)
    private var wakeGrammar: String? = null   // null = no learned phrases yet: listen freely and match by sound
    private var training = false
    private val trainSamples = mutableListOf<String>()
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var speaking = false
    private var utter = 0
    private val pending = ArrayDeque<Pair<String, Boolean>>()
    private var lastPartialPost = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannels()
        getExternalFilesDir(null) // makes the app's files folder exist (used by the emulator audio test)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { shutdown(); return START_NOT_STICKY }
            else -> {
                if (!goForeground()) return START_NOT_STICKY
                if (engine == null && !running) init()
                running = true
                when (intent?.action) {
                    ACTION_TEXT -> intent.getStringExtra(EXTRA_TEXT)?.let { handleText(it, true) }
                    ACTION_RELOAD -> io.execute { reloadContacts() }
                    ACTION_TRAIN -> startTraining()
                    ACTION_TRAIN_RESET -> resetTraining()
                    ACTION_TRAIN_WAV -> if (BuildConfig.DEBUG) intent.getStringExtra(EXTRA_TEXT)?.let { trainFromWav(it) }
                    ACTION_WAV -> if (BuildConfig.DEBUG) intent.getStringExtra(EXTRA_TEXT)?.let { wavTest(it) }
                }
            }
        }
        return START_STICKY
    }

    // ------------------------------------------------------------------ setup
    private fun goForeground(): Boolean {
        return try {
            val type = if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
            ServiceCompat.startForeground(this, NOTIF_ID, buildNotification(), type)
            true
        } catch (e: Exception) {
            // Android refuses a microphone service started from the background (e.g. after the system restarted it).
            Log.w(TAG, "startForeground refused: ${e.message}")
            postRestartNotification()
            stopSelf()
            false
        }
    }

    private fun init() {
        setStatus("Starting…")
        addLog("⏳ Starting Bala-Gee…")
        io.execute {
            try {
                val js = assets.open("core.js").bufferedReader().use { it.readText() }
                engine = Engine(js).also { it.setWakePhrases(org.json.JSONArray(learnedPhrases(this)).toString()) }
                reloadContacts()
                Log.i(TAG, "ENGINE READY")
                main.post { flushPending() }
            } catch (e: Throwable) {
                Log.e(TAG, "ENGINE FAILED", e)
                addLog("⚠️ Brain failed to load: ${e.message}")
            }
        }
        tts = TextToSpeech(this, this)
        try { LibVosk.setLogLevel(LogLevel.WARNINGS) } catch (e: Throwable) { Log.w(TAG, "vosk log level: $e") }
        setStatus("Loading speech model…")
        StorageService.unpack(this, "model-en-in", "model",
            { m ->
                model = m
                wakeGrammar = buildWakeGrammar()
                Log.i(TAG, "MODEL READY")
                addLog("✅ Speech model ready (works offline)")
                startListening()
            },
            { e ->
                Log.e(TAG, "MODEL FAILED", e)
                addLog("⚠️ Could not load the speech model: ${e.message}")
                setStatus("Speech model failed")
            })
    }

    private fun reloadContacts() {
        val e = engine ?: return
        val json = Contacts.loadJson(this)
        e.setContacts(json)
        val n = Contacts.count(json)
        Log.i(TAG, "CONTACTS $n")
        addLog("📇 $n contacts loaded")
    }

    private fun flushPending() {
        while (pending.isNotEmpty()) { val (t, typed) = pending.removeFirst(); handleText(t, typed) }
    }

    // ------------------------------------------------------------------ ears
    private fun startListening() {
        if (speech != null || model == null) return
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            addLog("⚠️ Microphone permission missing — open Bala-Gee and allow it.")
            setStatus("Microphone permission needed")
            return
        }
        try {
            val g = wakeGrammar
            val free = forceFreeNext || training || engine?.state() == "active" || g == null
            forceFreeNext = false
            mode = if (free) "free" else "wake"
            val rec = if (free) Recognizer(model, 16000f) else Recognizer(model, 16000f, g)
            speech = SpeechService(rec, 16000f).also { it.startListening(this) }
            if (speaking) speech?.setPause(true)
            Log.i(TAG, "LISTENING mode=$mode")
            updateStatus()
        } catch (e: Exception) {
            Log.e(TAG, "MIC FAILED", e)
            addLog("⚠️ Microphone could not start: ${e.message}. Is another app using it?")
            setStatus("Microphone busy — retrying")
            speech = null
            main.postDelayed({ startListening() }, 5000)
        }
    }

    /**
     * While asleep, listen only for the wake phrase as THIS phone's speech model hears the user's voice
     * (learned in training), or "[unk]" for anything else. The model's dictionary has no "Balaji", so
     * built-in spellings can't be used here; without training we listen freely and match by sound.
     */
    private fun buildWakeGrammar(): String? {
        val learned = learnedPhrases(this)
        if (learned.isEmpty()) {
            Log.i(TAG, "WAKE GRAMMAR none (not trained) — free listening + sound matching")
            return null
        }
        val json = org.json.JSONArray(learned + "[unk]").toString()
        Log.i(TAG, "WAKE GRAMMAR $json")
        return json
    }

    // ------------------------------------------------------------------ voice training
    private fun startTraining() {
        if (model == null) { addLog("⏳ Wait for the speech model to load, then tap Teach again."); return }
        training = true
        trainSamples.clear()
        addLog("🎓 Training: say “Hey Balagee” after each prompt ($TRAIN_SAMPLES times).")
        restartListening(0, forceFree = true)
        say("Let's learn your voice. Each time I ask, say: Hey Balagee. Say it now.")
    }

    private fun trainingSample(text: String) {
        trainSamples.add(text)
        addLog("🎓 Sample ${trainSamples.size}: I heard “$text”")
        Log.i(TAG, "TRAIN SAMPLE $text")
        if (trainSamples.size < TRAIN_SAMPLES) { say("Got it. Say it again."); return }
        finishTraining()
    }

    private fun finishTraining() {
        training = false
        val phrases = trainSamples.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.distinct()
        saveLearned(phrases)
        val generic = phrases.filter { it.split(" ").size == 1 && it.length <= 4 }
        val msg = if (generic.isNotEmpty())
            "Done. Note: I hear you as “${generic.first()}”, a common word, so I may wake when you say that. You can train again speaking a little slower."
        else "Done. I'll wake when I hear you say Hey Balagee."
        addLog("🎓 Learned: " + phrases.joinToString(" · "))
        Log.i(TAG, "TRAINED ${phrases}")
        restartListening(0)
        say(msg)
    }

    private fun saveLearned(phrases: List<String>) {
        val merged = (learnedPhrases(this) + phrases).distinct().takeLast(8)
        val json = org.json.JSONArray(merged).toString()
        getSharedPreferences("balagee", MODE_PRIVATE).edit().putString("wake_phrases", json).apply()
        engine?.setWakePhrases(json)
        wakeGrammar = buildWakeGrammar()
        main.post { listener?.invoke() }
    }

    private fun resetTraining() {
        getSharedPreferences("balagee", MODE_PRIVATE).edit().putString("wake_phrases", "[]").apply()
        engine?.setWakePhrases("[]")
        wakeGrammar = buildWakeGrammar()
        addLog("🎓 Voice training cleared")
        restartListening(0)
    }

    /** Debug/test: train from WAV files instead of the microphone. */
    private fun trainFromWav(paths: String) {
        io.execute {
            var waited = 0
            while (model == null && waited < 60000) { Thread.sleep(500); waited += 500 }
            val m = model ?: return@execute
            val heard = paths.split(",").map { p ->
                val rec = Recognizer(m, 16000f)
                try { JSONObject(recognizeFile(rec, p)).optString("text") } finally { rec.close() }
            }
            main.post { trainSamples.clear(); trainSamples.addAll(heard); finishTraining() }
        }
    }

    private fun recognizeFile(rec: Recognizer, path: String): String {
        val f = if (path.startsWith("/")) File(path) else File(filesDir, path)
        FileInputStream(f).use { ins ->
            ins.skip(44)
            val buf = ByteArray(4096)
            while (true) { val n = ins.read(buf); if (n <= 0) break; rec.acceptWaveForm(buf, n) }
        }
        return rec.finalResult
    }

    /** Switch between wake-phrase listening (asleep) and free listening (in a session). */
    private fun ensureMode() {
        val want = if (training || engine?.state() == "active" || wakeGrammar == null) "free" else "wake"
        if (speech != null && want != mode) { Log.i(TAG, "MODE $mode -> $want"); restartListening(50) }
    }

    private var forceFreeNext = false
    private fun restartListening(delayMs: Long, forceFree: Boolean = false) {
        if (forceFree) forceFreeNext = true
        try { speech?.stop(); speech?.shutdown() } catch (e: Exception) {}
        speech = null
        main.postDelayed({ if (running) startListening() }, delayMs)
    }

    override fun onPartialResult(hypothesis: String?) {
        val p = try { JSONObject(hypothesis ?: return).optString("partial") } catch (e: Exception) { return }
        if (p == partial) return
        partial = p
        val now = System.currentTimeMillis()
        if (now - lastPartialPost > 250) { lastPartialPost = now; main.post { listener?.invoke() } }
    }

    override fun onResult(hypothesis: String?) {
        val t = try { JSONObject(hypothesis ?: return).optString("text").trim() } catch (e: Exception) { return }
        partial = ""
        if (t.isNotEmpty()) handleText(t, false)
    }

    override fun onFinalResult(hypothesis: String?) = onResult(hypothesis)

    override fun onError(exception: Exception?) {
        Log.e(TAG, "MIC ERROR", exception)
        addLog("⚠️ Microphone error: ${exception?.message}. Restarting…")
        restartListening(3000)
    }

    override fun onTimeout() = restartListening(500)

    // ------------------------------------------------------------------ brain
    private fun handleText(raw: String, typed: Boolean) {
        val text = raw.trim()
        if (text.isEmpty()) return
        val e = engine
        if (e == null) { pending.addLast(text to typed); return }

        if (training && !typed) { if (text != "[unk]") trainingSample(text); return }
        if (text == "[unk]") return
        val words = text.lowercase().split(Regex("\\s+"))
        if (!typed && words.size == 1 && words[0] in FILLERS) return // background noise
        if (!typed) Log.i(TAG, "HEARD: $text")

        val r = JSONObject(e.hear(text))
        val event = r.optString("event")
        r.optJSONObject("timeout")?.let { addLog("💤 " + it.optString("reply")) }
        if (event == "ignored") {
            if (typed) addLog("💤 Sleeping — say “Hey Balagee” first")
            else if (mode == "free") addLog("💤 heard “$text” (not the wake word)")
            lastHeard = text
            main.post { listener?.invoke() }
            updateStatus()
            return
        }
        val intentName = r.optString("intent")
        Log.i(TAG, "RESULT event=$event intent=$intentName reply=${r.opt("reply")}")
        main.post { ensureMode() }
        addLog((if (typed) "⌨️ " else "🗣 ") + text)
        updateStatus()

        if (r.optBoolean("ai")) {
            if (!typed && words.size < 2) { e.dropLastQuestion(); return } // too short to be a real question
            askAi(e)
            return
        }

        var reply = if (r.isNull("reply")) "" else r.optString("reply")
        val action = r.optJSONObject("action")
        val data = r.optJSONObject("data")
        val override = when {
            action != null -> Actions.run(this, intentName, action, data)
            intentName == "open_app" && data?.has("app") == true ->
                Actions.openApp(this, data.optString("app"), null) ?: "Opening ${data.optString("app")}."
            else -> null
        }
        if (override != null) reply = override
        if (reply.isNotEmpty()) {
            Log.i(TAG, "REPLY: $reply")
            addLog("🤖 $reply")
            say(reply)
        }
    }

    @Volatile var lastHeard = ""

    private fun askAi(e: Engine) {
        val key = getSharedPreferences("balagee", MODE_PRIVATE).getString("api_key", "") ?: ""
        if (key.isBlank()) {
            e.dropLastQuestion()
            val msg = "I need an AI key to answer that. Open the Bala-Gee app, AI brain, and add a free Groq key."
            Log.i(TAG, "REPLY: $msg"); addLog("🤖 $msg"); say(msg)
            return
        }
        setStatus("Thinking…")
        io.execute {
            try {
                val answer = AiClient.ask(key, e.systemPrompt, e.history())
                e.addAiReply(answer)
                main.post { Log.i(TAG, "AI: $answer"); addLog("🤖 $answer"); say(answer) }
            } catch (ex: AiClient.AiException) {
                e.dropLastQuestion()
                main.post { Log.i(TAG, "AI ERROR ${ex.code}"); addLog("⚠️ ${ex.message}"); say(ex.message ?: "The AI did not answer.") }
            } catch (ex: Exception) {
                e.dropLastQuestion()
                main.post { addLog("⚠️ AI error: ${ex.message}"); say("Sorry, the AI did not answer.") }
            }
        }
    }

    // ------------------------------------------------------------------ voice
    override fun onInit(st: Int) {
        if (st != TextToSpeech.SUCCESS) { addLog("⚠️ Text-to-speech is not available on this phone."); return }
        val t = tts ?: return
        val res = t.setLanguage(Locale("en", "IN"))
        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) t.setLanguage(Locale.US)
        t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) {}
            override fun onDone(id: String?) { main.post { doneSpeaking() } }
            @Deprecated("Deprecated in Java")
            override fun onError(id: String?) { main.post { doneSpeaking() } }
        })
        ttsReady = true
        Log.i(TAG, "TTS READY")
    }

    private fun say(text: String) {
        updateStatus()
        val t = tts
        if (!ttsReady || t == null) return
        speaking = true
        speech?.setPause(true) // don't hear ourselves
        val id = "u" + (++utter)
        t.speak(text, TextToSpeech.QUEUE_FLUSH, Bundle(), id)
        main.postDelayed({ if (speaking && utter.toString() == id.drop(1)) doneSpeaking() }, 2000L + text.length * 110L)
    }

    private fun doneSpeaking() {
        if (!speaking) return
        speaking = false
        main.postDelayed({ if (!speaking) speech?.setPause(false) }, 250)
        updateStatus()
    }

    // ------------------------------------------------------------------ status
    private fun updateStatus() {
        val e = engine
        val s = when {
            speech == null && model == null -> status
            e?.state() == "active" -> "Session active — talk freely. Say “stop session” to end."
            else -> "Listening for “Hey Balagee”"
        }
        setStatus(s)
    }

    private fun setStatus(s: String) {
        status = s
        try {
            (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(NOTIF_ID, buildNotification())
        } catch (e: Exception) {}
        main.post { listener?.invoke() }
    }

    private fun createChannels() {
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(CH_STATUS, "Bala-Gee listening", NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(NotificationChannel(CH_ACTIONS, "Bala-Gee actions", NotificationManager.IMPORTANCE_HIGH))
    }

    private fun buildNotification(): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, BalaGeeService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CH_STATUS)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Bala-Gee")
            .setContentText(status)
            .setOngoing(true)
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .build()
    }

    private fun postRestartNotification() {
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        createChannels()
        val pi = PendingIntent.getActivity(this, 2, Intent(this, MainActivity::class.java).putExtra("autostart", true), PendingIntent.FLAG_IMMUTABLE)
        nm.notify(3, Notification.Builder(this, CH_ACTIONS)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Bala-Gee stopped")
            .setContentText("Tap to start listening again")
            .setContentIntent(pi).setAutoCancel(true).build())
    }

    // ------------------------------------------------------------------ test hook (debug builds only)
    /** Runs the speech model on a WAV file, so the emulator test can check recognition of real audio. */
    private fun wavTest(path: String) {
        io.execute {
            var waited = 0
            while (model == null && waited < 60000) { Thread.sleep(500); waited += 500 }
            val m = model ?: run { Log.i(TAG, "WAVTEST no model"); return@execute }
            val g = wakeGrammar
            val recs = mutableListOf("free" to Recognizer(m, 16000f))
            if (g != null) recs.add(0, "wake" to Recognizer(m, 16000f, g))
            for ((label, rec) in recs) {
                try {
                    val text = JSONObject(recognizeFile(rec, path)).optString("text")
                    val e = engine
                    val wake = e?.let { JSONObject(it.hear(text)).also { _ -> it.sleep() } }
                    Log.i(TAG, "WAVTEST file=${File(path).name} mode=$label heard=\"$text\" event=${wake?.optString("event")}")
                } catch (e: Exception) {
                    Log.e(TAG, "WAVTEST failed", e)
                } finally { rec.close() }
            }
        }
    }

    private fun shutdown() {
        running = false
        try { speech?.stop(); speech?.shutdown() } catch (e: Exception) {}
        speech = null
        try { tts?.shutdown() } catch (e: Exception) {}
        tts = null
        engine?.sleep()
        status = "Off"
        addLog("⏹ Bala-Gee stopped")
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        running = false
        try { speech?.shutdown() } catch (e: Exception) {}
        try { tts?.shutdown() } catch (e: Exception) {}
        io.shutdown()
        super.onDestroy()
    }
}
