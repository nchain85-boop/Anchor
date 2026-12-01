# Project Specification: Anchor — Multi-User Smart Property & Wall-Kiosk Hub

## 1. Executive Summary & Core Vision
**Anchor** is a real-time, multi-user household and property management Progressive Web App (PWA) designed around a **dual-interface architecture**:
1. **Wall-Mounted Tablet Interface (`/kiosk`):** Optimized primarily for wall-mounted Android tablets (with iOS tablet compatibility). High-contrast, glanceable, single-screen dashboard displaying household presence ("Who's Home"), today's chores, shared shopping items, pinned household notes/pet logs, upcoming utility alerts, and quick smart-home scene controls—with built-in financial privacy masking and an ambient idle screen.
2. **Mobile Companion Interface (`/m/*`):** Thumb-friendly mobile PWA for iOS and Android devices enabling rapid 10-second updates on the go (checking off shopping items offline in a supermarket, logging completed chores, toggling home/away presence, recording utility meter readings, and splitting shared expenses).

The application supports **three distinct property modes** chosen during property creation—**Couple**, **Family**, and **Housemates**—automatically configuring default user roles, permissions, privacy rules, and expense-splitting behavior while remaining customizable.

---

## 2. Tech Stack & Tooling Mandates
Claude Code must adhere to the following stack so the project remains lightweight, type-safe, real-time, and verifiable via automated tests:

* **Frontend Framework:** React 18+ with TypeScript (strict mode enabled) + Vite.
* **Styling & Icons:** Tailwind CSS + `lucide-react` for clean, high-contrast iconography readable from a distance on a wall tablet.
* **Routing:** React Router v6 (`/` router guard redirecting to `/onboarding`, `/kiosk`, or `/m/home` based on device mode and auth state).
* **State & Data Fetching:** Firebase JS SDK v10+ (`firebase/auth`, `firebase/firestore`, `firebase/functions`) with **Firestore IndexedDB offline persistence** enabled by default.
* **Backend & Webhooks:** Firebase Cloud Functions (Node.js 20, TypeScript) for:
  * Kiosk device pairing token exchange (`exchangeKioskPairingCode`).
  * Incoming signed webhooks (`homeWebhook`) for hybrid presence (Wi-Fi router/Home Assistant/iOS Shortcuts/Android Tasker) and smart-home entity state updates.
  * Outgoing smart-home scene/device commands (`triggerSmartHomeAction`).
  * Scheduled chore rollover & stale presence cleanup (`scheduledMaintenance`).
* **Testing & Verification (CRITICAL):**
  * **Vitest** + **React Testing Library** for business logic (chore rotation math, expense split calculations, permission resolvers, presence expiry).
  * **Firebase Local Emulator Suite** (`@firebase/rules-unit-testing`) for testing Firestore Security Rules across all roles (`admin`, `member`, `guest`, `kiosk`) and property modes (`couple`, `family`, `housemates`).
  * **Playwright** (optional/milestone verification) for visual viewport checks at `1280x800` (Android wall tablet landscape) and `390x844` (mobile portrait).

---

## 3. Repository & Directory Structure

