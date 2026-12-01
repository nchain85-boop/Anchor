// Real-time subscriptions to the active household and its everyday subcollections.
// Finance collections (utilities, expenses) are subscribed in Milestone 5, and only
// when the viewer's capabilities allow it — otherwise the listener would be denied.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { collection, collectionGroup, doc, onSnapshot, orderBy, query, where, type FirestoreError } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { memberPrincipal, resolveCapabilities, type Capabilities } from '../lib/permissions';
import type { ChoreDoc, ExpenseDoc, MemberDoc, NoteDoc, PropertyDoc, ShoppingItemDoc, SmartHomeEntityDoc, UtilityDoc } from '../types/schema';
import { useAuth } from './AuthContext';

const ACTIVE_KEY = 'anchor.activePropertyId';

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable — selection just won't persist */
  }
}

interface PropertyState {
  /** Property ids the signed-in person belongs to (empty for kiosks). */
  memberships: string[];
  membershipsLoading: boolean;
  activePropertyId: string | null;
  setActivePropertyId(id: string): void;
  property: PropertyDoc | null;
  members: MemberDoc[];
  /** The signed-in person's member doc (null for kiosks). */
  me: MemberDoc | null;
  capabilities: Capabilities | null;
  /** All chores including archived (the Done view shows recently archived one-offs). */
  chores: ChoreDoc[];
  shoppingItems: ShoppingItemDoc[];
  notes: NoteDoc[];
  smartHome: SmartHomeEntityDoc[];
  /** Only populated when the viewer may see finances (otherwise the listener would be denied). */
  utilities: UtilityDoc[];
  expenses: ExpenseDoc[];
  /** Ids with offline changes waiting to sync, per collection. */
  pending: { chores: ReadonlySet<string>; shoppingItems: ReadonlySet<string>; notes: ReadonlySet<string> };
  loading: boolean;
  error: FirestoreError | null;
}

const PropertyContext = createContext<PropertyState | null>(null);

function useCollection<T>(path: string[] | null, build?: (ref: ReturnType<typeof collection>) => ReturnType<typeof query>) {
  const [docs, setDocs] = useState<T[]>([]);
  /** Ids of docs with local changes not yet acknowledged by the server (offline queue). */
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<FirestoreError | null>(null);
  const key = path?.join('/') ?? null;

  useEffect(() => {
    setDocs([]);
    setPendingIds(new Set());
    setLoaded(false);
    setError(null);
    if (!path) return;
    const [first, ...rest] = path;
    const ref = collection(db, first!, ...rest);
    return onSnapshot(
      build ? build(ref) : ref,
      { includeMetadataChanges: true },
      (snap) => {
        setDocs(snap.docs.map((d) => d.data() as T));
        setPendingIds(new Set(snap.docs.filter((d) => d.metadata.hasPendingWrites).map((d) => d.id)));
        setLoaded(true);
      },
      (err) => {
        setError(err);
        setLoaded(true);
      },
    );
    // `build` is static per call site; `key` captures the path.
  }, [key]);

  return { docs, pendingIds, loaded, error };
}

