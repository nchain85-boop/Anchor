# Anchor

A shared home hub for couples, families and housemates. Everyone uses the **phone app** (`/m`) for presence, shopping, chores, notes, bills and expenses; a **wall tablet** (`/kiosk`) in the hallway shows who's home, today's chores, the shopping list, notes, the next bill and smart-home controls.

Built with React + TypeScript + Vite + Tailwind (PWA), Firebase Auth / Firestore (offline-first) and Cloud Functions. The full specification and design decisions live in [`CLAUDE.md`](CLAUDE.md).

---

## Contents

1. [Run it locally](#1-run-it-locally)
2. [Deploy to Firebase](#2-deploy-to-firebase)
3. [Set up an Android wall tablet](#3-set-up-an-android-wall-tablet)
4. [Connect your smart home](#4-connect-your-smart-home)
5. [Automatic home/away presence](#5-automatic-homeaway-presence)
6. [Security notes](#6-security-notes)
7. [Tests](#7-tests)

---

## 1. Run it locally

Requirements: Node 20+, Java 11+ (for the Firestore emulator).

```bash
npm install
npm --prefix functions install
cp .env.example .env.local          # VITE_USE_EMULATORS=true is all you need locally

npm run emulators                   # terminal 1: Auth, Firestore & Functions emulators (demo project)
npm run dev                         # terminal 2: http://localhost:5173
```

No Google account or Firebase project is needed: the emulators run an offline `demo-anchor` project. The Emulator UI is at http://localhost:4000 (users, data, function logs).

To try the wall tablet locally, open http://localhost:5173/kiosk/setup in a second browser (or a landscape window) and pair it from **Settings → Wall tablet → Pair a wall tablet** on the phone view.

**Using your real phone or tablet:** run `npm run dev -- --host` instead, then open `http://<your-computer-ip>:5173` on devices on the same Wi-Fi (the emulators listen on all interfaces for this). Over plain `http` on a LAN address, browsers disable a few extras (install as an app, screen wake lock, copy buttons), but everything else works. Emulator data is wiped when you stop `npm run emulators`.

---

## 2. Deploy to Firebase

### 2.1 Create the project

1. Go to the [Firebase console](https://console.firebase.google.com) → **Add project**.
2. **Upgrade to the Blaze plan** (pay-as-you-go). Cloud Functions require it; a household's usage sits comfortably inside the free allowance.
3. **Build → Firestore Database → Create database** in production mode. Pick a location near you (e.g. `europe-west2` London).
4. **Build → Authentication → Get started**, then enable **Email/Password** and **Google**. Under *Settings → Authorized domains*, add your hosting domain if you use a custom one.
5. **Project settings → General → Your apps → Web app (`</>`)** → register an app and copy the config values.

### 2.2 Configure

Create `.env.production.local`:

```bash
VITE_USE_EMULATORS=false
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project
VITE_FIREBASE_APP_ID=...
VITE_FIREBASE_STORAGE_BUCKET=your-project.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FUNCTIONS_REGION=europe-west2
```

The Functions region is also set in [`functions/src/config.ts`](functions/src/config.ts). **Keep both the same**, ideally matching your Firestore location.

### 2.3 Deploy

```bash
npx firebase login
npx firebase use --add your-project          # replaces the demo project alias

npm run build                                # web app → dist/
npx firebase deploy                          # hosting + firestore rules & indexes + functions
```

The first deploy can take a few minutes (indexes build in the background). The app is then live at `https://your-project.web.app`.

**One-time IAM step for wall tablets:** pairing mints a custom sign-in token, which needs the Functions' service account to sign it. In [Google Cloud IAM](https://console.cloud.google.com/iam-admin/iam), find the *Default compute service account* (`PROJECT_NUMBER-compute@developer.gserviceaccount.com`) and add the role **Service Account Token Creator**. Without it, pairing fails with *"Permission iam.serviceAccounts.signBlob denied"*.

Scheduled maintenance (`scheduledMaintenance`, every 15 minutes) needs **Cloud Scheduler**, which Firebase enables on first deploy. It expires stale presence, rolls over missed recurring chores and cleans up old pairing codes.

### 2.4 Install on phones

Open the site in Safari (iOS) → **Share → Add to Home Screen**, or Chrome (Android) → **⋮ → Install app**. Anchor then opens full-screen and keeps working offline: ticking items off in a supermarket with no signal syncs when you're back online.

---

## 3. Set up an Android wall tablet

Any recent Android tablet works (Samsung Galaxy Tab A9+/S9 FE, Lenovo Tab M11/P11, Fire HD 10 with Chrome sideloaded). The dashboard is designed for 1280×800 and 1920×1080 landscape.

### 3.1 Pair it

1. On the tablet, open Chrome at `https://your-project.web.app/kiosk/setup`.
2. On an admin's phone: **Settings → Wall tablet → Pair a wall tablet**. A 6-digit code appears (valid 10 minutes, single use).
3. Type the code on the tablet's keypad. The tablet signs in as the household's *wall display*, never as a person, so it can't see expenses or bill amounts (unless you allow amounts in wall settings).

To remove a tablet, use **Unpair** in the same settings card; it locks out instantly. To leave wall mode on the tablet itself, **press and hold the clock for 3 seconds**.

Wall settings on the phone let you hide money amounts, allow/forbid setting people's status from the wall, choose the idle delay before it dims to a clock, and pick which panels appear.

### 3.2 Option A: Chrome app + screen pinning (free)

1. In Chrome on the tablet: **⋮ → Add to Home screen → Install**. Open Anchor from the home screen (it runs full-screen, landscape).
2. Android **Settings → Security → Screen pinning** (sometimes *App pinning*) → on. Open Anchor, then Recents → app icon → **Pin**. The tablet stays on Anchor until unpinned.
3. **Settings → Display → Screen timeout**: the longest option. Anchor also requests a *screen wake lock* while visible; tap the screen once after opening if the display still sleeps (some browsers need a first touch).
4. **Settings → Battery**: exclude Chrome from battery optimisation so it isn't put to sleep.

### 3.3 Option B: Fully Kiosk Browser (recommended for permanent mounts)

[Fully Kiosk Browser](https://www.fully-kiosk.com) adds auto-start on boot, motion-sensor wake and remote admin.

- **Start URL:** `https://your-project.web.app/kiosk`
- **Web Content Settings:** enable JavaScript, *Enable Web Storage / IndexedDB*, *Autoplay*. Disable *Pull to refresh* (avoid accidental reloads).
- **Device Management:** *Keep Screen On* ✔, *Launch on Boot* ✔.
- **Kiosk Mode** (PLUS licence): *Enable Kiosk Mode* to lock the tablet to Anchor.
- **Motion Detection** (optional): wake the screen when someone walks past; combine with Anchor's dim idle clock for night-time.
- Use **landscape** orientation lock.

Mount tip: keep the tablet on a charger with a battery-protection setting (e.g. Samsung *Protect battery*, 85% limit) to avoid swelling over years of 24/7 use.

---

## 4. Connect your smart home

Anchor's tiles (*All Lights Off*, *Movie Night*, *Heating*, *Front Door*) call Home Assistant through a Cloud Function, so the HA token is stored **server-side only** and no phone or tablet ever sees it.

### 4.1 Home Assistant bridge

1. Home Assistant must be reachable from the internet over HTTPS, e.g. via [Nabu Casa](https://www.nabucasa.com) (`https://xxxx.ui.nabu.casa`) or your own reverse proxy.
2. In Home Assistant: your profile → **Security → Long-lived access tokens → Create token** (name it "Anchor").
3. In Anchor (admin): **Settings → Smart home** → *Home Assistant*, paste the URL and token, **Save bridge**.
4. **Add a tile** for each device or scene: a name, the kind (light, switch/plug, scene, thermostat, lock), and the HA *entity id* (HA → Settings → Devices & services → Entities), e.g. `light.living_room`, `scene.movie_night`, `climate.hallway`, `lock.front_door`. Untick *Guests can use this* for locks and anything sensitive.

Tapping a tile calls the matching HA service (`light/toggle`, `scene/turn_on`, `lock/lock|unlock`, `climate/set_temperature`, …) and shows the expected state immediately.

**Generic webhook bridge:** choose *Generic webhook* instead and Anchor will `POST` `{ entityId, command, value, domain, service, data }` to your URL (Node-RED, Homebridge, n8n…).

### 4.2 Keep tile states in sync (HA → Anchor)

Create the household webhook secret first: **Settings → Smart home → Incoming webhook → Create secret**. Copy the URL and secret (the secret is shown once; you can replace it later).

In Home Assistant `configuration.yaml`:

```yaml
rest_command:
  anchor_webhook:
    url: "https://europe-west2-YOUR-PROJECT.cloudfunctions.net/homeWebhook?propertyId=YOUR_PROPERTY_ID"
    method: POST
    headers:
      Authorization: !secret anchor_webhook_bearer      # "Bearer anc_…" in secrets.yaml
    content_type: "application/json"
    payload: "{{ payload | to_json }}"
```

Automation that mirrors tile entities:

```yaml
automation:
  - alias: "Anchor: sync tile states"
    trigger:
      - platform: state
        entity_id: [light.living_room, lock.front_door, climate.hallway]
    action:
      - service: rest_command.anchor_webhook
        data:
          payload:
            type: entity_state
            entityId: "{{ trigger.entity_id }}"
            state: >-
              {% set s = trigger.to_state.state %}
              {{ 'unavailable' if s in ['unavailable','unknown'] else ('on' if s in ['heat','cool','auto','heat_cool'] else s) }}
            numericValue: "{{ trigger.to_state.attributes.temperature | default(none) }}"
```

Valid `state` values: `on`, `off`, `locked`, `unlocked`, `active`, `unavailable`.

---

## 5. Automatic home/away presence

The same webhook marks people home or away. Anchor's precedence rules:

- A **manual** status (tapping *I'm Home*) wins for **15 minutes**, so a phone briefly dropping Wi-Fi can't flip it straight back.
- Automated updates last **24 hours**; manual ones 12 hours (or the chosen *back in* time). After that the status shows *Unknown*.

**Endpoint:** `POST https://<region>-<project>.cloudfunctions.net/homeWebhook?propertyId=<id>` with header `Authorization: Bearer <secret>` and a JSON body:

```json
{ "type": "presence", "memberUid": "uid_123", "status": "home", "source": "wifi_webhook" }
```

- Identify the person by `memberUid` (*Settings → Smart home → Member ids*) **or** by `deviceIdentifier`. Each person can enter their phone's Wi-Fi MAC or HA `device_tracker` id under **Settings → You**.
- `status`: `home`, `away` (also accepts `not_home`/`out`), `sleeping`, `busy`.
- `source`: `wifi_webhook` (default), `geofence`, or `smart_home`.
- Responses: `200 {"ok":true,"applied":true}`, or `{"applied":false,"reason":"manual_override_window"}` when a recent manual status wins. `401` bad secret, `400` bad payload, `404` unknown member/device.

### Home Assistant (device trackers / companion app)

```yaml
automation:
  - alias: "Anchor: presence"
    trigger:
      - platform: state
        entity_id: [person.alex, person.sam]
    action:
      - service: rest_command.anchor_webhook
        data:
          payload:
            type: presence
            deviceIdentifier: "{{ trigger.entity_id }}"      # e.g. person.alex, set as Alex's device id in Anchor
            status: "{{ 'home' if trigger.to_state.state == 'home' else 'away' }}"
            source: smart_home
```

### Router script (OpenWrt / UniFi / any Linux router)

Run every minute from cron; it reports each known phone MAC that is (or isn't) associated:

```sh
#!/bin/sh
URL="https://europe-west2-YOUR-PROJECT.cloudfunctions.net/homeWebhook?propertyId=YOUR_PROPERTY_ID"
SECRET="anc_..."
for MAC in aa:bb:cc:dd:ee:ff 11:22:33:44:55:66; do
  if iw dev wlan0 station dump | grep -qi "$MAC"; then STATUS=home; else STATUS=away; fi
  curl -s -X POST "$URL" -H "Authorization: Bearer $SECRET" -H "Content-Type: application/json" \
    -d "{\"type\":\"presence\",\"deviceIdentifier\":\"$MAC\",\"status\":\"$STATUS\"}" > /dev/null
done
```

(Modern phones randomise MACs per network. Turn off *Private Wi-Fi address* for your home network on each phone.)

### iOS Shortcuts (geofence)

**Shortcuts → Automation → New → Arrive** (and another for **Leave**) at your home address → *Run Immediately*:

1. **Get Contents of URL**: the webhook URL, Method **POST**, Headers `Authorization: Bearer anc_…`, Request Body **JSON** with `type` = `presence`, `memberUid` = your id, `status` = `home` (or `away` for Leave), `source` = `geofence`.

### Android Tasker (geofence or Wi-Fi connected)

Profile: **State → Net → Wifi Connected** (your SSID), or a **Location** context. Task: **Net → HTTP Request**: Method `POST`, URL the webhook URL, Headers `Authorization:Bearer anc_…`, Body `{"type":"presence","memberUid":"uid_123","status":"home","source":"geofence"}`, Content type `application/json`. Add an exit task with `"status":"away"`.

---

## 6. Security notes

- **Firestore rules** ([`firestore.rules`](firestore.rules)) enforce every role and mode: family members and guests can't read bills or expenses; the wall tablet never can; joining requires the current invite code and takes the mode's default role. 55 emulator tests cover them.
- **Wall tablets** hold a custom token with `{ isKiosk, propertyId }`, but access also requires a live pairing record, so *Unpair* revokes instantly.
- **Webhook secrets** are random 256-bit values; only a SHA-256 hash is stored, compared in constant time. Rotate from Settings any time.
- **Smart-home tokens** live in `privateConfig`, which no client can read.
- **Invite codes** are 8 characters from an unambiguous alphabet and can't be listed. Don't post them anywhere visible: in *Couple* mode, joiners become admins.
- **Before going public**, consider enabling [Firebase App Check](https://firebase.google.com/docs/app-check) (reCAPTCHA Enterprise for web) and enforcing it on Firestore and Functions. Pairing-code guesses are already rate-limited per IP; App Check also blocks scripted clients.

---

## 7. Tests

```bash
npm run test:coverage          # unit tests (pure logic engines, 100% coverage enforced)
npm run test:rules             # Firestore security rules against the emulator
npm run build                  # type-check + production bundle
npm run build:functions        # Cloud Functions type-check + compile
```

End-to-end flows (Playwright; start `npm run emulators` and `VITE_USE_EMULATORS=true npm run dev -- --port 5173` first):

```bash
npm run test:e2e               # two phones: onboarding, presence, shopping incl. offline sync, chores
npm run test:e2e:kiosk         # pairing, wall dashboard, live sync latency, idle, unpairing
npm run test:e2e:m5            # bills, meter readings, expenses & settle-up, smart home vs. mock HA, webhook, maintenance
```

### Project layout

```text
src/lib/            pure, unit-tested engines (permissions, presence, chores, splits, finance, shopping…) + Firestore actions
src/contexts/       auth (people & kiosk) and real-time household subscriptions
src/pages/mobile/   phone screens        src/pages/kiosk/   wall dashboard
functions/src/      Cloud Functions (pairing, webhook, smart-home proxy, maintenance); shared/ is generated from src/lib
tests/unit|rules|e2e
```
