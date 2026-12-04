"""Checks the emulator log for each expected behaviour and prints PASS/FAIL lines."""
import re, sys

log = open(sys.argv[1], encoding="utf-8", errors="replace").read()
svc = open(sys.argv[2], encoding="utf-8", errors="replace").read()
svc_home = open(sys.argv[3], encoding="utf-8", errors="replace").read()
results = []

def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok or not detail else "  — " + detail))

results_lines = re.findall(r"RESULT event=(\S+) intent=(\S*) reply=(.*)", log)
replies = [l[2] for l in results_lines]
intents = [l[1] for l in results_lines]

check("EMU-01 app starts without crashing", "FATAL EXCEPTION" not in log, "crash in log")
check("EMU-02 brain (core.js) loads on Android", "ENGINE READY" in log)
check("EMU-03 offline speech model loads", "MODEL READY" in log)
check("EMU-04 text-to-speech ready", "TTS READY" in log)
check("EMU-05 runs as a foreground service", "isForeground=true" in svc, svc[:300])
check("EMU-06 first command ignored while asleep (no wake word yet)", len(intents) > 0 and intents[0] == "wake", str(intents[:2]))
check("EMU-07 wake word starts session", "wake" in intents)
check("EMU-08 time answered in session", any(re.match(r"It is \d{1,2}:\d{2} (AM|PM)\.", r) for r in replies), str(replies))
check("EMU-09 date answered", any(r.startswith("Today is") for r in replies))
check("EMU-10 alarm action sent to Clock (6:30)", re.search(r"ACTION type=alarm data=.*\"hour\":6.*\"minute\":30", log) is not None)
check("EMU-11 timer action (120 s)", re.search(r"ACTION type=timer data=.*\"seconds\":120", log) is not None)
check("EMU-12 unknown contact explained", any("don't have a number for Suresh" in r for r in replies))
check("EMU-13 open settings handled", re.search(r"ACTION type=open_app", log) is not None)
check("EMU-14 AI without key explains how to add one", "need an API key" in log)
check("EMU-15 stop session ends it", "stop" in intents)
check("EMU-16 after stop, commands ignored again", intents.count("date") == 1, str(intents))
check("EMU-17 still running in background after pressing Home", "isForeground=true" in svc_home)
wav = re.findall(r'WAVTEST file=(\S+) mode=(\S+) heard="([^"]*)" event=(\S+)', log)
trained_at = log.find("TRAINED")
for w in wav: print("INFO audio", w[0], w[1], "->", repr(w[2]), w[3])
print("INFO", (re.search(r"TRAINED.*", log) or re.search("x^", "")) and re.search(r"TRAINED.*", log).group(0))
print("INFO", "; ".join(re.findall(r"WAKE GRAMMAR .*", log)))
check("EMU-18 real audio processed by offline model", len(wav) >= 3, "no WAVTEST lines")
check("EMU-19 voice training learned a wake phrase from audio", trained_at > 0)
after = log[trained_at:] if trained_at > 0 else ""
aw = re.findall(r'WAVTEST file=(\S+) mode=(\S+) heard="([^"]*)" event=(\S+)', after)
check("EMU-20 after training, real \"Hey Balaji\" audio wakes it (wake mode)", any(w[0] == "hey.wav" and w[1] == "wake" and w[3].startswith("wake") for w in aw), str(aw))
check("EMU-21 after training, ordinary speech does NOT wake it", any(w[0] == "other.wav" and w[1] == "wake" for w in aw) and not any(w[0] == "other.wav" and w[1] == "wake" and w[3].startswith("wake") for w in aw), str(aw))
woke2 = [w for w in aw if w[0] == "hey2.wav" and w[3].startswith("wake")]
print("INFO wake+command sentence after training:", "woke" if woke2 else "did not wake (acceptable: wake word is said on its own)")

print(f"\n{sum(results)}/{len(results)} emulator checks passed")
sys.exit(0 if all(results) else 1)
