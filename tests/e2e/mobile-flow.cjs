// End-to-end mobile flow (two phones, 390x844): onboarding, presence, pet log,
// shopping incl. offline tick-off + reconnect sync, chores rotation/undo/editor.
// Needs `npm run emulators` and `VITE_USE_EMULATORS=true npm run dev -- --port 5173` running.
// Usage: npm run test:e2e [-- <screenshot dir>]
const { chromium } = require('playwright');
const SHOTS = process.argv[2] || require('node:os').tmpdir();
const BASE = 'http://localhost:5173';
const log = (...a) => console.log('•', ...a);
const errors = [];

async function phone(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name} PAGE ERROR ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebChannelConnection|ERR_INTERNET_DISCONNECTED|Could not reach Cloud Firestore|net::ERR/.test(m.text())) errors.push(`${name} CONSOLE ${m.text().slice(0, 200)}`); });
  return { ctx, page };
}
async function noOverflow(page, label) {
  const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (o > 0) throw new Error(`${label}: horizontal overflow ${o}px`);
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
const tab = (page, name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();
const activeItem = (page, name) => page.locator('section[aria-label] [data-testid="shopping-item"]', { hasText: name });

let pages = [];
(async () => {
  const browser = await chromium.launch();
  const stamp = Date.now();
  const { page: alex } = await phone(browser, 'alex');
  const { page: sam, ctx: samCtx } = await phone(browser, 'sam');
  pages = [['alex', alex], ['sam', sam]];

  // ---- setup: Housemates household, Sam joins
  await signUp(alex, 'Alex', `alex${stamp}@example.com`);
  await alex.getByLabel('Household name').fill('Flat 3B');
  await alex.getByText('Housemates', { exact: true }).click();
  await alex.getByRole('button', { name: 'Create household' }).click();
  await alex.waitForURL('**/m/home');
  await tab(alex, 'Settings').catch(() => alex.getByLabel('Settings').click());
  await alex.waitForURL('**/m/settings');
  const code = (await alex.getByTestId('invite-code').textContent()).trim();
  await signUp(sam, 'Sam', `sam${stamp}@example.com`);
  await sam.goto(`${BASE}/onboarding?code=${code}`);
  await sam.getByRole('button', { name: 'Find household' }).click();
  await sam.getByRole('button', { name: 'Join Flat 3B' }).click();
  await sam.waitForURL('**/m/home');
  log('housemates household set up; Sam joined via invite link');
  await alex.screenshot({ path: `${SHOTS}/m3-settings.png`, fullPage: true });
  await noOverflow(alex, 'settings');

  // ---- presence
  await tab(alex, 'Home');
  await alex.getByRole('button', { name: 'Heading Out' }).click();
  await alex.getByRole('button', { name: '2 h' }).click();
  await alex.getByLabel('Status note').fill('Back at 7pm');
  await alex.getByRole('button', { name: 'Save' }).click();
  const samAlexRow = sam.getByTestId('member-list').locator('li', { hasText: 'Alex' });
  await samAlexRow.getByText('Out').waitFor();
  await samAlexRow.getByText('Back at 7pm').waitFor();
  log('presence: Alex "Heading Out · Back at 7pm" visible on Sam’s phone');
  const until = await alex.locator('section[aria-labelledby="my-status"] p').first().textContent();
  const expected = await alex.evaluate(() => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Date.now() + 2 * 3600e3));
  const [eh, em] = expected.split(':').map(Number);
  const [gh, gm] = until.match(/(\d\d):(\d\d)/).slice(1).map(Number);
  if (Math.abs((gh * 60 + gm) - (eh * 60 + em)) > 2) throw new Error(`note save reset expiry: ${until}, expected ~${expected}`);
  log(`presence: note kept the 2 h expiry (${until})`);

  // ---- pet log
  await alex.getByRole('button', { name: 'Log fed now' }).click();
  await sam.getByTestId('pet-log').getByText(/Fed at \d\d:\d\d by Alex/).waitFor();
  log('pet log: "Log fed now" synced to Sam');
  await alex.screenshot({ path: `${SHOTS}/m3-home.png`, fullPage: true });
  await noOverflow(alex, 'home');

  // ---- shopping
  await tab(alex, 'Shopping');
  await alex.getByLabel('Add or search items').fill('2L oat milk');
  await alex.getByRole('button', { name: 'Add item' }).click();
  await alex.getByLabel('Add or search items').fill('bananas');
  await alex.getByRole('button', { name: 'Add item' }).click();
  await alex.getByRole('button', { name: 'Bread' }).click(); // staple re-add pill
  await activeItem(alex, 'Oat milk').getByText('2L').waitFor();
  await alex.locator('section[aria-label="Dairy & Fridge"]').getByText('Oat milk').waitFor();
  await alex.locator('section[aria-label="Fruit & Veg"]').getByText('Bananas').waitFor();
  await alex.locator('section[aria-label="Bakery"]').getByText('Bread').waitFor();
  log('shopping: quick-add parsed qty + aisle, staple re-added');
  await tab(sam, 'Shopping');
  await activeItem(sam, 'Oat milk').waitFor();

  // ---- offline tick-off
  await samCtx.setOffline(true);
  await sam.getByTestId('offline-banner').waitFor();
  await sam.getByRole('button', { name: 'Tick off Oat milk' }).click();
  await sam.getByRole('button', { name: 'Tick off Bananas' }).click();
  await activeItem(sam, 'Oat milk').waitFor({ state: 'detached' });
  await sam.getByTestId('offline-banner').getByText('2 waiting').waitFor();
  log('offline: Sam ticked 2 items; UI updated instantly, banner shows 2 waiting');
  await sam.getByRole('button', { name: /In the basket/ }).click();
  await sam.screenshot({ path: `${SHOTS}/m3-shopping-offline.png`, fullPage: true });
  await noOverflow(sam, 'shopping offline');
  await alex.waitForTimeout(2000);
  if ((await activeItem(alex, 'Oat milk').count()) !== 1) throw new Error('Alex should still see Oat milk while Sam is offline');
  log('offline: Alex still sees the items (not synced yet)');
  await samCtx.setOffline(false);
  const t0 = Date.now();
  await activeItem(alex, 'Oat milk').waitFor({ state: 'detached', timeout: 30000 });
  await activeItem(alex, 'Bananas').waitFor({ state: 'detached', timeout: 30000 });
  log(`reconnect: Sam’s offline tick-offs reached Alex ${Date.now() - t0}ms after reconnecting`);
  await sam.getByTestId('offline-banner').waitFor({ state: 'detached', timeout: 30000 });
  log('reconnect: Sam’s banner cleared once synced');

  // ---- chores: add Sam to rotation, complete, rotate
  await tab(alex, 'Chores');
  await alex.getByRole('tab', { name: 'Mine' }).waitFor();
  const bins = alex.getByTestId('chore-card').filter({ hasText: 'Take out the bins' });
  await bins.getByRole('button').first().click(); // open editor
  await alex.getByRole('dialog').getByRole('button', { name: 'Sam', exact: true }).click();
  await alex.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  await alex.getByTestId('chore-card').filter({ hasText: 'Take out the bins' }).getByText('→ Sam').waitFor();
  log('chores: Sam added to bins rotation (shows "→ Sam")');
  await alex.screenshot({ path: `${SHOTS}/m3-chores.png`, fullPage: true });
  await noOverflow(alex, 'chores');
  await alex.getByRole('button', { name: 'Mark Take out the bins done' }).click();
  await alex.getByText(/Done! Next: Sam/).waitFor();
  log('chores: completed bins → toast "Done! Next: Sam"');
  await tab(sam, 'Chores');
  await sam.getByTestId('chore-card').filter({ hasText: 'Take out the bins' }).waitFor({ timeout: 15000 });
  log('chores: after the undo window, bins appear in Sam’s "Mine"');

  // ---- undo
  await alex.getByRole('button', { name: 'Mark Run the dishwasher done' }).click();
  await alex.getByRole('button', { name: 'Undo' }).click();
  await alex.waitForTimeout(6000);
  await alex.getByTestId('chore-card').filter({ hasText: 'Run the dishwasher' }).waitFor();
  await alex.getByRole('tab', { name: 'Done' }).click();
  await alex.getByText('Take out the bins').waitFor();
  if (await alex.getByText('Run the dishwasher').count()) throw new Error('Undone chore must not be recorded as done');
  log('chores: undo cancelled the completion; Done tab shows only bins');
  await alex.screenshot({ path: `${SHOTS}/m3-done.png`, fullPage: true });

  // ---- finances tab & chore editor
  await tab(alex, 'House & Bills');
  await alex.getByRole('tab', { name: 'Settle up' }).waitFor();
  await noOverflow(alex, 'finances');
  await tab(alex, 'Chores');
  await alex.getByRole('button', { name: 'Add chore' }).click();
  await alex.getByRole('dialog').getByLabel('Chore').fill('Water the plants');
  await alex.screenshot({ path: `${SHOTS}/m3-editor.png` });
  await noOverflow(alex, 'chore editor');
  await alex.getByRole('dialog').getByRole('button', { name: 'Add chore' }).click();
  await alex.getByRole('tab', { name: 'All House' }).click();
  await alex.getByText('Water the plants').waitFor();
  log('chores: new chore created from editor');

  await browser.close();
  if (errors.length) { console.log(errors.join('\n')); throw new Error(`${errors.length} browser errors`); }
  console.log('E2E M3 PASSED');
})().catch(async (e) => { console.error('E2E FAILED', e.message.split('\n').slice(0, 3).join(' | '));
  for (const [n, p] of pages) { console.log(n, p.url()); await p.screenshot({ path: `${SHOTS}/fail-${n}.png` }).catch(() => {}); } console.log(errors.join('\n')); process.exit(1); });
