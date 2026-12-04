#!/usr/bin/env bash
# Installs the debug app on an Android emulator and drives it like a user would.
# Spoken input is simulated two ways: (1) typed sentences straight into the brain,
# (2) real synthesised audio of "Hey Balaji" run through the offline speech model.
set -u
PKG=com.balagee.app.debug
ACT=$PKG/com.balagee.app.MainActivity
mkdir -p emu
adb install -r -g out/bala-gee-debug.apk > emu/install.txt 2>&1
cat emu/install.txt
adb shell appops set $PKG SYSTEM_ALERT_WINDOW allow
adb shell dumpsys deviceidle whitelist +$PKG >/dev/null 2>&1 || true
adb logcat -c

# 1) start the assistant like a user tapping Start
adb shell am start -n $ACT --ez autostart true
for i in $(seq 1 90); do
  adb logcat -d -s BalaGee:I | grep -q "MODEL READY" && break
  sleep 2
done
sleep 3
adb shell dumpsys activity services $PKG > emu/service.txt 2>&1

say() { adb shell am start -n $ACT --es say "\"$1\"" > /dev/null; sleep 3; }
say "what time is it"
say "hey balagee"
say "what time is it"
say "what day is today"
say "set an alarm for six thirty am"
say "set a timer for two minutes"
say "call suresh"
say "open settings"
say "tell me a joke"
say "stop session"
say "what day is today"
adb shell am start -n $ACT > /dev/null
sleep 2
adb exec-out screencap -p > emu/screen-app.png

# 2) real audio through the offline speech model
push_wav() { [ -f "$1" ] || return 1; adb push "$1" /data/local/tmp/$1 >/dev/null; adb shell chmod 644 /data/local/tmp/$1; adb shell run-as $PKG cp /data/local/tmp/$1 files/$1; }
for w in hey.wav hey2.wav other.wav; do push_wav $w || echo "no $w"; done
adb shell run-as $PKG ls -la files/ > emu/wav-files.txt 2>&1
# a) untrained
for w in hey.wav hey2.wav other.wav; do adb shell am start -n $ACT --es wav $w > /dev/null; sleep 8; done
# b) teach the wake word from the voice sample, then test again
adb shell am start -n $ACT --es trainwav "hey.wav,hey.wav,hey.wav" > /dev/null; sleep 12
for w in hey.wav hey2.wav other.wav; do adb shell am start -n $ACT --es wav $w > /dev/null; sleep 8; done
adb shell am start -n $ACT > /dev/null; sleep 2
adb exec-out screencap -p > emu/screen-trained.png
adb shell input keyevent KEYCODE_HOME; sleep 5
adb shell dumpsys activity services $PKG > emu/service-after-home.txt 2>&1
adb logcat -d -s BalaGee:V AndroidRuntime:E > emu/logcat.txt
adb logcat -d > emu/logcat-full.txt
python3 .github/scripts/check-emulator.py emu/logcat.txt emu/service.txt emu/service-after-home.txt | tee emu/RESULTS.txt
exit ${PIPESTATUS[0]}
