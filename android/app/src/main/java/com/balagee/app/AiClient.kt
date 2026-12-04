package com.balagee.app

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * The AI brain. Paste any supported key and the provider is picked from its prefix:
 *   gsk_…     Groq (free tier, no card)  — open models such as gpt-oss and Llama
 *   AIza…     Google Gemini (free tier)
 *   sk-ant-…  Anthropic Claude (paid)
 * Call off the main thread.
 */
object AiClient {
    // Overridable in tests.
    var groqBase = "https://api.groq.com"
    var geminiBase = "https://generativelanguage.googleapis.com"
    var anthropicBase = "https://api.anthropic.com"

    private val GROQ_MODELS = listOf("openai/gpt-oss-120b", "llama-3.3-70b-versatile", "openai/gpt-oss-20b")
    private val GEMINI_MODELS = listOf("gemini-2.5-flash", "gemini-flash-latest", "gemini-2.0-flash")
    private val CLAUDE_MODELS = listOf("claude-haiku-5-5", "claude-sonnet-5-5")

    class AiException(val code: String, message: String) : Exception(message)

    enum class Provider(val label: String, val keyPage: String) {
        GROQ("Groq (free)", "console.groq.com/keys"),
        GEMINI("Google Gemini (free tier)", "aistudio.google.com/apikey"),
        CLAUDE("Claude (paid)", "platform.claude.com/settings/keys")
    }

    fun providerFor(key: String): Provider? {
        val k = key.trim()
        return when {
            k.startsWith("gsk_") -> Provider.GROQ
            k.startsWith("AIza") -> Provider.GEMINI
            k.startsWith("sk-ant-") -> Provider.CLAUDE
            else -> null
        }
    }

    fun ask(key: String, system: String, historyJson: String): String {
        val history = JSONArray(historyJson)
        return when (providerFor(key)) {
            Provider.GROQ -> withFallback(GROQ_MODELS) { askGroq(key.trim(), system, history, it) }
            Provider.GEMINI -> withFallback(GEMINI_MODELS) { askGemini(key.trim(), system, history, it) }
            Provider.CLAUDE -> withFallback(CLAUDE_MODELS) { askClaude(key.trim(), system, history, it) }
            null -> throw AiException("bad_key", "That key isn't recognised. Use a free Groq key (starts with gsk_), a Gemini key (AIza…) or a Claude key (sk-ant-…).")
        }
    }

    private class ModelUnavailable : Exception()

    private fun withFallback(models: List<String>, call: (String) -> String): String {
        for ((i, m) in models.withIndex()) {
            try { return call(m) } catch (e: ModelUnavailable) { if (i == models.lastIndex) throw AiException("api", "None of the AI models are available right now.") }
        }
        throw AiException("api", "No AI model available.")
    }

    // ---------------------------------------------------------------- providers
    private fun askGroq(key: String, system: String, history: JSONArray, model: String): String {
        val msgs = JSONArray().put(JSONObject().put("role", "system").put("content", system))
        for (i in 0 until history.length()) msgs.put(history.getJSONObject(i))
        val body = JSONObject().put("model", model).put("messages", msgs).put("max_completion_tokens", 1024).put("temperature", 0.6)
        if (model.startsWith("openai/gpt-oss")) body.put("reasoning_effort", "low").put("include_reasoning", false)
        val (status, text) = post("$groqBase/openai/v1/chat/completions", body, mapOf("Authorization" to "Bearer $key"))
        if (status in 200..299) {
            val c = JSONObject(text).getJSONArray("choices").getJSONObject(0).getJSONObject("message").optString("content", "")
            return clean(c)
        }
        throw mapError(status, errMessage(text), model)
    }

    private fun askGemini(key: String, system: String, history: JSONArray, model: String): String {
        val contents = JSONArray()
        for (i in 0 until history.length()) {
            val m = history.getJSONObject(i)
            val role = if (m.getString("role") == "assistant") "model" else "user"
            contents.put(JSONObject().put("role", role).put("parts", JSONArray().put(JSONObject().put("text", m.getString("content")))))
        }
        val body = JSONObject()
            .put("systemInstruction", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", system))))
            .put("contents", contents)
            .put("generationConfig", JSONObject().put("maxOutputTokens", 400))
        val (status, text) = post("$geminiBase/v1beta/models/$model:generateContent", body, mapOf("x-goog-api-key" to key))
        if (status in 200..299) {
            val cands = JSONObject(text).optJSONArray("candidates") ?: throw AiException("api", "The AI gave no answer (it may have been blocked).")
            val parts = cands.getJSONObject(0).optJSONObject("content")?.optJSONArray("parts") ?: JSONArray()
            val sb = StringBuilder()
            for (i in 0 until parts.length()) sb.append(parts.getJSONObject(i).optString("text", ""))
            return clean(sb.toString())
        }
        throw mapError(status, errMessage(text), model)
    }

    private fun askClaude(key: String, system: String, history: JSONArray, model: String): String {
        val body = JSONObject().put("model", model).put("max_tokens", 300).put("system", system).put("messages", history)
        val (status, text) = post("$anthropicBase/v1/messages", body, mapOf("x-api-key" to key, "anthropic-version" to "2023-06-01"))
        if (status in 200..299) {
            val content = JSONObject(text).optJSONArray("content") ?: JSONArray()
            val sb = StringBuilder()
            for (i in 0 until content.length()) sb.append(content.getJSONObject(i).optString("text", ""))
            return clean(sb.toString())
        }
        throw mapError(status, errMessage(text), model)
    }

    // ---------------------------------------------------------------- helpers
    private fun post(url: String, body: JSONObject, headers: Map<String, String>): Pair<Int, String> {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"; connectTimeout = 15000; readTimeout = 45000; doOutput = true
            setRequestProperty("content-type", "application/json")
            headers.forEach { (k, v) -> setRequestProperty(k, v) }
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            return status to (stream?.bufferedReader()?.use { it.readText() } ?: "")
        } catch (e: IOException) {
            throw AiException("offline", "I could not reach the AI. Check your internet connection.")
        } finally {
            conn.disconnect()
        }
    }

    private fun errMessage(text: String): String = try {
        val o = JSONObject(text)
        when (val e = o.opt("error")) {
            is JSONObject -> e.optString("message", text)
            is String -> e
            else -> text
        }
    } catch (e: Exception) { text.take(200) }

    private fun mapError(status: Int, msg: String, model: String): Exception {
        val m = msg.lowercase()
        if (status == 404 || (status == 400 && ("model" in m && ("not found" in m || "decommission" in m || "does not exist" in m || "not supported" in m)))) return ModelUnavailable()
        return when {
            status == 401 || "api key not valid" in m || "invalid api key" in m || "invalid x-api-key" in m ->
                AiException("bad_key", "The API key was rejected. Copy it again and paste it in the Bala-Gee app.")
            status == 403 -> AiException("forbidden", "This key isn't allowed to use the AI. Create a new key.")
            "credit" in m || "billing" in m || "balance" in m -> AiException("no_credit", "This account has no credit. For a free AI, use a Groq key instead.")
            status == 429 -> AiException("rate_limited", "The free AI limit was reached. Wait a minute and ask again.")
            status >= 500 -> AiException("busy", "The AI service is busy right now. Try again in a moment.")
            else -> AiException("api", "The AI returned an error: $msg")
        }
    }

    /** Spoken answers: strip markdown symbols the model may add anyway. */
    private fun clean(s: String): String =
        s.replace(Regex("[*#`_]+"), "").replace(Regex("\\s+"), " ").trim().ifEmpty { "…" }
}
