// Canonical Firestore document shapes for Anchor (CLAUDE.md §5).
// All household data lives under properties/{propertyId}.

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
  joinedViaInviteCode?: string;        // Set when joining; security rules check it against property.inviteCode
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

// Path: inviteCodes/{code} (Top-level lookup so a non-member can resolve an invite code to a property.
// Readable by single-document get only — listing is denied, so codes cannot be enumerated.)
export interface InviteCodeDoc {
  code: string;
  propertyId: string;
  propertyName: string;                // Shown on the "Join 42 Oak Avenue?" confirmation
  mode: PropertyMode;                  // Lets the joiner compute their default role before they can read the property
  createdAt: number;
}

// Path: properties/{propertyId}/kioskSummary/nextBill (Server-maintained. Lets the wall tablet show the
// next bill alert without read access to raw utilities. `estimatedAmount` is omitted when masked.)
export interface KioskNextBillDoc {
  utilityName: string;
  category: UtilityDoc['category'];
  nextDueDate: number;
  estimatedAmount?: number;
  updatedAt: number;
}
