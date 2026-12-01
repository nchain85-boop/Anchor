// End-to-end Milestone 5 flow: bills, meter readings, expenses & settle-up; smart-home
// bridge against a mock Home Assistant; incoming webhook presence/state; guest limits;
// wall tiles; scheduled maintenance. Needs `npm run emulators` + dev server on :5173.
// Usage: npm run test:e2e:m5 [-- <screenshot dir>]
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const SHOTS = process.argv[2] || require('node:os').tmpdir();
const BASE = 'http://localhost:5173';
const log = (...a) => console.log('•', ...a);
const errors = [];

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
const fnRequire = require('node:module').createRequire(path.join(__dirname, '../../functions/package.json'));
const { initializeApp } = fnRequire('firebase-admin/app');
const { getFirestore } = fnRequire('firebase-admin/firestore');
initializeApp({ projectId: 'demo-anchor' });
const adminDb = getFirestore();

// ---- mock Home Assistant
const HA_TOKEN = 'test-ha-token';
const haCalls = [];
const ha = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    haCalls.push({ path: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
    if (req.headers.authorization !== `Bearer ${HA_TOKEN}`) { res.writeHead(401).end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
  });
});

async function newPage(browser, name, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name} PAGE ERROR ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebChannelConnection|net::ERR|Failed to load resource|permission-denied|insufficient permissions/.test(m.text())) errors.push(`${name} CONSOLE ${m.text().slice(0, 200)}`); });
  page.on('dialog', (d) => d.accept());
  return page;
}
async function signUp(page, name, email) {
  await page.goto(BASE + '/');
  await page.waitForURL('**/onboarding');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByText(`Hi ${name}`).waitFor();
}
async function join(page, code, house) {
  await page.goto(`${BASE}/onboarding?code=${code}`);
  await page.getByRole('button', { name: 'Find household' }).click();
  await page.getByRole('button', { name: `Join ${house}` }).click();
  await page.waitForURL('**/m/home');
}
const nav = (page, name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click();
async function noOverflow(page, label) {
  const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (o > 0) throw new Error(`${label}: horizontal overflow ${o}px`);
}
async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}
async function postWebhook(url, secret, body) {
  const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let pages = [];
(async () => {
  await new Promise((r) => ha.listen(18123, '127.0.0.1', r));
  const browser = await chromium.launch();
  const stamp = Date.now();
  const alex = await newPage(browser, 'alex');
  const sam = await newPage(browser, 'sam');
  const riley = await newPage(browser, 'riley');
  pages = [['alex', alex], ['sam', sam], ['riley', riley]];

  // ---- Housemates: Alex (admin), Sam (member), Riley (→ guest)
  await signUp(alex, 'Alex', `alex${stamp}@example.com`);
  await alex.getByLabel('Household name').fill('Flat 3B');
  await alex.getByText('Housemates', { exact: true }).click();
  await alex.getByRole('button', { name: 'Create household' }).click();
  await alex.waitForURL('**/m/home');
  await alex.getByLabel('Settings').click();
  const code = (await alex.getByTestId('invite-code').textContent()).trim();
  const pid = (await adminDb.doc(`inviteCodes/${code}`).get()).get('propertyId');
  await signUp(sam, 'Sam', `sam${stamp}@example.com`);
  await join(sam, code, 'Flat 3B');
  await signUp(riley, 'Riley', `riley${stamp}@example.com`);
  await join(riley, code, 'Flat 3B');
  await alex.getByLabel('Role for Riley').selectOption('guest');
  log('household: Alex admin, Sam member, Riley guest');

  // ---- Bills & meter readings
  await nav(alex, 'House & Bills');
  await alex.getByRole('button', { name: 'Add a bill' }).click();
  const dlg = alex.getByRole('dialog');
  await dlg.getByLabel('Bill name').fill('Octopus Energy');
  await dlg.getByLabel('Estimated amount').fill('90');
  await dlg.getByRole('button', { name: 'Add bill' }).click();
  await alex.getByTestId('bill-row').filter({ hasText: 'Octopus Energy' }).getByText(/90\.00/).waitFor();
  log('bill added');
  await alex.getByTestId('bill-row').filter({ hasText: 'Octopus Energy' }).click();
  await dlg.getByLabel('Meter reading').fill('1000');
  await dlg.getByRole('button', { name: 'Log' }).click();
  await dlg.getByTestId('meter-history').getByText('1000 kWh').waitFor();
  await alex.waitForTimeout(1100); // distinct timestamps
  await dlg.getByLabel('Meter reading').fill('1100');
  await dlg.getByRole('button', { name: 'Log' }).click();
  await dlg.getByTestId('meter-history').getByText('+100 kWh').waitFor();
  await dlg.getByLabel('Meter reading').fill('900');
  await dlg.getByRole('button', { name: 'Log' }).click();
  await dlg.getByText('lower than the last reading (1100)').waitFor();
  log('meter readings: history with +100 kWh, lower reading rejected');
  await alex.screenshot({ path: `${SHOTS}/m5-bill-sheet.png` });
  const dueBefore = (await adminDb.doc(`properties/${pid}`).collection('utilities').get()).docs[0].get('nextDueDate');
  await dlg.getByRole('button', { name: 'Mark this bill paid' }).click();
  await alex.getByText('Paid — split between 2').waitFor();
  const dueAfter = await until(async () => {
    const d = (await adminDb.collection(`properties/${pid}/utilities`).get()).docs[0].get('nextDueDate');
    return d > dueBefore + 27 * 86400000 ? d : null;
  }, 'due date advanced a month');
  log(`mark paid: due date advanced ${Math.round((dueAfter - dueBefore) / 86400000)} days; bill split between Alex & Sam (guest excluded)`);

  // ---- Expenses & settle up
  await nav(sam, 'House & Bills');
  await sam.getByRole('tab', { name: 'Expenses' }).click();
  await sam.getByTestId('expense-row').filter({ hasText: 'Octopus Energy' }).waitFor();
  await sam.getByRole('button', { name: 'Add an expense' }).click();
  await sam.getByRole('dialog').getByLabel('Expense title').fill('Big shop');
  await sam.getByRole('dialog').getByLabel('Amount').fill('60');
  await sam.getByRole('dialog').getByRole('button', { name: 'Add expense' }).click();
  await sam.getByTestId('expense-row').filter({ hasText: 'Big shop' }).waitFor();
  await sam.getByRole('tab', { name: 'Settle up' }).click();
  await sam.getByTestId('my-balance').getByText(/You owe .*15\.00/).waitFor();
  await sam.getByTestId('transfers').getByText(/15\.00/).waitFor();
  log('balances: Alex paid 90 (45 each), Sam paid 60 (30 each) → Sam owes Alex 15.00 in one transfer');
  await sam.screenshot({ path: `${SHOTS}/m5-settle.png`, fullPage: true });
  await noOverflow(sam, 'settle up');
  await sam.getByRole('button', { name: 'Mark paid' }).click();
  await sam.getByText('Everyone’s square 🎉').waitFor();
  await sam.getByRole('tab', { name: 'Expenses' }).click();
  await sam.getByText('No open expenses.').waitFor();
  await sam.getByText(/Settled history · 3/).waitFor();
  log('settle up: one tap → everyone square, all expenses archived to history');

  // ---- Guest limits
  await nav(riley, 'House & Bills');
  await riley.getByText('managed by the household admins').waitFor();
  log('guest: finances locked');

  // ---- Smart-home bridge & tiles
  await nav(alex, 'Home');
  await alex.getByLabel('Settings').click();
  await alex.getByLabel('Bridge URL').fill('http://127.0.0.1:18123');
  await alex.getByLabel('Home Assistant token').fill(HA_TOKEN);
  await alex.getByRole('button', { name: 'Save bridge' }).click();
  await alex.getByText('Connected to Home Assistant.').waitFor();
  if ((await adminDb.doc(`properties/${pid}/privateConfig/smartHome`).get()).get('longLivedToken') !== HA_TOKEN) throw new Error('token not stored');
  log('bridge saved server-side (token never returned to the client)');
  const addTile = async (name, kind, entityId, guest) => {
    await alex.getByRole('button', { name: 'Add a tile' }).click();
    const d = alex.getByRole('dialog');
    await d.getByLabel('Device name').fill(name);
    await d.getByLabel('Kind').selectOption(kind);
    await d.getByLabel('Home Assistant entity id').fill(entityId);
    const box = d.getByLabel('Guests can use this');
    if ((await box.isChecked()) !== guest) await box.click();
    await d.getByRole('button', { name: 'Add device' }).click();
    await alex.getByText(entityId).waitFor();
  };
  await addTile('Living Room Lights', 'light', 'light.living_room', true);
  await addTile('Front Door', 'lock', 'lock.front_door', false);
  await addTile('Movie Night', 'scene', 'scene.movie_night', true);
  await alex.screenshot({ path: `${SHOTS}/m5-smart-settings.png`, fullPage: true });

  await nav(alex, 'Home');
  await alex.getByRole('button', { name: /Living Room Lights: Off/ }).click();
  await alex.getByRole('button', { name: /Living Room Lights: On/ }).waitFor();
  const lightCall = haCalls.find((c) => c.path === '/api/services/light/toggle');
  if (!lightCall || lightCall.auth !== `Bearer ${HA_TOKEN}` || lightCall.body.entity_id !== 'light.living_room') throw new Error(`bad HA call ${JSON.stringify(haCalls)}`);
  log('tap tile → HA POST /api/services/light/toggle {entity_id: light.living_room} with Bearer token; tile shows On');
  await alex.getByRole('button', { name: /Front Door: Locked/ }).click();
  await alex.getByRole('button', { name: /Front Door: Unlocked/ }).waitFor();
  if (!haCalls.some((c) => c.path === '/api/services/lock/unlock')) throw new Error('no unlock call');
  log('lock tile → lock/unlock');
  await alex.screenshot({ path: `${SHOTS}/m5-home-tiles.png`, fullPage: true });

  await riley.reload();
  await nav(riley, 'Home');
  await riley.getByRole('button', { name: /Movie Night/ }).waitFor();
  if (await riley.getByRole('button', { name: /Front Door/ }).count()) throw new Error('guest should not see the lock');
  await riley.getByRole('button', { name: /Movie Night/ }).click();
  await riley.getByText('Movie Night started').waitFor();
  if (!haCalls.some((c) => c.path === '/api/services/scene/turn_on')) throw new Error('no scene call');
  log('guest sees guest-accessible tiles only (no Front Door) and can run Movie Night');

  // ---- Incoming webhook
  await alex.getByLabel('Settings').click();
  await alex.getByRole('button', { name: 'Create secret' }).click();
  const secret = (await alex.getByTestId('webhook-secret').textContent()).trim();
  const hookUrl = (await alex.getByTestId('webhook-url').textContent()).trim().replace('localhost', '127.0.0.1');
  log(`webhook secret created (${secret.slice(0, 8)}…), url ${hookUrl.replace(/propertyId=.*/, 'propertyId=…')}`);
  const samUid = (await adminDb.collection(`properties/${pid}/members`).where('displayName', '==', 'Sam').get()).docs[0].id;

  let r = await postWebhook(hookUrl, 'wrong', { type: 'presence', memberUid: samUid, status: 'away' });
  if (r.status !== 401) throw new Error(`expected 401, got ${r.status}`);
  r = await fetch(hookUrl);
  if (r.status !== 405) throw new Error(`expected 405, got ${r.status}`);
  r = await postWebhook(hookUrl, secret, { type: 'presence', status: 'away' });
  if (r.status !== 400) throw new Error(`expected 400, got ${r.status}`);
  log('webhook: bad secret 401, GET 405, bad payload 400');

  r = await postWebhook(hookUrl, secret, { type: 'presence', memberUid: samUid, status: 'away' });
  if (r.json?.applied !== false || r.json.reason !== 'manual_override_window') throw new Error(`expected anti-flap rejection: ${JSON.stringify(r.json)}`);
  log('webhook within 15 min of Sam’s manual status → ignored (manual_override_window)');

  // Backdate Sam's manual update past the 15-minute window, then map a device id.
  await adminDb.doc(`properties/${pid}/members/${samUid}`).update({ 'presence.updatedAt': Date.now() - 20 * 60000 });
  await sam.getByLabel('Settings').click();
  await sam.getByLabel('Phone Wi-Fi id for automatic home/away').fill('AA:BB:CC:DD:EE:FF');
  await sam.getByRole('button', { name: 'Save profile' }).click();
  await alex.waitForTimeout(1000);
  r = await postWebhook(hookUrl, secret, { type: 'presence', deviceIdentifier: 'aa:bb:cc:dd:ee:ff', status: 'not_home' });
  if (r.json?.applied !== true || r.json.memberUid !== samUid) throw new Error(`expected applied: ${JSON.stringify(r.json)}`);
  await nav(alex, 'Home');
  await alex.getByTestId('member-list').locator('li', { hasText: 'Sam' }).getByText('Out').waitFor();
  const samPresence = (await adminDb.doc(`properties/${pid}/members/${samUid}`).get()).get('presence');
  if (samPresence.source !== 'wifi_webhook' || Math.abs(samPresence.expiresAt - Date.now() - 24 * 3600e3) > 60000) throw new Error('presence not automated 24h');
  log('router webhook by device id ("not_home") → Sam Out on Alex’s phone, 24 h expiry, source wifi_webhook');

  r = await postWebhook(hookUrl, secret, { type: 'entity_state', entityId: 'light.living_room', state: 'off' });
  if (r.json?.updated !== 1) throw new Error(JSON.stringify(r.json));
  await alex.getByRole('button', { name: /Living Room Lights: Off/ }).waitFor();
  log('HA entity_state webhook → tile back to Off');

  // ---- Wall tablet tiles
  const tablet = await newPage(browser, 'tablet', { width: 1280, height: 800 });
  pages.push(['tablet', tablet]);
  await alex.getByLabel('Settings').click();
  await alex.getByRole('button', { name: 'Pair a wall tablet' }).click();
  const pairing = (await alex.getByTestId('pairing-code').textContent()).trim();
  await tablet.goto(BASE + '/kiosk/setup');
  for (const d of pairing) await tablet.getByRole('button', { name: d, exact: true }).click();
  await tablet.getByTestId('kiosk').waitFor();
  await tablet.getByRole('region', { name: 'Home controls' }).waitFor();
  const before = haCalls.length;
  await tablet.getByRole('button', { name: /Movie Night/ }).click();
  await tablet.getByText('Movie Night started').waitFor();
  if (haCalls.length !== before + 1) throw new Error('kiosk scene call missing');
  const o = await tablet.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
  if (o > 0) throw new Error(`kiosk scrolls ${o}px`);
  await tablet.getByRole('button', { name: 'Close' }).count();
  await tablet.waitForTimeout(4500);
  await tablet.screenshot({ path: `${SHOTS}/m5-kiosk.png` });
  log('wall: Home controls panel; Movie Night via kiosk token works; still zero-scroll');

  // ---- Scheduled maintenance (run the real function code against the emulator)
  const { runMaintenance } = require(path.join(__dirname, '../../functions/lib/scheduled.js'));
  const rileyUid = (await adminDb.collection(`properties/${pid}/members`).where('displayName', '==', 'Riley').get()).docs[0].id;
  await adminDb.doc(`properties/${pid}/members/${rileyUid}`).update({ 'presence.status': 'home', 'presence.expiresAt': Date.now() - 1000 });
  const dish = (await adminDb.collection(`properties/${pid}/chores`).where('title', '==', 'Run the dishwasher').get()).docs[0];
  await dish.ref.update({ dueAt: Date.now() - 3 * 86400000 });
  await adminDb.doc('kioskPairings/111111').set({ code: '111111', propertyId: pid, createdByUid: 'x', expiresAt: Date.now() - 1 });
  const report = await runMaintenance(adminDb, Date.now());
  const riley2 = (await adminDb.doc(`properties/${pid}/members/${rileyUid}`).get()).get('presence');
  const dish2 = (await dish.ref.get()).get('dueAt');
  if (riley2.status !== 'unknown' || riley2.source !== 'system_expiry') throw new Error('presence not expired');
  if (!(dish2 > Date.now() - 86400000)) throw new Error('chore not rolled over');
  if ((await adminDb.doc('kioskPairings/111111').get()).exists) throw new Error('pairing not cleaned');
  log(`maintenance: ${JSON.stringify(report)} — stale presence → unknown, missed daily chore rolled to today, expired code deleted`);

  await browser.close();
  ha.close();
  if (errors.length) { console.log(errors.join('\n')); throw new Error(`${errors.length} browser errors`); }
  console.log('E2E M5 PASSED');
  process.exit(0);
})().catch(async (e) => {
  console.error('E2E FAILED', e.message.split('\n').slice(0, 3).join(' | '));
  for (const [n, p] of pages) { console.log(n, p.url()); await p.screenshot({ path: `${SHOTS}/fail-${n}.png` }).catch(() => {}); }
  console.log(errors.join('\n'));
  process.exit(1);
});