```text
/
├── CLAUDE.md                        # This master specification
├── firebase.json                    # Hosting, Firestore rules/indexes, Functions, Emulators
├── firestore.rules                  # Role- & mode-aware security rules
├── firestore.indexes.json           # Composite indexes for chores, expenses, and presence
├── package.json
├── vite.config.ts                   # Includes vite-plugin-pwa configuration
├── public/
│   ├── manifest.webmanifest         # PWA manifest (standalone display, landscape/portrait support)
│   └── icons/                       # App icons
├── functions/                       # Firebase Cloud Functions (TypeScript)
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts                 # Function exports
│       ├── webhooks.ts              # Presence & smart-home state ingestion
│       ├── smartHomeProxy.ts        # Outbound calls to Home Assistant / webhook bridges
│       ├── kioskAuth.ts             # Pairing code generation & custom token minting
│       └── scheduled.ts             # Stale presence expiry & overdue chore rollover
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── lib/
│   │   ├── firebase.ts              # Firebase init + enableMultiTabIndexedDbPersistence
│   │   ├── permissions.ts           # Pure functions resolving role & propertyMode capabilities
│   │   ├── choreEngine.ts           # Pure functions for rotation, recurrence & due dates
│   │   ├── splitEngine.ts           # Pure functions for equal/custom/pot splits & debt simplification
│   │   └── presenceEngine.ts        # Pure functions resolving precedence & stale expiry
│   ├── types/
│   │   └── schema.ts                # Canonical TypeScript interfaces for all Firestore docs
│   ├── contexts/
│   │   ├── AuthContext.tsx          # Handles standard user Auth AND Kiosk device session
│   │   └── PropertyContext.tsx      # Real-time subscriptions to active property & subcollections
│   ├── components/
│   │   ├── shared/                  # PresenceBadge, Avatar, OfflineBanner, ConfirmDialog
│   │   ├── kiosk/                   # Wall-tablet widgets (large typography, zero-scroll grid)
│   │   └── mobile/                  # Mobile cards, bottom nav, swipe/tap quick actions
│   ├── pages/
│   │   ├── OnboardingPage.tsx       # Create property (choose mode) or join via invite code
│   │   ├── KioskSetupPage.tsx       # Pair a wall tablet using a 6-digit code from an Admin phone
│   │   ├── kiosk/
│   │   │   └── KioskDashboard.tsx   # Main wall display + idle ambient clock overlay
│   │   └── mobile/
│   │       ├── MobileHome.tsx       # Presence toggle, quick status, pinned notes, smart scenes
│   │       ├── MobileShopping.tsx   # Aisle-grouped list, staples quick-add, offline toggle
│   │       ├── MobileChores.tsx     # My tasks, household tasks, one-tap complete
│   │       ├── MobileFinances.tsx   # Utilities, meter logs, expenses, split balances (role-gated)
│   │       └── MobileSettings.tsx   # Invite members, pair kiosk tablet, configure webhooks/modes
└── tests/
    ├── unit/
    │   ├── choreEngine.test.ts
    │   ├── splitEngine.test.ts
    │   ├── presenceEngine.test.ts
    │   └── permissions.test.ts
    └── rules/
        └── firestore.rules.test.ts
```

---

## 4. Property Modes, Roles & Permission Matrix

When a user creates a property, they select one of three **Property Modes**. This sets default permissions on the property and newly joined members, while allowing an `admin` to override individual member flags later.

### 4.1 Property Modes
1. **`couple` (Partners):**
   * Joining members default to `admin`.
   * Full shared visibility across all modules (finances, utilities, chores, shopping, smart home).
   * Expense splitting defaults to `household_pot` or `equal` (50/50) toggleable per expense.
2. **`family` (Parents, Children, Relatives):**
   * Creator is `admin`; invited adults can be promoted to `admin`; children/relatives default to `member`; temporary visitors use `guest`.
   * **Strict Financial & Utility Isolation:** `member` and `guest` roles cannot read or write `utilities` or `expenses` by default.
   * Chores support claimable tasks and fixed assignments; kiosk hides all financial summaries by default.
3. **`housemates` (Flatshare / Co-living):**
   * Creator is `admin` (Lead Tenant); roommates default to `member` with `canViewFinances: true` and `canLogExpenses: true` so everyone tracks shared bills and split balances transparently.
   * Chores default to `rotate` mode across active residents.
   * Smart-home admin configuration is restricted to `admin`, while everyday lights/scenes remain usable by `member`.

### 4.2 Role & Kiosk Capability Matrix

| Capability | `admin` | `member` (Family) | `member` (Housemates) | `guest` | `kiosk` (Wall Tablet) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Update own presence | Yes | Yes | Yes | Yes | Toggle any member (if enabled) |
| View & check off shopping items | Yes | Yes | Yes | Yes | Yes |
| View & complete chores | Yes | Yes | Yes | Claimable only | Yes (mark done) |
| Create/edit recurring chore rules | Yes | No | Yes | No | No |
| Read/post pinned notes & pet logs | Yes | Yes | Yes | Read-only | Yes (read & quick-log) |
| View utilities & log meter readings | Yes | No | Yes | No | Next due alert only (no amounts if masked) |
| View/add shared expenses & splits | Yes | No | Yes | No | Hidden by default |
| Trigger smart-home scenes/toggles | Yes | Yes | Yes | Allowed subset | Yes |
| Configure webhooks, roles & kiosk | Yes | No | No | No | No |

---

## 5. Canonical Firestore Data Schema (`src/types/schema.ts`)

