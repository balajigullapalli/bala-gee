// Bala-Gee unit tests — run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../src/core.js');

const NOW = new Date(2026, 11, 4, 20, 50, 0); // Fri 4 Dec 2026, 8:50 PM
const CONTACTS = [
  { name: 'Mom', phone: '+91 98765 43210', email: 'mom@example.com', aliases: ['amma', 'mother'] },
  { name: 'Ravi Kumar', phone: '9123456780', email: 'ravi@example.com' },
  { name: 'Dad', phone: '+91 99887 76655', aliases: ['nanna', 'father'] }
];
const ctx = { now: NOW, contacts: CONTACTS };
const P = (t) => B.parseIntent(t, ctx);

// ───────────────────────── TC-W: wake word
test.describe('TC-W  Wake word', () => {
  const variants = [
    'Hey Balagee', 'hey balaji', 'Hey Bala Gee', 'hey bala g', 'Hi Balaji', 'OK Balagee',
    'hey bala ji', 'Balaji', 'hey balajee', 'Hey, Balagee!', 'hey bala-gee', 'hey valaji'
  ];
  for (const v of variants) test(`wakes on "${v}"`, () => assert.equal(B.detectWake(v).woke, true));

  const mishears = ['Hey Bologi', 'hey Valaji', 'hey baleji', 'Hey palaji', 'hey bellagi', 'ok bolaji', 'hey bala gi',
    'hey baala jee', 'hey bhalaji', 'hey ballaji', 'hey vala ji', 'Hey Bala', 'hey bala what time is it'];
  for (const v of mishears) test(`wakes on Android mishear "${v}"`, () => assert.equal(B.detectWake(v).woke, true));

  const negatives = ['hello there', 'what is the time', 'hey google', 'alexa', 'bala', 'global gee', 'hey bob',
    'hey baby', 'hey buddy', 'I love Bali', 'call baba', 'allergy', 'bulgaria is nice', 'hey bajaj', 'hey bharti',
    'hey balance', 'hey ballad', 'hey Bhaji', 'my friend bala is here'];
  for (const v of negatives) test(`does NOT wake on "${v}"`, () => assert.equal(B.detectWake(v).woke, false));

  test('captures command after wake word', () => {
    assert.equal(B.detectWake('Hey Balagee what is the time').rest, 'what is the time');
    assert.equal(B.detectWake('hey balaji, call mom').rest, 'call mom');
    assert.equal(B.detectWake('hey Valaji what time is it').rest, 'what time is it');
    assert.equal(B.detectWake('hey bala what time is it').rest, 'what time is it');
  });
});

