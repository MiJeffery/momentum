# Momentum for iOS (Scriptable)

Run Momentum right on your iPhone/iPad via [Scriptable](https://scriptable.app/) with Home Screen Widgets + interactive task & checklist editing, synced to the same Cloudflare D1 cloud as the macOS client and CLI.

## Install on iPhone or iPad

1. Install [Scriptable](https://scriptable.app/) and [download the latest iOS package](https://github.com/MiJeffery/momentum/releases/latest/download/Momentum-iOS.scriptable).
2. Save the file under **On My iPhone** or **On My iPad**. In **Files**, select **Share** → **Scriptable** and confirm the import.
3. [Run Momentum](https://open.scriptable.app/run/Momentum) or tap the script in Scriptable. Use it offline or sign in from the account icon. You can use your email and password or paste a token from the Mac app or `momentum auth token`.

**Blank screen on launch?** Reimport the latest package and run the updated script. It reuses your local tasks. If the calendar cannot start, Momentum opens [today’s native list](https://open.scriptable.app/run/Momentum?action=list) so you can add and complete tasks.

**启动白屏？** 重新导入最新版，运行新脚本。本机任务会保留。日历加载失败时会自动打开[今日列表](https://open.scriptable.app/run/Momentum?action=list)。

**Upgrading from the original JS?** Sync any pending changes in the old script first. This version keeps the local `momentum_cache.json` and leaves the separate iCloud cache untouched. Changes saved only to the iCloud file do not transfer automatically. Sign in with the same Momentum account to retrieve synced tasks.

## Automatic updates

Starting in v1.0.5, opening the script in Scriptable checks the latest stable GitHub release at most once every 30 minutes. The launcher verifies the package against the release asset’s SHA-256 digest and saves the update on the device. The next launch or widget refresh uses it. An offline check or a failed download leaves the installed version available. Widgets never fetch code themselves.

从 v1.0.5 起，在 Scriptable 中打开脚本会自动检查 GitHub 正式版，每 30 分钟最多检查一次。校验成功后，下次打开或小组件刷新时生效。更早版本需先升级一次。

## Editing across devices

Open Momentum on both devices with the same account. Creating a task or note saves it immediately, even when empty. The calendar uploads edits while you type and checks for remote changes about every four seconds in the foreground. **Done** finishes editing. **Delete** removes the item. Offline edits retry on reconnect. Concurrent edits to the same record use the latest timestamp. iOS schedules Home Screen widget refreshes separately.

两端登录同一账号后，新建的空任务和空笔记也会同步。输入中的内容会自动保存，前台约每 4 秒检查一次更新。点「完成」结束编辑，点「删除」才会移除记录。两端同时改同一条记录时按最后更新时间合并。主屏幕小组件由 iOS 安排刷新。

## Language

Tap the account icon → **Language** → **System**, **简体中文** or **English**. No sign-in is required. Widgets use the same choice on their next refresh.

右上角头像 → **语言** → **跟随系统**、**简体中文**或 **English**。小组件下次刷新时生效。

## Home Screen widgets

Tap **Widgets** at the top of the calendar for a native preview using your own tasks, even when signed out.

| Size | What you see |
| --- | --- |
| [Small](https://open.scriptable.app/run/Momentum?action=preview&family=small) | Date, progress and the first unfinished task |
| [Medium](https://open.scriptable.app/run/Momentum?action=preview&family=medium) | Up to three tasks, checklist counts and an add button |
| [Large](https://open.scriptable.app/run/Momentum?action=preview&family=large) | A Monday-first calendar with multi-day bars and up to five tasks |

1. Touch and hold an empty area of the Home Screen, then tap **Edit** → **Add Widget**.
2. Search for **Scriptable**, choose a size, and tap **Add Widget**.
3. Touch and hold the widget, tap **Edit Widget**, select your imported Momentum script, and set **When Interacting** to **Run Script**.

If you have multiple copies, choose the one with the new calendar. Tap a task on the medium or large widget to edit it, or tap **+** to add a task. iOS controls when the Home Screen refreshes.

## Home Screen icon

In Shortcuts, create a shortcut named **Momentum**. Add Scriptable’s **Run Script** action, select the same script as the widget and enable **Open When Run**. Choose a blue checklist icon, then select **Add to Home Screen**.

在「快捷指令」中新建 **Momentum**，添加 Scriptable 的「运行脚本」，选择与小组件相同的脚本，开启「运行时打开」。选蓝色清单图标，再点「添加到主屏幕」。

## Manual setup

If an iCloud prompt appears before you run the script, you can skip the file import. Copy the [JavaScript source](https://raw.githubusercontent.com/MiJeffery/momentum/main/MomentumIOS/Momentum.js), [create a script](https://open.scriptable.app/add) or tap **+** in Scriptable, paste the code, and save it as `Momentum`. Scriptable manages where it saves scripts. Momentum stores its task cache locally even when Scriptable stores the script in iCloud.

## Open from Shortcuts or another app

| Action | [Scriptable URL scheme](https://scriptable.app/docs/reference/urlscheme/) |
| --- | --- |
| [New blank script](https://open.scriptable.app/add) | `scriptable:///add` |
| [Edit Momentum](https://open.scriptable.app/open/Momentum) | `scriptable:///open/Momentum` |
| [Run Momentum](https://open.scriptable.app/run/Momentum) | `scriptable:///run/Momentum` |
| [Today’s list without WebView](https://open.scriptable.app/run/Momentum?action=list) | `scriptable:///run/Momentum?action=list` |
| [New task](https://open.scriptable.app/run/Momentum?action=new) | `scriptable:///run/Momentum?action=new` |
| [Widget picker](https://open.scriptable.app/run/Momentum?action=widgets) | `scriptable:///run/Momentum?action=widgets` |

Install the script before using the edit or run links. If you rename it, replace `Momentum` with the URL-encoded script name.

## Features
- **Offline-first cache** in Scriptable’s on-device storage.
- **LWW delta sync** with `https://momentum.loomaic.tech` (or your own self-hosted Worker URL).
- **Day, Week, Month and Notes** with English and Chinese labels and automatic light and dark appearance.
- **Calendar editing.** Tap a date to see its tasks. Double-tap an empty week or month cell to draft a task for that day. Tap a colored bar to edit dates, color and Markdown.
- **Task lists.** Tap a circle to mark a task complete. Use **All tasks** to search across dates. In the editor, tap individual checklist rows, and the changes save automatically.

## Development

Edit [`Momentum.js`](./Momentum.js), set its final `momentumLaunch` version to the next release tag, then regenerate [`Momentum.scriptable`](./Momentum.scriptable) and run the tests from the repository root with Node.js 22.

```sh
node MomentumIOS/package.mjs
node --test MomentumIOS/test/*.test.mjs
```

Commit both files together. CI runs `node MomentumIOS/package.mjs --check` to detect a stale import file. The tests simulate Scriptable without accessing iCloud or the Momentum server.
