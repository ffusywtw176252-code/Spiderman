# SPIDERMAN — Setup, Google OAuth & Free Deployment Guide

This guide covers local installation, backend configuration, Google OAuth setup, free hosting on Cloudflare Pages, and realistic free-tier quotas/limitations.

> **Important Note on Backend Modes:**
> - **AI Studio Preview (Live Cloud Backend):** This running preview is connected to live Google Sign-In, Cloud Firestore real-time database, and Cloud Storage provisioned in AI Studio so every feature works immediately with zero manual setup.
> - **Self-Hosted Supabase + Cloudflare Pages:** This repository also includes the complete PostgreSQL schema, Row Level Security policies, triggers, and Storage bucket definitions at `supabase/migrations/001_initial_schema.sql` and environment template `.env.example` for deploying on your own Supabase Free Plan + Cloudflare Pages.

---

## 1. Prerequisites & Local Installation

1. Node.js 20+ installed.
2. Clone the repository and install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
4. Start the local dev server:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

---

## 2. Supabase Free Plan Backend Setup

1. Create a free account at [supabase.com](https://supabase.com) and create a new project.
2. Open **SQL Editor** in your Supabase Dashboard.
3. Paste the full contents of `supabase/migrations/001_initial_schema.sql` and click **Run**.
4. Confirm in **Database -> Tables** that all tables exist with **RLS enabled**:
   - `profiles`, `posts`, `post_likes`, `comments`, `friendships`, `follows`, `conversations`, `conversation_members`, `messages`, `notifications`, `webrtc_signals`.
5. Copy your project's **Project URL** and **Publishable Anon Key** from **Project Settings -> API** into `.env`:
   ```env
   VITE_SUPABASE_URL="https://YOUR_PROJECT_REF.supabase.co"
   VITE_SUPABASE_ANON_KEY="YOUR_ANON_KEY"
   ```
   **Security Warning:** Never expose `SUPABASE_SERVICE_ROLE_KEY` in frontend code or prefix it with `VITE_`.

---

## 3. Google OAuth Configuration

1. Go to [Google Cloud Console](https://console.cloud.google.com/) -> **APIs & Services -> Credentials**.
2. Configure the **OAuth consent screen** (External, add your app name `SPIDERMAN` and support email).
3. Create an **OAuth 2.0 Client ID** (Application type: **Web application**).
4. Add Authorized JavaScript Origins:
   - `http://localhost:3000`
   - `https://YOUR_CLOUDFLARE_PAGES_DOMAIN.pages.dev`
5. Add Authorized Redirect URIs:
   - For Supabase: `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback`
6. Copy the **Client ID** and **Client Secret** into **Supabase Dashboard -> Authentication -> Providers -> Google** and enable Google Sign-In.
7. Under **Supabase -> Authentication -> URL Configuration**, set:
   - **Site URL:** `https://YOUR_CLOUDFLARE_PAGES_DOMAIN.pages.dev`
   - **Redirect URLs:** `http://localhost:3000`, `https://YOUR_CLOUDFLARE_PAGES_DOMAIN.pages.dev`

---

## 4. Free Deployment on Cloudflare Pages

1. Push your repository to GitHub (private or public).
2. Log in to [Cloudflare Dashboard](https://dash.cloudflare.com/) -> **Workers & Pages -> Create -> Pages -> Connect to Git**.
3. Select your repository and configure build settings:
   - **Framework preset:** Vite
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
4. Add Environment Variables under **Settings -> Environment variables**:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - Optional WebRTC STUN/TURN vars if you use a custom TURN server.
5. Click **Save and Deploy**. Cloudflare assigns a free `*.pages.dev` subdomain with HTTPS automatically.

---

## 5. Free-Tier Quotas & Realistic Limitations

Do not assume unlimited free usage. Key limits to plan around:

### Supabase Free Plan
- **Database size:** 500 MB PostgreSQL storage.
- **File storage:** 1 GB total (keep images compressed client-side; this app automatically compresses uploaded images before sending).
- **Bandwidth / Egress:** 5 GB / month cached/uncached egress.
- **Monthly Active Users (MAU):** 50,000 MAU.
- **Realtime connections:** 200 concurrent connections.
- **Inactivity pause:** Free projects pause automatically after 7 days of zero activity and must be resumed from the dashboard.

### Cloudflare Pages Free Plan
- **Builds:** 500 builds / month.
- **Bandwidth:** Unlimited static requests within fair-use policies.
- **File limit:** 25 MB max per static asset.

### WebRTC P2P File Sharing Limitations
- Uses free public STUN servers (`stun:stun.l.google.com:19302`) to discover peer addresses.
- Works directly peer-to-peer on most home Wi-Fi and mobile connections when both users are online.
- Symmetric corporate/carrier NAT firewalls can block direct P2P connections; when that happens, the app automatically offers fallback cloud upload so transfers still complete.
- Audio/video calling is intentionally excluded from this platform.
