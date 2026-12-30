// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: blue; icon-glyph: check-circle;

/**
 * Momentum for iOS (Scriptable)
 * - Home Screen Widget (Small / Medium / Large): Today's tasks, multi-day spans & checklist progress
 * - Interactive In-App UI: View Today / Week / All / Notes, toggle done, check off [ ] items,
 *   add tasks/notes, edit markdown content, and auto-sync with Momentum cloud (Cloudflare D1).
 */

const DEFAULT_SERVER = 'https://momentum.loomaic.tech';
const KEYCHAIN_TOKEN = 'momentum_jwt_token';
const KEYCHAIN_EMAIL = 'momentum_user_email';
const KEYCHAIN_SERVER = 'momentum_server_url';
const CACHE_FILENAME = 'momentum_cache.json';

const COLOR_HEX = {
  blue: '#2973F0',
  orange: '#E07A24',
  green: '#2EA866',
  purple: '#8F57E0',
  pink: '#DB3D70',
  teal: '#1F9EAD'
};
const COLOR_KEYS = Object.keys(COLOR_HEX);

// ============== Date Helpers ==============
function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayStr() {
  return formatDate(new Date());
}

function addDays(dateStr, delta) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return formatDate(dt);
}

function shortMD(dateStr) {
  const parts = (dateStr || '').split('-');
  if (parts.length !== 3) return dateStr || '';
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function checkStats(content) {
  const lines = (content || '').split('\n');
  let done = 0;
  let total = 0;
  for (const line of lines) {
    if (/^\s*(?:-\s*)?\[[ xX]\]/.test(line)) {
      total++;
      if (/^\s*(?:-\s*)?\[[xX]\]/.test(line)) done++;
    }
  }
  return { done, total };
}

// ============== Local Cache & Credentials ==============
// Keep the offline copy on the device. Account sync uses the Momentum API.
const localFiles = FileManager.local();
const cachePath = localFiles.joinPath(localFiles.documentsDirectory(), CACHE_FILENAME);

function loadCache() {
  if (!localFiles.fileExists(cachePath)) {
    return { lastSyncedAt: 0, items: [] };
  }
  const contents = localFiles.readString(cachePath);
  try {
    const parsed = JSON.parse(contents);
    if (!parsed || !Array.isArray(parsed.items)) throw new Error('Invalid Momentum cache');
    return {
      lastSyncedAt: Number(parsed.lastSyncedAt) || 0,
      items: parsed.items
    };
  } catch {
    // Preserve a damaged file before a fresh sync can overwrite it.
    localFiles.move(cachePath, cachePath + '.' + Date.now() + '.bak');
    return { lastSyncedAt: 0, items: [] };
  }
}

function saveCache(cache) {
  localFiles.writeString(cachePath, JSON.stringify(cache));
}

function getCreds() {
  const server = Keychain.contains(KEYCHAIN_SERVER) ? Keychain.get(KEYCHAIN_SERVER) : DEFAULT_SERVER;
  const token = Keychain.contains(KEYCHAIN_TOKEN) ? Keychain.get(KEYCHAIN_TOKEN) : '';
  const email = Keychain.contains(KEYCHAIN_EMAIL) ? Keychain.get(KEYCHAIN_EMAIL) : '';
  return { server: server || DEFAULT_SERVER, token, email };
}

function saveCreds({ server, token, email }) {
  if (server !== undefined) Keychain.set(KEYCHAIN_SERVER, server.replace(/\/+$/, ''));
  if (token !== undefined) Keychain.set(KEYCHAIN_TOKEN, token);
  if (email !== undefined) Keychain.set(KEYCHAIN_EMAIL, email);
}

function clearCreds() {
  if (Keychain.contains(KEYCHAIN_TOKEN)) Keychain.remove(KEYCHAIN_TOKEN);
  if (Keychain.contains(KEYCHAIN_EMAIL)) Keychain.remove(KEYCHAIN_EMAIL);
}

// ============== Cloud Sync API ==============
async function apiRequest(server, path, method, body, token) {
  const req = new Request(`${server.replace(/\/+$/, '')}${path}`);
  req.method = method;
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  req.headers = headers;
  if (body !== undefined) req.body = JSON.stringify(body);
  req.timeoutInterval = 15;
  const json = await req.loadJSON();
  const status = req.response ? req.response.statusCode : 200;
  if (status >= 400) {
    throw new Error(json.error || `Request failed (${status})`);
  }
  return json;
}

function activeItems(cache) {
  return cache.items
    .filter((i) => !i.deletedAt)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

function mergeLWW(cache, remoteItems) {
  const map = new Map(cache.items.map((i) => [i.id, i]));
  for (const r of remoteItems) {
    const existing = map.get(r.id);
    if (!existing || (r.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      map.set(r.id, r);
    }
  }
  cache.items = Array.from(map.values());
}

async function syncWithCloud(cache) {
  const creds = getCreds();
  if (!creds.token) return { ok: false, reason: 'not_signed_in' };

  const pending = cache.items.filter((i) => (i.updatedAt ?? 0) > cache.lastSyncedAt);
  try {
    const res = await apiRequest(
      creds.server,
      '/api/sync',
      'POST',
      { lastSyncedAt: cache.lastSyncedAt, changes: pending },
      creds.token
    );
    if (Array.isArray(res.items) && res.items.length > 0) {
      mergeLWW(cache, res.items);
    }
    const maxItemTs = (res.items || []).reduce((m, i) => Math.max(m, i.updatedAt || 0), 0);
    cache.lastSyncedAt = Math.max(cache.lastSyncedAt, res.serverTime || 0, maxItemTs);
    saveCache(cache);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

// ============== Home Screen Widget Renderer ==============
async function buildWidget(cache) {
  await syncWithCloud(cache);
  const w = new ListWidget();
  w.url = URLScheme.forRunningScript();
  w.backgroundColor = Color.dynamic(new Color('#FFFFFF'), new Color('#1C1C1E'));
  w.setPadding(14, 15, 14, 15);

  const today = todayStr();
  const family = config.widgetFamily || 'medium';
  const maxRows = family === 'small' ? 3 : family === 'large' ? 9 : 4;

  const creds = getCreds();
  const items = activeItems(cache);
  const todayTasks = items.filter((i) => i.type === 'task' && !i.done && i.startDate <= today && i.endDate >= today);
  const doneToday = items.filter((i) => i.type === 'task' && i.done && i.startDate <= today && i.endDate >= today);

  // Header
  const header = w.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();

  const title = header.addText(family === 'small' ? shortMD(today) : `Momentum · ${shortMD(today)}`);
  title.font = Font.semiboldSystemFont(family === 'small' ? 13 : 14);
  title.textColor = Color.dynamic(new Color('#1D1D1F'), new Color('#F5F5F7'));

  header.addSpacer();

  const badge = header.addText(creds.token ? `${todayTasks.length}` : 'Sign in');
  badge.font = Font.mediumSystemFont(12);
  badge.textColor = creds.token ? new Color('#2973F0') : Color.gray();

  w.addSpacer(8);

  if (!creds.token) {
    const hint = w.addText('Tap to sign in and sync your tasks.');
    hint.font = Font.systemFont(12);
    hint.textColor = Color.gray();
    w.addSpacer();
    return w;
  }

  if (todayTasks.length === 0) {
    const empty = w.addText(doneToday.length > 0 ? `All ${doneToday.length} tasks done today` : 'Clear schedule today');
    empty.font = Font.systemFont(13);
    empty.textColor = Color.gray();
    w.addSpacer();
    return w;
  }

  for (const task of todayTasks.slice(0, maxRows)) {
    const row = w.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();
    row.spacing = 7;

    const dot = row.addText('●');
    dot.font = Font.systemFont(9);
    dot.textColor = new Color(COLOR_HEX[task.color] || COLOR_HEX.blue);

    const t = row.addText(task.title || 'Untitled');
    t.font = Font.mediumSystemFont(13);
    t.textColor = Color.dynamic(new Color('#1D1D1F'), new Color('#F5F5F7'));
    t.lineLimit = 1;

    row.addSpacer();

    const stats = checkStats(task.content);
    if (stats.total > 0 && family !== 'small') {
      const ratio = row.addText(`${stats.done}/${stats.total}`);
      ratio.font = Font.regularMonospacedSystemFont(11);
      ratio.textColor = Color.gray();
    } else if (task.startDate !== task.endDate && family !== 'small') {
      const span = row.addText(`${shortMD(task.startDate)}–${shortMD(task.endDate)}`);
      span.font = Font.systemFont(11);
      span.textColor = Color.gray();
    }

    w.addSpacer(5);
  }

  if (todayTasks.length > maxRows) {
    const more = w.addText(`+${todayTasks.length - maxRows} more`);
    more.font = Font.systemFont(11);
    more.textColor = Color.gray();
  }

  w.addSpacer();
  return w;
}

// ============== Interactive iOS App (UITable) ==============
async function showAuthFlow(cache) {
  const creds = getCreds();
  const sheet = new Alert();
  sheet.title = creds.token ? `Account (${creds.email || 'Signed in'})` : 'Momentum Sync';
  sheet.message = creds.server;

  if (creds.token) {
    sheet.addAction('Sync Now');
    sheet.addDestructiveAction('Sign Out');
    sheet.addCancelAction('Cancel');
    const idx = await sheet.presentSheet();
    if (idx === 0) {
      const r = await syncWithCloud(cache);
      const a = new Alert();
      a.title = r.ok ? 'Synced' : 'Sync Failed';
      if (!r.ok) a.message = r.reason;
      a.addAction('OK');
      await a.present();
    } else if (idx === 1) {
      clearCreds();
    }
    return;
  }

  sheet.addAction('Sign In (Email & Password)');
  sheet.addAction('Sign Up (Email & Password)');
  sheet.addAction('Paste Token (from GitHub / CLI)');
  sheet.addAction('Change Server URL');
  sheet.addCancelAction('Cancel');
  const choice = await sheet.presentSheet();

  if (choice === 0 || choice === 1) {
    const isReg = choice === 1;
    const form = new Alert();
    form.title = isReg ? 'Create Account' : 'Sign In';
    form.addTextField('Email', creds.email || '');
    form.addSecureTextField('Password (6+ chars)');
    form.addAction(isReg ? 'Sign Up' : 'Sign In');
    form.addCancelAction('Cancel');
    const ok = await form.presentAlert();
    if (ok !== 0) return;

    const email = form.textFieldValue(0).trim();
    const password = form.textFieldValue(1);
    try {
      const res = await apiRequest(
        creds.server,
        isReg ? '/api/auth/register' : '/api/auth/login',
        'POST',
        { email, password }
      );
      saveCreds({ server: creds.server, token: res.token, email: res.user.email });
      cache.lastSyncedAt = 0;
      await syncWithCloud(cache);
    } catch (err) {
      const e = new Alert();
      e.title = 'Auth Error';
      e.message = err.message;
      e.addAction('OK');
      await e.present();
    }
  } else if (choice === 2) {
    const form = new Alert();
    form.title = 'Paste JWT Token';
    form.message = 'Run `momentum auth token` in CLI or copy token after GitHub login.';
    form.addTextField('Bearer token');
    form.addAction('Save & Sync');
    form.addCancelAction('Cancel');
    if ((await form.presentAlert()) === 0) {
      const tok = form.textFieldValue(0).trim();
      if (tok) {
        try {
          const me = await apiRequest(creds.server, '/api/auth/me', 'GET', undefined, tok);
          saveCreds({ server: creds.server, token: tok, email: me.user.email || me.user.name || '' });
          cache.lastSyncedAt = 0;
          await syncWithCloud(cache);
        } catch (err) {
          const e = new Alert();
          e.title = 'Invalid Token';
          e.message = err.message;
          e.addAction('OK');
          await e.present();
        }
      }
    }
  } else if (choice === 3) {
    const form = new Alert();
    form.title = 'Server URL';
    form.addTextField('https://momentum.loomaic.tech', creds.server);
    form.addAction('Save');
    form.addCancelAction('Cancel');
    if ((await form.presentAlert()) === 0) {
      const nextUrl = form.textFieldValue(0).trim() || DEFAULT_SERVER;
      saveCreds({ server: nextUrl });
    }
  }
}

async function editItemFlow(cache, item) {
  while (true) {
    const stats = checkStats(item.content);
    const alert = new Alert();
    alert.title = item.title || 'Untitled';
    alert.message =
      (item.type === 'task' ? `${item.startDate} → ${item.endDate}` : 'Note') +
      (stats.total ? `  ·  ${stats.done}/${stats.total}` : '') +
      (item.content ? `\n\n${item.content}` : '');

    if (item.type === 'task') {
      alert.addAction(item.done ? 'Mark Incomplete' : 'Mark Complete');
    }
    alert.addAction('Check / Uncheck [ ] Items');
    alert.addAction('Append Note or [ ] Todo');
    alert.addAction('Edit Title & Dates');
    alert.addAction('Edit Full Markdown');
    alert.addDestructiveAction('Delete');
    alert.addCancelAction('Close');

    let idx = await alert.presentSheet();
    if (idx === -1) return;

    const offset = item.type === 'task' ? 0 : 1;
    const action = idx + offset;

    if (action === 0) {
      item.done = !item.done;
      item.updatedAt = Date.now();
      saveCache(cache);
      await syncWithCloud(cache);
      return;
    } else if (action === 1) {
      // Interactive checklist toggle
      const lines = (item.content || '').split('\n');
      const todoIndices = [];
      lines.forEach((l, i) => {
        if (/^\s*(?:-\s*)?\[[ xX]\]/.test(l)) todoIndices.push(i);
      });
      if (todoIndices.length === 0) {
        const info = new Alert();
        info.title = 'No [ ] Checklist Items';
        info.message = 'Use "Append Note or [ ] Todo" to add one.';
        info.addAction('OK');
        await info.present();
        continue;
      }
      const list = new Alert();
      list.title = 'Toggle Checklist Item';
      for (const li of todoIndices) {
        const checked = /^\s*(?:-\s*)?\[[xX]\]/.test(lines[li]);
        const label = lines[li].replace(/^\s*(?:-\s*)?\[[ xX]\]\s?/, '');
        list.addAction(`${checked ? '☑' : '☐'} ${label}`);
      }
      list.addCancelAction('Done');
      const picked = await list.presentSheet();
      if (picked >= 0) {
        const li = todoIndices[picked];
        const checked = /^\s*(?:-\s*)?\[[xX]\]/.test(lines[li]);
        lines[li] = lines[li].replace(/\[[ xX]\]/, checked ? '[ ]' : '[x]');
        item.content = lines.join('\n');
        item.updatedAt = Date.now();
        saveCache(cache);
        await syncWithCloud(cache);
      }
    } else if (action === 2) {
      const form = new Alert();
      form.title = 'Append to Record';
      form.addTextField('e.g. [ ] Follow up tomorrow or a quick note');
      form.addAction('Append');
      form.addAction('Append as [ ] Todo');
      form.addCancelAction('Cancel');
      const r = await form.presentAlert();
      if (r === 0 || r === 1) {
        let text = form.textFieldValue(0).trim();
        if (text) {
          if (r === 1 && !/^\[[ xX]\]/.test(text)) text = `[ ] ${text}`;
          item.content = item.content ? `${item.content.trimEnd()}\n${text}` : text;
          item.updatedAt = Date.now();
          saveCache(cache);
          await syncWithCloud(cache);
        }
      }
    } else if (action === 3) {
      const form = new Alert();
      form.title = 'Edit Details';
      form.addTextField('Title', item.title);
      if (item.type === 'task') {
        form.addTextField('Start (YYYY-MM-DD)', item.startDate);
        form.addTextField('End (YYYY-MM-DD)', item.endDate);
      }
      form.addAction('Save');
      form.addCancelAction('Cancel');
      if ((await form.presentAlert()) === 0) {
        item.title = form.textFieldValue(0).trim();
        if (item.type === 'task') {
          const s = form.textFieldValue(1).trim();
          const e = form.textFieldValue(2).trim();
          if (/^\d{4}-\d{2}-\d{2}$/.test(s)) item.startDate = s;
          if (/^\d{4}-\d{2}-\d{2}$/.test(e)) item.endDate = e < item.startDate ? item.startDate : e;
        }
        item.updatedAt = Date.now();
        saveCache(cache);
        await syncWithCloud(cache);
      }
    } else if (action === 4) {
      const form = new Alert();
      form.title = 'Markdown Content';
      form.addTextField('Content', item.content);
      form.addAction('Save');
      form.addCancelAction('Cancel');
      if ((await form.presentAlert()) === 0) {
        item.content = form.textFieldValue(0);
        item.updatedAt = Date.now();
        saveCache(cache);
        await syncWithCloud(cache);
      }
    } else if (action === 5) {
      const ts = Date.now();
      item.deletedAt = ts;
      item.updatedAt = ts;
      saveCache(cache);
      await syncWithCloud(cache);
      return;
    }
  }
}

async function addNewItemFlow(cache, defaultType) {
  const form = new Alert();
  form.title = defaultType === 'note' ? 'New Note' : 'New Task';
  form.addTextField('Title');
  if (defaultType === 'task') {
    const t = todayStr();
    form.addTextField('Start (YYYY-MM-DD)', t);
    form.addTextField('End (YYYY-MM-DD)', t);
    form.addTextField('First note / [ ] checklist (optional)');
  } else {
    form.addTextField('Note content');
  }
  form.addAction('Create');
  form.addCancelAction('Cancel');
  if ((await form.presentAlert()) !== 0) return;

  const title = form.textFieldValue(0).trim();
  if (!title) return;

  const t = todayStr();
  let startDate = t;
  let endDate = t;
  let content = '';
  if (defaultType === 'task') {
    const s = form.textFieldValue(1).trim();
    const e = form.textFieldValue(2).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) startDate = s;
    if (/^\d{4}-\d{2}-\d{2}$/.test(e)) endDate = e < startDate ? startDate : e;
    content = form.textFieldValue(3);
  } else {
    content = form.textFieldValue(1);
  }

  const minSort = activeItems(cache).reduce((m, i) => Math.min(m, i.sortOrder ?? 1000), 1000);
  const newItem = {
    id: uuid(),
    type: defaultType,
    title,
    color: COLOR_KEYS[cache.items.length % COLOR_KEYS.length],
    done: false,
    startDate,
    endDate,
    content,
    sortOrder: minSort - 100,
    updatedAt: Date.now(),
    deletedAt: null
  };
  cache.items.unshift(newItem);
  saveCache(cache);
  await syncWithCloud(cache);
}

async function runInteractiveApp(cache) {
  let currentTab = 'today'; // 'today' | 'week' | 'all' | 'notes'
  await syncWithCloud(cache);

  const table = new UITable();
  table.showSeparators = true;

  const render = () => {
    table.removeAllRows();
    const creds = getCreds();
    const today = todayStr();
    const weekEnd = addDays(today, 6);

    // Top Action Bar
    const topRow = new UITableRow();
    topRow.isHeader = true;
    topRow.height = 46;

    const btnTabs = [
      ['today', 'Today'],
      ['week', '7 Days'],
      ['all', 'All'],
      ['notes', 'Notes']
    ];
    for (const [id, label] of btnTabs) {
      const cell = topRow.addButton(currentTab === id ? `[${label}]` : label);
      cell.centerAligned();
      cell.onTap = () => {
        currentTab = id;
        render();
      };
    }
    table.addRow(topRow);

    // Controls Row (+ Task, + Note, Sync/Account)
    const ctrlRow = new UITableRow();
    ctrlRow.height = 42;
    const addTaskBtn = ctrlRow.addButton('+ Task');
    addTaskBtn.leftAligned();
    addTaskBtn.onTap = async () => {
      await addNewItemFlow(cache, 'task');
      render();
    };
    const addNoteBtn = ctrlRow.addButton('+ Note');
    addNoteBtn.centerAligned();
    addNoteBtn.onTap = async () => {
      await addNewItemFlow(cache, 'note');
      render();
    };
    const acctBtn = ctrlRow.addButton(creds.token ? '● Account' : '○ Sign In');
    acctBtn.rightAligned();
    acctBtn.onTap = async () => {
      await showAuthFlow(cache);
      render();
    };
    table.addRow(ctrlRow);

    // Filtered List
    let list = activeItems(cache);
    if (currentTab === 'today') {
      list = list.filter((i) => i.type === 'task' && i.startDate <= today && i.endDate >= today);
    } else if (currentTab === 'week') {
      list = list.filter((i) => i.type === 'task' && i.endDate >= today && i.startDate <= weekEnd);
    } else if (currentTab === 'all') {
      list = list.filter((i) => i.type === 'task');
    } else {
      list = list.filter((i) => i.type === 'note');
    }

    // Active first, completed below
    list.sort((a, b) => Number(a.done) - Number(b.done) || (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

    if (list.length === 0) {
      const emptyRow = new UITableRow();
      emptyRow.height = 56;
      const cell = emptyRow.addText('Nothing here yet');
      cell.titleColor = Color.gray();
      cell.centerAligned();
      table.addRow(emptyRow);
    } else {
      for (const item of list) {
        const row = new UITableRow();
        row.height = 58;
        row.dismissOnSelect = false;

        const stats = checkStats(item.content);
        const subtitleParts = [];
        if (item.type === 'task') {
          subtitleParts.push(
            item.startDate === item.endDate
              ? shortMD(item.startDate)
              : `${shortMD(item.startDate)}–${shortMD(item.endDate)}`
          );
        } else {
          subtitleParts.push(shortMD(item.startDate));
        }
        if (stats.total > 0) subtitleParts.push(`${stats.done}/${stats.total}`);

        const prefix = item.type === 'task' ? (item.done ? '✓ ' : '○ ') : '✎ ';
        const main = row.addText(`${prefix}${item.title || 'Untitled'}`, subtitleParts.join(' · '));
        main.titleFont = Font.mediumSystemFont(15);
        main.subtitleFont = Font.systemFont(12);
        main.titleColor = item.done ? Color.gray() : Color.dynamic(new Color('#1D1D1F'), new Color('#F5F5F7'));
        main.subtitleColor = Color.gray();
        main.widthWeight = 82;

        if (item.type === 'task') {
          const toggle = row.addButton(item.done ? 'Undo' : 'Done');
          toggle.widthWeight = 18;
          toggle.rightAligned();
          toggle.onTap = async () => {
            item.done = !item.done;
            item.updatedAt = Date.now();
            saveCache(cache);
            render();
            await syncWithCloud(cache);
            render();
          };
        }

        row.onSelect = async () => {
          await editItemFlow(cache, item);
          render();
        };
        table.addRow(row);
      }
    }

    table.reload();
  };

  render();
  await table.present(false);
}

// ============== Entry Point ==============
async function main() {
  const cache = loadCache();
  if (config.runsInWidget) {
    const widget = await buildWidget(cache);
    Script.setWidget(widget);
  } else {
    await runInteractiveApp(cache);
  }
  Script.complete();
}

await main();

/*
MIT License

Copyright (c) 2026 MiJeffery

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