All household data is scoped under `properties/{propertyId}` to enforce clean tenant isolation and straightforward security rules.

```typescript
export type PropertyMode = 'couple' | 'family' | 'housemates';
export type MemberRole = 'admin' | 'member' | 'guest';
export type PresenceStatus = 'home' | 'away' | 'sleeping' | 'busy' | 'unknown';
export type PresenceSource = 'manual' | 'wifi_webhook' | 'geofence' | 'smart_home' | 'system_expiry';

export interface MemberPermissions {
  canViewFinances: boolean;
  canEditFinances: boolean;
  canManageChores: boolean;
  canControlSmartHome: boolean;
  canManageProperty: boolean;
}

export interface PropertyDoc {
  id: string;
  name: string;                        // e.g., "42 Oak Avenue"
  mode: PropertyMode;
  currency: string;                    // ISO 4217, e.g., "GBP", "USD", "EUR"
  timezone: string;                    // IANA, e.g., "Europe/London"
  inviteCode: string;                  // 8-char uppercase alphanumeric code
  webhookSecretHash: string;           // SHA-256 hash of bearer secret for incoming webhooks
  kioskSettings: {
    maskFinancialAmounts: boolean;     // Default true for family/housemates
    allowPresenceOverrideOnWall: boolean;
    idleScreensaverSeconds: number;    // Default 120
    enabledWidgets: Array<'presence' | 'chores' | 'shopping' | 'notes' | 'utilities' | 'smartHome'>;
  };
  createdAt: number;                   // Epoch ms
  createdBy: string;                   // uid
}

// Path: properties/{propertyId}/members/{uid}
export interface MemberDoc {
  uid: string;
  displayName: string;
  nickname?: string;                   // Short name for wall tablet chips
  avatarColor: string;                 // Hex color for consistent badges
  role: MemberRole;
  permissions: MemberPermissions;
  presence: {
    status: PresenceStatus;
    note?: string;                     // e.g., "Back at 7pm", "WFH - on calls"
    source: PresenceSource;
    updatedAt: number;                 // Epoch ms
    expiresAt: number | null;          // Epoch ms; if past, UI treats status as 'unknown'
    deviceIdentifier?: string;         // Optional MAC/entity ID mapped for Wi-Fi webhook
  };
  joinedAt: number;
}

// Path: properties/{propertyId}/chores/{choreId}
export interface ChoreDoc {
  id: string;
  title: string;
  room: string;                        // e.g., "Kitchen", "Bathroom", "Garden", "General"
  recurrence: 'once' | 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'interval_days';
  intervalDays?: number;               // Used when recurrence === 'interval_days'
  assignmentMode: 'fixed' | 'rotate' | 'claimable';
  assigneeOrder: string[];             // Array of member UIDs for rotation
  currentAssigneeUid: string | null;   // Null if claimable and unclaimed
  dueAt: number;                       // Epoch ms
  points?: number;                     // Optional gamification for family/housemates
  lastCompletedByUid?: string;
  lastCompletedAt?: number;
  isArchived: boolean;
}

// Path: properties/{propertyId}/shoppingItems/{itemId}
export interface ShoppingItemDoc {
  id: string;
  name: string;
  quantity: string;                    // e.g., "2L", "1 pack", "x3"
  category: 'produce' | 'dairy_fridge' | 'pantry' | 'bakery' | 'household' | 'pharmacy' | 'other';
  isPurchased: boolean;
  isStaple: boolean;                   // Appears in "Quick Re-Add" bar when purchased
  addedByUid: string;
  addedAt: number;
  purchasedByUid?: string;
  purchasedAt?: number;
}

// Path: properties/{propertyId}/notes/{noteId}
export interface NoteDoc {
  id: string;
  type: 'announcement' | 'pet_log' | 'wifi_guest' | 'emergency';
  title: string;
  body: string;
  isPinnedToKiosk: boolean;
  updatedByUid: string;
  updatedAt: number;
}

// Path: properties/{propertyId}/utilities/{utilityId}
export interface MeterReading {
  id: string;
  readingValue: number;
  unit: string;                        // e.g., "kWh", "m³"
  recordedAt: number;
  recordedByUid: string;
  photoUrl?: string;
}

export interface UtilityDoc {
  id: string;
  name: string;                        // e.g., "Octopus Energy", "Thames Water", "Fibre Broadband"
  category: 'electricity' | 'gas' | 'water' | 'internet' | 'council_tax' | 'rent_mortgage' | 'other';
  billingCycle: 'monthly' | 'quarterly' | 'annual';
  nextDueDate: number;                 // Epoch ms
  estimatedAmount: number;
  autoPay: boolean;
  paidByUid?: string;
  meterReadings: MeterReading[];
}

// Path: properties/{propertyId}/expenses/{expenseId}
export interface ExpenseDoc {
  id: string;
  title: string;
  amount: number;
  category: 'groceries' | 'utility' | 'household_supplies' | 'maintenance' | 'shared_meal' | 'other';
  paidByUid: string;
  splitType: 'equal' | 'custom' | 'household_pot';
  shares: Record<string, number>;      // Map of uid -> owed amount (must sum to total amount)
  date: number;
  settled: boolean;
  settledAt?: number;
}

// Path: properties/{propertyId}/smartHome/{entityId}
export interface SmartHomeEntityDoc {
  id: string;
  name: string;                        // e.g., "Living Room Lights", "Front Door Lock", "Movie Night"
  room: string;
  kind: 'light' | 'switch' | 'thermostat' | 'lock' | 'scene';
  state: 'on' | 'off' | 'locked' | 'unlocked' | 'active' | 'unavailable';
  numericValue?: number;               // e.g., target temperature 20.5
  unit?: string;                       // e.g., "°C"
  guestAccessible: boolean;
  externalRef: {
    provider: 'home_assistant' | 'webhook';
    entityId: string;                  // e.g., "scene.movie_night" or "light.living_room"
  };
  updatedAt: number;
}

// Path: kioskPairings/{pairingCode} (Top-level ephemeral collection, TTL 10 mins)
export interface KioskPairingDoc {
  code: string;                        // 6-digit numeric code
  propertyId: string;
  createdByUid: string;
  expiresAt: number;
}
```

