# Momentum for iOS (Scriptable)

Run Momentum right on your iPhone/iPad via [Scriptable](https://scriptable.app/) with Home Screen Widgets + interactive task & checklist editing, synced to the same Cloudflare D1 cloud as the macOS client and CLI.

## Install on iPhone or iPad

1. Install [Scriptable](https://scriptable.app/) and [download the latest Momentum import](https://github.com/MiJeffery/momentum/releases/latest/download/Momentum-iOS.scriptable).
2. Save the file under **On My iPhone** or **On My iPad**. In **Files**, select **Share** → **Scriptable** and confirm the import.
3. [Run Momentum](https://open.scriptable.app/run/Momentum) or tap the script in Scriptable. You can create tasks offline. To sync, tap **Sign In** and use your email and password or **Paste Token** with a token from the Mac app or `momentum auth token`.
4. Add a Scriptable Home Screen widget and select `Momentum`. Tap the widget to open the script.

**Upgrading from the original JS?** Sync any pending changes in the old script first. This version keeps the local `momentum_cache.json` and leaves the separate iCloud cache untouched. Changes saved only to the iCloud file do not transfer automatically. Sign in with the same Momentum account to retrieve synced tasks.

## Manual setup

If an iCloud prompt appears before you run the script, you can skip the file import. Copy the [JavaScript source](https://raw.githubusercontent.com/MiJeffery/momentum/main/MomentumIOS/Momentum.js), [create a script](https://open.scriptable.app/add) or tap **+** in Scriptable, paste the code, and save it as `Momentum`. Scriptable manages where it saves scripts. Momentum stores its task cache locally even when Scriptable stores the script in iCloud.

## Open from Shortcuts or another app

| Action | [Scriptable URL scheme](https://scriptable.app/docs/reference/urlscheme/) |
| --- | --- |
| [New blank script](https://open.scriptable.app/add) | `scriptable:///add` |
| [Edit Momentum](https://open.scriptable.app/open/Momentum) | `scriptable:///open/Momentum` |
| [Run Momentum](https://open.scriptable.app/run/Momentum) | `scriptable:///run/Momentum` |

Install the script before using the edit or run links. If you rename it, replace `Momentum` with the URL-encoded script name.

## Features
- **Offline-first cache** in Scriptable’s on-device storage.
- **LWW delta sync** with `https://momentum.loomaic.tech` (or your own self-hosted Worker URL).
- **Home Screen Widgets** displaying today's active tasks, color dots, multi-day spans, and `[ ]` checklist progress (`2/5`).
- **Interactive App** with Today / 7 Days / All / Notes tabs, quick add, 1-tap complete, interactive `[ ]` checkbox toggling, and quick markdown note appending.

## Development

Edit [`Momentum.js`](./Momentum.js), then regenerate [`Momentum.scriptable`](./Momentum.scriptable) and run the tests from the repository root with Node.js 22.

```sh
node MomentumIOS/package.mjs
node --test MomentumIOS/test/*.test.mjs
```

Commit both files together. CI runs `node MomentumIOS/package.mjs --check` to detect a stale import file. The tests simulate Scriptable without accessing iCloud or the Momentum server.
