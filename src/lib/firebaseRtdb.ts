import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getDatabase, type Database } from 'firebase/database';
import { firebaseConfig } from './firebaseConfig.ts';

function normalizeDbUrl(url?: string): string {
  return (url || '').trim().replace(/\/+$/, '');
}

const g = globalThis as typeof globalThis & {
  __spidermanRtdbApp?: FirebaseApp;
  __spidermanRtdbInstance?: Database;
};

/**
 * Single shared Firebase Realtime Database instance for the entire app.
 * Prevents "Database initialized multiple times" fatal errors when different
 * modules import firebase/database with or without an explicit URL argument.
 */
export function getSharedRtdb(): Database | null {
  const configuredUrl = normalizeDbUrl(firebaseConfig.databaseURL);
  if (!configuredUrl || !firebaseConfig.projectId) return null;

  if (g.__spidermanRtdbInstance) {
    return g.__spidermanRtdbInstance;
  }

  const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  const appUrl = normalizeDbUrl(app.options.databaseURL);
  const db = appUrl ? getDatabase(app) : getDatabase(app, configuredUrl);

  g.__spidermanRtdbApp = app;
  g.__spidermanRtdbInstance = db;
  return db;
}
