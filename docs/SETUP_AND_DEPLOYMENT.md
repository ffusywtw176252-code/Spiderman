# SPIDERMAN — Firebase Authentication & Deployment Notes

SPIDERMAN is connected to Firebase project **`gen-lang-client-0596830961`** for **Firebase Authentication (Google Sign-In) ONLY**.

It does **not** use Firestore, Firebase Realtime Database, Firebase Storage, Supabase, or WebRTC.

---

## 1. Verified Firebase Auth Status

Checked directly against Firebase Identity Toolkit:
- **API Key & Project:** Valid and mapped to project `gen-lang-client-0596830961` (`410752710917`).
- **Google Sign-In Provider (`google.com`):** **Enabled** (returns a valid Google OAuth authorization URI).
- **Currently Authorized Domains:**
  - `gen-lang-client-0596830961.firebaseapp.com`
  - `gen-lang-client-0596830961.web.app`
  - `ais-dev-xlyv3sdipzw7tqkmxscnsz-103205790048.asia-southeast1.run.app`
  - `ais-pre-xlyv3sdipzw7tqkmxscnsz-103205790048.asia-southeast1.run.app`
  - `ais-mob-xlyv3sdipzw7tqkmxscnsz-103205790048.asia-southeast1.run.app`

### Domains to Add If Needed
If you run locally or host on GitHub Pages, add these in [Firebase Console](https://console.firebase.google.com/) → **gen-lang-client-0596830961** → **Authentication → Settings → Authorized domains**:
- `localhost` (for `http://localhost:3000`)
- `<your-username>.github.io` (for GitHub Pages deployment)

---

## 2. How to Verify / Re-enable Google Sign-In in Firebase Console

If you ever need to check or toggle Google Sign-In:
1. Open [Firebase Console](https://console.firebase.google.com/) → select **`gen-lang-client-0596830961`**.
2. Open **Build → Authentication → Sign-in method**.
3. Tap **Google**, make sure **Enable** is switched on, confirm your support email, and tap **Save**.

---

## 3. Architecture Summary

- **Firebase Auth only:** Only `firebase/app` and `firebase/auth` are imported (`src/lib/firebaseConfig.ts` and `src/lib/firebaseAuth.ts`). No Firestore, Realtime Database, or Storage SDK modules are imported or used.
- **Navigation:** **Home**, **Friend**, **Message**, **Settings** (responsive Android bottom bar on mobile).
- **Messaging:** Text, photo, safe clickable link previews, and `MediaRecorder` voice messages with preview and play/pause. **Zero audio or video calls.**
- **Local persistence & offline PWA:** Posts, uploaded photos, voice clips, friends, messages, and settings stay stored silently in IndexedDB with Service Worker / Cache API offline support (`manifest.json`, `sw.js`, icons, and `.github/workflows/deploy-pages.yml`). No cache or P2P technical indicators are displayed to users.
- **Honest sync limitation:** Google Sign-In authenticates your account (name, email, photo, session persistence, logout). Without a shared database or peer transport, posts, friend requests, and messages remain on this browser and do not sync across devices.
