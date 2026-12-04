# Bala-Gee — Test Report

Run date: 4 Dec 2026. Engine: `src/core.js`. App: `dist/index.html`.

| Suite | What it checks | Result |
|---|---|---|
| Unit tests (`node --test tests/core.test.js`) | Wake word, session, every command | **135/135 pass** |
| Browser demo test (`node tests/e2e.js`) | Real Chromium at phone size, simulated mic, speaker and AI | **32/32 pass** |
| Fuzz test (`node tests/fuzz.js`) | 5,000 random/garbled sentences | **0 crashes, 0 false wakes, 0 actions while asleep** |

## Round 2 — fixes after real-phone feedback (4 Dec 2026)

Reported: "not waking by my command", "can't do AI model".

| Problem | Cause | Fix | Proven by |
|---|---|---|---|
| Nothing appeared when speaking | Android Chrome's continuous listening mode is unreliable; mic errors were retried silently | One-sentence-at-a-time listening on Android with instant restart; every mic error explained on screen; Microphone check log | E2E-02b, 03c, 29–31 |
| Wake word missed | Android mishears "Balagee" (Bologi, Valaji, Baleji, Hey Bala…) | Sound-alike matching (25 accepted mishears, 26 rejected near-misses) | Unit TC-W |
| Couldn't see what it heard | — | Shows "Heard: …" under the orb, even when not woken | E2E-03b |
| AI didn't work | No key; vague error | Step-by-step key setup, Test AI button, exact error for wrong key / no credit / busy / offline, model fallback | AI-01…AI-12 |
| Key lost | Tapping Close discarded the key | Done/Close now saves | AI-03 |
| AI stuck after one failure | Two user messages in a row are rejected by the API | Unanswered question dropped | AI-08 |
| Test AI tap missed | Status text shrank and moved the button mid-tap | Layout fixed | AI-02 |
| Repeated typed command ignored | Voice double-fire filter applied to typing | Filter only for voice | AI-05 |

Totals now: **160/160 unit · 40/40 browser (Android mode) · 15/15 AI · fuzz 0 issues**.

## Bugs found by testing and fixed (round 1)

1. Syntax error in the app-name table (`what's app`) — caught on first test run.
2. Message and email text lost its capitals ("Meeting moved to Monday" became lowercase). Now keeps your original wording.
3. "2 and a half minutes" timer gave 30 seconds instead of 150.
4. "open whats app" did not find WhatsApp.
5. When Bala-Gee asked "What should the message say?", the reply named the phone number instead of the contact.
6. Echo risk: the phone could hear its own spoken reply as a command. Added an echo guard (test E2E-28).

## Browser demo test cases

- ✅ E2E-01 app loads with no errors, state Off
- ✅ E2E-02 tap orb starts mic, waits for wake word
- ✅ E2E-03 speech before wake word is ignored
- ✅ E2E-04 "Hey Balaji" starts session
- ✅ E2E-04b greets out loud
- ✅ E2E-05 time answered without wake word
- ✅ E2E-06 date answered
- ✅ E2E-07 mic paused while speaking and resumed after
- ✅ E2E-08 alarm opens Android Clock intent at 6:30
- ✅ E2E-09 timer intent 600 s
- ✅ E2E-10 "call mom" opens dialer tel:+919000000001
- ✅ E2E-11 unknown contact explained, nothing dialled
- ✅ E2E-12 WhatsApp to Dad with text
- ✅ E2E-13 email compose opened
- ✅ E2E-14 opens YouTube app (with web fallback)
- ✅ E2E-15 every action also shows a tap button
- ✅ E2E-16 AI answers general question
- ✅ E2E-16b AI answer spoken
- ✅ E2E-17 follow-up sends conversation history to AI
- ✅ E2E-17b AI prompt tells model to answer briefly for speech
- ✅ E2E-18 typed command works in session
- ✅ E2E-19 "stop session" ends session, mic keeps waiting for wake word
- ✅ E2E-20 after stop, commands are ignored
- ✅ E2E-21 wake word + command in one sentence
- ✅ E2E-22 recogniser auto-restarts after browser ends it
- ✅ E2E-23a asks for alarm time
- ✅ E2E-23b accepts answer
- ✅ E2E-24 new contact (by alias "sister") is callable
- ✅ E2E-25 contacts saved on the phone (persist)
- ✅ E2E-26 tap orb again turns Bala-Gee off
- ✅ E2E-28 own spoken reply (echo) is ignored
- ✅ E2E-27 no JavaScript errors during the whole demo