---

## 6. Core Business Logic Specifications (`src/lib/*`)

Claude Code must implement these as pure, side-effect-free TypeScript modules with 100% unit test coverage before wiring UI components:

### 6.1 Hybrid Presence Precedence (`src/lib/presenceEngine.ts`)
* **Precedence Rules:**
  1. If `now > member.presence.expiresAt` (when `expiresAt !== null`), effective status resolves to `'unknown'`.
  2. A `'manual'` update sets `expiresAt = now + 12 hours` (or custom duration if user picks "Out for 2 hours") and cannot be overwritten by an automated `'wifi_webhook'` event for the first **15 minutes** (prevents flapping if a phone briefly drops Wi-Fi right after a user manually taps "Home").
  3. Automated `'wifi_webhook'` or `'geofence'` updates refresh `updatedAt` and set `expiresAt = now + 24 hours`.
* **Helper Functions Required:**
  * `resolveEffectivePresence(member: MemberDoc, nowMs: number): { status: PresenceStatus; isStale: boolean; label: string }`
  * `shouldAcceptAutomatedPresenceUpdate(current: MemberDoc['presence'], incomingSource: PresenceSource, nowMs: number): boolean`

### 6.2 Chore Rotation & Rollover Engine (`src/lib/choreEngine.ts`)
* **Completion Calculation (`completeChore(chore: ChoreDoc, completedByUid: string, nowMs: number)`):**
  * Records `lastCompletedByUid = completedByUid` and `lastCompletedAt = nowMs`.
  * If `recurrence === 'once'`, marks `isArchived = true`.
  * Otherwise, advances `dueAt` cleanly preserving the time-of-day anchor (`daily`: +1 day, `weekly`: +7 days, `biweekly`: +14 days, `monthly`: +1 calendar month, `interval_days`: +`intervalDays`).
  * If `assignmentMode === 'rotate'` and `assigneeOrder.length > 0`, advances `currentAssigneeUid` to the next UID in `assigneeOrder` (wrapping around to index `0`).
* **Grouping Helpers:**
  * `categorizeChores(chores: ChoreDoc[], nowMs: number)` returning `{ overdue: ChoreDoc[], dueToday: ChoreDoc[], upcoming: ChoreDoc[] }`.

