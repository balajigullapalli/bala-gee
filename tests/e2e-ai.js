// AI brain tests: the installed app (outside Claude) talking to a simulated Anthropic API.
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const path = require('path');
const FILE = 'file://' + path.resolve(__dirname, '../dist/index.html');
const results = [];
const check = (n, c, d) => { results.push({ name: n, pass: !!c }); console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d ? '  — ' + d : '')); };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { window.speechSynthesis.speak = (u) => setTimeout(() => u.onend && u.onend(), 10); });

  let mode = 'ok'; const bodies = [];
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    const req = route.request(); const body = JSON.parse(req.postData()); bodies.push({ body, headers: req.headers() });
    const send = (status, json) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(json) });
    if (mode === 'badkey') return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    if (mode === 'credit') return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } });
    if (mode === 'nomodel' && body.model === 'claude-haiku-5-5') return send(404, { type: 'error', error: { type: 'not_found_error', message: 'model: claude-haiku-5-5' } });
    if (mode === 'fail') return send(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
    const last = body.messages[body.messages.length - 1].content;
    return send(200, { content: [{ type: 'text', text: /Bala-Gee AI is working/.test(last) ? 'Bala-Gee AI is working.' : 'Answer to: ' + last }] });
  });
  await page.goto(FILE);
  const type = async (t) => { await page.fill('#typed', t); await page.click('.composer button'); await page.waitForTimeout(300); };
  const lastBot = () => page.evaluate(() => [...document.querySelectorAll('.msg.bot')].pop().textContent);

  await type('hey balagee');
  await type('who invented the telephone');
  check('AI-01 no key: clear message how to add it', /paste your Anthropic API key/.test(await lastBot()));
  check('AI-01b no key: "Open AI settings" button shown', (await page.$$eval('button.action', (b) => b.map((x) => x.textContent))).some((t) => /Open AI settings/.test(t)));

  // set key via settings and press Done (not Save) — key must still be kept
  await page.click('#openSettings');
  await page.fill('#optKey', '  sk-ant-api03-TESTKEY  ');
  await page.click('#testAi'); await page.waitForTimeout(400);
  check('AI-02 Test AI button confirms it works', /Works! The AI said: Bala-Gee AI is working/.test(await page.textContent('#aiStatus')), await page.textContent('#aiStatus'));
  await page.click('#closeSettings');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('balagee.settings')).key);
  check('AI-03 key kept after tapping Done (and spaces trimmed)', saved === 'sk-ant-api03-TESTKEY', saved);
  const h = bodies[bodies.length - 1].headers;
  check('AI-04 request sends key + browser-access headers', h['x-api-key'] === 'sk-ant-api03-TESTKEY' && h['anthropic-dangerous-direct-browser-access'] === 'true' && h['anthropic-version'] === '2023-06-01');

  await type('who invented the telephone');
  check('AI-05 question answered by AI', /Answer to: who invented the telephone/.test(await lastBot()), await lastBot());
  await type('when was he born');
  const b = bodies[bodies.length - 1].body;
  check('AI-06 follow-up includes conversation history', b.messages.length === 3 && b.messages[1].role === 'assistant');
  check('AI-06b system prompt tells it to answer briefly for speech', /spoken aloud/.test(b.system));

  mode = 'fail'; await type('what is the capital of peru');
  check('AI-07 busy server explained', /busy right now/.test(await lastBot()));
  mode = 'ok'; await type('what is the capital of chile');
  const roles = bodies[bodies.length - 1].body.messages.map((m) => m.role).join(',');
  check('AI-08 after a failure the next question still works (roles alternate)', /Answer to: what is the capital of chile/.test(await lastBot()) && !/user,user/.test(roles), roles);

  mode = 'badkey'; await type('tell me a joke');
  check('AI-09 wrong key explained', /key was rejected/.test(await lastBot()));
  mode = 'credit'; await type('tell me a joke');
  check('AI-10 no credit explained', /no credit/.test(await lastBot()), await lastBot());
  mode = 'nomodel'; await type('tell me a fact');
  check('AI-11 falls back to another model if one is unavailable', /Answer to: tell me a fact/.test(await lastBot()) && bodies[bodies.length - 1].body.model === 'claude-sonnet-5-5');

  await page.click('#openSettings'); await page.fill('#optKey', 'hello123'); await page.click('#testAi');
  check('AI-12 obviously wrong key format is caught before sending', /should start with sk-ant-/.test(await page.textContent('#aiStatus')));
  check('AI-13 no JavaScript errors', errors.length === 0, errors.join('; '));
  await page.screenshot({ path: path.resolve(__dirname, '../shots/07-ai-settings.png') });
  await browser.close();
  const f = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - f}/${results.length} AI checks passed`);
  process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