export function PropertyProvider({ children }: { children: ReactNode }) {
  const { user, kiosk } = useAuth();
  const [memberships, setMemberships] = useState<string[]>([]);
  // uid whose memberships have loaded. Derived loading avoids a render where auth has
  // resolved but the membership query hasn't started (which would look like "no household").
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => readStored(ACTIVE_KEY));

  // Which households is this person in?
  useEffect(() => {
    setMemberships([]);
    if (!user || kiosk) return;
    const uid = user.uid;
    // Properties whose membership the server has confirmed at least once.
    const confirmed = new Set<string>();
    const q = query(collectionGroup(db, 'members'), where('uid', '==', user.uid));
    return onSnapshot(
      q,
      // Metadata changes tell us when a just-written membership is committed.
      { includeMetadataChanges: true },
      (snap) => {
        // Ignore a brand-new membership that is only in the local write queue: subscribing
        // to the household before the server commits it would be (permanently) denied.
        // Once confirmed, later pending edits (e.g. a presence change) don't hide it.
        for (const d of snap.docs) if (!d.metadata.hasPendingWrites) confirmed.add(d.ref.parent.parent!.id);
        setMemberships(snap.docs.map((d) => d.ref.parent.parent!.id).filter((id) => confirmed.has(id)));
        // An empty cached result right after sign-in may just mean "not synced yet",
        // so wait for the server before concluding the person has no household.
        if (!snap.metadata.fromCache || !snap.empty) setLoadedFor(uid);
      },
      () => setLoadedFor(uid),
    );
  }, [user, kiosk]);

  const membershipsLoading = Boolean(user && !kiosk && loadedFor !== user.uid);

  const activePropertyId = kiosk
    ? kiosk.propertyId
    : selected && memberships.includes(selected)
      ? selected
      : (memberships[0] ?? null);

  const [property, setProperty] = useState<PropertyDoc | null>(null);
  const [propertyLoaded, setPropertyLoaded] = useState(false);
  const [propertyError, setPropertyError] = useState<FirestoreError | null>(null);
  useEffect(() => {
    setProperty(null);
    setPropertyLoaded(false);
    setPropertyError(null);
    if (!activePropertyId) return;
    return onSnapshot(
      doc(db, 'properties', activePropertyId),
      (snap) => {
        setProperty(snap.exists() ? (snap.data() as PropertyDoc) : null);
        setPropertyLoaded(true);
      },
      (err) => {
        setPropertyError(err);
        setPropertyLoaded(true);
      },
    );
  }, [activePropertyId]);

  const base = activePropertyId ? ['properties', activePropertyId] : null;
  const members = useCollection<MemberDoc>(base && [...base, 'members']);
  const chores = useCollection<ChoreDoc>(base && [...base, 'chores'], (ref) => query(ref, orderBy('dueAt')));
  const shopping = useCollection<ShoppingItemDoc>(base && [...base, 'shoppingItems']);
  const notes = useCollection<NoteDoc>(base && [...base, 'notes']);
  const smartHome = useCollection<SmartHomeEntityDoc>(base && [...base, 'smartHome']);

  // Finance listeners depend on the viewer's own permissions (members only; the kiosk
  // reads the server-made kioskSummary instead).
  const meDoc = user && !kiosk ? (members.docs.find((m) => m.uid === user.uid) ?? null) : null;
  const meCaps = meDoc ? resolveCapabilities(memberPrincipal(meDoc)) : null;
  const financeBase = base && meCaps?.viewExpenses ? base : null;
  const utilities = useCollection<UtilityDoc>(financeBase && [...financeBase, 'utilities']);
  const expenses = useCollection<ExpenseDoc>(financeBase && [...financeBase, 'expenses'], (ref) => query(ref, orderBy('date', 'desc')));

  const value = useMemo<PropertyState>(() => {
    const me = user && !kiosk ? (members.docs.find((m) => m.uid === user.uid) ?? null) : null;
    const capabilities = kiosk && property
      ? resolveCapabilities({ kind: 'kiosk', kioskSettings: property.kioskSettings })
      : me
        ? resolveCapabilities(memberPrincipal(me))
        : null;
    return {
      memberships,
      membershipsLoading,
      activePropertyId,
      setActivePropertyId(id: string) {
        writeStored(ACTIVE_KEY, id);
        setSelected(id);
      },
      property,
      members: [...members.docs].sort((a, b) => a.joinedAt - b.joinedAt),
      me,
      capabilities,
      chores: chores.docs,
      shoppingItems: shopping.docs,
      notes: notes.docs,
      smartHome: [...smartHome.docs].sort((a, b) => a.room.localeCompare(b.room) || a.name.localeCompare(b.name)),
      utilities: financeBase ? utilities.docs : [],
      expenses: financeBase ? expenses.docs : [],
      pending: { chores: chores.pendingIds, shoppingItems: shopping.pendingIds, notes: notes.pendingIds },
      loading: Boolean(activePropertyId) && (!propertyLoaded || !members.loaded),
      error: propertyError ?? members.error ?? chores.error ?? shopping.error ?? notes.error,
    };
  }, [user, kiosk, memberships, membershipsLoading, activePropertyId, property, propertyLoaded, propertyError, members, chores, shopping, notes, smartHome, utilities, expenses, financeBase]);

  return <PropertyContext.Provider value={value}>{children}</PropertyContext.Provider>;
}

export function useProperty(): PropertyState {
  const ctx = useContext(PropertyContext);
  if (!ctx) throw new Error('useProperty must be used inside <PropertyProvider>');
  return ctx;
}
