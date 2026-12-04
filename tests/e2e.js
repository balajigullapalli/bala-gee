// End-to-end demo test: real Chromium, phone-sized screen, simulated microphone.
// Run: node tests/e2e.js
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const path = require('path');
const fs = require('fs');

const FILE = 'file://' + path.resolve(__dirname, '../dist/index.html');
const SHOTS = path.resolve(__dirname, '../shots');
fs.mkdirSync(SHOTS, { recursive: true });

// Fake microphone + speaker + Claude AI, injected before the app loads.
const FAKES = () => {
  window.__spoken = []; window.__opened = []; window.__recStarts = 0; window.__aiCalls = [];
  // Behaves like Android Chrome: when continuous=false, recognition ENDS after each final sentence.
  class FakeRec {
    constructor() { window.__rec = this; this.running = false; }
    start() {
      if (this.running) throw new Error('InvalidStateError');
      this.running = true; window.__recStarts++;
      window.__recContinuous = this.continuous;
      setTimeout(() => { this.onstart && this.onstart(); this.onaudiostart && this.onaudiostart(); }, 0);
    }
    stop() { this.running = false; setTimeout(() => this.onend && this.onend(), 0); }
    abort() { this.running = false; setTimeout(() => this.onend && this.onend(), 0); }
  }
  window.__micError = (code) => { const r = window.__rec; r.onerror({ error: code }); r.running = false; r.onend(); };
  window.SpeechRecognition = FakeRec; window.webkitSpeechRecognition = FakeRec;
  // say(text): what the user speaks. Interim partials first, then the final result.
  window.__say = (text) => {
    const r = window.__rec;
    if (!r || !r.running) return 'mic-not-running';
    const mk = (t, fin) => { const alt = [{ transcript: t, confidence: 0.9 }]; alt.isFinal = fin; return alt; };
    const half = text.split(' ').slice(0, Math.ceil(text.split(' ').length / 2)).join(' ');
    r.onresult({ resultIndex: 0, results: [mk(half, false)] });
    r.onresult({ resultIndex: 0, results: [mk(text, true)] });
    if (!r.continuous) { r.running = false; setTimeout(() => r.onend && r.onend(), 0); }
    return 'ok';
  };
  window.speechSynthesis.speak = (u) => { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 30); };
  window.speechSynthesis.cancel = () => {};
  const fakeSample = async (msgs) => {
    window.__aiCalls.push(msgs);
    const last = msgs[msgs.length - 1].content;
    if (/telephone/i.test(last)) return { text: 'Alexander Graham Bell is credited with inventing the telephone in 1876.' };
    if (/when was he born/i.test(last)) return { text: 'He was born on 3 March 1847, in Edinburgh, Scotland.' };
    return { text: 'Here is a quick answer from the AI.' };
  };
  window.claude = { use: async (n) => (n === 'sample' ? fakeSample : null) };
};

const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: !!cond, detail: detail || '' });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail && !cond ? '  — ' + detail : ''));
}

