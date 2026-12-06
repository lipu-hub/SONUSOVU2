import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, enableNetwork, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

void setPersistence(auth, browserLocalPersistence).catch(() => {
  // ignore persistence fallback in restricted browser contexts
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('the client is offline') || msg.includes('unavailable')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission-denied or not-found on test/connection confirms live server reachability
    return true;
  }
}

void testConnection();

export async function reconnectFirestore(): Promise<boolean> {
  try {
    await enableNetwork(db);
  } catch {
    // ignore enableNetwork errors when already enabled
  }
  return testConnection();
}

void auth.authStateReady().catch(() => {
  // ignore auth warmup fallback
});

let activeSignInPromise: Promise<User> | null = null;

function formatFirebaseAuthError(error: unknown): Error {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');

  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    msg.includes('Pending promise was never set')
  ) {
    return new Error(
      'Google Sign-In popup was closed or interrupted — please click Connect DB once and finish signing in.'
    );
  }
  if (code === 'auth/popup-blocked') {
    return new Error(
      'Popup blocked by browser — please allow popups for this preview tab and click Connect DB again.'
    );
  }
  if (code === 'auth/unauthorized-domain') {
    return new Error(
      'This preview domain is not yet authorized in Firebase Auth — open Firebase Console > Authentication > Authorized domains.'
    );
  }
  return error instanceof Error ? error : new Error('Unable to sign in with Google right now.');
}

export async function signInWithGoogle(): Promise<User> {
  if (activeSignInPromise) {
    return activeSignInPromise;
  }

  activeSignInPromise = (async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      await reconnectFirestore();
      return result.user;
    } catch (err) {
      if (auth.currentUser) {
        await reconnectFirestore();
        return auth.currentUser;
      }
      throw formatFirebaseAuthError(err);
    } finally {
      activeSignInPromise = null;
    }
  })();

  return activeSignInPromise;
}

export async function signOutFirebase(): Promise<void> {
  activeSignInPromise = null;
  await signOut(auth);
}

