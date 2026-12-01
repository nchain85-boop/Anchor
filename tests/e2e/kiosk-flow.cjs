// End-to-end wall-tablet flow: pairing via Cloud Functions, 1280x800 zero-scroll dashboard,
// live sync latency phone<->tablet, presence/chores/pet log from the wall, next-bill trigger
// with amount masking, idle screensaver, 1920x1080 layout, and remote unpairing.
// Needs `npm run emulators` (auth, firestore, functions) and
// `VITE_USE_EMULATORS=true npm run dev -- --port 5173`. Usage: npm run test:e2e:kiosk [-- <screenshot dir>]
const path = require('node:path');
const { chromium } = require('playwright');
const SHOTS = process.argv[2] || require('node:os').tmpdir();
const BASE = 'http://localhost:5173';
const log = (...a) => console.log('•', ...a);
const errors = [];

// Admin SDK against the emulator, to seed data the UI can't create until Milestone 5.
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
const fnRequire = require('node:module').createRequire(path.join(__dirname, '../../functions/package.json'));
const { initializeApp } = fnRequire('firebase-admin/app');
const { getFirestore } = fnRequire('firebase-admin/firestore');
initializeApp({ projectId: 'demo-anchor' });
const adminDb = getFirestore();

async function newPage(browser, name, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name} PAGE ERROR ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebChannelConnection|net::ERR|permission-denied|Missing or insufficient permissions|404|Failed to load resource/.test(m.text())) errors.push(`${name} CONSOLE ${m.text().slice(0, 200)}`); });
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
async function zeroScroll(page, label) {
  const o = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
  }));
  if (o.x > 0 || o.y > 0) throw new Error(`${label}: page scrolls (${o.x}px x, ${o.y}px y)`);
  log(`${label}: zero-scroll ✓`);
}
async function typeCode(tablet, code) {
  for (const d of code) await tablet.getByRole('button', { name: d, exact: true }).click();
}
/** Record (epoch ms) when `text` first appears/disappears inside `selector` on `page`. */
async function watchText(page, selector, text, appear = true) {
  await page.evaluate(({ selector, text, appear }) => {
    window.__seenAt = undefined;
    const check = () => {
      const has = [...document.querySelectorAll(selector)].some((el) => el.textContent.includes(text));
      if (has === appear && window.__seenAt === undefined) window.__seenAt = Date.now();
    };
    new MutationObserver(check).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, { selector, text, appear });
  return async () => {
    await page.waitForFunction(() => window.__seenAt !== undefined, null, { timeout: 15000 });
    return page.evaluate(() => window.__seenAt);
  };
}

let pages = [];
(async () => {
  const browser = await chromium.launch();
  const stamp = Date.now();
  const alex = await newPage(browser, 'alex', { width: 390, height: 844 });
  const sam = await newPage(browser, 'sam', { width: 390, height: 844 });
  const tablet = await newPage(browser, 'tablet', { width: 1280, height: 800 });
  pages = [['alex', alex], ['sam', sam], ['tablet', tablet]];

  // ---- Family household with two people
  await signUp(alex, 'Alex', `alex${stamp}@example.com`);
  await alex.getByLabel('Household name').fill('42 Oak Avenue');
  await alex.getByText('Family', { exact: true }).click();
  await alex.getByRole('button', { name: 'Create household' }).click();
  await alex.waitForURL('**/m/home');
  await alex.getByLabel('Settings').click();
  const code = (await alex.getByTestId('invite-code').textContent()).trim();
  await signUp(sam, 'Sam', `sam${stamp}@example.com`);
  await sam.goto(`${BASE}/onboarding?code=${code}`);
  await sam.getByRole('button', { name: 'Find household' }).click();
  await sam.getByRole('button', { name: 'Join 42 Oak Avenue' }).click();
  await sam.waitForURL('**/m/home');
  const pid = (await adminDb.collection('inviteCodes').doc(code).get()).get('propertyId');
  log('family household ready');

  // ---- Tablet: setup screen, wrong code
  await tablet.goto(BASE + '/kiosk');
  await tablet.waitForURL('**/kiosk/setup');
  await tablet.screenshot({ path: `${SHOTS}/m4-setup.png` });
  await typeCode(tablet, '000000');
  await tablet.getByText('That code is wrong or has expired').waitFor();
  log('tablet: unpaired /kiosk → /kiosk/setup; wrong code rejected');

  // ---- Pair from Alex's phone
  await alex.getByRole('button', { name: 'Pair a wall tablet' }).click();
  const pairing = (await alex.getByTestId('pairing-code').textContent()).trim();
  await alex.getByText(/Expires in \d:\d\d/).waitFor();
  await alex.screenshot({ path: `${SHOTS}/m4-pair-sheet.png` });
  await typeCode(tablet, pairing);
  await tablet.waitForURL('**/kiosk');
  await tablet.getByTestId('kiosk').waitFor();
  await tablet.getByText('42 Oak Avenue', { exact: true }).waitFor();
  log(`paired with code ${pairing}; tablet shows dashboard`);
  if (!(await adminDb.doc(`kioskPairings/${pairing}`).get()).exists) log('pairing code consumed (single use) ✓');
  else throw new Error('pairing code should be deleted');
  await alex.getByRole('button', { name: 'Close' }).last().click();
  await alex.getByTestId('paired-tablet').waitFor();
  log('Alex sees the tablet under "Paired tablets"');

  await tablet.getByTestId('presence-pill').nth(1).waitFor();
  await tablet.getByRole('button', { name: 'Mark Take out the bins done' }).waitFor();
  await zeroScroll(tablet, '1280x800 dashboard');
  if (await tablet.getByTestId('kiosk-bill').count()) throw new Error('family kiosk should hide the bill by default');
  log('family default: no bill card on the wall');

  // ---- Live latency: phone → tablet
  await alex.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Shopping' }).click();
  const ITEMS = ['Oat milk', 'Rye bread', 'Almonds'];
  for (let run = 1; run <= 3; run++) {
    const item = ITEMS[run - 1];
    const seen = await watchText(tablet, '[data-testid="kiosk-item"]', item);
    await alex.getByLabel('Add or search items').fill(item);
    const t0 = await alex.evaluate(() => Date.now());
    await alex.getByRole('button', { name: 'Add item' }).click();
    log(`phone → tablet run ${run}: ${(await seen()) - t0} ms`);
  }
  // ---- tablet → phone
  for (let run = 1; run <= 3; run++) {
    const item = ITEMS[run - 1];
    const seen = await watchText(alex, 'section[aria-label] [data-testid="shopping-item"]', item, false);
    const t0 = await tablet.evaluate(() => Date.now());
    await tablet.getByRole('button', { name: `Tick off ${item}` }).click();
    log(`tablet → phone run ${run}: ${(await seen()) - t0} ms`);
  }
  await tablet.getByRole('button', { name: 'Bin Bags' }).click();
  await alex.locator('section[aria-label="Household"]').getByText('Bin Bags').waitFor();
  log('tablet staple chip re-added Bin Bags on the phone');

  // ---- Presence from the wall
  await tablet.getByRole('button', { name: /^Sam:/ }).click();
  await tablet.getByRole('dialog').getByRole('button', { name: 'Out' }).click();
  await alex.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await alex.getByTestId('member-list').locator('li', { hasText: 'Sam' }).getByText('Out').waitFor();
  log('wall set Sam → Out; Alex’s phone shows it');

  // ---- Pet log from the wall
  await tablet.getByRole('button', { name: 'Log fed now by Sam' }).click();
  await alex.getByTestId('pet-log').getByText(/Fed at \d\d:\d\d by Sam/).waitFor();
  log('wall pet log "Fed by Sam" reached the phone');

  // ---- Chore from the wall (one tap as assignee, then undo window)
  await tablet.getByRole('button', { name: 'Mark Take out the bins done' }).click();
  await tablet.getByText('Take out the bins — done by Alex').waitFor();
  await tablet.screenshot({ path: `${SHOTS}/m4-kiosk-1280.png` });
  await alex.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Chores' }).click();
  await alex.getByRole('tab', { name: 'Done' }).click();
  await alex.getByText('Take out the bins').waitFor({ timeout: 15000 });
  log('wall completed bins as Alex; recorded after the undo window');

  // ---- Next bill via Cloud Function trigger
  await alex.getByLabel('Settings').click();
  await alex.getByRole('button', { name: 'Next bill alert' }).click();
  await adminDb.doc(`properties/${pid}/utilities/u1`).set({
    id: 'u1', name: 'Octopus Energy', category: 'electricity', billingCycle: 'monthly',
    nextDueDate: Date.now() + 4 * 86400000, estimatedAmount: 82.5, autoPay: true, meterReadings: [],
  });
  await tablet.getByTestId('kiosk-bill').getByText('Octopus Energy').waitFor({ timeout: 20000 });
  await tablet.getByTestId('kiosk-bill').getByText('due in 4 days').waitFor();
  if (await tablet.getByTestId('kiosk-bill').getByText(/82\.50/).count()) throw new Error('amount should be masked');
  log('utility write → function → wall shows "Octopus Energy · due in 4 days" with amount hidden');
  await alex.getByText('Hide money amounts').click();
  const amount = tablet.getByTestId('kiosk-bill').getByText(/82\.50/);
  await amount.waitFor({ timeout: 20000 });
  log(`unmasking on the phone → function → wall shows ${await amount.textContent()}`);
  await alex.getByText('Hide money amounts').click();
  await amount.waitFor({ state: 'detached', timeout: 20000 });
  log('re-masking hides it again');

  // ---- Idle screensaver
  await adminDb.doc(`properties/${pid}`).update({ 'kioskSettings.idleScreensaverSeconds': 10 });
  await tablet.getByTestId('idle-overlay').waitFor({ timeout: 25000 });
  await tablet.screenshot({ path: `${SHOTS}/m4-idle.png` });
  log('idle: ambient clock overlay after 10 s without touch');
  await tablet.getByTestId('idle-overlay').click();
  await tablet.getByTestId('idle-overlay').waitFor({ state: 'detached' });
  log('idle: tap dismissed it');
  const wake = await tablet.evaluate(() => 'wakeLock' in navigator);
  log(`wake lock API available in this browser: ${wake}`);
  await adminDb.doc(`properties/${pid}`).update({ 'kioskSettings.idleScreensaverSeconds': 120 });

  // ---- 1920x1080
  await tablet.setViewportSize({ width: 1920, height: 1080 });
  await tablet.waitForTimeout(300);
  await zeroScroll(tablet, '1920x1080 dashboard');
  await tablet.screenshot({ path: `${SHOTS}/m4-kiosk-1920.png` });

  // ---- Unpair remotely
  await alex.getByRole('button', { name: 'Unpair' }).click();
  await alex.getByTestId('paired-tablet').waitFor({ state: 'detached' });
  const t0 = Date.now();
  await tablet.getByText('This tablet isn’t paired any more').waitFor({ timeout: 20000 });
  log(`unpaired from phone → tablet locked out live (${Date.now() - t0} ms, no reload)`);
  await tablet.reload();
  await tablet.getByText('This tablet isn’t paired any more').waitFor({ timeout: 20000 });
  log('…and stays locked out after a reload');

  await browser.close();
  if (errors.length) { console.log(errors.join('\n')); throw new Error(`${errors.length} browser errors`); }
  console.log('E2E KIOSK PASSED');
  process.exit(0);
})().catch(async (e) => {
  console.error('E2E FAILED', e.message.split('\n').slice(0, 3).join(' | '));
  for (const [n, p] of pages) { console.log(n, p.url()); await p.screenshot({ path: `${SHOTS}/fail-${n}.png` }).catch(() => {}); }
  console.log(errors.join('\n'));
  process.exit(1);
});
