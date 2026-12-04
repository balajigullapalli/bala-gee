package com.balagee.app

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Talks to Claude through the Anthropic API with the user's own key. Call off the main thread. */
object AiClient {
    private val MODELS = listOf("claude-haiku-5-5", "claude-sonnet-5-5")

    class AiException(val code: String, message: String) : Exception(message)

    fun ask(key: String, system: String, historyJson: String, modelIdx: Int = 0): String {
        val body = JSONObject()
            .put("model", MODELS[modelIdx])
            .put("max_tokens", 300)
            .put("system", system)
            .put("messages", JSONArray(historyJson))
        val conn = (URL("https://api.anthropic.com/v1/messages").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15000
            readTimeout = 45000
            doOutput = true
            setRequestProperty("content-type", "application/json")
            setRequestProperty("x-api-key", key.trim())
            setRequestProperty("anthropic-version", "2023-06-01")
        }
        val status: Int
        val text: String
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            text = stream?.bufferedReader()?.use { it.readText() } ?: ""
        } catch (e: IOException) {
            throw AiException("offline", "I could not reach the AI. Check your internet connection.")
        } finally {
            conn.disconnect()
        }

        if (status in 200..299) {
            val content = JSONObject(text).optJSONArray("content") ?: JSONArray()
            val sb = StringBuilder()
            for (i in 0 until content.length()) sb.append(content.getJSONObject(i).optString("text", ""))
            return sb.toString().trim().ifEmpty { "…" }
        }
        val msg = try { JSONObject(text).getJSONObject("error").getString("message") } catch (e: Exception) { "HTTP $status" }
        if ((status == 404 || (status == 400 && msg.contains("model", true))) && modelIdx + 1 < MODELS.size) {
            return ask(key, system, historyJson, modelIdx + 1)
        }
        throw when {
            status == 401 -> AiException("bad_key", "The API key was rejected. Open Bala-Gee and paste the key again from console.anthropic.com.")
            status == 403 -> AiException("forbidden", "This API key is not allowed to do that. Create a new key at console.anthropic.com.")
            Regex("credit|billing|balance", RegexOption.IGNORE_CASE).containsMatchIn(msg) ->
                AiException("no_credit", "Your Anthropic account has no credit. Add some at console.anthropic.com, Billing.")
            status == 429 -> AiException("rate_limited", "Too many questions too quickly. Wait a few seconds and ask again.")
            status >= 500 -> AiException("busy", "The AI service is busy right now. Try again in a moment.")
            else -> AiException("api", "The AI returned an error: $msg")
        }
    }
}