## Unit test cases

### TC-W  Wake word  (20/20)

- ✅ wakes on "Hey Balagee"
- ✅ wakes on "hey balaji"
- ✅ wakes on "Hey Bala Gee"
- ✅ wakes on "hey bala g"
- ✅ wakes on "Hi Balaji"
- ✅ wakes on "OK Balagee"
- ✅ wakes on "hey bala ji"
- ✅ wakes on "Balaji"
- ✅ wakes on "hey balajee"
- ✅ wakes on "Hey, Balagee!"
- ✅ wakes on "hey bala-gee"
- ✅ wakes on "hey valaji"
- ✅ does NOT wake on "hello there"
- ✅ does NOT wake on "what is the time"
- ✅ does NOT wake on "hey google"
- ✅ does NOT wake on "alexa"
- ✅ does NOT wake on "bala"
- ✅ does NOT wake on "global gee"
- ✅ does NOT wake on "hey bob"
- ✅ captures command after wake word

### TC-S  Session (continuous conversation)  (31/31)

- ✅ starts sleeping and ignores speech without wake word
- ✅ wake word activates session
- ✅ stays active for many commands with NO wake word (the key feature)
- ✅ "stop session" ends the session
- ✅ stop phrase "stop session"
- ✅ stop phrase "Stop the session"
- ✅ stop phrase "end session"
- ✅ stop phrase "goodbye"
- ✅ stop phrase "bye balagee"
- ✅ stop phrase "that's all"
- ✅ stop phrase "go to sleep"
- ✅ stop phrase "stop listening"
- ✅ stop phrase "okay stop session"
- ✅ stop phrase "Stop Balagee"
- ✅ stop phrase "thank you goodbye"
- ✅ NOT a stop phrase "stop the music"
- ✅ NOT a stop phrase "set an alarm to stop"
- ✅ NOT a stop phrase "what is the session"
- ✅ NOT a stop phrase "stop"
- ✅ NOT a stop phrase "bye bye birdie song"
- ✅ wake word + command in one breath
- ✅ wake word + stop while sleeping goes back to sleep
- ✅ saying wake word again mid-session is harmless
- ✅ can wake again after stopping
- ✅ optional idle timeout puts it to sleep
- ✅ no timeout by default — still active after an hour
- ✅ follow-up: alarm without time asks, then accepts the answer
- ✅ follow-up: message without body asks, then sends
- ✅ follow-up can be cancelled
- ✅ unknown question goes to AI with history kept
- ✅ history resets when session stops

### TC-T  Time and date  (12/12)

- ✅ time: "what is the time"
- ✅ time: "what's the time"
- ✅ time: "what time is it"
- ✅ time: "tell me the time"
- ✅ time: "time"
- ✅ time: "current time"
- ✅ date: "what day is today"
- ✅ date: "what's the date"
- ✅ date: "today's date"
- ✅ date: "what is today"
- ✅ date: "which day is it"
- ✅ midnight/noon formatting

### TC-A  Alarms  (16/16)

- ✅ "set an alarm for 7 am" -> 7:0
- ✅ "set alarm for 7:30 am" -> 7:30
- ✅ "wake me up at 6" -> 6:0
- ✅ "set an alarm for 6:15 pm" -> 18:15
- ✅ "alarm at 10 p.m." -> 22:0
- ✅ "wake me up at seven thirty am" -> 7:30
- ✅ "set an alarm for 12 am" -> 0:0
- ✅ "set an alarm for 12 pm" -> 12:0
- ✅ "set an alarm for half past 6 am" -> 6:30
- ✅ "wake me up at 5 in the morning" -> 5:0
- ✅ "set an alarm for 8 in the evening" -> 20:0
- ✅ "set an alarm for 21:45" -> 21:45
- ✅ "can you please set an alarm for 7 am" -> 7:0
- ✅ relative alarm "in 30 minutes"
- ✅ alarm without time asks for time
- ✅ invalid time rejected

