# Momentum

A silky-smooth, local-first task & note workspace across **macOS**, **iOS (Scriptable)**, and **CLI (for humans & AI Agents)**.

One simple mental model everywhere: **just a task (with a date span & color) + one Typora-style live Markdown record box** for stages (`##`), checklists (`[ ]`), and quick notes.

## Clients

| Client | Directory | Highlights |
| --- | --- | --- |
| **macOS Native App** | [`MomentumMac/`](./MomentumMac) | Native SwiftUI + `NSTextView` Typora live Markdown editor, continuous infinite-scrolling month calendar, connected multi-day color bars, drag-to-move/resize/reorder, single-click whole task & double-click day section, English/Chinese live switch, background auto-sync & GitHub OAuth |
| **iOS Scriptable** | [`MomentumIOS/`](./MomentumIOS) | Home Screen Widgets (Small/Medium/Large) + interactive iOS tasks, checklists and notes via [Scriptable](https://scriptable.app/), on-device storage and optional Momentum sync |
| **Agent & Terminal CLI** | [`MomentumCLI/`](./MomentumCLI) | Zero-dependency English Node.js CLI with `--json` on every command — designed for terminal workflows and AI Agents (Dots, Codex, Claude, etc.) |

---

## Quick Start

### 1. macOS Client
Download the latest **`.dmg`** installer from [GitHub Releases](https://github.com/MiJeffery/momentum/releases), open it, and drag **Momentum** into **Applications**.

Or build locally (requires macOS 14+ and Swift Command Line Tools, no full Xcode IDE required):

```bash
bash MomentumMac/scripts/build-dmg.sh
open MomentumMac/build/Momentum.app
```

- Click **Sign In** in the top-right corner → **Continue with GitHub** (or Email/Password) to enable live background sync.
- Click **Copy Token** in the Account popover to reuse your session token in iOS Scriptable or the CLI.
- In **Week**, double-click an empty column to create a task for that date and type its title. Drag in **Week** or **Month** to preview a date range. Release to create the task and see it slide into place.
- In **Notes**, drag the divider to adjust the width of the list. Momentum remembers your choice.

### 2. iOS (Scriptable)
1. Install [Scriptable](https://scriptable.app/) and [download Momentum for iOS](https://github.com/MiJeffery/momentum/releases/latest/download/Momentum-iOS.scriptable).
2. In **Files**, share the downloaded `.scriptable` file with **Scriptable** and confirm the import.
3. [Run Momentum](https://open.scriptable.app/run/Momentum). Tap **Widgets** to preview all sizes. Use **Account → Language** for English, Simplified Chinese or the system default. See the [widget setup guide](./MomentumIOS/README.md#home-screen-widgets).

Sign in to the same account on both devices. The calendar syncs blank tasks and notes while you type. Starting in v1.0.5, the iOS script [checks for updates automatically](./MomentumIOS/README.md#automatic-updates).

If you see an iCloud prompt during import, follow the [manual setup instructions](./MomentumIOS/README.md#manual-setup).

### 3. CLI (for Humans & AI Agents)
See [`MomentumCLI/README.md`](./MomentumCLI/README.md).

Install from the [release page](https://github.com/MiJeffery/momentum/releases/latest) with Node.js 18+. For example, to install v1.0.5:

```bash
npm install -g https://github.com/MiJeffery/momentum/releases/download/v1.0.5/momentum-cli-v1.0.5.tgz
```

Or link from source:

```bash
cd MomentumCLI && npm link
```

# Authenticate (or export MOMENTUM_TOKEN for headless agents)
momentum auth login --token <your-jwt-token>

# Agent-friendly JSON queries & mutations
momentum list --today --pending --json
momentum add "Ship release" --start 2026-12-30 --end 2027-01-02 --content "[ ] Write notes\n[ ] Publish" --json
momentum check "Ship release" 1 --json
momentum update "Ship release" --append "Deployed cleanly" --json
```

## License

MIT
