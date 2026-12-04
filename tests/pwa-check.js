// Checks Chrome considers the app installable (manifest, icons, service worker).
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://localhost:8765/');
  await p.waitForFunction(() => navigator.serviceWorker.ready.then(() => true), null, { timeout: 10000 });
  const cdp = await p.context().newCDPSession(p);
  const m = await cdp.send('Page.getAppManifest');
  const inst = await cdp.send('Page.getInstallabilityErrors');
  const sw = await p.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()));
  console.log('manifest errors:', JSON.stringify(m.errors));
  console.log('installability errors:', JSON.stringify(inst.installabilityErrors));
  console.log('service worker registered:', sw, '| page errors:', errs.length);
  await b.close();
  process.exit(m.errors.length || inst.installabilityErrors.length || !sw || errs.length ? 1 : 0);
})();