(async () => {
  const browser = await chromium.launch();
  const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: ANDROID_UA });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(FAKES);
  await page.goto(FILE);
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__balagee.setOpener((u) => { window.__opened.push(u); return true; }));

  // Like a person: wait until the mic is listening again (the beep), then speak.
  const say = async (t, wait = 250) => {
    await page.waitForFunction(() => window.__rec && window.__rec.running, null, { timeout: 3000 }).catch(() => {});
    const r = await page.evaluate((x) => window.__say(x), t);
    if (r !== 'ok') console.log('   (mic was not running when saying: ' + t + ')');
    await page.waitForTimeout(wait); return r;
  };
  const pill = () => page.textContent('#pill');
  const lastBot = () => page.evaluate(() => [...document.querySelectorAll('.msg.bot')].pop().textContent);
  const spoken = () => page.evaluate(() => window.__spoken.slice());
  const opened = () => page.evaluate(() => window.__opened.slice());

  // E2E-01 initial state
  check('E2E-01 app loads with no errors, state Off', (await pill()) === 'Off' && errors.length === 0, errors.join('; '));
  await page.screenshot({ path: SHOTS + '/01-start.png' });

  // E2E-02 tapping the orb starts the microphone
  await page.click('#orb');
  await page.waitForTimeout(150);
  check('E2E-02 tap orb starts mic, waits for wake word', (await pill()) === 'Waiting for "Hey Balagee"' && (await page.evaluate(() => window.__recStarts)) === 1);

  check('E2E-02b Android mode: one-sentence listening (continuous off)', (await page.evaluate(() => window.__recContinuous)) === false);
  check('E2E-02c mic status shows listening', /Listening/.test(await page.textContent('#micStatus')));

  // E2E-03 speech without wake word is ignored — but the user SEES what was heard
  await say('what is the time');
  check('E2E-03 speech before wake word is ignored', (await page.$$('.msg.you')).length === 0);
  check('E2E-03b heard text is shown with "waiting for Hey Balagee"', /Heard: “what is the time”.*waiting/.test(await page.textContent('#live')));
  check('E2E-03c mic restarted after the sentence ended (Android)', await page.evaluate(() => window.__rec.running));

  // E2E-03d Android-style mishear still wakes
  await say('Hey Bologi');
  check('E2E-03d mishear "Hey Bologi" wakes it', (await pill()) === 'Session active');
  await say('stop session');

  // E2E-04 wake word
  await say('Hey Balaji');
  check('E2E-04 "Hey Balaji" starts session', (await pill()) === 'Session active');
  check('E2E-04b greets out loud', (await spoken()).includes("Hi! I'm listening."));
  await page.screenshot({ path: SHOTS + '/02-session-active.png' });

  // E2E-05 continuous: commands without wake word
  await say('what is the time');
  check('E2E-05 time answered without wake word', /^Bala-GeeIt is \d{1,2}:\d{2} (AM|PM)\.$/.test(await lastBot()), await lastBot());
  await say('what day is today');
  check('E2E-06 date answered', /Today is \w+day, \d+ \w+ \d{4}\./.test(await lastBot()), await lastBot());

  // E2E-07 mic restarts after speaking (no echo loop, keeps listening)
  const starts = await page.evaluate(() => window.__recStarts);
  check('E2E-07 mic paused while speaking and resumed after', starts >= 3 && (await page.evaluate(() => window.__rec.running)), 'starts=' + starts);

  // E2E-08 alarm
  await say('set an alarm for 6:30 am');
  let o = await opened();
  check('E2E-08 alarm opens Android Clock intent at 6:30', o.some((u) => /SET_ALARM;i\.android\.intent\.extra\.alarm\.HOUR=6;i\.android\.intent\.extra\.alarm\.MINUTES=30/.test(u)), o.join('\n'));

  // E2E-09 timer
  await say('set a timer for 10 minutes');
  o = await opened();
  check('E2E-09 timer intent 600 s', o.some((u) => /SET_TIMER;i\.android\.intent\.extra\.alarm\.LENGTH=600;/.test(u)));

  // E2E-10 call contact
  await say('call mom');
  o = await opened();
  check('E2E-10 "call mom" opens dialer tel:+919000000001', o.includes('tel:+919000000001'), o.join(' '));

  // E2E-11 call unknown contact
  await say('call suresh');
  check('E2E-11 unknown contact explained, nothing dialled', /don't have a number for Suresh/.test(await lastBot()) && (await opened()).length === o.length);

  // E2E-12 WhatsApp
  await say('whatsapp dad saying On my way');
  o = await opened();
  check('E2E-12 WhatsApp to Dad with text', o.includes('https://wa.me/919000000002?text=On%20my%20way'), o.slice(-1)[0]);

  // E2E-13 email (spoken address)
  await say('send an email to ravi at gmail dot com subject Lunch saying See you at 1');
  o = await opened();
  check('E2E-13 email compose opened', o.includes('mailto:ravi@gmail.com?subject=Lunch&body=See%20you%20at%201'), o.slice(-1)[0]);

  // E2E-14 open app
  await say('open youtube');
  o = await opened();
  check('E2E-14 opens YouTube app (with web fallback)', /package=com\.google\.android\.youtube;S\.browser_fallback_url=https%3A%2F%2Fwww\.youtube\.com/.test(o.slice(-1)[0]));

  // E2E-15 action buttons exist as a tap fallback
  const btns = await page.$$eval('.action', (els) => els.map((e) => e.textContent));
  check('E2E-15 every action also shows a tap button', btns.length === 6, btns.join(' | '));
  await page.screenshot({ path: SHOTS + '/03-actions.png' });

  // E2E-16 AI question + follow-up with memory
  await say('who invented the telephone', 400);
  check('E2E-16 AI answers general question', /Graham Bell/.test(await lastBot()));
  check('E2E-16b AI answer spoken', (await spoken()).some((s) => /Graham Bell/.test(s)));
  await say('when was he born', 400);
  const aiCalls = await page.evaluate(() => window.__aiCalls);
  check('E2E-17 follow-up sends conversation history to AI', aiCalls.length === 2 && aiCalls[1].length === 3 && /1847/.test(await lastBot()), JSON.stringify(aiCalls[1]));
  check('E2E-17b AI prompt tells model to answer briefly for speech', /spoken aloud/.test(aiCalls[0][0].content));

  // E2E-18 typed input works the same way
  await page.fill('#typed', 'what time is it');
  await page.click('.composer button');
  await page.waitForTimeout(200);
  check('E2E-18 typed command works in session', /It is \d/.test(await lastBot()));
  await page.screenshot({ path: SHOTS + '/04-ai.png' });

  // E2E-19 stop session
  await say('stop session');
  check('E2E-19 "stop session" ends session, mic keeps waiting for wake word', (await pill()) === 'Waiting for "Hey Balagee"' && (await page.evaluate(() => window.__rec.running)));
  const before = (await page.$$('.msg.you')).length;
  await say('call mom');
  check('E2E-20 after stop, commands are ignored', (await page.$$('.msg.you')).length === before);

  // E2E-21 wake + command in one breath
  await say('Hey Balagee what day is today');
  check('E2E-21 wake word + command in one sentence', (await pill()) === 'Session active' && /Today is/.test(await lastBot()));

  // E2E-22 mic auto-restarts if the browser ends recognition (phones do this every ~60 s)
  const s1 = await page.evaluate(() => window.__recStarts);
  await page.evaluate(() => { window.__rec.running = false; window.__rec.onend(); });
  await page.waitForTimeout(400);
  check('E2E-22 recogniser auto-restarts after browser ends it', (await page.evaluate(() => window.__recStarts)) === s1 + 1 && (await pill()) === 'Session active');

  // E2E-23 follow-up question flow by voice
  await say('set an alarm');
  check('E2E-23a asks for alarm time', /What time/.test(await lastBot()));
  await say('7 in the morning');
  check('E2E-23b accepts answer', /Alarm set for 7:00 AM/.test(await lastBot()));

  // E2E-24 contacts editable and used
  await page.click('#openSettings');
  await page.click('#addContact');
  const rows = await page.$$('#contacts .row');
  const last = rows[rows.length - 1];
  const inputs = await last.$$('input');
  await inputs[0].fill('Priya'); await inputs[1].fill('+91 91234 56789'); await inputs[2].fill('priya@example.com'); await inputs[3].fill('sister');
  await page.screenshot({ path: SHOTS + '/05-settings.png' });
  await page.click('#saveSettings');
  await say('call my sister');
  check('E2E-24 new contact (by alias "sister") is callable', (await opened()).includes('tel:+919123456789'));
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('balagee.contacts') || '[]').map((c) => c.name));
  check('E2E-25 contacts saved on the phone (persist)', stored.includes('Priya'), stored.join(','));

  // E2E-26 tapping orb turns everything off
  await page.click('#orb');
  await page.waitForTimeout(150);
  check('E2E-26 tap orb again turns Bala-Gee off', (await pill()) === 'Off');

  // E2E-28 echo guard: the phone hearing its own reply must not trigger a command
  await page.click('#orb'); await page.waitForTimeout(150);
  await say('hey balagee');
  const nMsgs = (await page.$$('.msg.you')).length;
  await say("Hi! I'm listening.");
  check('E2E-28 own spoken reply (echo) is ignored', (await page.$$('.msg.you')).length === nMsgs);
  await page.click('#orb'); await page.waitForTimeout(150);

  // E2E-29 microphone errors are explained, not silent
  await page.click('#orb'); await page.waitForTimeout(200);
  await page.evaluate(() => window.__micError('not-allowed')); await page.waitForTimeout(150);
  const sysMsgs = await page.$$eval('.msg.sys', (els) => els.map((e) => e.textContent));
  check('E2E-29 "mic blocked" shows how to allow it', /Site settings → Microphone/.test(sysMsgs.join(' ')) && /blocked/.test(await page.textContent('#micStatus')));
  await page.click('#orb'); await page.waitForTimeout(200);
  await page.evaluate(() => window.__micError('audio-capture')); await page.waitForTimeout(150);
  check('E2E-30 "mic busy" explains another app is using it', /another app is using it/.test((await page.$$eval('.msg.sys', (els) => els.map((e) => e.textContent))).join(' ')));
  const diagTxt = await page.evaluate(() => { document.getElementById('openSettings').click(); const t = document.getElementById('diagLog').textContent; document.getElementById('settings').close(); return t; });
  check('E2E-31 Microphone check log records events and errors', /mic started/.test(diagTxt) && /error: audio-capture/.test(diagTxt), diagTxt.slice(0, 200));

  check('E2E-27 no JavaScript errors during the whole demo', errors.length === 0, errors.join('; '));

  await page.screenshot({ path: SHOTS + '/06-end.png' });
  await browser.close();
  fs.writeFileSync(path.resolve(__dirname, '../e2e-results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} E2E checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
