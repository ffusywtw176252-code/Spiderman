/**
 * Public Firebase Web App configuration for SPIDERMAN (gen-lang-client-0596830961).
 * Firebase Web API keys are public client identifiers (not private server secrets).
 * Optional VITE_FIREBASE_* environment variables override these defaults if needed.
 * Uses Firebase Authentication and Firebase Realtime Database (NO Firestore, NO Storage).
 */
export const firebaseConfig = {
  apiKey:
    (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined)?.trim() ||
    'AIzaSyClsWCXaWSatesoufBe6mCR4c0h_agcIWg',
  authDomain:
    (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim() ||
    'gen-lang-client-0596830961.firebaseapp.com',
  databaseURL: (
    (import.meta.env.VITE_FIREBASE_DATABASE_URL as string | undefined)?.trim() ||
    'https://gen-lang-client-0596830961-default-rtdb.firebaseio.com'
  ).replace(/\/+$/, ''),
  projectId:
    (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim() ||
    'gen-lang-client-0596830961',
  storageBucket:
    (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined)?.trim() ||
    'gen-lang-client-0596830961.firebasestorage.app',
  messagingSenderId:
    (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined)?.trim() ||
    '410752710917',
  appId:
    (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined)?.trim() ||
    '1:410752710917:web:bdd1def3a895a1be27df6c',
};
