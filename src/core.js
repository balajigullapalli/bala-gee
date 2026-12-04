/*
 * Bala-Gee core engine
 * --------------------
 * Pure logic, no browser APIs: wake-word detection, the session state machine,
 * intent parsing and phone-action building. Runs unchanged in Node (for tests)
 * and in the browser (inlined into the app).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BalaGee = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- helpers
  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[’']/g, "'")
      .replace(/[^a-z0-9@:.\-+' ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Same transform as normalize() but keeps letter case (same length, so indexes line up).
  function normalizeKeepCase(text) {
    return String(text || '')
      .replace(/[’']/g, "'")
      .replace(/[^A-Za-z0-9@:.\-+' ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  var _cased = '';
  function restoreCase(fragment) {
    if (!fragment || !_cased) return fragment;
    var i = _cased.toLowerCase().lastIndexOf(fragment);
    return i >= 0 ? _cased.substr(i, fragment.length) : fragment;
  }

  function titleCase(s) {
    return String(s).replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  var NUMBER_WORDS = {
    zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
    fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
    thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90, a: 1, an: 1, half: 0.5
  };

  // "twenty five" -> "25", "seven thirty" stays "seven thirty" -> "7 30"
  function wordsToDigits(text) {
    var tokens = text.split(' ');
    var out = [];
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      var tens = { twenty: 20, thirty: 30, forty: 40, fifty: 50 }[t];
      if (tens !== undefined && i + 1 < tokens.length) {
        var unit = NUMBER_WORDS[tokens[i + 1].replace(/-/g, '')];
        if (unit >= 1 && unit <= 9 && tokens[i + 1] !== 'a' && tokens[i + 1] !== 'an') {
          out.push(String(tens + unit)); i++; continue;
        }
      }
      var hy = t.match(/^(twenty|thirty|forty|fifty)-(one|two|three|four|five|six|seven|eight|nine)$/);
      if (hy) { out.push(String(NUMBER_WORDS[hy[1]] + NUMBER_WORDS[hy[2]])); continue; }
      if (NUMBER_WORDS[t] !== undefined && t !== 'a' && t !== 'an' && t !== 'half' && t !== 'oh') {
        out.push(String(NUMBER_WORDS[t])); continue;
      }
      out.push(t);
    }
    return out.join(' ');
  }

  // ------------------------------------------------------------- wake word
  // Speech recognisers hear "Balagee" in many ways. All of these count.
  var WAKE_NAME = '(?:bala\\s?-?\\s?(?:gee|ghee|ji|jee|g|gi|gy|jii)|balaji|balagee|balajee|baalaji|baalagee|valaji|walaji|bala\\s?jay|bala\\s?gee)';
  var WAKE_RE = new RegExp('(?:^|\\b)(?:(?:hey|hi|hay|hello|ok|okay|a)\\s+)?' + WAKE_NAME + '\\b[\\s,.!:]*', 'i');

  // Sound-alike key: Android hears "Balagee" as Bologi, Valaji, Bala G, Baleji, Palaji, Bellagi...
  // Collapse letters that sound alike so all of those become "balaji".
  function soundKey(word) {
    var w = String(word).toLowerCase().replace(/[^a-z]/g, '');
    w = w.replace(/ph/g, 'f').replace(/ee|ea|ie|ey|ii/g, 'i').replace(/y$/, 'i').replace(/h/g, '')
         .replace(/[pvw]/g, 'b').replace(/[gz]/g, 'j').replace(/[ckq]/g, 'k')
         .replace(/oo|aa|[ou]/g, 'a').replace(/e/g, 'i');
    return w.replace(/(.)\1+/g, '$1');
  }
  function editDistance(a, b) {
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (j = 1; j <= b.length; j++) d[0][j] = j;
    for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  var WAKE_KEY = 'balaji';
  var CALL_WORDS = /^(?:hey|hi|hay|he|hello|ok|okay|a|o|oh|ay|hai)$/;

  /**
   * Returns {woke:boolean, rest:string, heardAs?:string} — rest is whatever followed the wake word.
   * learned: phrases recorded when the user taught Bala-Gee their voice (how the phone's
   * speech model hears *their* "Hey Balagee", e.g. "yeah bali she").
   */
  function detectWake(transcript, learned) {
    var t = normalize(transcript);
    if (learned && learned.length) {
      for (var li = 0; li < learned.length; li++) {
        var lp = normalize(learned[li]);
        if (!lp) continue;
        if (t === lp) return { woke: true, rest: '', heardAs: lp };
        if (t.indexOf(lp + ' ') === 0) return { woke: true, rest: t.slice(lp.length).trim(), heardAs: lp };
      }
    }
    var m = t.match(WAKE_RE);
    if (m) return { woke: true, rest: t.slice(m.index + m[0].length).trim() };
    // Fuzzy pass: look at 1-3 word windows near the start of the sentence.
    var tokens = t.replace(/[.,!?:]/g, ' ').split(' ').filter(Boolean);
    // Android often drops the last syllable: "Hey Bala" at the very start counts.
    if (tokens.length >= 2 && CALL_WORDS.test(tokens[0]) && /^(?:bala|baala|balla)$/.test(tokens[1])) {
      return { woke: true, rest: tokens.slice(2).join(' '), heardAs: tokens[1] };
    }
    for (var i = 0; i < Math.min(tokens.length, 4); i++) {
      for (var n = 1; n <= 3 && i + n <= tokens.length; n++) {
        var win = tokens.slice(i, i + n);
        if (win.some(function (x) { return /\d/.test(x); })) continue;
        var key = soundKey(win.join(''));
        if (key.length < 4) continue;
        var dist = editDistance(key, WAKE_KEY);
        var called = i > 0 && CALL_WORDS.test(tokens[i - 1]);
        // exact sound match anywhere at the start; one-letter-off only after "hey/hi/ok"
        if (dist === 0 || (dist === 1 && called && key[0] === 'b')) {
          return { woke: true, rest: tokens.slice(i + n).join(' '), heardAs: win.join(' ') };
        }
      }
    }
    return { woke: false, rest: '' };
  }

  // Phrases that end an active session.
  var STOP_RE = /^(?:(?:ok|okay|hey|thanks|thank you)\s+)?(?:stop(?:\s+the)?\s+session|end(?:\s+the)?\s+session|close(?:\s+the)?\s+session|stop listening|go to sleep|sleep now|goodbye|good bye|bye(?:\s+bye)?|that'?s all|that is all|stop bala\s?gee|stop balaji|session (?:stop|end|over))(?:\s+(?:now|please|bala\s?gee|balaji|balagee))*\s*$/;

  function isStopCommand(transcript) {
    var t = normalize(transcript).replace(WAKE_RE, ' ').replace(/\s+/g, ' ').trim();
    var full = normalize(transcript);
    return STOP_RE.test(t) || STOP_RE.test(full);
  }

  // --------------------------------------------------------------- apps
  var APPS = {
    youtube:   { name: 'YouTube',   pkg: 'com.google.android.youtube', web: 'https://www.youtube.com' },
    whatsapp:  { name: 'WhatsApp',  pkg: 'com.whatsapp',               web: 'https://web.whatsapp.com' },
    instagram: { name: 'Instagram', pkg: 'com.instagram.android',      web: 'https://www.instagram.com' },
    gmail:     { name: 'Gmail',     pkg: 'com.google.android.gm',      web: 'https://mail.google.com' },
    maps:      { name: 'Google Maps', pkg: 'com.google.android.apps.maps', web: 'https://maps.google.com' },
    chrome:    { name: 'Chrome',    pkg: 'com.android.chrome',         web: 'https://www.google.com' },
    spotify:   { name: 'Spotify',   pkg: 'com.spotify.music',          web: 'https://open.spotify.com' },
    camera:    { name: 'Camera',    action: 'android.media.action.STILL_IMAGE_CAMERA' },
    settings:  { name: 'Settings',  action: 'android.settings.SETTINGS' },
    calculator:{ name: 'Calculator', pkg: 'com.google.android.calculator' },
    clock:     { name: 'Clock',     action: 'android.intent.action.SHOW_ALARMS' },
    photos:    { name: 'Google Photos', pkg: 'com.google.android.apps.photos', web: 'https://photos.google.com' },
    telegram:  { name: 'Telegram',  pkg: 'org.telegram.messenger',     web: 'https://web.telegram.org' },
    linkedin:  { name: 'LinkedIn',  pkg: 'com.linkedin.android',       web: 'https://www.linkedin.com' },
    facebook:  { name: 'Facebook',  pkg: 'com.facebook.katana',        web: 'https://www.facebook.com' },
    phone:     { name: 'Phone',     url: 'tel:' },
    dialer:    { name: 'Phone',     url: 'tel:' },
    messages:  { name: 'Messages',  url: 'sms:' }
  };
  var APP_ALIASES = {
    'you tube': 'youtube', 'whats app': 'whatsapp', "what's app": 'whatsapp', 'whatsapp': 'whatsapp',
    'insta': 'instagram', 'google maps': 'maps', 'map': 'maps', 'mail': 'gmail', 'email': 'gmail',
    'browser': 'chrome', 'google chrome': 'chrome', 'calc': 'calculator', 'alarm': 'clock', 'alarms': 'clock',
    'gallery': 'photos', 'google photos': 'photos', 'music': 'spotify', 'sms': 'messages', 'text messages': 'messages',
    'fb': 'facebook', 'phone app': 'phone'
  };

  function appIntentUrl(app) {
    if (app.url) return app.url;
    if (app.action) return 'intent:#Intent;action=' + app.action + ';end';
    var fb = app.web ? ';S.browser_fallback_url=' + encodeURIComponent(app.web) : '';
    return 'intent://#Intent;package=' + app.pkg + fb + ';end';
  }

  function findApp(name) {
    var full = normalize(name).replace(/^(?:the|my)\s+/, '').trim();
    var n = APP_ALIASES[full] ? full : full.replace(/\s+app$/, '').trim();
    var key = APP_ALIASES[n] || n.replace(/\s+/g, '');
    if (APPS[key]) return { key: key, app: APPS[key] };
    return null;
  }

  // ------------------------------------------------------------ contacts
  function findContact(name, contacts) {
    var n = normalize(name).replace(/^(?:my|the)\s+/, '').trim();
    if (!n || !contacts) return null;
    for (var i = 0; i < contacts.length; i++) {
      var c = contacts[i];
      var names = [c.name].concat(c.aliases || []).map(normalize);
      if (names.indexOf(n) !== -1) return c;
    }
    // first-name / partial match
    for (var j = 0; j < contacts.length; j++) {
      var cn = normalize(contacts[j].name);
      if (cn.split(' ')[0] === n || cn.indexOf(n) === 0) return contacts[j];
    }
    return null;
  }

  function digitsOnly(s) { return String(s).replace(/[^\d+]/g, ''); }

  function looksLikeNumber(s) {
    var d = digitsOnly(wordsToDigits(normalize(s)).replace(/\s+/g, ''));
    return d.replace(/\+/g, '').length >= 3 && /^[\d+\s\-()]+$/.test(wordsToDigits(normalize(s)));
  }

  // Spoken email: "ravi dot kumar at gmail dot com" -> ravi.kumar@gmail.com
  function spokenToEmail(s) {
    var t = normalize(s)
      .replace(/\s+at the rate( of)?\s+/g, '@')
      .replace(/\s+at\s+/g, '@')
      .replace(/\s+dot\s+/g, '.')
      .replace(/\s+underscore\s+/g, '_')
      .replace(/\s+(dash|hyphen)\s+/g, '-');
    t = t.replace(/\s*@\s*/g, '@').replace(/\s*\.\s*/g, '.');
    var m = t.match(/[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}/);
    return m ? m[0] : null;
  }

  // --------------------------------------------------------------- time
  function parseClock(text) {
    // returns {h24, m, label} or null
    var t = wordsToDigits(normalize(text))
      .replace(/\bo'?\s?clock\b/g, '')
      .replace(/\ba\.?\s?m\.?(?=\s|$)/g, 'am')
      .replace(/\bp\.?\s?m\.?(?=\s|$)/g, 'pm')
      .replace(/\s+/g, ' ').trim();
    var m, h, min = 0, mer = null;
    if ((m = t.match(/\bhalf past (\d{1,2})\b(?:\s*(am|pm))?/))) { h = +m[1]; min = 30; mer = m[2] || null; }
    else if ((m = t.match(/\bquarter past (\d{1,2})\b(?:\s*(am|pm))?/))) { h = +m[1]; min = 15; mer = m[2] || null; }
    else if ((m = t.match(/\bquarter to (\d{1,2})\b(?:\s*(am|pm))?/))) { h = (+m[1] + 11) % 12 || 12; min = 45; mer = m[2] || null; }
    else if ((m = t.match(/\b(\d{1,2})[:.](\d{2})\s*(am|pm)?\b/))) { h = +m[1]; min = +m[2]; mer = m[3] || null; }
    else if ((m = t.match(/\b(\d{1,2})\s+(\d{2})\s*(am|pm)\b/))) { h = +m[1]; min = +m[2]; mer = m[3]; }
    else if ((m = t.match(/\b(\d{1,2})(\d{2})\s*(am|pm)\b/))) { h = +m[1]; min = +m[2]; mer = m[3]; }
    else if ((m = t.match(/\b(\d{1,2})\s*(am|pm)\b/))) { h = +m[1]; mer = m[2]; }
    else if ((m = t.match(/\b(?:at|for|to)\s+(\d{1,2})\s+(\d{2})\b/))) { h = +m[1]; min = +m[2]; }
    else if ((m = t.match(/\b(?:at|for|to)\s+(\d{1,2})\b/))) { h = +m[1]; }
    else return null;
    if (/\b(in the morning|morning)\b/.test(t) && !mer) mer = 'am';
    if (/\b(in the evening|evening|at night|tonight|in the afternoon|afternoon)\b/.test(t) && !mer) mer = 'pm';
    if (h > 23 || min > 59) return null;
    var h24 = h;
    if (mer === 'pm' && h < 12) h24 = h + 12;
    if (mer === 'am' && h === 12) h24 = 0;
    var h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return { h24: h24, m: min, label: h12 + ':' + pad2(min) + ' ' + (h24 < 12 ? 'AM' : 'PM') };
  }

  function parseDuration(text) {
    var t = wordsToDigits(normalize(text))
      .replace(/\b(\d+) and a half (hours?|minutes?|seconds?)\b/g, function (_, n, u) { return (+n + 0.5) + ' ' + u; })
      .replace(/\b(?:an?|1) (hour|minute) and a half\b/g, '1.5 $1s')
      .replace(/\band a half\b/g, 'and half');
    var total = 0, found = false, m;
    var re = /(\d+(?:\.\d+)?|a|an|half(?: an?)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/g;
    while ((m = re.exec(t))) {
      var v = /^half/.test(m[1]) ? 0.5 : (m[1] === 'a' || m[1] === 'an') ? 1 : parseFloat(m[1]);
      var u = m[2][0];
      total += v * (u === 'h' ? 3600 : u === 'm' ? 60 : 1); found = true;
    }
    if (/(hours?|minutes?)\s+and half\b/.test(t)) {
      var mu = t.match(/(hours?|minutes?)\s+and half\b/)[1][0];
      total += mu === 'h' ? 1800 : 30; found = true;
    }
    return found ? Math.round(total) : null;
  }

  function formatDuration(sec) {
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60, parts = [];
    if (h) parts.push(h + (h === 1 ? ' hour' : ' hours'));
    if (m) parts.push(m + (m === 1 ? ' minute' : ' minutes'));
    if (s) parts.push(s + (s === 1 ? ' second' : ' seconds'));
    return parts.join(' ') || '0 seconds';
  }

  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function formatTime(d) {
    var h = d.getHours(), m = d.getMinutes();
    return (h % 12 || 12) + ':' + pad2(m) + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  function formatDate(d) {
    return DAYS[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  // ------------------------------------------------------------- intents
  function stripPolite(t) {
    return t.replace(/^(?:(?:can|could|would|will) you(?: please)?|please|kindly|i want to|i want you to|i'd like to|let's|go ahead and|just)\s+/g, '')
            .replace(/\s+(?:please|for me|now)$/g, '')
            .trim();
  }

  /**
   * parseIntent(text, ctx) -> {intent, reply, action?, data?}
   * ctx: {now: Date, contacts: [{name, phone, email, aliases}]}
   * intent 'ai' means: hand this to the AI model.
   */
  function parseIntent(raw, ctx) {
    ctx = ctx || {};
    var now = ctx.now || new Date();
    var contacts = ctx.contacts || [];
    _cased = normalizeKeepCase(raw);
    var t = stripPolite(stripPolite(normalize(raw)));
    var m;

    if (!t) return { intent: 'empty', reply: '' };

    // ---- help
    if (/^(?:what can you do|help|what are your (?:skills|features)|how can you help(?: me)?)\??$/.test(t)) {
      return { intent: 'help', reply: 'I can tell the time and date, set alarms and timers, call or message your contacts, send emails, open apps, search the web, give directions, and answer any question. Say "stop session" when you are done.' };
    }

    // ---- time
    if (/\b(?:what(?:'s| is)? the time|what time is it|time (?:is it )?now|current time|tell me the time|time please|what(?:'s| is) time)\b/.test(t) || t === 'time') {
      return { intent: 'time', reply: 'It is ' + formatTime(now) + '.' };
    }

    // ---- date / day
    if (/\b(?:what(?:'s| is)? (?:the )?date|today'?s date|what day is (?:it|today)|which day is (?:it|today)|what is today|what(?:'s| is) today|day today|date today)\b/.test(t)) {
      return { intent: 'date', reply: 'Today is ' + formatDate(now) + '.' };
    }

    // ---- timer (before alarm: "set a timer for 5 minutes")
    if (/\btimer\b/.test(t) || /^(?:count ?down|remind me in)\b/.test(t)) {
      var secs = parseDuration(t);
      if (!secs) return { intent: 'timer', reply: 'For how long should I set the timer?', needs: 'duration' };
      return {
        intent: 'timer',
        reply: 'Timer set for ' + formatDuration(secs) + '.',
        data: { seconds: secs },
        action: {
          type: 'timer', label: 'Start ' + formatDuration(secs) + ' timer in Clock',
          url: 'intent:#Intent;action=android.intent.action.SET_TIMER;i.android.intent.extra.alarm.LENGTH=' + secs + ';B.android.intent.extra.alarm.SKIP_UI=true;end'
        }
      };
    }

    // ---- alarm
    if (/\b(?:alarm|wake me(?: up)?)\b/.test(t)) {
      if (/\b(?:show|list|open|see) (?:my )?alarms?\b/.test(t)) {
        return { intent: 'open_app', reply: 'Opening your alarms.', action: { type: 'open_app', label: 'Open Clock', url: appIntentUrl(APPS.clock) } };
      }
      var clock = parseClock(t);
      var inSecs = /\bin\s/.test(t) ? parseDuration(t) : null;
      if (!clock && inSecs) {
        var when = new Date(now.getTime() + inSecs * 1000);
        clock = { h24: when.getHours(), m: when.getMinutes(), label: formatTime(when) };
      }
      if (!clock) return { intent: 'alarm', reply: 'What time should I set the alarm for?', needs: 'time' };
      var labelM = t.match(/\b(?:for|to|called|labell?ed|named) ((?!\d)[a-z][a-z ]{2,30})$/);
      var label = labelM && !/\b(am|pm|morning|evening|night|tomorrow|today)\b/.test(labelM[1]) ? labelM[1] : 'Bala-Gee alarm';
      return {
        intent: 'alarm',
        reply: 'Alarm set for ' + clock.label + '.',
        data: { hour: clock.h24, minute: clock.m, label: label },
        action: {
          type: 'alarm', label: 'Set ' + clock.label + ' alarm in Clock',
          url: 'intent:#Intent;action=android.intent.action.SET_ALARM;i.android.intent.extra.alarm.HOUR=' + clock.h24 +
               ';i.android.intent.extra.alarm.MINUTES=' + clock.m + ';S.android.intent.extra.alarm.MESSAGE=' + encodeURIComponent(label) +
               ';B.android.intent.extra.alarm.SKIP_UI=true;end'
        }
      };
    }

    // ---- WhatsApp message
    if ((m = t.match(/^(?:send (?:a )?)?(?:whats ?app|what's app)(?: (?:message|msg))?(?: to)? (.+?)(?: (?:saying|that|says|with|message) (.+))?$/)) ||
        (m = t.match(/^(?:send (?:a )?)?message (?:to )?(.+?) on whats ?app(?: (?:saying|that|says) (.+))?$/))) {
      return messageIntent('whatsapp', m[1], m[2], contacts);
    }

    // ---- SMS
    if ((m = t.match(/^(?:send (?:an? )?)?(?:text|sms|message|msg)(?: message)?(?: to)? (.+?)(?: (?:saying|that|says|with the message|message) (.+))?$/)) ||
        (m = t.match(/^(?:tell) (.+?) (?:that) (.+)$/))) {
      return messageIntent('sms', m[1], m[2], contacts);
    }

    // ---- email
    if (/\b(?:e-?mail|mail)\b/.test(t) && /\b(?:send|write|compose|email|e-mail|mail)\b/.test(t) && !/^open\b/.test(t)) {
      return emailIntent(t, contacts);
    }

    // ---- call
    if ((m = t.match(/^(?:call|phone|dial|ring|make a call to|place a call to|give a call to|video call)\s+(.+)$/)) ||
        (m = t.match(/^(?:give)\s+(.+?)\s+a (?:call|ring)$/))) {
      var who = m[1].replace(/\s+(?:on (?:the )?phone|on mobile|now|please)$/, '').trim();
      if (looksLikeNumber(who)) {
        var num = digitsOnly(wordsToDigits(who).replace(/\s+/g, ''));
        return { intent: 'call', reply: 'Calling ' + num.split('').join(' ') + '.', data: { number: num },
                 action: { type: 'call', label: 'Call ' + num, url: 'tel:' + num } };
      }
      var c = findContact(who, contacts);
      if (!c || !c.phone) return { intent: 'call', reply: "I don't have a number for " + titleCase(who) + '. Add it under Contacts and try again.', needs: 'contact', data: { name: who } };
      return { intent: 'call', reply: 'Calling ' + c.name + '.', data: { contact: c.name, number: digitsOnly(c.phone) },
               action: { type: 'call', label: 'Call ' + c.name, url: 'tel:' + digitsOnly(c.phone) } };
    }

    // ---- play music / video
    if ((m = t.match(/^play (.+?)(?: on (youtube|spotify|you tube))?$/))) {
      var q = m[1], where = (m[2] || 'youtube').replace(' ', '');
      var url = where === 'spotify' ? 'https://open.spotify.com/search/' + encodeURIComponent(q)
                                    : 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q);
      return { intent: 'play', reply: 'Playing ' + q + ' on ' + (where === 'spotify' ? 'Spotify' : 'YouTube') + '.', data: { query: q },
               action: { type: 'open_url', label: 'Play on ' + (where === 'spotify' ? 'Spotify' : 'YouTube'), url: url } };
    }

    // ---- directions
    if ((m = t.match(/^(?:navigate|take me|directions|give me directions|show (?:me )?(?:the )?(?:way|route)|how do i (?:get|go)) (?:to )?(.+)$/))) {
      var dest = m[1].replace(/^to\s+/, '');
      return { intent: 'navigate', reply: 'Getting directions to ' + dest + '.', data: { destination: dest },
               action: { type: 'open_url', label: 'Directions to ' + titleCase(dest), url: 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(dest) } };
    }

    // ---- open app
    if ((m = t.match(/^(?:open|launch|start|run|go to)\s+(.+)$/))) {
      var found = findApp(m[1]);
      if (found) return { intent: 'open_app', reply: 'Opening ' + found.app.name + '.', data: { app: found.key },
                          action: { type: 'open_app', label: 'Open ' + found.app.name, url: appIntentUrl(found.app) } };
      if (/^[a-z0-9\-]+\.(?:com|in|org|net|io|ai|dev|co)(?:\/.*)?$/.test(m[1].replace(/\s+dot\s+/g, '.').replace(/\s/g, ''))) {
        var site = m[1].replace(/\s+dot\s+/g, '.').replace(/\s/g, '');
        return { intent: 'open_url', reply: 'Opening ' + site + '.', action: { type: 'open_url', label: 'Open ' + site, url: 'https://' + site } };
      }
      return { intent: 'open_app', reply: "I don't know the app " + titleCase(m[1]) + ' yet.', needs: 'app', data: { app: m[1] } };
    }

    // ---- web search
    if ((m = t.match(/^(?:search(?: the web| google| online)?(?: for)?|google|look up|find(?: me)?(?: on the web)?)\s+(.+)$/))) {
      return { intent: 'search', reply: 'Searching for ' + m[1] + '.', data: { query: m[1] },
               action: { type: 'open_url', label: 'Search: ' + m[1], url: 'https://www.google.com/search?q=' + encodeURIComponent(m[1]) } };
    }

    // ---- greetings that don't need the model
    if (/^(?:hi|hello|hey|good (?:morning|afternoon|evening))$/.test(t)) {
      return { intent: 'greet', reply: 'Hello! What can I do for you?' };
    }
    if (/^(?:thanks|thank you|thank you so much|thanks a lot)$/.test(t)) {
      return { intent: 'thanks', reply: "You're welcome. Anything else?" };
    }

    // ---- everything else -> AI model
    return { intent: 'ai', reply: null, data: { prompt: String(raw).trim() } };
  }

  function messageIntent(kind, who, body, contacts) {
    who = who.trim();
    body = restoreCase((body || '').trim());
    var number = null, name = who;
    if (looksLikeNumber(who)) number = digitsOnly(wordsToDigits(who).replace(/\s+/g, ''));
    else {
      var c = findContact(who, contacts);
      if (!c || !c.phone) return { intent: kind, reply: "I don't have a number for " + titleCase(who) + '. Add it under Contacts.', needs: 'contact', data: { name: who } };
      number = digitsOnly(c.phone); name = c.name;
    }
    if (!body) return { intent: kind, reply: 'What should the message to ' + name + ' say?', needs: 'body', data: { to: name, number: number } };
    var url = kind === 'whatsapp'
      ? 'https://wa.me/' + number.replace(/^\+/, '') + '?text=' + encodeURIComponent(body)
      : 'sms:' + number + '?body=' + encodeURIComponent(body);
    var app = kind === 'whatsapp' ? 'WhatsApp' : 'text';
    return { intent: kind, reply: 'Opening a ' + app + ' to ' + name + ' saying: ' + body + '. Tap send to confirm.',
             data: { to: name, number: number, body: body },
             action: { type: kind, label: 'Send ' + (kind === 'whatsapp' ? 'WhatsApp' : 'SMS') + ' to ' + name, url: url } };
  }

  function emailIntent(t, contacts) {
    var to = null, toName = null, subject = '', body = '';
    var sm = t.match(/\b(?:subject|titled|with the subject)\s+(.+?)(?=\s+(?:saying|that says|body|message|and say)\b|$)/);
    if (sm) subject = sm[1];
    var bm = t.match(/\b(?:saying|that says|body|message|and say|telling (?:him|her|them))\s+(.+)$/);
    if (bm) body = bm[1];
    var am = t.match(/\babout\s+(.+?)(?=\s+(?:saying|that says|body|message)\b|$)/);
    if (!subject && am) subject = am[1];

    var head = t.replace(/\b(?:subject|titled|with the subject|about)\b.*$/, '').replace(/\b(?:saying|that says|body|message|and say)\b.*$/, '');
    var em = spokenToEmail(head) || spokenToEmail(t);
    if (em) { to = em; toName = em; }
    else {
      var wm = head.match(/\bto\s+(.+?)\s*$/) || head.match(/^(?:e-?mail|mail)\s+(.+?)\s*$/);
      if (wm) {
        var c = findContact(wm[1], contacts);
        if (c && c.email) { to = c.email; toName = c.name; }
        else return { intent: 'email', reply: "I don't have an email address for " + titleCase(wm[1]) + '. Add it under Contacts, or say the full address.', needs: 'contact', data: { name: wm[1] } };
      }
    }
    if (!to) return { intent: 'email', reply: 'Who should I send the email to?', needs: 'recipient' };
    subject = restoreCase(subject); body = restoreCase(body);
    if (!subject && body) subject = body.split(' ').slice(0, 6).join(' ');
    var url = 'mailto:' + to + '?subject=' + encodeURIComponent(subject ? subject.charAt(0).toUpperCase() + subject.slice(1) : 'Message from Bala-Gee') + '&body=' + encodeURIComponent(body);
    return { intent: 'email', reply: 'Drafting an email to ' + toName + (subject ? ' about ' + subject : '') + '. Tap send to confirm.',
             data: { to: to, subject: subject, body: body },
             action: { type: 'email', label: 'Send email to ' + toName, url: url } };
  }

  // ------------------------------------------------------ session machine
  /**
   * Session: the conversation loop.
   *   sleeping --"Hey Balagee"--> active --"stop session"--> sleeping
   * While active, every utterance is a command; no wake word needed.
   * idleTimeoutMs: 0 = stay active until told to stop (default).
   */
  function Session(opts) {
    opts = opts || {};
    this.state = 'sleeping';
    this.contacts = opts.contacts || [];
    this.idleTimeoutMs = opts.idleTimeoutMs || 0;
    this.lastActivity = 0;
    this.pending = null; // follow-up question context
    this.history = [];   // [{role, content}] for the AI model
    this.wakePhrases = opts.wakePhrases || []; // learned from the user's own voice
  }

  Session.prototype.tick = function (nowMs) {
    if (this.state === 'active' && this.idleTimeoutMs && nowMs - this.lastActivity > this.idleTimeoutMs) {
      this.state = 'sleeping'; this.pending = null;
      return { event: 'timeout', reply: 'Going to sleep. Say Hey Balagee when you need me.' };
    }
    return null;
  };

  /** Feed one final transcript. Returns {state, event, intent, reply, action, ai}. */
  Session.prototype.hear = function (transcript, now) {
    now = now || new Date();
    var nowMs = now.getTime();
    var to = this.tick(nowMs);
    var text = String(transcript || '').trim();

    if (this.state === 'sleeping') {
      var w = detectWake(text, this.wakePhrases);
      if (!w.woke) return { state: 'sleeping', event: 'ignored', reply: null, timeout: to };
      this.state = 'active'; this.lastActivity = nowMs; this.pending = null; this.history = [];
      if (!w.rest) {
        return { state: 'active', event: 'wake', reply: "Hi! I'm listening.", intent: 'wake' };
      }
      if (isStopCommand(w.rest)) {
        this.state = 'sleeping';
        return { state: 'sleeping', event: 'stop', intent: 'stop', reply: 'Okay, going back to sleep.' };
      }
      var r0 = this._command(w.rest, now);
      r0.event = 'wake+command';
      return r0;
    }

    // active
    this.lastActivity = nowMs;
    if (isStopCommand(text)) {
      this.state = 'sleeping'; this.pending = null; this.history = [];
      return { state: 'sleeping', event: 'stop', intent: 'stop', reply: 'Session ended. Say Hey Balagee when you need me.' };
    }
    // saying the wake word again mid-session is harmless
    var w2 = detectWake(text, this.wakePhrases);
    if (w2.woke) {
      if (!w2.rest) return { state: 'active', event: 'wake', intent: 'wake', reply: "Yes, I'm here." };
      text = w2.rest;
    }
    return this._command(text, now);
  };

  Session.prototype._command = function (text, now) {
    // follow-up answers ("What time should I set the alarm for?" -> "7 am")
    if (this.pending) {
      var p = this.pending; this.pending = null;
      var cancel = /^(?:cancel|never ?mind|forget it|no)$/.test(normalize(text));
      if (cancel) return { state: this.state, event: 'command', intent: 'cancel', reply: 'Okay, cancelled.' };
      if (p.needs === 'time') text = 'set an alarm for ' + text;
      else if (p.needs === 'duration') text = 'set a timer for ' + text;
      else if (p.needs === 'body' && p.intent === 'sms') text = 'text ' + p.data.to + ' saying ' + text;
      else if (p.needs === 'body' && p.intent === 'whatsapp') text = 'whatsapp ' + p.data.to + ' saying ' + text;
      else if (p.needs === 'recipient') text = 'send an email to ' + text;
    }
    var r = parseIntent(text, { now: now, contacts: this.contacts });
    if (r.needs && ['time', 'duration', 'body', 'recipient'].indexOf(r.needs) !== -1) this.pending = r;
    var out = { state: this.state, event: 'command', intent: r.intent, reply: r.reply, action: r.action || null, data: r.data || null };
    if (r.intent === 'ai') { out.ai = true; this.history.push({ role: 'user', content: text }); }
    return out;
  };

  /** Record the AI's answer so the next question has context. */
  Session.prototype.addAiReply = function (text) {
    this.history.push({ role: 'assistant', content: text });
    if (this.history.length > 20) this.history = this.history.slice(-20);
  };

  var SYSTEM_PROMPT =
    'You are Bala-Gee (pronounced Balaji), a friendly voice assistant on the user\'s phone. ' +
    'Your answer will be spoken aloud: reply in 1 to 3 short sentences, plain words, no markdown, no lists, no emojis. ' +
    'If the user asks for a phone action you cannot do, say which command to use (for example: "set an alarm for 7 am", "call Mom", "open YouTube").';

  return {
    normalize: normalize,
    wordsToDigits: wordsToDigits,
    detectWake: detectWake,
    soundKey: soundKey,
    isStopCommand: isStopCommand,
    parseIntent: parseIntent,
    parseClock: parseClock,
    parseDuration: parseDuration,
    formatDuration: formatDuration,
    formatTime: formatTime,
    formatDate: formatDate,
    spokenToEmail: spokenToEmail,
    findContact: findContact,
    findApp: findApp,
    APPS: APPS,
    Session: Session,
    SYSTEM_PROMPT: SYSTEM_PROMPT
  };
});
