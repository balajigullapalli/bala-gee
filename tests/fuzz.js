// Robustness: throw 5,000 random / garbled utterances at the engine. Nothing may crash,
// and a sleeping session must never act without the wake word.
const B = require('../src/core.js');
const words = ('hey bala gee balaji call text email alarm timer open play stop session the at for to saying subject about ' +
  'mom dad 7 30 am pm : . @ dot com whatsapp youtube minutes hours a an half quarter past what time day is today ' +
  'please cancel never mind goodbye bye that is all ? ! , 999999999 +91 ¿ ñ 😀 \' "').split(' ');
let crashes = 0, falseWakes = 0, actionsWhileAsleep = 0, n = 5000;
for (let i = 0; i < n; i++) {
  const len = 1 + Math.floor(Math.random() * 12);
  const u = Array.from({ length: len }, () => words[Math.floor(Math.random() * words.length)]).join(' ');
  try {
    const s = new B.Session({ contacts: [{ name: 'Mom', phone: '123', email: 'm@x.com' }] });
    const r = s.hear(u);
    if (r.event !== 'ignored' && !B.detectWake(u).woke) falseWakes++;
    if (r.action && !B.detectWake(u).woke) actionsWhileAsleep++;
    s.hear('hey balagee'); s.hear(u); s.hear(u);
    B.parseIntent(u, {});
  } catch (e) { crashes++; if (crashes < 4) console.log('CRASH on:', JSON.stringify(u), e.message); }
}
console.log(`fuzz: ${n} utterances, crashes=${crashes}, woke-without-wake-word=${falseWakes}, actions-while-asleep=${actionsWhileAsleep}`);
process.exit(crashes || falseWakes || actionsWhileAsleep ? 1 : 0);