### 6.3 Expense Split & Debt Simplification Engine (`src/lib/splitEngine.ts`)
* **Split Calculation:**
  * `calculateEqualSplit(totalAmount: number, participantUids: string[]): Record<string, number>` — Must handle penny rounding deterministically (assign any remainder cent to the payer or first participant so `sum(shares) === totalAmount` strictly).
* **Net Balance & Minimum Transfers:**
  * `calculateMemberBalances(expenses: ExpenseDoc[], memberUids: string[]): Record<string, number>` (positive = owed money, negative = owes money; ignores `settled === true` or `splitType === 'household_pot'`).
  * `simplifyDebts(balances: Record<string, number>): Array<{ fromUid: string; toUid: string; amount: number }>` — Greedy two-pointer settlement algorithm minimizing the number of bank transfers between housemates.

---

## 7. Cloud Functions & Smart-Home / Webhook Integration (`functions/src/*`)

### 7.1 Wall Tablet Pairing Flow (`kioskAuth.ts`)
A wall-mounted tablet should **not** be signed into a personal user's Google/Email account. Instead:
1. An `admin` opens **Mobile Settings -> Pair Wall Tablet**, calling `createKioskPairingCode({ propertyId })` which writes a 6-digit code to `kioskPairings/{code}` expiring in 10 minutes.
2. On the wall tablet (`/kiosk/setup`), the user enters the 6-digit code.
3. The tablet calls `exchangeKioskPairingCode({ code })`, which verifies expiry, deletes the pairing doc, and returns a **Firebase Custom Auth Token** with custom claims:
   ```json
   { "isKiosk": true, "propertyId": "<propertyId>" }
   ```
4. Firestore Security Rules grant `request.auth.token.isKiosk == true && request.auth.token.propertyId == propertyId` read access to non-sensitive collections and scoped write access (e.g., checking off shopping items, marking chores complete, logging pet feeding notes, toggling presence if allowed), while blocking access to `expenses` and raw `utilities` amounts.

### 7.2 Incoming Presence & Smart-Home Webhook (`webhooks.ts`)
* **Endpoint:** `POST /homeWebhook?propertyId={propertyId}`
* **Authentication:** `Authorization: Bearer <RAW_WEBHOOK_SECRET>` verified against `property.webhookSecretHash` using constant-time comparison (`crypto.timingSafeEqual`).
* **Supported Payloads:**
  * **Presence Event (from Home Assistant, UniFi/OpenWrt router script, iOS Shortcut, or Android Tasker):**
    ```json
    {
      "type": "presence",
      "memberUid": "uid_123",
      "status": "home",
      "source": "wifi_webhook"
    }
    ```
    *(Also supports lookup by `deviceIdentifier` if `memberUid` is omitted.)*
  * **Smart-Home State Sync (from Home Assistant automation):**
    ```json
    {
      "type": "entity_state",
      "entityId": "light.living_room",
      "state": "on",
      "numericValue": 21.0
    }
    ```

### 7.3 Outbound Smart-Home Control (`smartHomeProxy.ts`)
* Callable function `triggerSmartHomeAction({ propertyId, entityDocId, command })`.
* Reads server-only bridge config stored in `properties/{propertyId}/privateConfig/smartHome` (never readable by clients) containing `homeAssistantUrl` and `longLivedToken` (or generic webhook URL) and forwards the service call (`light/toggle`, `scene/turn_on`, `lock/lock`, `climate/set_temperature`), optimistically updating `smartHome/{entityDocId}` in Firestore.

---

## 8. UX & Design Guidelines (Android Wall Tablet vs. Mobile)

