// Tests the on-phone self-test: checks, voice steps (pass + fail), speaker, AI skip, report.
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const path = require('path');
const results = [];
const check = (n, c, d) => { results.push({ n, c: !!c }); console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d ? '  — ' + d : '')); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'],
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => {
    window.__next = []; // queue of [alternatives] the fake phone will "hear"
    class R { start() { const me = this; window.__r = me;
        setTimeout(() => { me.onstart && me.onstart(); me.onaudiostart && me.onaudiostart(); }, 10);
        setTimeout(() => { const alts = window.__next.shift();
          if (!alts) { me.onerror && me.onerror({ error: 'no-speech' }); me.onend && me.onend(); return; }
          me.onspeechstart && me.onspeechstart();
          const res = alts.map((t) => ({ transcript: t })); res.isFinal = true;
          me.onresult({ resultIndex: 0, results: [res] }); me.onend && me.onend(); }, 60); }
      stop() {} abort() {} }
    window.SpeechRecognition = R; window.webkitSpeechRecognition = R;
    window.__spoken = []; window.speechSynthesis.speak = (u) => { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 10); };
  });
  await p.goto('file://' + path.resolve(__dirname, '../dist/index.html') + '#selftest');
  await p.waitForTimeout(600);
  check('ST-01 #selftest link opens the self-test', await p.evaluate(() => document.getElementById('selftest').open));
  const s1 = await p.textContent('#st1');
  check('ST-02 phone check lists Android, Chrome, speech support', /Android 14/.test(s1) && /Chrome 131/.test(s1) && /Speech recognition: yes/.test(s1), s1);

  await p.evaluate(() => window.__next.push(['hey baby gee', 'hey balaji']));
  await p.click('[data-voice="2"]'); await p.waitForTimeout(300);
  const s2 = await p.textContent('#st2');
  check('ST-03 wake step passes using the matching alternative', /Heard: "hey balaji"/.test(s2) && /woke/.test(s2) && /alternatives: hey baby gee \| hey balaji/.test(s2), s2);

  await p.click('[data-voice="3"]'); await p.waitForTimeout(300);
  check('ST-04 silence reported as "Heard nothing" with the error', /Heard nothing/.test(await p.textContent('#st3')) && /error:no-speech/.test(await p.textContent('#st3')));
  await p.evaluate(() => window.__next.push(['what time is it']));
  await p.click('[data-voice="3"]'); await p.waitForTimeout(300);
  check('ST-05 retry works and command understood', /understood as "time"/.test(await p.textContent('#st3')));

  await p.evaluate(() => window.__next.push(['hey bala ji call mom']));
  await p.click('[data-voice="4"]'); await p.waitForTimeout(300);
  check('ST-06 wake + command in one breath', /woke \+ understood "call"/.test(await p.textContent('#st4')));

  await p.click('#stPlay'); await p.waitForTimeout(100); await p.click('#stHeardYes');
  check('ST-07 speaker test plays and records answer', (await p.evaluate(() => window.__spoken)).includes('Hello, I am Bala-Gee.') && /Speaker works/.test(await p.textContent('#st5')));
  await p.click('#stAi');
  check('ST-08 AI step skipped clearly without key', /no API key/.test(await p.textContent('#st6')));

  await p.click('#stCopy'); await p.waitForTimeout(200);
  const clip = await p.evaluate(() => navigator.clipboard.readText());
  check('ST-09 Copy report puts full report on clipboard', /\[2\] PASS/.test(clip) && /\[3\] PASS/.test(clip) && /\[4\] PASS/.test(clip) && /\[6\] INFO/.test(clip) && /UA: .*Android 14/.test(clip), clip.slice(0, 300));
  check('ST-10 report never contains the API key', !/sk-ant/.test(clip));
  await p.screenshot({ path: path.resolve(__dirname, '../shots/08-selftest.png'), fullPage: false });
  await p.evaluate(() => document.querySelector('#selftest .sheet').scrollIntoView());
  check('ST-11 no JavaScript errors', errors.length === 0, errors.join('; '));
  await b.close();
  const f = results.filter((r) => !r.c).length; console.log(`\n${results.length - f}/${results.length} self-test checks passed`); process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
