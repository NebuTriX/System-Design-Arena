// Sign-in with Firebase Authentication (Google or email and password).
//
// Anyone can play as a guest first. Signing in sends the Firebase ID token with
// every call; on the first sign-in the server keeps the guest's player ID for
// the account, so rating, handle and history carry over.
import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { useSyncExternalStore } from 'react';

// The Firebase web config is public by design (it ships to every browser);
// access is controlled by Authentication's authorized domains and by the API
// verifying ID tokens. VITE_FIREBASE_* override it, and VITE_FIREBASE_API_KEY=off hides sign-in.
const env = import.meta.env;
const config = {
  apiKey: (env.VITE_FIREBASE_API_KEY as string | undefined) ?? 'AIzaSyBFvL2v2MtyoJluBky1RRNod-wxHGkyFOM',
  authDomain: (env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined) ?? 'system-design-arena-515313.firebaseapp.com',
  projectId: (env.VITE_FIREBASE_PROJECT_ID as string | undefined) ?? 'system-design-arena-515313',
  appId: (env.VITE_FIREBASE_APP_ID as string | undefined) ?? '1:782470561556:web:2eb959095c5b1cc13b0c01',
};

/** Whether this build can sign players in. */
export const signInAvailable = !!config.apiKey && config.apiKey !== 'off';

let app: FirebaseApp | undefined;
let auth: Auth | undefined;
let user: User | null = null;
const listeners = new Set<() => void>();

let markReady: () => void = () => undefined;
/** Resolves once Firebase has said who (if anyone) is signed in, so the first API call goes out with the right identity. */
export const authReady: Promise<void> = signInAvailable
  ? new Promise((r) => {
      markReady = r;
    })
  : Promise.resolve();

if (signInAvailable) {
  app = initializeApp(config);
  auth = getAuth(app);
  void setPersistence(auth, browserLocalPersistence).catch(() => undefined);
  onAuthStateChanged(auth, (u) => {
    user = u;
    markReady();
    listeners.forEach((l) => l());
  });
}

/** The signed-in user, or null for a guest. */
export function currentUser(): User | null {
  return user;
}

export function onUserChange(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useUser(): User | null {
  return useSyncExternalStore(onUserChange, currentUser, () => null);
}

/** A fresh ID token for the API, or undefined for a guest. Firebase refreshes it when needed. */
export async function idToken(): Promise<string | undefined> {
  await authReady;
  return user ? user.getIdToken() : undefined;
}

function need(): Auth {
  if (!auth) throw new Error('Sign-in is not set up on this build.');
  return auth;
}

export async function signInWithGoogle(): Promise<void> {
  await signInWithPopup(need(), new GoogleAuthProvider());
}

export async function signInWithEmail(email: string, password: string, create: boolean): Promise<void> {
  if (create) await createUserWithEmailAndPassword(need(), email, password);
  else await signInWithEmailAndPassword(need(), email, password);
}

export async function signOut(): Promise<void> {
  await fbSignOut(need());
}

/** Firebase's error codes in plain words. */
export function authErrorText(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  const words: Record<string, string> = {
    'auth/invalid-credential': 'That email and password do not match an account.',
    'auth/invalid-email': 'That does not look like an email address.',
    'auth/email-already-in-use': 'An account already uses that email. Sign in instead.',
    'auth/weak-password': 'Use a password of at least 6 characters.',
    'auth/popup-closed-by-user': 'The Google window was closed before signing in.',
    'auth/cancelled-popup-request': 'The Google window was closed before signing in.',
    'auth/popup-blocked': 'The browser blocked the Google window. Allow pop-ups for this site and try again.',
    'auth/too-many-requests': 'Too many tries. Wait a minute and try again.',
    'auth/network-request-failed': 'Could not reach the sign-in service. Check your connection.',
    'auth/unauthorized-domain': 'Sign-in is not allowed on this address yet.',
  };
  return words[code] ?? (e instanceof Error ? e.message : String(e));
}
