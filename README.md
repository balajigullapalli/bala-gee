# Bala-Gee (pronounced "Balaji")

## Android app (always listening, like Alexa) — recommended
**Download:** https://github.com/balajigullapalli/bala-gee/releases/latest/download/bala-gee.apk

1. Open the link on your Android phone in Chrome → open the downloaded file → allow *Install unknown apps* → *Install* (if Play Protect warns, tap *More details → Install anyway*).
2. Open Bala-Gee → **Start** → do setup steps 1–3. Samsung: Settings → Apps → Bala-Gee → Battery → **Unrestricted**.
3. Tap **Teach my wake word** and say "Hey Balagee" three times.
4. Optional: paste your Anthropic API key under *AI brain* and tap *Save key & test AI*.

How it works: a foreground service listens with an offline speech model (Vosk, Indian English) — no internet, no beeps, screen can be off.
While asleep it only listens for *your* trained wake phrase; after waking it understands any words until you say "stop session".
The brain is the same `src/core.js` as the web app (run on Android by Rhino), so all its tests cover the phone app too.
Every push builds the APK, runs Android unit tests and a 21-check emulator test (including real audio), then publishes a release.

## Web app
**Install on your phone:** open **https://balajigullapalli.github.io/bala-gee/** in Chrome → tap **Install** (or ⋮ → *Add to Home screen* / *Install app*).

![Screens](docs/screenshots.png)

A voice assistant that mixes Alexa and an AI chat: say **"Hey Balagee"** once, then keep talking
— no button, no repeating the wake word — until you say **"stop session"**.

## How it works (the reverse-engineered design)

```
 microphone ─► speech-to-text ─► [ SLEEPING ] ──"Hey Balagee"──► [ ACTIVE SESSION ] ──"stop session"──► back to SLEEPING
                                                                      │
                                       every sentence ─► intent parser (src/core.js)
                                                ├─ phone command? ─► action (alarm, timer, call, SMS, WhatsApp, email, open app, play, maps, search)
                                                └─ anything else  ─► AI model (Claude), with the session's chat history
                                       reply ─► text-to-speech (mic paused while speaking, echo ignored)
```

| Layer | Demo (this app) | Native Android version (next step) |
|---|---|---|
| Wake word | Phone speech recogniser + fuzzy match of Balagee/Balaji/Bala Gee… | On-device wake-word engine (e.g. Picovoice Porcupine custom word or openWakeWord) in a foreground service, works with screen off |
| Speech to text | Chrome Web Speech API (auto-restarts) / Claude dictation | Android SpeechRecognizer or Whisper on-device |
| Brain | Rule-based commands + Claude for everything else | Same engine, plus Claude tool-use for multi-step tasks |
| Actions | Android intent / tel: / sms: / mailto: links | Direct Android APIs (AlarmClock, TelecomManager, Intents) with permissions |
| Voice | Phone's TTS | Android TextToSpeech |

## Files
- `src/core.js` — engine: wake word, session state machine, intent parser, action builder (no browser code, fully tested)
- `src/app.html` + `build.js` — phone UI; `node build.js` makes `dist/index.html` (single file)
- `src/pwa/` — app icon, manifest and service worker (makes it installable)
- `tests/core.test.js` — 160 unit test cases · `tests/e2e.js` — 40-check browser test in Android mode · `tests/e2e-ai.js` — 15 AI checks · `tests/fuzz.js` — robustness · `tests/pwa-check.js` — installability
- `.github/workflows/deploy.yml` — every push to `main` runs the tests, builds, and publishes to GitHub Pages
- `TEST-REPORT.md` — results, bugs found, manual phone checklist

## Run the tests
```
node --test tests/core.test.js
node build.js && node tests/e2e.js     # needs Playwright
node tests/fuzz.js
```

## Use it on your phone hands-free
Install from the link at the top, open it from the home screen, tap the orb once, allow the microphone, say "Hey Balagee".
While listening, the app keeps the screen awake. It can't listen with the screen off or when another app
is in front — that needs the native app above. Add your contacts in ⚙ Settings (stored only on your phone).
For AI answers outside Claude, paste an Anthropic API key in Settings (stored only on your phone).