### 8.1 Wall Tablet (`/kiosk`) Design Rules
* **Target Viewport:** `1280x800` and `1920x1080` landscape (Android tablets such as Samsung Galaxy Tab A9+/S9 FE, Lenovo Tab P11/M11, Fire HD 10).
* **Zero-Scroll Primary Layout:** Use a CSS Grid (`h-screen w-screen overflow-hidden grid-cols-12 grid-rows-6 gap-4 p-5 bg-slate-950 text-slate-50`):
  * **Top Bar (12 cols, 1 row):** Property name, live digital clock + date, weather/status badge, and **"Who's Home" pill strip** showing every member's avatar, name, and live status badge (`Home`, `Out`, `Sleeping`, `Unknown`). Tapping a pill opens a large touch modal to toggle status.
  * **Left Column (4 cols, 5 rows):** **Today's & Overdue Chores** — Large touch cards (`min-h-[64px]`) with assignee color ring and one-tap checkmark button.
  * **Center Column (4 cols, 5 rows):** **Shared Shopping List** — Active unpurchased items grouped cleanly, plus a quick-add bar with staple chips (`Milk`, `Bread`, `Eggs`, `Coffee`, `Bin Bags`) so someone walking out the door can tap an item onto the list in 1 second.
  * **Right Column (4 cols, 5 rows):** Stacked cards for:
    1. **Smart-Home Quick Scenes & Controls** (big tactile tiles: `All Lights Off`, `Movie Mode`, `Heating Boost`, `Front Door`).
    2. **Pinned Household Notes & Pet Feed Tracker** (e.g., *"Dog fed at 08:15 by Alex"* with a one-tap `"Log Fed Now"` button).
    3. **Next Bill / Property Alert** (e.g., *"Electricity due in 4 days"* — amount hidden if `maskFinancialAmounts` is true).
* **Ambient Idle Mode & Wake Lock:**
  * Use the Screen Wake Lock API (`navigator.wakeLock.request('screen')`) with automatic re-request on `visibilitychange`.
  * After `idleScreensaverSeconds` without touch input, fade in a subtle dimmed ambient clock + Who's Home + Next Chore overlay to reduce screen glare at night; any tap dismisses immediately.

### 8.2 Mobile PWA (`/m/*`) Design Rules
* **Target Viewport:** `360px–430px` portrait viewports with safe-area inset padding (`env(safe-area-inset-bottom)`).
* **Bottom Navigation Bar (4 Tabs):**
  1. `Home` — Big self-presence status switcher (`I'm Home`, `Heading Out`, `WFH / Busy`), status note input, pinned household notes, and smart-home toggles.
  2. `Shopping` — Category-grouped checklist with instant optimistic check-off (works offline), search/add input, and one-tap staple re-add pills.
  3. `Chores` — Segmented filter (`Mine`, `All House`, `Done`), one-tap complete with undo toast, and modal to add/edit recurring chores.
  4. `House & Bills` — (Adapts by role) Utility due dates, meter reading logger with previous-reading comparison, shared expense logger, and simplified split balance settle-up view.

---

## 9. Phased Execution Plan for Claude Code

Execute this project strictly in **five sequential milestones**. At the end of each milestone, run all relevant unit/rules tests and `npm run build` to verify zero TypeScript or bundling errors before moving to the next milestone.

### Milestone 1: Scaffolding, Types, Pure Logic Engines & Unit Tests
1. Initialize Vite + React + TypeScript + Tailwind CSS + `lucide-react` + `vite-plugin-pwa`.
2. Create `src/types/schema.ts` with all canonical interfaces from Section 5.
3. Implement `src/lib/permissions.ts`, `src/lib/presenceEngine.ts`, `src/lib/choreEngine.ts`, and `src/lib/splitEngine.ts`.
4. Write comprehensive Vitest unit tests in `tests/unit/*.test.ts` covering:
   * Permission matrices across `couple`, `family`, `housemates`, `guest`, and `kiosk`.
   * Presence manual override priority (15-min anti-flap window) and stale expiry (`expiresAt`).
   * Chore rotation wrap-around and calendar recurrence advancement.
   * Split penny-rounding exactness and greedy debt simplification.
5. **Verification Gate:** `npx vitest run` passes 100% and `npm run build` succeeds.

### Milestone 2: Firebase Setup, Security Rules & Onboarding Flow
1. Configure `src/lib/firebase.ts` with IndexedDB multi-tab offline persistence and Emulator connection toggle (`VITE_USE_EMULATORS=true`).
2. Write `firestore.rules` and `firestore.indexes.json` enforcing role-based and kiosk-claim-based access control.
3. Write Firestore Security Rules tests in `tests/rules/firestore.rules.test.ts` verifying that `family` members and `kiosk` tokens cannot read `expenses`, while `housemates` members can.
4. Build `AuthContext`, `PropertyContext`, and `OnboardingPage.tsx` supporting:
   * Creating a new property with **Couple**, **Family**, or **Housemates** mode selection (seeding sample chores, staples, and welcome note).
   * Joining an existing property via 8-character invite code.
5. **Verification Gate:** Rules tests pass against Firebase Emulator and onboarding flow works end-to-end.

