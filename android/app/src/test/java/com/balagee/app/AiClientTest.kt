package com.balagee.app

import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Checks each AI provider's request format and error handling against a local fake server. */
class AiClientTest {
    private lateinit var server: MockWebServer
    private val requests = mutableListOf<Triple<String, Map<String, String>, JSONObject>>()
    private var respond: (path: String, body: JSONObject) -> Pair<Int, String> = { _, _ -> 200 to "{}" }
    private val history = """[{"role":"user","content":"who invented the telephone"}]"""

    @Before fun start() {
        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val body = JSONObject(request.body.readUtf8())
                val headers = request.headers.names().associate { it.lowercase() to (request.getHeader(it) ?: "") }
                val path = request.requestUrl?.encodedPath ?: ""
                synchronized(requests) { requests.add(Triple(path, headers, body)) }
                val (code, text) = respond(path, body)
                return MockResponse().setResponseCode(code).setBody(text)
            }
        }
        server.start()
        val base = server.url("/").toString().trimEnd('/')
        AiClient.groqBase = base; AiClient.geminiBase = base; AiClient.anthropicBase = base
    }

    @After fun stop() = server.shutdown()

    @Test fun detectsProviderFromKey() {
        assertEquals(AiClient.Provider.GROQ, AiClient.providerFor("gsk_abc"))
        assertEquals(AiClient.Provider.GEMINI, AiClient.providerFor(" AIzaXYZ "))
        assertEquals(AiClient.Provider.CLAUDE, AiClient.providerFor("sk-ant-api03-x"))
        assertEquals(null, AiClient.providerFor("hello"))
    }

    @Test fun groqRequestAndAnswer() {
        respond = { _, _ -> 200 to """{"choices":[{"message":{"content":"**Alexander Graham Bell** did."}}]}""" }
        val a = AiClient.ask("gsk_test", "Be brief.", history)
        assertEquals("Alexander Graham Bell did.", a) // markdown stripped for speech
        val (path, headers, body) = requests.last()
        assertEquals("/openai/v1/chat/completions", path)
        assertEquals("Bearer gsk_test", headers["authorization"])
        assertEquals("system", body.getJSONArray("messages").getJSONObject(0).getString("role"))
        assertEquals("user", body.getJSONArray("messages").getJSONObject(1).getString("role"))
        assertEquals("openai/gpt-oss-120b", body.getString("model"))
    }

    @Test fun groqFallsBackWhenModelRetired() {
        respond = { _, b ->
            if (b.getString("model") == "openai/gpt-oss-120b") 404 to """{"error":{"message":"The model does not exist"}}"""
            else 200 to """{"choices":[{"message":{"content":"ok"}}]}"""
        }
        assertEquals("ok", AiClient.ask("gsk_test", "s", history))
        assertEquals("llama-3.3-70b-versatile", requests.last().third.getString("model"))
    }

    @Test fun geminiRequestAndAnswer() {
        respond = { _, _ -> 200 to """{"candidates":[{"content":{"parts":[{"text":"Bell, in 1876."}]}}]}""" }
        val h = """[{"role":"user","content":"q1"},{"role":"assistant","content":"a1"},{"role":"user","content":"q2"}]"""
        assertEquals("Bell, in 1876.", AiClient.ask("AIzaTEST", "Be brief.", h))
        val (path, headers, body) = requests.last()
        assertEquals("/v1beta/models/gemini-2.5-flash:generateContent", path)
        assertEquals("AIzaTEST", headers["x-goog-api-key"])
        assertEquals("model", body.getJSONArray("contents").getJSONObject(1).getString("role"))
        assertEquals("Be brief.", body.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(0).getString("text"))
    }

    @Test fun claudeStillWorks() {
        respond = { _, _ -> 200 to """{"content":[{"type":"text","text":"Hi"}]}""" }
        assertEquals("Hi", AiClient.ask("sk-ant-x", "s", history))
        assertEquals("/v1/messages", requests.last().first)
    }

    @Test fun friendlyErrors() {
        respond = { _, _ -> 401 to """{"error":{"message":"Invalid API Key"}}""" }
        assertEquals("bad_key", code { AiClient.ask("gsk_bad", "s", history) })
        respond = { _, _ -> 429 to """{"error":{"message":"Rate limit reached"}}""" }
        assertEquals("rate_limited", code { AiClient.ask("gsk_x", "s", history) })
        respond = { _, _ -> 400 to """{"error":{"message":"API key not valid. Please pass a valid API key."}}""" }
        assertEquals("bad_key", code { AiClient.ask("AIzaBad", "s", history) })
        assertEquals("bad_key", code { AiClient.ask("nonsense", "s", history) })
    }

    private fun code(f: () -> Unit): String = try { f(); "none" } catch (e: AiClient.AiException) { e.code }

    @Test fun offlineMessage() {
        AiClient.groqBase = "http://127.0.0.1:1"
        val c = code { AiClient.ask("gsk_x", "s", history) }
        assertTrue(c == "offline")
    }
}
