// Firebase initialisation. Firestore uses the persistent IndexedDB cache with
// multi-tab support (the v10 replacement for enableMultiTabIndexedDbPersistence),
// so reads work offline and writes queue until the device reconnects.
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';

export const usingEmulators = import.meta.env.VITE_USE_EMULATORS === 'true';

const env = import.meta.env;
const hasRealConfig = Boolean(env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_PROJECT_ID);

if (!hasRealConfig && !usingEmulators) {
  console.error('Anchor: missing Firebase config. Set VITE_FIREBASE_* or VITE_USE_EMULATORS=true (see .env.example).');
}

const firebaseConfig = hasRealConfig
  ? {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      appId: env.VITE_FIREBASE_APP_ID,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    }
  : // "demo-" projects never touch real Google services; emulators only.
    { apiKey: 'demo-api-key', authDomain: 'demo-anchor.firebaseapp.com', projectId: 'demo-anchor', appId: 'demo-anchor' };

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  // Optional fields (e.g. intervalDays) are simply omitted rather than rejected.
  ignoreUndefinedProperties: true,
});
// Must match REGION in functions/src/config.ts.
export const functions = getFunctions(app, import.meta.env.VITE_FUNCTIONS_REGION || 'europe-west2');

if (usingEmulators) {
  // Use the page's host so a tablet on the LAN can reach emulators on the dev machine.
  const host = typeof window !== 'undefined' ? window.location.hostname : '127.0.0.1';
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
  connectFunctionsEmulator(functions, host, 5001);
}