### Milestone 3: Mobile PWA Views (Presence, Shopping, Chores & Notes)
1. Build mobile layout shell with bottom navigation bar, offline status indicator, and quick self-presence header.
2. Implement `/m/home` (presence status & note selector, pinned household notes, quick pet-log button).
3. Implement `/m/shopping` (category grouping, instant check-off, staple chips, offline queue support).
4. Implement `/m/chores` (My Tasks vs. All House, overdue highlights, one-tap completion triggering `choreEngine`, create/edit chore drawer).
5. **Verification Gate:** Build passes; verify mobile layout at `390x844` with zero horizontal overflow and offline shopping toggles syncing on reconnect.

### Milestone 4: Wall-Mounted Tablet Kiosk Mode (`/kiosk`) & Pairing Flow
1. Implement Cloud Functions `createKioskPairingCode` and `exchangeKioskPairingCode` in `functions/src/kioskAuth.ts`.
2. Build `/kiosk/setup` pairing screen and `/kiosk` zero-scroll landscape dashboard (`1280x800`) featuring:
   * Top Who's Home bar with touch status toggle.
   * Today's Chores card, Live Shopping + Staple Quick-Add card, Pinned Notes/Pet Log card, and Upcoming Bill card (respecting `maskFinancialAmounts`).
   * Screen Wake Lock integration and ambient idle screensaver overlay.
3. Add **Pair Wall Tablet** modal inside `/m/settings`.
4. **Verification Gate:** Simulate pairing a kiosk session in an incognito/separate browser window and verify live real-time updates between `/m/shopping` (mobile) and `/kiosk` (tablet) in under 500ms.

### Milestone 5: Utilities, Expense Splitting & Smart-Home / Webhook Bridge
1. Implement `/m/finances` (role-gated via `permissions.ts`):
   * Utility tracker with recurring due dates and meter reading history logger.
   * Expense entry form (`equal`, `custom`, `household_pot`), live member net balances, and one-tap "Settle Up" flow.
2. Implement Cloud Functions `homeWebhook` (`functions/src/webhooks.ts`) and `triggerSmartHomeAction` (`functions/src/smartHomeProxy.ts`), plus private bridge configuration in `/m/settings`.
3. Wire Smart-Home entity tiles onto both `/kiosk` and `/m/home`.
4. Generate a `README.md` with clear instructions on:
   * Deploying Firebase Hosting, Firestore Rules, and Cloud Functions.
   * Configuring an Android wall tablet (Chrome PWA + Android Screen Pinning / Fully Kiosk Browser).
   * Connecting Home Assistant, router Wi-Fi scripts, or iOS Shortcuts/Android Tasker to `/homeWebhook`.
5. **Verification Gate:** Full test suite (`vitest` + rules tests) and production build (`npm run build` + `cd functions && npm run build`) pass with zero warnings or errors.
---

## 10. Implementation Notes (decisions made during the build)

These refine the spec above; follow them in later milestones.

