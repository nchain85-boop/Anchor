// Auth for both people (Google / email) and the wall kiosk (custom token with
// { isKiosk, propertyId } claims, minted by a Cloud Function in Milestone 4).
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth } from '../lib/firebase';

export interface KioskClaims {
  propertyId: string;
}

interface AuthState {
  user: User | null;
  /** Non-null when signed in as a paired wall tablet. */
  kiosk: KioskClaims | null;
  loading: boolean;
  displayName: string;
  signInWithGoogle(): Promise<void>;
  signInWithEmail(email: string, password: string): Promise<void>;
  signUpWithEmail(name: string, email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [kiosk, setKiosk] = useState<KioskClaims | null>(null);
  const [loading, setLoading] = useState(true);
  // Bumped after sign-up so the new displayName (set after creation) re-renders.
  const [profileVersion, setProfileVersion] = useState(0);

  useEffect(
    () =>
      onAuthStateChanged(auth, async (u) => {
        let claims: KioskClaims | null = null;
        if (u) {
          const token = await u.getIdTokenResult();
          if (token.claims.isKiosk === true && typeof token.claims.propertyId === 'string') {
            claims = { propertyId: token.claims.propertyId };
          }
        }
        setUser(u);
        setKiosk(claims);
        setLoading(false);
      }),
    [],
  );

  const value = useMemo<AuthState>(
    () => ({
      user,
      kiosk,
      loading,
      displayName: user?.displayName?.trim() || user?.email?.split('@')[0] || 'Household member',
      async signInWithGoogle() {
        await signInWithPopup(auth, new GoogleAuthProvider());
      },
      async signInWithEmail(email, password) {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      },
      async signUpWithEmail(name, email, password) {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: name.trim() });
        setProfileVersion((v) => v + 1);
      },
      async signOut() {
        await fbSignOut(auth);
      },
    }),
    [user, kiosk, loading, profileVersion],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Friendly message for Firebase Auth error codes. */
export function authErrorMessage(err: unknown): string {
  const code = typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
  switch (code) {
    case 'auth/invalid-email':
      return 'That email address doesn’t look right.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email or password is incorrect.';
    case 'auth/email-already-in-use':
      return 'An account with that email already exists. Try signing in.';
    case 'auth/weak-password':
      return 'Password needs at least 6 characters.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in was cancelled.';
    case 'auth/network-request-failed':
      return 'No connection. Check your internet and try again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}
