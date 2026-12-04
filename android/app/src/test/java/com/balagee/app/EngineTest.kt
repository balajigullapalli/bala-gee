package com.balagee.app

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.util.Calendar

/** Runs core.js through the Android bridge (Rhino) and checks the phone gets the same answers as the web tests. */
class EngineTest {
    private lateinit var e: Engine
    private val now: Long = Calendar.getInstance().apply { set(2026, 11, 4, 20, 50, 0) }.timeInMillis

    @Before fun setUp() {
        val js = File("src/main/assets/core.js").readText()
        e = Engine(js)
        e.setContacts("""[{"name":"Mom","phone":"+91 98765 43210","email":"mom@example.com","aliases":["amma"]},{"name":"Ravi Kumar","phone":"9123456780"}]""")
    }

    private fun hear(t: String) = JSONObject(e.hear(t, now))

    @Test fun sleepsUntilWakeWord() {
        assertEquals("ignored", hear("what time is it").getString("event"))
        assertEquals("sleeping", e.state())
    }

    @Test fun wakeWordAndContinuousSession() {
        assertEquals("wake", hear("hey balagee").getString("event"))
        assertEquals("active", e.state())
        assertEquals("It is 8:50 PM.", hear("what time is it").getString("reply"))
        assertEquals("Today is Friday, 4 December 2026.", hear("what day is today").getString("reply"))
        assertEquals("stop", hear("stop session").getString("intent"))
        assertEquals("sleeping", e.state())
    }

    @Test fun androidMishearsWake() {
        for (t in listOf("hey bologi", "hey valaji", "hey bala ji", "hey bala")) {
            e.sleep()
            assertEquals(t, "wake", hear(t).getString("event"))
        }
    }

    @Test fun spokenNumbersFromOfflineModel() {
        hear("hey balagee")
        val r = hear("set an alarm for six thirty am")
        assertEquals("alarm", r.getString("intent"))
        assertEquals(6, r.getJSONObject("data").getInt("hour"))
        assertEquals(30, r.getJSONObject("data").getInt("minute"))
        assertEquals(300, hear("set a timer for five minutes").getJSONObject("data").getInt("seconds"))
    }

    @Test fun callsPhoneContacts() {
        hear("hey balagee")
        val r = hear("call amma")
        assertEquals("call", r.getString("intent"))
        assertEquals("+919876543210", r.getJSONObject("data").getString("number"))
        assertTrue(hear("call suresh").getString("reply").contains("don't have a number"))
    }

    @Test fun openAnyAppAndAiRouting() {
        hear("hey balagee")
        assertEquals("open_app", hear("open flipkart").getString("intent"))
        val ai = hear("who invented the telephone")
        assertTrue(ai.getBoolean("ai"))
        assertTrue(e.history().contains("who invented the telephone"))
        e.dropLastQuestion()
        assertEquals("[]", e.history())
    }

    @Test fun followUpQuestion() {
        hear("hey balagee")
        assertTrue(hear("set an alarm").getString("reply").contains("What time"))
        assertEquals(7, hear("seven am").getJSONObject("data").getInt("hour"))
    }

    @Test fun systemPromptLoaded() {
        assertTrue(e.systemPrompt.contains("spoken aloud"))
    }
}