* **Timezone-aware dates:** `src/lib/time.ts` does calendar math in the property's IANA timezone. `completeChore`/`categorizeChores` take an optional `timeZone` (default `'UTC'`) — always pass `property.timezone`. "Overdue" = due before today's local midnight.
* **Chore completion** catches up past missed cycles to the next future slot; claimable chores are released (`currentAssigneeUid = null`) after completion.
* **Money** is computed in integer minor units in `splitEngine.ts`; leftover pennies go to the payer.
* **Presence anti-flap** (15 min after a manual update) applies to all automated sources, not only `wifi_webhook`. Clients may only write `source: 'manual'` (enforced in rules).
* **Guests** have hard limits that admin flag overrides cannot lift (no finances, read-only notes, claimable chores only).
* **Household creation/joining** (`src/lib/propertyFactory.ts`, `src/lib/householdService.ts`): a single batch writes the property, founder member, `inviteCodes/{code}` lookup and seed data. Joiners write their own member doc with `joinedViaInviteCode`; rules require it to equal the property's current code and the role/permissions to equal the mode defaults. `inviteCodes` docs carry `propertyName` and `mode` (joiners can't read the property yet). Codes use the alphabet `23456789ABCDEFGHJKMNPQRSTUVWXYZ`.
* **Kiosk & finances:** the kiosk never reads `utilities`/`expenses`. It reads a server-maintained `properties/{pid}/kioskSummary/nextBill` doc (amount omitted when masked). Write it from a Cloud Function (Milestone 4/5).
* **Batched-write rules:** `exists()/get()` see pre-batch state, so `isMember()` also recognises the founding batch via `isFounding()`.
* **Client listeners** only subscribe to memberships the server has confirmed (`hasPendingWrites === false`); subscribing earlier gets a permanent permission-denied.
* **Firestore persistence** uses `persistentLocalCache({ tabManager: persistentMultipleTabManager() })` (v10 replacement for `enableMultiTabIndexedDbPersistence`).
* **Commands:** `npm run test:coverage` (unit, 100% threshold on `src/lib` engines), `npm run test:rules` (starts the Firestore emulator), `npm run emulators` + `VITE_USE_EMULATORS=true npm run dev` for local development against the `demo-anchor` project.
* **Offline-first writes** (`src/lib/householdActions.ts`): UI never awaits Firestore writes (they only resolve on server ack); use `fireAndReport`. Per-doc "waiting to sync" state comes from `hasPendingWrites` via `useProperty().pending`.
* **Memberships** count once the server has confirmed them at least once; later pending edits to your own member doc (e.g. presence) must not hide the household.
* **Chore completion undo** delays the write for 5 s (flushed on page hide/unmount) instead of write-then-revert, because members may only record completions as themselves.
* **E2E:** `tests/e2e/mobile-flow.cjs` (`npm run test:e2e`) drives two phones through the whole mobile flow; it needs the emulators and dev server running.
* **Kiosk pairing & revocation:** `exchangeKioskPairingCode` creates `properties/{pid}/kiosks/{kioskUid}`; rules' `isKioskFor()` requires that record, so deleting it (Settings → Wall tablet → Unpair) revokes the tablet. The tablet watches its own record to lock out instantly. Failed code guesses are throttled per hashed IP (`kioskPairingThrottle`, server-only). Pairing codes are single-use (deleted on any exchange attempt).
* **Property settings & tablets** follow `canManageProperty` in rules (same check as the pairing function); member roles/permissions remain admin-only.
* **Functions code** lives in `functions/src`; pure helpers in `functions/src/pure.ts` are unit-tested from the root suite. Region is `europe-west2` in `functions/src/config.ts` and `VITE_FUNCTIONS_REGION` — keep them in sync.
* **Never show the invite code on the wall** (e.g. in pinned notes): visitors could join, and couple-mode joiners become admins.
* **Kiosk chores:** one tap completes as the current assignee (5 s undo); unassigned chores ask "who did it?". Pet log on the wall asks who fed via avatar buttons.
* **E2E:** `npm run test:e2e:kiosk` (needs `npm run emulators` incl. functions, plus the dev server).
* **Shared server logic:** `functions/scripts/sync-shared.cjs` (prebuild) copies `src/types/schema.ts` and the pure `src/lib` engines (time, presence, permissions, chores) into `functions/src/shared/` (git-ignored), so the webhook, smart-home proxy and maintenance use the app's exact rules. Never edit the generated copies.
* **Webhook:** `homeWebhook` returns the same 401 for unknown households and bad secrets; presence obeys `shouldAcceptAutomatedPresenceUpdate` (responds `applied:false, reason:'manual_override_window'`). Device ids are matched lower-cased. Members may change `presence.deviceIdentifier` alone even while presence is automated (rules exception).
* **Smart home:** clients only configure tiles (admin writes to `smartHome`); state changes go through `triggerSmartHomeAction`, which checks `canControlEntity` (guests: `guestAccessible` only; kiosk allowed) and updates state optimistically. Bridge credentials are written only by `saveSmartHomeBridge`; `getSmartHomeBridge` never returns the token.
* **Finances:** marking a bill paid advances `nextDueDate` one cycle and can log an equal-split expense among non-guest members. Settle-up records a settlement expense per transfer (`buildSettlementExpense`); when everyone is square, all open expenses are marked settled. Meter usage rates are only shown for readings ≥ 1 day apart.
* **Scheduled maintenance** (`runMaintenance`, every 15 min) uses update preconditions (`lastUpdateTime`) so it never overwrites a fresh change; it collapses missed recurring-chore cycles via `rolloverChore` but never marks chores done.
* **E2E:** `npm run test:e2e:m5` covers finance, a mock Home Assistant, the webhook and maintenance.