// ───────────────────────── TC-S: session state machine
test.describe('TC-S  Session (continuous conversation)', () => {
  test('starts sleeping and ignores speech without wake word', () => {
    const s = new B.Session({ contacts: CONTACTS });
    assert.equal(s.state, 'sleeping');
    const r = s.hear('what is the time', NOW);
    assert.equal(r.event, 'ignored'); assert.equal(s.state, 'sleeping');
  });

  test('wake word activates session', () => {
    const s = new B.Session();
    const r = s.hear('Hey Balagee', NOW);
    assert.equal(r.event, 'wake'); assert.equal(s.state, 'active');
  });

  test('stays active for many commands with NO wake word (the key feature)', () => {
    const s = new B.Session({ contacts: CONTACTS });
    s.hear('Hey Balagee', NOW);
    for (const cmd of ['what is the time', 'what day is today', 'set an alarm for 7 am', 'call mom', 'open youtube']) {
      const r = s.hear(cmd, NOW);
      assert.equal(r.event, 'command', cmd);
      assert.equal(s.state, 'active', cmd);
    }
  });

  test('"stop session" ends the session', () => {
    const s = new B.Session();
    s.hear('hey balagee', NOW);
    const r = s.hear('stop session', NOW);
    assert.equal(r.event, 'stop'); assert.equal(s.state, 'sleeping');
    assert.equal(s.hear('what is the time', NOW).event, 'ignored');
  });

  const stops = ['stop session', 'Stop the session', 'end session', 'goodbye', 'bye balagee', "that's all",
                 'go to sleep', 'stop listening', 'okay stop session', 'Stop Balagee', 'thank you goodbye'];
  for (const st of stops) test(`stop phrase "${st}"`, () => assert.equal(B.isStopCommand(st), true));

  const notStops = ['stop the music', 'set an alarm to stop', 'what is the session', 'stop', 'bye bye birdie song'];
  for (const st of notStops) test(`NOT a stop phrase "${st}"`, () => assert.equal(B.isStopCommand(st), false));

  test('wake word + command in one breath', () => {
    const s = new B.Session();
    const r = s.hear('Hey Balagee what is the time', NOW);
    assert.equal(r.event, 'wake+command'); assert.equal(r.intent, 'time'); assert.equal(s.state, 'active');
  });

  test('wake word + stop while sleeping goes back to sleep', () => {
    const s = new B.Session();
    const r = s.hear('hey balagee stop session', NOW);
    assert.equal(r.intent, 'stop'); assert.equal(s.state, 'sleeping');
  });

  test('saying wake word again mid-session is harmless', () => {
    const s = new B.Session();
    s.hear('hey balagee', NOW);
    assert.equal(s.hear('hey balagee', NOW).intent, 'wake');
    assert.equal(s.hear('hey balagee what time is it', NOW).intent, 'time');
    assert.equal(s.state, 'active');
  });

  test('can wake again after stopping', () => {
    const s = new B.Session();
    s.hear('hey balagee', NOW); s.hear('stop session', NOW);
    assert.equal(s.hear('hey balaji', NOW).event, 'wake'); assert.equal(s.state, 'active');
  });

  test('optional idle timeout puts it to sleep', () => {
    const s = new B.Session({ idleTimeoutMs: 60000 });
    s.hear('hey balagee', NOW);
    const later = new Date(NOW.getTime() + 61000);
    const r = s.hear('what is the time', later);
    assert.equal(r.event, 'ignored'); assert.equal(s.state, 'sleeping');
  });

  test('no timeout by default — still active after an hour', () => {
    const s = new B.Session();
    s.hear('hey balagee', NOW);
    const r = s.hear('what is the time', new Date(NOW.getTime() + 3600e3));
    assert.equal(r.intent, 'time'); assert.equal(s.state, 'active');
  });

  test('follow-up: alarm without time asks, then accepts the answer', () => {
    const s = new B.Session();
    s.hear('hey balagee', NOW);
    const q = s.hear('set an alarm', NOW);
    assert.match(q.reply, /what time/i);
    const a = s.hear('6:45 am', NOW);
    assert.equal(a.intent, 'alarm'); assert.match(a.reply, /6:45 AM/);
  });

  test('follow-up: message without body asks, then sends', () => {
    const s = new B.Session({ contacts: CONTACTS });
    s.hear('hey balagee', NOW);
    assert.match(s.hear('text mom', NOW).reply, /what should the message/i);
    const r = s.hear("I'll be late", NOW);
    assert.equal(r.intent, 'sms'); assert.match(r.action.url, /^sms:\+919876543210\?body=I'll%20be%20late$/);
  });

  test('follow-up can be cancelled', () => {
    const s = new B.Session();
    s.hear('hey balagee', NOW); s.hear('set a timer', NOW);
    assert.equal(s.hear('never mind', NOW).intent, 'cancel');
  });

  test('unknown question goes to AI with history kept', () => {
    const s = new B.Session();
    s.hear('hey balagee', NOW);
    const r = s.hear('who wrote the Ramayana', NOW);
    assert.equal(r.ai, true); assert.equal(s.history.length, 1);
    s.addAiReply('Valmiki.');
    s.hear('when did he live', NOW);
    assert.equal(s.history.length, 3);
  });

  test('history resets when session stops', () => {
    const s = new B.Session();
    s.hear('hey balagee', NOW); s.hear('tell me a joke', NOW); s.hear('stop session', NOW);
    assert.equal(s.history.length, 0);
  });
});

// ───────────────────────── TC-T: time & date
test.describe('TC-T  Time and date', () => {
  for (const q of ['what is the time', "what's the time", 'what time is it', 'tell me the time', 'time', 'current time'])
    test(`time: "${q}"`, () => { const r = P(q); assert.equal(r.intent, 'time'); assert.equal(r.reply, 'It is 8:50 PM.'); });
  for (const q of ['what day is today', "what's the date", "today's date", 'what is today', 'which day is it'])
    test(`date: "${q}"`, () => { const r = P(q); assert.equal(r.intent, 'date'); assert.equal(r.reply, 'Today is Friday, 4 December 2026.'); });
  test('midnight/noon formatting', () => {
    assert.equal(B.formatTime(new Date(2026, 0, 1, 0, 5)), '12:05 AM');
    assert.equal(B.formatTime(new Date(2026, 0, 1, 12, 0)), '12:00 PM');
  });
});

// ───────────────────────── TC-A: alarms
test.describe('TC-A  Alarms', () => {
  const cases = [
    ['set an alarm for 7 am', 7, 0], ['set alarm for 7:30 am', 7, 30], ['wake me up at 6', 6, 0],
    ['set an alarm for 6:15 pm', 18, 15], ['alarm at 10 p.m.', 22, 0], ['wake me up at seven thirty am', 7, 30],
    ['set an alarm for 12 am', 0, 0], ['set an alarm for 12 pm', 12, 0], ['set an alarm for half past 6 am', 6, 30],
    ['wake me up at 5 in the morning', 5, 0], ['set an alarm for 8 in the evening', 20, 0], ['set an alarm for 21:45', 21, 45],
    ['can you please set an alarm for 7 am', 7, 0]
  ];
  for (const [q, h, m] of cases) test(`"${q}" -> ${h}:${m}`, () => {
    const r = P(q);
    assert.equal(r.intent, 'alarm'); assert.equal(r.data.hour, h); assert.equal(r.data.minute, m);
    assert.match(r.action.url, new RegExp(`alarm.HOUR=${h};i.android.intent.extra.alarm.MINUTES=${m};`));
  });
  test('relative alarm "in 30 minutes"', () => {
    const r = P('set an alarm in 30 minutes');
    assert.equal(r.data.hour, 21); assert.equal(r.data.minute, 20);
  });
  test('alarm without time asks for time', () => assert.equal(P('set an alarm').needs, 'time'));
  test('invalid time rejected', () => assert.equal(P('set an alarm for 25:99').needs, 'time'));
});

// ───────────────────────── TC-TM: timers
test.describe('TC-TM Timers', () => {
  const cases = [
    ['set a timer for 5 minutes', 300], ['timer for 30 seconds', 30], ['set a timer for 1 hour 20 minutes', 4800],
    ['set a timer for ten minutes', 600], ['set a timer for an hour', 3600], ['set a timer for 2 and a half minutes', 150],
    ['set a timer for twenty five minutes', 1500]
  ];
  for (const [q, s] of cases) test(`"${q}" -> ${s}s`, () => {
    const r = P(q); assert.equal(r.intent, 'timer'); assert.equal(r.data.seconds, s);
    assert.match(r.action.url, new RegExp(`LENGTH=${s};`));
  });
  test('timer without duration asks', () => assert.equal(P('set a timer').needs, 'duration'));
});

// ───────────────────────── TC-C: calls
test.describe('TC-C  Calls', () => {
  test('call contact by name', () => { const r = P('call mom'); assert.equal(r.action.url, 'tel:+919876543210'); assert.equal(r.reply, 'Calling Mom.'); });
  test('call by alias', () => assert.equal(P('call amma').action.url, 'tel:+919876543210'));
  test('call by first name', () => assert.equal(P('call ravi').action.url, 'tel:9123456780'));
  test('"phone dad"', () => assert.equal(P('phone dad').action.url, 'tel:+919988776655'));
  test('"give nanna a call"', () => assert.equal(P('give nanna a call').action.url, 'tel:+919988776655'));
  test('call a spoken number', () => assert.equal(P('call 9 8 7 6 5 4 3 2 1 0').action.url, 'tel:9876543210'));
  test('call a number in words', () => assert.equal(P('call one one two').action.url, 'tel:112'));
  test('unknown contact explains', () => { const r = P('call suresh'); assert.equal(r.action, undefined); assert.match(r.reply, /don't have a number for Suresh/); });
});

// ───────────────────────── TC-M: SMS & WhatsApp
test.describe('TC-M  Messages', () => {
  test('SMS with body', () => {
    const r = P('send a text to ravi saying running 10 minutes late');
    assert.equal(r.intent, 'sms'); assert.equal(r.action.url, 'sms:9123456780?body=running%2010%20minutes%20late');
  });
  test('"message mom that I reached home"', () => assert.equal(P('message mom that i reached home').data.body, 'i reached home'));
  test('WhatsApp with body', () => {
    const r = P('whatsapp mom saying good night');
    assert.equal(r.intent, 'whatsapp'); assert.equal(r.action.url, 'https://wa.me/919876543210?text=good%20night');
  });
  test('"send a message to dad on whatsapp saying call me"', () => {
    const r = P('send a message to dad on whatsapp saying call me');
    assert.equal(r.intent, 'whatsapp'); assert.equal(r.data.body, 'call me');
  });
  test('message unknown contact explains', () => assert.equal(P('text suresh saying hi').needs, 'contact'));
});

// ───────────────────────── TC-E: email
test.describe('TC-E  Email', () => {
  test('email contact with subject and body', () => {
    const r = P('send an email to ravi subject meeting saying see you at 5');
    assert.equal(r.intent, 'email'); assert.equal(r.data.to, 'ravi@example.com');
    assert.equal(r.data.subject, 'meeting'); assert.equal(r.data.body, 'see you at 5');
    assert.match(r.action.url, /^mailto:ravi@example\.com\?subject=Meeting&body=see%20you%20at%205$/);
  });
  test('spoken email address', () => {
    const r = P('send an email to john dot doe at gmail dot com saying hello');
    assert.equal(r.data.to, 'john.doe@gmail.com');
  });
  test('"email mom about dinner"', () => {
    const r = P('email mom about dinner');
    assert.equal(r.data.to, 'mom@example.com'); assert.equal(r.data.subject, 'dinner');
  });
  test('contact without email explains', () => assert.match(P('email dad saying hi').reply, /don't have an email address for Dad/));
  test('spokenToEmail "at the rate"', () => assert.equal(B.spokenToEmail('bala at the rate outlook dot com'), 'bala@outlook.com'));
});

// ───────────────────────── TC-O: apps, search, play, navigate
test.describe('TC-O  Open apps & web', () => {
  const apps = [['open youtube', 'com.google.android.youtube'], ['launch whatsapp', 'com.whatsapp'], ['open whats app', 'com.whatsapp'],
                ['open instagram', 'com.instagram.android'], ['open the camera', 'STILL_IMAGE_CAMERA'], ['open settings', 'android.settings.SETTINGS'],
                ['open google maps', 'com.google.android.apps.maps'], ['open gmail', 'com.google.android.gm'], ['open spotify app', 'com.spotify.music']];
  for (const [q, frag] of apps) test(`"${q}"`, () => { const r = P(q); assert.equal(r.intent, 'open_app'); assert.ok(r.action.url.includes(frag)); });
  test('unknown app explains', () => { const r = P('open flipkart'); assert.equal(r.needs, 'app'); });
  test('open a website', () => assert.equal(P('open github dot com').action.url, 'https://github.com'));
  test('search', () => assert.equal(P('search for best biryani in hyderabad').action.url, 'https://www.google.com/search?q=best%20biryani%20in%20hyderabad'));
  test('play on youtube', () => assert.match(P('play arijit singh songs').action.url, /youtube\.com\/results\?search_query=arijit%20singh%20songs/));
  test('play on spotify', () => assert.match(P('play lofi beats on spotify').action.url, /open\.spotify\.com\/search\/lofi%20beats/));
  test('navigate', () => assert.match(P('navigate to charminar').action.url, /maps\/dir\/\?api=1&destination=charminar/));
  test('directions', () => assert.equal(P('give me directions to the airport').data.destination, 'the airport'));
});

// ───────────────────────── TC-AI: routing to the AI model
test.describe('TC-AI Routing to AI', () => {
  for (const q of ['who is the prime minister of india', 'explain quantum computing simply', 'tell me a joke', 'what should I cook tonight', 'translate good morning to telugu'])
    test(`"${q}" -> ai`, () => assert.equal(P(q).intent, 'ai'));
  test('help is local', () => assert.equal(P('what can you do').intent, 'help'));
  test('empty input', () => assert.equal(P('   ').intent, 'empty'));
  test('greeting is local', () => assert.equal(P('hello').intent, 'greet'));
});

// ───────────────────────── TC-R: regressions found during testing
test.describe('TC-R  Regressions', () => {
  test('message body keeps original capitals', () => {
    const r = P('Text Ravi saying Meeting moved to Monday');
    assert.equal(r.data.body, 'Meeting moved to Monday');
  });
  test('email subject keeps capitals', () => {
    const r = P('send an email to ravi subject Q4 Report saying Please review');
    assert.equal(r.data.subject, 'Q4 Report'); assert.equal(r.data.body, 'Please review');
  });
  test('follow-up message keeps contact name in reply', () => {
    const s = new B.Session({ contacts: CONTACTS });
    s.hear('hey balagee', NOW); s.hear('text mom', NOW);
    assert.match(s.hear('Reached home', NOW).reply, /to Mom saying: Reached home/);
  });
  test('"an hour and a half" timer', () => assert.equal(P('set a timer for an hour and a half').data.seconds, 5400));
  test('Chrome-style punctuation "Hey Balaji, what\'s the time?"', () => {
    const s = new B.Session();
    assert.equal(s.hear("Hey Balaji, what's the time?", NOW).intent, 'time');
  });
});

// ───────────────────────── TC-D: full demo conversation (scripted)
test.describe('TC-D  Demo conversation script', () => {
  test('a realistic 10-turn session', () => {
    const s = new B.Session({ contacts: CONTACTS });
    const script = [
      ['what time is it', 'ignored'],            // asleep: ignored
      ['Hey Balagee', 'wake'],
      ['what is the time', 'time'],
      ['what day is today', 'date'],
      ['set an alarm for 6:30 am', 'alarm'],
      ['set a timer for 10 minutes', 'timer'],
      ['call mom', 'call'],
      ['whatsapp ravi saying on my way', 'whatsapp'],
      ['send an email to ravi subject Lunch saying 1 pm works', 'email'],
      ['open youtube', 'open_app'],
      ['who invented the telephone', 'ai'],
      ['stop session', 'stop'],
      ['what is the time', 'ignored']
    ];
    for (const [say, expect] of script) {
      const r = s.hear(say, NOW);
      assert.equal(r.intent || r.event, expect, `"${say}" -> ${r.intent || r.event}`);
    }
  });
});

// ───────────────────────── TC-L: wake phrases learned from the user's voice
test.describe('TC-L  Learned wake phrases', () => {
  test('learned phrase wakes the session', () => {
    const s = new B.Session({ wakePhrases: ['yeah bali she'] });
    assert.equal(s.hear('yeah bali she', NOW).event, 'wake');
  });
  test('learned phrase + command in one breath', () => {
    const s = new B.Session({ wakePhrases: ['yeah bali she'] });
    const r = s.hear('yeah bali she what time is it', NOW);
    assert.equal(r.intent, 'time');
  });
  test('learned phrase must be at the start (no wake mid-sentence)', () => {
    const s = new B.Session({ wakePhrases: ['bali she'] });
    assert.equal(s.hear('i went to bali she said', NOW).event, 'ignored');
  });
  test('built-in wake words still work alongside learned ones', () => {
    const s = new B.Session({ wakePhrases: ['yeah bali she'] });
    assert.equal(s.hear('hey balaji', NOW).event, 'wake');
  });
  test('mid-session, learned phrase is harmless', () => {
    const s = new B.Session({ wakePhrases: ['yeah bali she'] });
    s.hear('yeah bali she', NOW);
    assert.equal(s.hear('yeah bali she', NOW).intent, 'wake');
    assert.equal(s.state, 'active');
  });
});
