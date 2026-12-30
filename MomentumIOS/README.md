# Momentum for iOS (Scriptable)

Run Momentum right on your iPhone/iPad via [Scriptable](https://scriptable.app/) with Home Screen Widgets + interactive task & checklist editing, synced to the same Cloudflare D1 cloud as the macOS client and CLI.

## Setup (1 minute)
1. Install **Scriptable** from the iOS App Store.
2. Create a new script named `Momentum` and paste the contents of [`Momentum.js`](./Momentum.js) (or copy `Momentum.js` into `iCloud Drive/Scriptable/`).
3. Run the script → tap **○ Sign In**:
   - Sign in with your email & password, **or**
   - Tap **Paste Token** and paste the JWT token from `momentum auth token` (great if you signed in via GitHub!).
4. Add a **Scriptable Widget** (Small, Medium, or Large) on your iOS Home Screen and select the `Momentum` script.

## Features
- **Offline-first cache** saved in iCloud Drive / local Scriptable storage.
- **LWW delta sync** with `https://momentum.loomaic.tech` (or your own self-hosted Worker URL).
- **Home Screen Widgets** displaying today's active tasks, color dots, multi-day spans, and `[ ]` checklist progress (`2/5`).
- **Interactive App** with Today / 7 Days / All / Notes tabs, quick add, 1-tap complete, interactive `[ ]` checkbox toggling, and quick markdown note appending.