### TC-TM Timers  (8/8)

- ✅ "set a timer for 5 minutes" -> 300s
- ✅ "timer for 30 seconds" -> 30s
- ✅ "set a timer for 1 hour 20 minutes" -> 4800s
- ✅ "set a timer for ten minutes" -> 600s
- ✅ "set a timer for an hour" -> 3600s
- ✅ "set a timer for 2 and a half minutes" -> 150s
- ✅ "set a timer for twenty five minutes" -> 1500s
- ✅ timer without duration asks

### TC-C  Calls  (8/8)

- ✅ call contact by name
- ✅ call by alias
- ✅ call by first name
- ✅ "phone dad"
- ✅ "give nanna a call"
- ✅ call a spoken number
- ✅ call a number in words
- ✅ unknown contact explains

### TC-M  Messages  (5/5)

- ✅ SMS with body
- ✅ "message mom that I reached home"
- ✅ WhatsApp with body
- ✅ "send a message to dad on whatsapp saying call me"
- ✅ message unknown contact explains

### TC-E  Email  (5/5)

- ✅ email contact with subject and body
- ✅ spoken email address
- ✅ "email mom about dinner"
- ✅ contact without email explains
- ✅ spokenToEmail "at the rate"

### TC-O  Open apps & web  (16/16)

- ✅ "open youtube"
- ✅ "launch whatsapp"
- ✅ "open whats app"
- ✅ "open instagram"
- ✅ "open the camera"
- ✅ "open settings"
- ✅ "open google maps"
- ✅ "open gmail"
- ✅ "open spotify app"
- ✅ unknown app explains
- ✅ open a website
- ✅ search
- ✅ play on youtube
- ✅ play on spotify
- ✅ navigate
- ✅ directions

### TC-AI Routing to AI  (8/8)

- ✅ "who is the prime minister of india" -> ai
- ✅ "explain quantum computing simply" -> ai
- ✅ "tell me a joke" -> ai
- ✅ "what should I cook tonight" -> ai
- ✅ "translate good morning to telugu" -> ai
- ✅ help is local
- ✅ empty input
- ✅ greeting is local

### TC-R  Regressions  (5/5)

- ✅ message body keeps original capitals
- ✅ email subject keeps capitals
- ✅ follow-up message keeps contact name in reply
- ✅ "an hour and a half" timer
- ✅ Chrome-style punctuation "Hey Balaji, what's the time?"

### TC-D  Demo conversation script  (1/1)

- ✅ a realistic 10-turn session

## Manual test checklist (run on your phone)

| # | Step | Expected |
|---|---|---|
| M1 | Open the standalone app in Chrome on Android, tap the orb, allow mic | Pill shows *Waiting for "Hey Balagee"* |
| M2 | Say "what time is it" | Nothing happens (asleep) |
| M3 | Say "Hey Balagee" | Orb turns orange, says "Hi! I'm listening." |
| M4 | Say "what day is today", then "what time is it" without the wake word | Both answered |
| M5 | Say "set an alarm for 6:30 am" | Clock app opens with alarm 6:30 (or tap the button) |
| M6 | Say "call mom" | Dialer opens with Mom's number |
| M7 | Say "send an email to (name) at gmail dot com saying hello" | Email app opens with draft |
| M8 | Say "open youtube" | YouTube app opens |
| M9 | Ask "who invented the telephone", then "when was he born" | AI answers both, second uses context |
| M10 | Stay silent 2 minutes, then speak | Still listening (mic restarts itself) |
| M11 | Say "stop session" | Back to waiting for the wake word |
| M12 | Noisy room / TV on, no wake word for 5 min | No accidental actions |
