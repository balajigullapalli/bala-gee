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
wav = re.findall(r'WAVTEST file=(\S+) mode=(\S+) heard="([^"]*)" wake=(\{.*\})', log)
for w in wav: print("INFO audio", w[0], w[1], "->", repr(w[2]), "woke" if '"woke":true' in w[3] else "no wake")
gram = re.search(r"WAKE GRAMMAR (.*)", log)
print("INFO", gram.group(0) if gram else "no grammar line")
check("EMU-18 real audio processed by offline model", len(wav) >= 2, "no WAVTEST lines")
woke = [w for w in wav if w[1] == "wake" and w[0].startswith("hey") and '"woke":true' in w[3]]
check("EMU-19 real audio \"Hey Balaji\" wakes it (wake-phrase mode)", len(woke) >= 1, str(wav))
false_wake = [w for w in wav if w[0] == "other.wav" and w[1] == "wake" and '"woke":true' in w[3]]
check("EMU-20 ordinary speech does NOT wake it", any(w[0] == "other.wav" for w in wav) and not false_wake, str(wav))
check("EMU-21 wake grammar built from the model's vocabulary", gram is not None and "usable names=[]" not in gram.group(0), gram.group(0) if gram else "")

print(f"\n{sum(results)}/{len(results)} emulator checks passed")
sys.exit(0 if all(results) else 1)
