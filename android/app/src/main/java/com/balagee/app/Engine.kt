package com.balagee.app

import org.mozilla.javascript.Context
import org.mozilla.javascript.ScriptableObject

/**
 * Runs the same tested brain as the web app (src/core.js) inside Android, using the Rhino
 * JavaScript interpreter. Wake word, session, commands and follow-ups all come from core.js,
 * so every unit test of core.js also covers the phone app.
 */
class Engine(coreJs: String) {
    private val scope: ScriptableObject

    init {
        val cx = enter()
        try {
            scope = cx.initStandardObjects()
            cx.evaluateString(scope, coreJs, "core.js", 1, null)
            cx.evaluateString(scope, "var __s = new BalaGee.Session({ contacts: [] });", "init", 1, null)
        } finally {
            Context.exit()
        }
    }

    private fun enter(): Context {
        val cx = Context.enter()
        cx.optimizationLevel = -1 // interpreted mode: required on Android (no JVM bytecode generation)
        cx.languageVersion = Context.VERSION_ES6
        return cx
    }

    @Synchronized
    private fun run(js: String, vararg args: Pair<String, Any>): String {
        val cx = enter()
        try {
            for ((k, v) in args) ScriptableObject.putProperty(scope, k, Context.javaToJS(v, scope))
            val r = cx.evaluateString(scope, js, "call", 1, null)
            return Context.toString(r)
        } finally {
            Context.exit()
        }
    }

    /** Feed one sentence. Returns the session result as JSON text. */
    fun hear(text: String, nowMs: Long = System.currentTimeMillis()): String =
        run("JSON.stringify(__s.hear(String(__text), new Date(Number(__now))))", "__text" to text, "__now" to nowMs.toDouble())

    fun detectWake(text: String): String =
        run("JSON.stringify(BalaGee.detectWake(String(__text)))", "__text" to text)

    fun setContacts(json: String) {
        run("__s.contacts = JSON.parse(String(__c)); 'ok'", "__c" to json)
    }

    fun setWakePhrases(json: String) {
        run("__s.wakePhrases = JSON.parse(String(__w)); 'ok'", "__w" to json)
    }

    fun state(): String = run("String(__s.state)")
    fun history(): String = run("JSON.stringify(__s.history)")
    fun addAiReply(text: String) { run("__s.addAiReply(String(__t)); 'ok'", "__t" to text) }
    fun dropLastQuestion() { run("if (__s.history.length) __s.history.pop(); 'ok'") }
    fun sleep() { run("__s.state = 'sleeping'; __s.pending = null; __s.history = []; 'ok'") }
    val systemPrompt: String get() = run("String(BalaGee.SYSTEM_PROMPT)")
}
