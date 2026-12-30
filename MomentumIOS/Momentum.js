// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: blue; icon-glyph: check-circle;

/**
 * Momentum for iOS (Scriptable)
 * - Home Screen Widget (Small / Medium / Large): Today's tasks, multi-day spans & checklist progress
 * - Interactive In-App UI: View Day / Week / Month / Notes, toggle done, check off [ ] items,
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
    return { lastSyncedAt: 0, items: [], pending: [] };
  }
  const contents = localFiles.readString(cachePath);
  try {
    const parsed = JSON.parse(contents);
    if (!parsed || !Array.isArray(parsed.items)) throw new Error('Invalid Momentum cache');
    const lastSyncedAt = Number(parsed.lastSyncedAt) || 0;
    // Only legacy caches infer unsent edits from the server clock.
    const pending = Array.isArray(parsed.pending) ? parsed.pending :
      parsed.items.filter(i => hasID(i) && i.updatedAt > lastSyncedAt).map(i => i.id);
    return { lastSyncedAt, items: parsed.items, pending };
  } catch {
    // Preserve a damaged file before a fresh sync can overwrite it.
    localFiles.move(cachePath, cachePath + '.' + Date.now() + '.bak');
    return { lastSyncedAt: 0, items: [], pending: [] };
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
async function apiRequest(server, path, method, body, token, timeout = 15) {
  const req = new Request(`${server.replace(/\/+$/, '')}${path}`);
  req.method = method;
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  req.headers = headers;
  if (body !== undefined) req.body = JSON.stringify(body);
  req.timeoutInterval = config.runsInWidget ? 4 : timeout;
  const json = await req.loadJSON();
  const status = req.response ? req.response.statusCode : 200;
  if (status < 200 || status >= 300) {
    throw new Error(json.error || `Request failed (${status})`);
  }
  return json;
}

function hasID(item) {
  return item && typeof item.id === 'string' && item.id.length > 0;
}

function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && addDays(date, 0) === date;
}

// Older caches may only have one date. Repair the display copy, never the stored record.
function activeItems(cache) {
  const today = todayStr();
  return cache.items
    .filter(i => hasID(i) && !i.deletedAt)
    .map(i => {
      const end = validDate(i.endDate) ? i.endDate : '';
      const startDate = validDate(i.startDate) ? i.startDate : end || today;
      return {
        ...i, startDate, endDate: end < startDate ? startDate : end,
        title: typeof i.title === 'string' ? i.title : '',
        content: typeof i.content === 'string' ? i.content : '',
        color: COLOR_KEYS.includes(i.color) ? i.color : 'blue'
      };
    })
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

function mergeLWW(cache, remoteItems) {
  const map = new Map(cache.items.filter(hasID).map(i => [i.id, i]));
  for (const r of remoteItems) {
    const existing = map.get(r.id);
    if (!existing || (r.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      map.set(r.id, r);
    }
  }
  cache.items = [...map.values(), ...cache.items.filter(i => !hasID(i))];
}

// Keep the download cursor independent of local edits. An edit made while a
// request is in flight must survive even if its timestamp precedes serverTime.
let lastFullPull = 0;
async function syncWithCloud(cache, timeout, full = false) {
  const creds = getCreds();
  if (!creds.token) return { ok: false, reason: 'not_signed_in' };
  full = full || Date.now() - lastFullPull >= 300000;
  const ids = new Set(cache.pending);
  const changes = cache.items.filter(i => hasID(i) && ids.has(i.id));
  const sent = new Map(changes.map(i => [i.id, i.updatedAt]));
  const cursor = full ? 0 : Math.max(0, cache.lastSyncedAt - 30000);
  try {
    const res = await apiRequest(creds.server, '/api/sync', 'POST',
      { lastSyncedAt: cursor, changes }, creds.token, timeout);
    if (!res || !Array.isArray(res.items) || !Number.isFinite(res.serverTime)) {
      throw new Error('Invalid sync response');
    }
    const received = res.items.filter(hasID);
    // The foreground editor or a widget may have written a newer copy.
    const latest = loadCache();
    const pending = new Set(latest.pending);
    const local = new Map(latest.items.filter(hasID).map(i => [i.id, i]));
    for (const [id, stamp] of sent) {
      if (local.get(id)?.updatedAt === stamp) pending.delete(id);
    }
    for (const remote of received) {
      const here = local.get(remote.id);
      if (!here) continue;
      if (remote.updatedAt >= here.updatedAt) pending.delete(here.id);
      // Repair edits skipped by the old cursor logic, including deletions.
      else if (full && here.updatedAt > remote.updatedAt && !sent.has(here.id)) pending.add(here.id);
    }
    mergeLWW(latest, received);
    latest.pending = [...pending];
    latest.lastSyncedAt = Math.max(cache.lastSyncedAt, latest.lastSyncedAt, res.serverTime);
    saveCache(latest);
    Object.assign(cache, latest);
    if (full) lastFullPull = Date.now();
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

const languageKey = 'momentum_ui_language';
const systemChinese = Device.language().toLowerCase().startsWith('zh');
const useChinese = choice => choice === 'zh' || (choice !== 'en' && systemChinese);
let language = Keychain.contains(languageKey) ? Keychain.get(languageKey) : 'system';
let chinese = useChinese(language);
const tr = (en, zh) => chinese ? zh : en;

async function chooseLanguage() {
  const sheet = new Alert();
  sheet.title = tr('Language', '语言');
  const options = ['system', 'zh', 'en'];
  [tr('System', '跟随系统'), '简体中文', 'English'].forEach((label, i) => {
    sheet.addAction((language === options[i] ? '✓ ' : '') + label);
  });
  sheet.addCancelAction(tr('Cancel', '取消'));
  const next = options[await sheet.presentSheet()];
  if (!next) return;
  Keychain.set(languageKey, next);
  language = next;
  chinese = useChinese(next);
}

function runURL(parameters = {}) {
  const base = URLScheme.forRunningScript();
  const query = Object.entries(parameters)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
  return query ? base + (base.includes('?') ? '&' : '?') + query : base;
}

// ============== Home Screen Widgets ==============
function widgetRing(done, total) {
  // Draw only the track and arc. Native labels keep adapting to light/dark mode.
  const ctx = new DrawContext();
  ctx.size = new Size(40, 40);
  ctx.respectScreenScale = true;
  ctx.opaque = false;
  ctx.setLineWidth(4);
  ctx.setStrokeColor(new Color(COLOR_HEX.blue, 0.16));
  ctx.strokeEllipse(new Rect(3, 3, 34, 34));
  if (done) {
    const color = new Color(done === total ? COLOR_HEX.green : COLOR_HEX.blue);
    const path = new Path();
    const steps = Math.ceil(64 * done / total);
    ctx.setFillColor(color);
    for (let i = 0; i <= steps; i++) {
      const angle = 2 * Math.PI * i / steps * done / total;
      const x = 20 + 17 * Math.sin(angle);
      const y = 20 - 17 * Math.cos(angle);
      if (!i) path.move(new Point(x, y));
      else path.addLine(new Point(x, y));
      if (!i || i === steps) ctx.fillEllipse(new Rect(x - 2, y - 2, 4, 4));
    }
    ctx.addPath(path);
    ctx.setStrokeColor(color);
    ctx.strokePath();
  }
  return ctx.getImage();
}

function widgetTaskTitle(task) {
  const title = task.title.trim().replace(/\s+/g, ' ');
  if (title) return title;
  for (const line of task.content.split(/\r\n?|\n/)) {
    // The editor inserts day headings above a task's notes.
    if (/^\s*##\s+\d{1,2}\/\d{1,2}\s*$/.test(line)) continue;
    const plain = line.trim()
      .replace(/^(?:>\s*|(?:#{1,6}|[-+*]|\d+[.)])(?:\s+|$)|\[[ xX]\]\s*)+/, '')
      .replace(/^(\*\*|__|~~|[*_\x60])(.+)\1$/, '$2').trim();
    if (plain) return plain;
  }
  return tr('Untitled', '无标题');
}

// DrawContext has no text measurement API. Estimate by glyph, independently of the UI language.
function widgetBarCaption(title, width) {
  const minSize = width < 50 ? 10 : 11;
  const limit = width / minSize;
  const glyphs = typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter().segment(title) : title;
  let units = 0;
  let prefix = '';
  for (const entry of glyphs) {
    const glyph = entry.segment || entry;
    units += /[^\x00-\x7f]|[MWmw@]/.test(glyph) ? 1
      : /[ilI1t.,' :!]/.test(glyph) ? 0.35 : /[A-Z]/.test(glyph) ? 0.75 : 0.6;
    if (units > limit) return { text: prefix.trimEnd() + '…', size: minSize };
    if (units + 1 <= limit) prefix += glyph;
  }
  return { text: title, size: Math.min(12, Math.floor(width / units)) };
}

function widgetWeek(widget, tasks, today, weekday, labels, colors, rows) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - weekday));
  // Clip to Monday–Sunday, then pack overlapping segments into separate lanes.
  // As on the Mac, earlier tasks in the user's sort order get the first lane.
  const lanes = [[], [], []];
  for (const task of tasks) {
    const start = days.findIndex(d => task.startDate <= d && d <= task.endDate);
    if (start < 0) continue;
    let end = start;
    while (end < 6 && days[end + 1] <= task.endDate) end++;
    const lane = lanes.find(row => row.every(bar => bar.end < start || bar.start > end));
    if (lane) lane.push({ start, end, task });
  }
  const count = lanes.filter(row => row.length).length;

  // Scale the labels, dates and bars together. Nested widget stacks can truncate
  // even two-digit dates when iOS distributes the available horizontal space.
  const column = 50;
  const barsTop = 68;
  const pitch = rows > 3 ? 20 : 32;
  const ctx = new DrawContext();
  ctx.size = new Size(column * days.length, barsTop + count * pitch);
  ctx.respectScreenScale = true;
  ctx.opaque = false;
  ctx.setTextAlignedCenter();
  days.forEach((date, i) => {
    const x = column * i;
    const selected = date === today;
    ctx.setFont(Font.mediumSystemFont(13));
    ctx.setTextColor(selected ? colors.blue : colors.secondary);
    ctx.drawTextInRect(labels[i], new Rect(x, 1, column, 20));
    if (selected) {
      ctx.setFillColor(new Color(COLOR_HEX.blue));
      ctx.fillEllipse(new Rect(x + column / 2 - 17, 23, 34, 34));
    }
    ctx.setFont(Font.semiboldSystemFont(19));
    ctx.setTextColor(selected ? new Color('#FFFFFF') : colors.primary);
    ctx.drawTextInRect(String(Number(date.slice(-2))), new Rect(x, 28, column, 27));
  });
  lanes.forEach((lane, i) => {
    for (const { start, end, task } of lane) {
      const path = new Path();
      const left = column * start + (task.startDate < days[0] ? 0 : 3);
      const right = column * (end + 1) - (task.endDate > days[6] ? 0 : 3);
      path.addRoundedRect(new Rect(left, barsTop + i * pitch, right - left, pitch - 5), 5, 5);
      ctx.addPath(path);
      ctx.setFillColor(new Color(COLOR_HEX[task.color] || COLOR_HEX.blue, task.done ? 0.24 : 0.9));
      ctx.fillPath();

      const inset = start === end ? 2 : 4;
      const width = right - left - 2 * inset;
      const caption = widgetBarCaption(widgetTaskTitle(task), width);
      const height = caption.size + 3;
      const y = barsTop + i * pitch + (pitch - 5 - height) / 2;
      ctx.setFont(Font.semiboldSystemFont(caption.size));
      ctx.setTextColor(task.done ? colors.primary : Color.white());
      ctx.drawTextInRect(caption.text, new Rect(left + inset, y, width, height));
    }
  });
  widget.addImage(ctx.getImage());
}

function buildWidget(cache, family = config.widgetFamily || 'medium') {
  const widget = new ListWidget();
  widget.url = runURL();
  widget.setPadding(13, 15, 13, 15);
  widget.backgroundColor = Color.dynamic(new Color('#FFFFFF'), new Color('#1C1C1E'));
  const colors = {
    primary: Color.dynamic(new Color('#17191C'), new Color('#F6F7F9')),
    secondary: Color.dynamic(new Color('#70757F'), new Color('#A5A9B1')),
    blue: Color.dynamic(new Color(COLOR_HEX.blue), new Color('#73ABFF')),
    rule: Color.dynamic(new Color('#E5E7EB'), new Color('#38383A'))
  };
  function text(parent, value, font, color, lines = 1) {
    const label = parent.addText(value);
    label.font = font;
    label.textColor = color;
    label.lineLimit = lines;
    label.minimumScaleFactor = 0.85;
  }
  function divider() {
    const rule = widget.addStack();
    rule.size = new Size(0, 0.5);
    rule.backgroundColor = colors.rule;
    rule.addSpacer();
  }

  const now = new Date();
  const today = formatDate(now);
  const weekday = (now.getDay() + 6) % 7;
  const names = tr(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], Array.from('一二三四五六日'));
  const month = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[now.getMonth()];
  const date = tr(`${month} ${now.getDate()}`, `${now.getMonth() + 1}月${now.getDate()}日`);
  const dayName = tr(names[weekday], '周' + names[weekday]);
  const small = family === 'small';
  const large = family === 'large';
  const tasks = activeItems(cache).filter(i => i.type === 'task');
  const scheduled = tasks.filter(i => i.startDate <= today && today <= i.endDate);
  const pending = scheduled.filter(i => !i.done);
  const done = scheduled.length - pending.length;
  const limit = small ? 1 : large ? 5 : 3;
  const extra = pending.length - limit;
  const empty = done ? tr('All done', '全部完成') : tr('No plans today', '今天暂无安排');
  const heading = widget.addStack();
  heading.centerAlignContent();
  if (small) {
    const stack = heading.addStack();
    stack.layoutVertically();
    text(stack, tr(dayName + ' · ' + month, now.getMonth() + 1 + '月 · ' + dayName), Font.semiboldSystemFont(12), colors.blue);
    text(stack, String(now.getDate()), Font.boldSystemFont(30), colors.primary);
    heading.addSpacer();
    if (scheduled.length) {
      const progress = heading.addStack();
      progress.backgroundImage = widgetRing(done, scheduled.length);
      progress.size = new Size(40, 40);
      progress.centerAlignContent();
      progress.addSpacer();
      const count = scheduled.length < 100 ? `${done}/${scheduled.length}` : Math.round(done * 100 / scheduled.length) + '%';
      text(progress, count, Font.semiboldSystemFont(10), colors.blue);
      progress.addSpacer();
    }
  } else {
    text(heading, date, Font.boldSystemFont(large ? 20 : 18), colors.primary);
    heading.addSpacer(6);
    text(heading, dayName, Font.semiboldSystemFont(13), colors.blue);
    heading.addSpacer();
    if (extra > 0) {
      text(heading, tr('+' + extra + ' more', '还有 ' + extra + ' 项'), Font.mediumSystemFont(11), colors.secondary);
      heading.addSpacer(8);
    }
    if (scheduled.length) {
      heading.addImage(widgetRing(done, scheduled.length)).imageSize = new Size(19, 19);
      heading.addSpacer(4);
      text(heading, `${done}/${scheduled.length}`, Font.semiboldSystemFont(12), colors.secondary);
      heading.addSpacer(10);
    }
    const plus = heading.addStack();
    plus.url = runURL({ action: 'new' });
    plus.size = new Size(28, 28);
    plus.cornerRadius = 14;
    plus.backgroundColor = new Color(COLOR_HEX.blue, 0.12);
    plus.centerAlignContent();
    plus.addSpacer();
    text(plus, '+', Font.mediumSystemFont(21), colors.blue);
    plus.addSpacer();
  }
  if (large) {
    widget.addSpacer(11);
    widgetWeek(widget, tasks, today, weekday, names, colors, pending.length);
  }
  widget.addSpacer(large ? 10 : 7);
  divider();

  if (!pending.length) {
    widget.addSpacer();
    text(widget, empty, Font.semiboldSystemFont(15), colors.primary);
    widget.addSpacer(4);
    text(widget, small ? tr('Open Momentum', '打开 Momentum') : tr('Tap + to add a task', '轻点 + 添加任务'), Font.systemFont(12), colors.secondary);
    widget.addSpacer();
    return widget;
  }
  if (small) {
    widget.addSpacer();
    text(widget, tr(pending.length + ' to do', pending.length + ' 项待办'), Font.mediumSystemFont(11), colors.secondary);
    widget.addSpacer(3);
    text(widget, widgetTaskTitle(pending[0]), Font.semiboldSystemFont(14), colors.primary, 2);
    return widget;
  }

  for (const task of pending.slice(0, limit)) {
    // Group a short list at the center instead of stretching two rows apart.
    widget.addSpacer(5);
    if (large && pending.length < 3 && task !== pending[0]) widget.addSpacer(21);
    else widget.addSpacer();
    const row = widget.addStack();
    row.url = runURL({ action: 'item', id: task.id });
    row.centerAlignContent();
    const dot = row.addStack();
    const size = large ? 15 : 13;
    dot.size = new Size(size, size);
    dot.cornerRadius = size / 2;
    dot.borderWidth = 1.7;
    dot.borderColor = new Color(COLOR_HEX[task.color] || COLOR_HEX.blue);
    dot.addSpacer();
    row.addSpacer(8);
    text(row, widgetTaskTitle(task), Font.mediumSystemFont(large ? 16 : 14), colors.primary);
    row.addSpacer();
    const stats = checkStats(task.content);
    if (task.startDate !== task.endDate) {
      row.addSpacer(6);
      text(row, `${shortMD(task.startDate)}–${shortMD(task.endDate)}`, Font.mediumSystemFont(12), colors.secondary);
    }
    if (stats.total) {
      row.addSpacer(6);
      text(row, `${stats.done}/${stats.total}`, Font.mediumSystemFont(12), colors.secondary);
    }
  }
  widget.addSpacer();
  return widget;
}

async function showAuthFlow(cache) {
  const creds = getCreds();
  const sheet = new Alert();
  sheet.title = creds.token ? `${tr('Account', '账号')} (${creds.email || tr('Signed in', '已登录')})` : tr('Momentum Sync', 'Momentum 同步');
  sheet.message = creds.server;

  if (creds.token) {
    sheet.addAction(tr('Sync Now', '立即同步'));
    sheet.addAction(tr('Language', '语言'));
    sheet.addDestructiveAction(tr('Sign Out', '退出登录'));
    sheet.addCancelAction(tr('Cancel', '取消'));
    const idx = await sheet.presentSheet();
    if (idx === 0) {
      const r = await syncWithCloud(cache, 15, true);
      const a = new Alert();
      a.title = r.ok ? tr('Synced', '同步完成') : tr('Sync Failed', '同步失败');
      if (!r.ok) a.message = r.reason;
      a.addAction(tr('OK', '好'));
      await a.present();
    } else if (idx === 1) {
      await chooseLanguage();
    } else if (idx === 2) {
      clearCreds();
    }
    return;
  }

  sheet.addAction(tr('Sign In', '登录'));
  sheet.addAction(tr('Sign Up', '注册'));
  sheet.addAction(tr('Paste Token', '粘贴令牌'));
  sheet.addAction(tr('Server', '服务器'));
  sheet.addAction(tr('Language', '语言'));
  sheet.addCancelAction(tr('Cancel', '取消'));
  const choice = await sheet.presentSheet();

  if (choice === 0 || choice === 1) {
    const isReg = choice === 1;
    const form = new Alert();
    form.title = isReg ? tr('Create Account', '创建账号') : tr('Sign In', '登录');
    form.addTextField(tr('Email', '邮箱'), creds.email || '');
    form.addSecureTextField(tr('Password (6+ chars)', '密码（至少 6 位）'));
    form.addAction(isReg ? tr('Sign Up', '注册') : tr('Sign In', '登录'));
    form.addCancelAction(tr('Cancel', '取消'));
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
      e.title = tr('Auth Error', '登录失败');
      e.message = err.message;
      e.addAction(tr('OK', '好'));
      await e.present();
    }
  } else if (choice === 2) {
    const form = new Alert();
    form.title = tr('Paste JWT Token', '粘贴令牌');
    form.message = tr('Copy your token from Momentum on Mac or run `momentum auth token`.', '从 Mac 版 Momentum 复制令牌，或运行 momentum auth token。');
    form.addSecureTextField(tr('Bearer token', '令牌'));
    form.addAction(tr('Save & Sync', '保存并同步'));
    form.addCancelAction(tr('Cancel', '取消'));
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
          e.title = tr('Invalid Token', '令牌无效');
          e.message = err.message;
          e.addAction(tr('OK', '好'));
          await e.present();
        }
      }
    }
  } else if (choice === 3) {
    const form = new Alert();
    form.title = tr('Server URL', '服务器地址');
    form.addTextField('https://momentum.loomaic.tech', creds.server);
    form.addAction(tr('Save', '保存'));
    form.addCancelAction(tr('Cancel', '取消'));
    if ((await form.presentAlert()) === 0) {
      const nextUrl = form.textFieldValue(0).trim() || DEFAULT_SERVER;
      saveCreds({ server: nextUrl });
    }
  } else if (choice === 4) {
    await chooseLanguage();
  }
}

function calendarScript(initial) {
  return `(${calendarApp.toString()})(${pageJSON(initial)},false,${uuid.toString()});`;
}

function calendarHTML(initial) {
  return `<!doctype html><html lang="${initial.zh ? 'zh-CN' : 'en'}">
<head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Momentum</title>
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
:root{color-scheme:light dark;--bg:#f4f5f8;--paper:#fff;--ink:#181a20;--muted:#727783;--line:#e5e8ee;--blue:#2171ef;--tint:#e9f1ff;--today:#f1f6ff;--track:#e5e6eb;--segment:white;--dim:#adb1bb;--head:#fafbfc;--shade:0 2px 5px #17294705}
@media(prefers-color-scheme:dark){:root{--bg:#101114;--paper:#1d1e23;--ink:#f7f8fa;--muted:#a0a4ae;--line:#313238;--blue:#68a5ff;--tint:#203252;--today:#1e293c;--track:#292a2e;--segment:#484950;--dim:#70747c;--head:#23252b;--shade:none}}
body{margin:0;font:15px/1.4 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif;background:var(--bg);color:var(--ink);-webkit-user-select:none;user-select:none;font-variant-numeric:tabular-nums}
button,input,textarea{font:inherit;color:inherit;letter-spacing:inherit}
button{border:0;cursor:pointer;background:transparent;padding:0;touch-action:manipulation;display:inline-flex;align-items:center;justify-content:center;gap:5px;transition:opacity .14s}
button:active{opacity:.58}button:disabled{opacity:.42}
svg{width:21px;height:21px;flex-shrink:0}
h1,h2,p{margin:0}
main{max-width:790px;margin:auto;padding:calc(12px + env(safe-area-inset-top)) 16px calc(26px + env(safe-area-inset-bottom))}
.top,.row,.controls,.agenda,.toolbar,.section,.pager,.checkline{display:flex;align-items:center}
.top{gap:10px;margin-bottom:12px}
.wordmark{display:flex;align-items:center;font-size:21px;font-weight:720;letter-spacing:-.85px;gap:8px;flex:1}
.wordmark svg{width:29px;height:29px}
.widget,.account,.new,.caption{color:var(--blue);font-weight:550}
.widget{font-size:13px;min-height:34px;background:var(--tint);border-radius:18px;padding:0 12px}
.widget svg{width:16px;height:16px}
.account{border-radius:50%;width:35px;height:35px;border:1px solid var(--line);background:var(--paper);color:var(--muted)}
.account.on{color:var(--blue)}
.tabs{display:flex;gap:2px;border-radius:11px;background:var(--track);padding:3px}
.tabs button{flex:1;font-size:14px;font-weight:520;min-height:30px;border-radius:8px}
.tabs .active{background:var(--segment);font-weight:650;box-shadow:0 1px 3px #0002,0 0 1px #0001}
.pager{justify-content:space-between;margin:10px 0 9px;min-height:38px;gap:4px}
h1{font-size:23px;letter-spacing:-.7px;font-weight:690;line-height:1.2}
.controls{gap:1px;color:var(--blue)}
.controls button{min-width:32px;min-height:38px;font-weight:550}
.controls svg{width:18px}
.controls button:nth-child(2){padding:0 6px}
.panel{border-radius:16px;background:var(--paper);box-shadow:var(--shade);border:1px solid var(--line);overflow:hidden}
.labels,.columns,.lanes{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}
.labels{background:var(--head)}
.date{flex-direction:column;font-size:12px;font-weight:540;gap:4px;padding:9px 0 8px;color:var(--muted)}
.date b,.mday b{font-size:16px;font-weight:580;color:var(--ink);height:28px;width:28px;border-radius:50%;display:grid;place-items:center}
.today,.date.today b,.mday.today b{color:var(--blue)}
.date.chosen b,.mday.chosen b{background:#2973f0;color:#fff}
.date.chosen,.mday.chosen{color:var(--blue)}
.date small{display:block;width:5px;height:5px;border-radius:50%;background:var(--dim)}
.date small.off{visibility:hidden}
.date.chosen small{background:var(--blue)}
.grid{position:relative;border-top:1px solid var(--line);min-height:clamp(150px,31dvh,270px)}
.columns{position:absolute;inset:0}
.cell{min-width:0;align-items:flex-start}
.cell+.cell{border-left:1px solid var(--line)}
.cell.chosen{background:var(--today)}
.lanes{position:relative;pointer-events:none;padding:12px 0;gap:7px 0;grid-auto-rows:clamp(30px,4.4dvh,36px)}
.bar{justify-content:flex-start;position:relative;pointer-events:auto;margin:0 2px;text-align:left;color:var(--ink);font-size:13px;border-radius:7px;font-weight:560;padding:0 5px 0 7px;min-width:0;overflow:hidden;isolation:isolate}
.bar:before{position:absolute;content:"";inset:0;background:var(--tone);opacity:.16;z-index:-1}
.bar:after{position:absolute;content:"";inset:0 auto 0 0;width:3px;background:var(--tone)}
.bar span,.cut{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}
.bar.selected{background:var(--tone);color:white;box-shadow:0 2px 4px #1955ac20}
.bar.left{margin-left:0;border-top-left-radius:0;border-bottom-left-radius:0}
.bar.left:after{display:none}
.bar.right{margin-right:0;border-top-right-radius:0;border-bottom-right-radius:0}
.finished{text-decoration:line-through;opacity:.49}
.month .date{padding:8px 0}
.month .grid{min-height:68px}
.month .lanes{padding:29px 0 4px;grid-auto-rows:16px;gap:2px 0}
.month .bar{font-size:10px;margin:0 1px;padding:0 3px 0 5px;border-radius:4px}
.month .bar:after{width:2px}
.mday{padding:2px 0 0;position:relative}
.mday b{font-size:13px;width:24px;height:24px}
.mday.outside b{color:var(--dim)}.mday i{font-size:10px;color:var(--muted);position:absolute;bottom:2px;right:3px;font-style:normal}
.mday.hasMore{padding-bottom:14px}
.section{margin:16px 0 10px;gap:8px}
h2{font-size:18px;letter-spacing:-.35px;font-weight:660}
.count{font-size:13px;color:var(--muted);font-weight:540}
.new{width:36px;height:36px;background:#2973f0;color:white;border-radius:50%;margin-left:auto}
.new svg{width:22px}.row{min-height:56px;padding:0 13px 0 0}
.row+.row{border-top:1px solid var(--line)}
.toggle{width:48px;flex-shrink:0;min-height:52px;color:var(--tone)}
.toggle i,.checkline i{width:20px;height:20px;border-radius:50%;border:1.8px solid var(--tone);display:grid;place-items:center}
.toggle i.done,.checkline i.done{background:var(--tone);color:white}
.toggle svg,.checkline svg{width:13px;height:13px}
.detail{flex:1;text-align:left;min-width:0;gap:8px;padding:12px 0}
.title{flex:1;min-width:0;font-size:16px;font-weight:570;letter-spacing:-.22px}
.title small{display:flex;align-items:center;gap:5px;color:var(--muted);font-size:12px;margin-top:4px;font-weight:420;letter-spacing:0}
.title small svg{width:14px;height:14px}
.detail>svg,.arrow{width:15px;color:var(--dim)}
.ratio{display:flex;gap:6px;align-items:center;color:var(--muted);font-size:12px}
.ratio svg{width:18px;height:18px;transform:rotate(-90deg)}
.empty{padding:26px 14px;text-align:center;color:var(--muted);font-size:13px}
.empty svg{display:block;margin:0 auto 9px;color:var(--blue);width:29px;height:29px}
.empty strong{display:block;font-size:16px;color:var(--ink);margin-bottom:5px;font-weight:580}
.more{display:flex;width:100%;margin:12px 0;min-height:36px;color:var(--muted);font-size:13px}
.more svg{width:15px}
.search{display:flex;gap:8px;align-items:center;padding:0 10px 0 14px;background:var(--track);color:var(--muted);border-radius:12px;margin-bottom:12px}
.search input{font-size:16px;color:var(--ink);padding:10px 0}
dialog{width:min(100%,560px);max-width:100%;margin:auto auto 0;padding:0 18px calc(20px + env(safe-area-inset-bottom));border:none;background:var(--bg);color:var(--ink);border-radius:22px 22px 0 0;max-height:94dvh;overflow:auto;overscroll-behavior:contain}
dialog::backdrop{background:#10192c55;backdrop-filter:blur(3px)}
body:has(dialog[open]){overflow:hidden}
.toolbar{position:sticky;top:0;z-index:5;justify-content:space-between;min-height:60px;background:var(--bg);gap:6px}
.toolbar button{color:var(--blue);min-height:42px;font-size:16px}
.toolbar button:last-child{font-weight:630}
.toolbar strong{flex:1;text-align:center;font-size:16px}
input,textarea{min-width:0;background:none;outline:0;border:none;padding:0;width:100%;-webkit-user-select:text;user-select:text}
.box{padding:14px;background:var(--paper);border:1px solid var(--line);border-radius:15px;margin-bottom:12px}
#name{font-size:20px;letter-spacing:-.45px;font-weight:620}
.range{display:flex;gap:12px;margin:14px 0 0}
.range label{flex:1;color:var(--muted);font-size:12px;min-width:0}
.range input{font-size:14px;display:block;color:var(--blue);margin-top:4px;text-align:left;min-height:30px}
.swatches{display:flex;gap:0;justify-content:space-between;margin:8px 0 -5px}
.swatch{width:40px;min-height:36px}
.swatch span{width:21px;height:21px;border-radius:50%;background:var(--tone)}
.swatch.active span{outline:2px solid var(--tone);outline-offset:3px}
textarea{display:block;font-size:16px;line-height:1.5;min-height:120px;resize:vertical}
.tools{border-top:1px solid var(--line);display:flex;justify-content:space-between;margin-top:10px}
.tools button,.checkline,.remove,.flag{min-height:42px;text-align:left;color:var(--blue);font-size:14px}
.checkline{gap:10px;justify-content:flex-start;color:var(--ink);overflow-wrap:anywhere;width:100%}
.checkline i{flex-shrink:0;--tone:var(--blue);border-radius:6px}
.remove{color:#e14d47}.end{display:flex;justify-content:space-between}
.choices{display:flex;gap:9px;align-items:stretch;margin:14px 0 20px}
.choices button{flex:1;flex-direction:column;text-align:center;font-size:13px;padding:12px 3px;border-radius:14px;color:var(--blue);background:var(--paper);border:1px solid var(--line);gap:8px}
.choices svg{width:48px;height:40px}
summary{color:var(--blue);cursor:pointer;padding:6px 0}
.guide{font-size:14px;line-height:1.5;margin:10px 0 20px;padding-left:24px}
.guide li{padding-left:3px;margin-bottom:10px}
.guide li::marker{font-weight:600;color:var(--blue)}
#notice{position:fixed;z-index:15;bottom:32px;left:50%;transform:translateX(-50%);background:var(--ink);color:var(--paper);padding:10px 16px;border-radius:12px;max-width:90%;width:max-content}
#notice:empty{display:none}
@media(min-width:600px){main{padding:24px}.grid{min-height:215px}.month .grid{min-height:86px}.month .bar{font-size:12px}.month .lanes{grid-auto-rows:21px}.bar{font-size:14px}dialog{margin:auto;border-radius:22px}}
@media(max-width:365px){main{padding-left:10px;padding-right:10px}h1{font-size:20px}.wordmark{font-size:19px}.controls button{min-width:27px}.bar{padding-left:5px;font-size:11px}.new{padding:0 10px}.section{gap:5px}}
</style></head>
<body><main id="app">${calendarApp(initial, true)}</main><dialog id="sheet"></dialog><div id="notice" role="status"></div>
<script>${calendarScript(initial)}</script></body></html>`;
}

// Render the first week in Scriptable so the page has content before WebKit runs any JS.
// The WebView uses the same renderer for navigation and later updates.
function calendarApp(state, renderOnly = false, createID) {
  const { today, colors, route } = state;
  let zh = state.zh;
  const t = (en, cn) => zh ? cn : en;
  const byId = id => document.getElementById(id);
  const escape = text => String(text ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[c]);
  const paths = {
    prev:'M15 5l-7 7 7 7', next:'M9 5l7 7-7 7',
    plus:'M12 4v16M4 12h16', check:'M4 12l5 5L20 6',
    calendar:'M7 3v4m10-4v4M3 10h18M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M8 14h2m4 0h2M8 17h2',
    note:'M6 3h12a2 2 0 0 1 2 2v10l-6 6H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M20 15h-6v6M8 8h8m-8 4h5',
    widget:'M3 5q0-2 2-2h14q2 0 2 2v3q0 2-2 2H5q-2 0-2-2ZM3 15q0-2 2-2h3q2 0 2 2v4q0 2-2 2H5q-2 0-2-2ZM14 14h6v6h-6Z',
    person:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0',
    trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    list:'M3 6l2 2 4-5M12 6h9M3 12l2 2 4-5M12 12h9M3 18l2 2 4-5M12 18h9',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
    close:'M6 6l12 12M6 18 18 6'
  };
  const icon = key => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
  const mark = '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#2973f0"/><path d="M7 10h12M7 16h8M7 22h6M17 20l3 3 6-8" stroke="white" stroke-width="2.65" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>';
  let labels, days;
  const parse = date => new Date(date + 'T12:00:00');
  const stamp = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const plus = (date, n) => { const d = parse(date); d.setDate(d.getDate() + n); return stamp(d); };
  const dow = date => (parse(date).getDay()+6)%7;
  const monday = date => plus(date,-dow(date));
  const md = date => `${+date.slice(5,7)}/${+date.slice(8)}`;
  const monthName = date => zh ? `${+date.slice(5,7)}月` : parse(date).toLocaleString('en-US',{month:'long'});
  const dayName = date => zh ? `${monthName(date)}${+date.slice(8)}日` : `${monthName(date)} ${+date.slice(8)}`;
  const span = task => task.startDate === task.endDate ? md(task.startDate) : md(task.startDate)+' – '+md(task.endDate);
  const taskOn = (item, date) => item.type === 'task' && item.startDate <= date && date <= item.endDate;
  const tone = item => Object.prototype.hasOwnProperty.call(colors,item.color) ? colors[item.color] : colors.blue;
  const get = id => state.items.find(item => item.id === id);
  const title = item => escape(item.title || t('Untitled','无标题'));
  const checklist = text => String(text || '').split('\n').flatMap((line,index) => {
    const match = line.match(/^\s*(?:-\s*)?\[([ xX])\]\s*(.*)/);
    return match ? [{index,done:match[1]!==' ',label:match[2]}] : [];
  });
  let mode = 'week', date = today, all = false, query = '', lastCell = null;
  if (renderOnly) return render();

  const main = byId('app');
  const sheet = byId('sheet');
  let waitingForItem = route.action === 'item' && !get(route.id);
  const queue = [];
  let waiter, inFlight, busy = false, timer;
  let draft, flushTimer, creating = false, removed = false;
  const dirty = new Set();
  function notice(text) {
    byId('notice').textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => byId('notice').textContent = '',3500);
  }
  // WebKit may receive input before Scriptable starts listening. Keep one
  // ordered stream of edits and let polling yield to the editor.
  function dispatch() {
    if (!waiter || !queue.length) return;
    const respond = waiter;
    waiter = null;
    inFlight = queue.shift();
    respond(inFlight);
  }
  window.nextAction = callback => { waiter = callback; dispatch(); };
  function send(action) {
    if (action.type !== 'draft' && action.type !== 'sync') busy = true;
    const prev = queue[queue.length-1];
    if (action.type === 'draft' && prev?.type === 'draft' && prev.item.id === action.item.id) {
      prev.item = action.item;
      prev.fields = [...new Set([...prev.fields, ...action.fields])];
    } else queue.push(action);
    dispatch();
  }
  function poll() {
    if (state.signedIn && !document.hidden && !busy && !inFlight && !queue.length) send({type:'sync'});
  }
  if (typeof setInterval === 'function') setInterval(poll, 4000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
    else poll();
  });
  window.receive = reply => {
    // A launch pull does not acknowledge the editor's first queued action.
    const ack = inFlight?.type === reply.type ? inFlight : null;
    if (ack) inFlight = null;
    if (reply.refreshing) setTimeout(poll, 550);
    const background = reply.type === 'sync' || reply.type === 'draft';
    if (!background) busy = false;
    if (reply.error) {
      if (reply.removed) removed = true;
      if (ack?.fields) for (const key of ack.fields) dirty.add(key);
      if (sheet.open && byId('formError')) byId('formError').textContent = reply.error;
      else notice(reply.error);
      return;
    }
    if (reply.type === 'preview') return;
    if (typeof reply.zh === 'boolean' && zh !== reply.zh) {
      zh = reply.zh;
      document.documentElement.lang = zh ? 'zh-CN' : 'en';
    }
    if (typeof reply.signedIn === 'boolean') state.signedIn = reply.signedIn;
    const redraw = !background || JSON.stringify(state.items) !== JSON.stringify(reply.items);
    state.items = reply.items;
    if (background) {
      if (draft && sheet.open) {
        const incoming = get(draft.id);
        if (incoming) {
          creating = false;
          updateEditor(incoming);
        } else if (!creating && !removed) {
          // Keep the text available to copy, without resurrecting the item.
          removed = true;
          clearTimeout(flushTimer);
          byId('formError').textContent = t('Deleted on another device. Copy any text you need before closing.',
            '已在另一台设备删除，关闭前可复制需要的文字。');
        }
      }
      if (redraw && !sheet.open) {
        if (byId('search')) byId('agenda').innerHTML = agenda();
        else draw();
      }
      if (waitingForItem && !sheet.open && get(route.id)) showEditor(get(route.id));
      if (!reply.refreshing) waitingForItem = false;
      return;
    }
    if (sheet.open) sheet.close();
    draft = null;
    draw();
  };

  function grid(first, month) {
    const week = Array.from({length:7}, (_,i)=>plus(first,i));
    const lanes = [];
    const hidden = Array(7).fill(0);
    let bars = '';
    for (const item of state.items) {
      if (item.type !== 'task' || item.endDate < first || item.startDate > week[6]) continue;
      const start = week.findIndex(d => d >= item.startDate);
      let end = 6;
      while (end > start && week[end] > item.endDate) end--;
      const mask = (2 ** (end-start+1)-1) << start;
      let lane = lanes.findIndex(used => !(used & mask));
      if (lane < 0) lane = lanes.length;
      if (month && lane >= 2) {
        for (let i=start; i<=end; i++) hidden[i]++;
        continue;
      }
      lanes[lane] = (lanes[lane] || 0) | mask;
      const edge = (item.startDate < first ? ' left' : '') + (item.endDate > week[6] ? ' right' : '');
      const style = `grid-column:${start+1}/${end+2};grid-row:${lane+1};--tone:${tone(item)}`;
      bars += `<button class="bar${edge}${item.done?' finished':taskOn(item,date)?' selected':''}" data-edit="${escape(item.id)}" style="${style}" aria-label="${title(item)}, ${span(item)}"><span>${title(item)}</span></button>`;
    }
    const columns = week.map((d,i) => {
      const current = d===date?' chosen':'';
      const outside = month && d.slice(0,7)!==date.slice(0,7)?' outside':'';
      const cls = (d===today?' today':'')+outside+current;
      return `<button data-cell="${d}" aria-label="${dayName(d)}" class="cell${month?' mday':''}${cls}">
        ${month?`<b>${+d.slice(8)}</b>${hidden[i]?`<i>+${hidden[i]}</i>`:''}`:''}</button>`;
    }).join('');
    return `<div class="grid" style="${hidden.some(Boolean)?'min-height:85px':''}"><div class="columns">${columns}</div><div class="lanes">${bars}</div></div>`;
  }

  function calendar() {
    let start = monday(date);
    const month = mode === 'month';
    const head = days.map((label,i) => {
      if (month) return `<span class="date" style="display:flex;align-items:center">${label}</span>`;
      const d = plus(start,i);
      const dot = mode==='day'?`<small class="${state.items.some(item=>taskOn(item,d))?'':'off'}"></small>`:'';
      return `<button class="date${d===today?' today':''}${d===date?' chosen':''}" data-day="${d}" aria-pressed="${d===date}">${label}<b>${+d.slice(8)}</b>${dot}</button>`;
    }).join('');
    let rows = '';
    if (month) {
      const first = date.slice(0,8)+'01';
      start = monday(first);
      const end = parse(first);
      end.setMonth(end.getMonth()+1);
      for (let day=start; day<stamp(end); day=plus(day,7)) rows += grid(day,true);
    } else if (mode==='week') rows = grid(start,false);
    return `<section class="panel ${mode}"><div class="labels">${head}</div>${rows}</section>`;
  }

  function itemRow(item) {
    const note = item.type === 'note';
    const items = checklist(item.content);
    const count = items.filter(i => i.done).length;
    const first = (item.content || '').split('\n').find(l=>l.trim()&&!/^\s*(?:-\s*)?\[[ xX]\]/.test(l));
    const subtitle = note ? (first || md(item.startDate)) : all ? span(item) : '';
    const ratio = items.length ? `<span class="ratio"><svg viewBox="0 0 20 20" fill="none" stroke-width="2.5"><circle cx="10" cy="10" r="8" stroke="var(--line)"/><circle cx="10" cy="10" r="8" stroke="var(--tone)" pathLength="100" stroke-dasharray="${100*count/items.length} 100"/></svg>${count}/${items.length}</span>` : '';
    return `<div class="row" style="--tone:${tone(item)}">
      ${note?`<span class="toggle" style="display:grid;place-items:center">${icon('note')}</span>`:
        `<button class="toggle" data-toggle="${escape(item.id)}" aria-pressed="${!!item.done}" aria-label="${t('Complete','完成')} ${title(item)}"><i class="${item.done?'done':''}">${item.done?icon('check'):''}</i></button>`}
      <button class="detail" data-edit="${escape(item.id)}">
        <span class="title"><span class="cut${item.done?' finished':''}">${title(item)}</span>
        ${subtitle ? `<small>${note?'':icon('calendar')}<span class="cut">${escape(subtitle)}</span></small>` : ''}</span>
        ${ratio}${icon('next')}
      </button></div>`;
  }

  function agenda() {
    const notes = mode==='notes';
    const items = state.items.filter(item => (notes ? item.type==='note' : all ? item.type==='task' : taskOn(item,date)) &&
      (!query || (item.title+' '+item.content).toLowerCase().includes(query.toLowerCase())));
    items.sort((a,b)=>Number(a.done)-Number(b.done));
    const heading = notes ? labels.notes : all ? t('All tasks','全部任务') : date===today ? t('Today','今天') : `${md(date)} · ${days[dow(date)]}`;
    const count = notes ? items.length : `${items.filter(i=>i.done).length}/${items.length}`;
    const empty = query ? t('No matches','没有匹配的记录') : notes ? t('No notes yet','还没有笔记') : all ? t('No tasks yet','还没有任务') : t('Nothing scheduled','这天暂无安排');
    return `<div class="section"><h2>${heading}</h2><span class="count">${items.length?count:''}</span>
      <button class="new" data-action="new" aria-label="${notes?t('New note','新建笔记'):t('New task','新建任务')}">${icon('plus')}</button></div>
      <div class="panel">${items.length ? items.map(itemRow).join('') :
        `<div class="empty">${icon(query?'search':notes?'note':'calendar')}<strong>${empty}</strong></div>`}</div>
      ${notes?'':`<button class="more" data-action="all">${icon(all?'calendar':'list')}${all?t('Back to calendar','返回日历'):t('All tasks','全部任务')}${icon('next')}</button>`}`;
  }

  function render() {
    labels = { day:t('Day','日'), week:t('Week','周'), month:t('Month','月'), notes:t('Notes','笔记') };
    days = t('Mon Tue Wed Thu Fri Sat Sun'.split(' '), [...'一二三四五六日']);
    const first = monday(date);
    const label = mode==='week' ? `${md(first)} – ${md(plus(first,6))}` :
      mode==='month' ? (zh?`${date.slice(0,4)}年${monthName(date)}`:`${monthName(date)} ${date.slice(0,4)}`) : dayName(date);
    return `<header class="top"><div class="wordmark">${mark}Momentum</div>
      <button class="widget" data-action="widgets">${icon('widget')}${t('Widgets','小组件')}</button>
      <button class="account${state.signedIn?' on':''}" data-action="account" aria-label="${state.signedIn?t('Account','账号'):t('Sign in','登录')}">${icon('person')}</button></header>
      <nav class="tabs">${Object.keys(labels).map(key=>`<button data-mode="${key}" aria-pressed="${!all&&mode===key}" class="${!all&&mode===key?'active':''}">${labels[key]}</button>`).join('')}</nav>
      ${mode==='notes'||all?`<label class="search" style="margin-top:17px">${icon('search')}<input id="search" type="search" value="${escape(query)}" placeholder="${t('Search','搜索')}"></label>`:
        `<div class="pager"><h1>${label}</h1><div class="controls"><button data-delta="-1" aria-label="${t('Previous','上一个')}">${icon('prev')}</button><button data-action="today">${t('Today','今天')}</button><button data-delta="1" aria-label="${t('Next','下一个')}">${icon('next')}</button></div></div>${calendar()}`}
      <section id="agenda">${agenda()}</section>`;
  }

  function draw() {
    main.innerHTML = render();
  }
  function showSheet(body) {
    sheet.innerHTML = `${body}<p id="formError" role="alert" style="color:#e14d47"></p>`;
    sheet.showModal();
    sheet.scrollTop = 0;
  }

  function widgetPicker() {
    const sizes = ['small','medium','large'];
    const examples = sizes.map((size,i) => {
      const w = [26,46,40][i], h = [26,24,38][i], x=(50-w)/2, y=(40-h)/2;
      const lines = Array.from({length:[1,2,3][i]},(_,line)=>`<rect x="${x+5}" y="${y+11+line*6}" width="${w-10-line*3}" height="3" rx="1.5" fill="currentColor" opacity="${1-line*.3}"/>`).join('');
      return `<button data-preview="${size}"><svg viewBox="0 0 50 40"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="currentColor" opacity=".13"/><circle cx="${x+7}" cy="${y+6}" r="2" fill="currentColor"/>${lines}</svg>${t(['Small','Medium','Large'],['小号','中号','大号'])[i]}</button>`;
    }).join('');
    showSheet(`<div class="toolbar"><h2>${t('Widget previews','小组件预览')}</h2><button data-action="close">${t('Done','完成')}</button></div>
      <div class="choices">${examples}</div>
      <details><summary>${t('Add to Home Screen','如何添加到主屏幕')}</summary>
      <ol class="guide"><li>${t('Hold the Home Screen → Edit → Add Widget.','长按主屏幕 → 编辑 → 添加小组件。')}</li>
      <li>${t('Add Scriptable in your preferred size.','选择 Scriptable 和尺寸。')}</li>
      <li>${t('Hold the widget → Edit Widget → Script → Momentum.','长按小组件 → 编辑小组件 → Script → Momentum。')}</li></ol></details>`);
  }

  function showEditor(item) {
    const note = item ? item.type==='note' : mode==='notes';
    const start = all || note ? today : date;
    clearTimeout(flushTimer);
    flushTimer = null;
    dirty.clear();
    creating = !item;
    removed = false;
    draft = item ? {...item} : { id:createID(), type:note?'note':'task', title:'', content:'', done:false,
      startDate:start, endDate:start, color:'blue' };
    const caption = note ? (item?t('Edit note','编辑笔记'):t('New note','新建笔记')) :
      (item?t('Edit task','编辑任务'):t('New task','新建任务'));
    const names = t(['Blue','Orange','Green','Purple','Pink','Teal'],['蓝色','橙色','绿色','紫色','粉色','青色']);
    const swatches = Object.keys(colors).map((key,i)=>
      `<button class="swatch${draft.color===key?' active':''}" data-color="${key}" style="--tone:${colors[key]}" aria-label="${names[i]}"><span></span></button>`).join('');
    showSheet(`<div class="toolbar"><h2>${caption}</h2><button data-action="save">${t('Done','完成')}</button></div>
      <div class="box">
        <input id="name" aria-label="${t('Title','标题')}" placeholder="${t('Title','标题')}" value="${escape(draft.title)}" enterkeyhint="next">
        ${note?'':`<div class="range"><label>${t('Starts','开始')}<input id="start" type="date" value="${escape(draft.startDate)}"></label>
         <label>${t('Ends','结束')}<input id="end" type="date" value="${escape(draft.endDate)}"></label></div>`}
        <div class="swatches">${swatches}</div></div>
      <div class="box"><textarea id="content" placeholder="${t('Write a note or a [ ] checklist…','写下记录，或输入 [ ] 添加清单…')}" aria-label="Markdown"></textarea>
      <div class="tools"><button data-action="todo">${icon('list')}${t('Checklist','清单项')}</button>
      <button data-action="append">${icon('plus')}${t('Append','追加记录')}</button></div>
      <div id="checks"></div></div>
      <div class="end"><button class="remove" data-action="delete">${icon('trash')}${t('Delete','删除')}</button>
      ${note?'':`<button class="flag" data-action="flag">${draft.done?t('Reopen','标为未完成'):t('Mark complete','标为完成')}</button>`}</div>`);
    byId('content').value = draft.content || '';
    refreshChecks();
    if (!item) {
      byId('name').focus();
      send({type:'draft', create:true, item:{...draft}, fields:[]});
    }
  }

  function refreshChecks() {
    byId('checks').innerHTML = checklist(byId('content').value).map(c=>
      `<button class="checkline" data-check="${c.index}" aria-pressed="${c.done}"><i class="${c.done?'done':''}">${c.done?icon('check'):''}</i><span class="${c.done?'finished':''}">${escape(c.label)}</span></button>`).join('');
  }

  // Update untouched fields in place. Replacing the sheet would reset the
  // cursor, interrupt Chinese input and lose changes still waiting to be sent.
  const inputs = {title:'name',content:'content',startDate:'start',endDate:'end'};
  function updateEditor(item) {
    const protectedKeys = new Set(dirty);
    for (const action of [inFlight,...queue]) {
      if (action?.item?.id === draft.id) {
        for (const key of action.fields) protectedKeys.add(key);
      }
    }
    for (const key of ['title','content','startDate','endDate','done','color']) {
      if (protectedKeys.has(key) || draft[key] === item[key]) continue;
      draft[key] = item[key];
      const field = inputs[key] && byId(inputs[key]);
      if (field && field.value !== item[key]) {
        const focused = document.activeElement === field && typeof field.selectionStart === 'number';
        const start = field.selectionStart, end = field.selectionEnd;
        field.value = item[key];
        if (focused) field.setSelectionRange(start,end);
        if (key === 'content') refreshChecks();
      }
      if (key === 'color') sheet.querySelectorAll('.swatch').forEach(b=>b.classList.toggle('active', b.dataset.color === item.color));
      if (key === 'done' && draft.type === 'task') {
        sheet.querySelector('.flag').textContent = item.done ? t('Reopen','标为未完成') : t('Mark complete','标为完成');
      }
    }
  }
  function changed(...keys) {
    if (!draft || busy || removed) return;
    for (const key of keys) dirty.add(key);
    // Throttle, don't debounce. Long uninterrupted typing still reaches the Mac.
    if (flushTimer == null) flushTimer = setTimeout(() => flush(), 450);
  }
  function flush(finish = false) {
    clearTimeout(flushTimer);
    flushTimer = null;
    if (!draft || busy || (!dirty.size && !finish)) return;
    if (removed) {
      if (finish) { draft = null; sheet.close(); draw(); }
      return;
    }
    for (const key of dirty) {
      if (inputs[key]) draft[key] = byId(inputs[key]).value;
    }
    if (draft.type === 'task') {
      if (!draft.startDate || !draft.endDate || draft.endDate < draft.startDate) {
        byId('formError').textContent = t('Check the dates.','请检查起止日期。');
        return;
      }
      if (finish && !taskOn(draft,date)) date = draft.startDate;
    }
    if (finish) query = '';
    send({type:finish?'save':'draft',create:creating,item:{...draft},fields:[...dirty]});
    dirty.clear();
  }
  document.addEventListener('cancel', event => {
    if (draft && sheet.open) { event.preventDefault(); flush(true); }
  }, true);
  document.addEventListener('focusout', () => flush());

  function step(delta) {
    if (mode==='month') {
      const current = parse(date);
      const last = new Date(current.getFullYear(), current.getMonth()+delta+1, 0, 12);
      last.setDate(Math.min(current.getDate(),last.getDate()));
      date = stamp(last);
    } else date = plus(date, delta * (mode==='week'?7:1));
  }

  document.addEventListener('input', event => {
    const key = event.target.id;
    if (key==='search') { query = event.target.value; byId('agenda').innerHTML = agenda(); }
    if (key==='name') changed('title');
    if (key==='content') { refreshChecks(); changed('content'); }
    if (key==='start' || key==='end') changed('startDate','endDate');
    if ((key==='start'||key==='end') && byId('start').value > byId('end').value) {
      byId(key==='start'?'end':'start').value = event.target.value;
    }
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    waitingForItem = false;
    const d = button.dataset;
    const prev = lastCell;
    lastCell = null;
    if (d.mode) { mode = d.mode; all = false; query = ''; }
    else if (d.day) date = d.day;
    else if (d.cell) {
      const time = Date.now();
      date = d.cell;
      if (prev && prev.day===date && time-prev.time < 400 &&
          Math.hypot(event.clientX-prev.x,event.clientY-prev.y)<18) {
        showEditor();
        return;
      }
      lastCell = {day:date,time,x:event.clientX,y:event.clientY};
    } else if (d.delta) step(Number(d.delta));
    else if (d.edit) { showEditor(get(d.edit)); return; }
    else if (d.toggle) { send({type:'toggle',id:d.toggle}); return; }
    else if (d.preview) { send({type:'preview',family:d.preview}); return; }
    else if (d.color) {
      draft.color = d.color;
      changed('color');
      sheet.querySelectorAll('.swatch').forEach(b=>b.classList.toggle('active',b===button));
      return;
    } else if (d.check !== undefined) {
      const field = byId('content');
      const lines = field.value.split('\n');
      lines[d.check] = lines[d.check].replace(/\[([ xX])\]/,(_,v)=>v===' '?'[x]':'[ ]');
      field.value = lines.join('\n');
      changed('content');
      refreshChecks();
      return;
    } else switch (d.action) {
      case 'today': date = today; break;
      case 'all': all = !all; query = ''; break;
      case 'new': showEditor(); return;
      case 'account': send({type:'account'}); return;
      case 'widgets': widgetPicker(); return;
      case 'close': sheet.close(); return;
      case 'todo':
      case 'append': {
        const field = byId('content');
        if (field.value && !field.value.endsWith('\n')) field.value += '\n';
        if (d.action==='todo') field.value += '[ ] ';
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
        field.scrollTop = field.scrollHeight;
        changed('content');
        refreshChecks();
        return;
      }
      case 'flag':
        draft.done = !draft.done;
        changed('done');
        button.textContent = draft.done ? t('Reopen','标为未完成') : t('Mark complete','标为完成');
        return;
      case 'save': flush(true); return;
      case 'delete':
        button.dataset.action = 'confirm';
        button.textContent = t('Confirm deletion','确认删除');
        return;
      case 'confirm':
        clearTimeout(flushTimer);
        send({type:'delete',id:draft.id});
        return;
      default: return;
    }
    draw();
    if (d.mode || d.action==='all') window.scrollTo(0,0);
  });
  draw();
  if (route.action === 'new') showEditor();
  if (route.action === 'item' && get(route.id)) showEditor(get(route.id));
  if (route.action === 'widgets') widgetPicker();
  window.momentumReady = true;
}

// Only task data crosses into the local page. Tokens and native account dialogs stay in Scriptable.
function pageJSON(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function pageState(cache) {
  return { items: activeItems(cache), today: todayStr(), signedIn: !!getCreds().token, zh: chinese };
}

function applyChange(cache, action) {
  const editing = action.type === 'draft' || action.type === 'save';
  const id = editing ? action.item?.id : action.id;
  let item = id && cache.items.find(i => hasID(i) && i.id === id);
  const now = Math.max(Date.now(), cache.lastSyncedAt + 1, (item?.updatedAt || 0) + 1);
  if (item?.deletedAt || (id && !item && !(editing && action.create && typeof id === 'string'))) {
    throw new Error(tr('This item is no longer available.', '这条记录已不存在。'));
  }
  if (editing) {
    // Only transmit modified fields from the form. A late title change must
    // not restore an old copy of the body received before the last pull.
    let data = action.item || {};
    if (item && Array.isArray(action.fields)) {
      if (!action.fields.length) return false;
      const patch = { ...item };
      for (const key of ['title','content','startDate','endDate','color','done']) {
        if (action.fields.includes(key)) patch[key] = data[key];
      }
      data = patch;
    }
    const title = String(data.title || '');
    const type = item ? item.type : data.type === 'note' ? 'note' : 'task';
    const startDate = data.startDate || todayStr();
    const endDate = data.endDate || startDate;
    if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) {
      throw new Error(tr('Check the date range.', '请检查起止日期。'));
    }
    if (!item) {
      const sortOrder = activeItems(cache).reduce((min, i) => Math.min(min, i.sortOrder ?? 1000), 1000) - 100;
      item = { id: id || uuid(), type, sortOrder, deletedAt: null };
      cache.items.unshift(item);
    }
    Object.assign(item, {
      title, startDate, endDate, done: type === 'task' && !!data.done,
      content: String(data.content || ''), color: COLOR_KEYS.includes(data.color) ? data.color : 'blue'
    });
  } else if (action.type === 'toggle' && item && item.type === 'task') {
    item.done = !item.done;
  } else if (action.type === 'delete' && item) {
    item.deletedAt = now;
  } else {
    throw new Error(tr('Unknown action.', '操作无效。'));
  }
  item.updatedAt = now;
  cache.pending = [...new Set([...cache.pending, item.id])];
  return true;
}

async function previewWidget(cache, family) {
  const widget = buildWidget(cache, family);
  if (family === 'small') await widget.presentSmall();
  else if (family === 'large') await widget.presentLarge();
  else await widget.presentMedium();
}

function commitAction(cache, action) {
  const next = loadCache();
  if (!applyChange(next, action)) return false;
  saveCache(next);
  Object.assign(cache, next);
  return true;
}

async function runNativeList(cache) {
  const table = new UITable();
  table.showSeparators = true;
  let open = true, busy = false, status = '';

  async function perform(operation) {
    if (busy || !open) return;
    busy = true;
    status = '';
    let failure = tr('Could not finish. Try again.', '操作未完成，请重试。');
    try {
      const action = await operation();
      if (action) {
        commitAction(cache, action);
        failure = tr('Saved locally. Sync pending.', '已保存在本机，待同步。');
        status = tr('Saved locally. Syncing…', '已保存至本机，正在同步…');
        render();
        const result = await syncWithCloud(cache);
        status = result.ok || result.reason === 'not_signed_in' ? '' : failure;
      }
    } catch {
      status = failure;
    } finally {
      busy = false;
      render();
    }
  }

  async function addTask() {
    const form = new Alert();
    form.title = tr('New task for today', '新建今日任务');
    form.addTextField(tr('Task title', '任务标题'));
    form.addAction(tr('Add', '添加'));
    form.addCancelAction(tr('Cancel', '取消'));
    if ((await form.presentAlert()) !== 0) return;
    const title = form.textFieldValue(0).trim();
    return { type: 'save', item: { title } };
  }

  function render(reload = true) {
    if (!open) return;
    const today = todayStr();
    const tasks = activeItems(cache).filter(i => i.type === 'task' && i.startDate <= today && today <= i.endDate);
    table.removeAllRows();
    const heading = new UITableRow();
    heading.height = 60;
    const hint = tasks.length ? tr('Today · List view', '今天 · 列表模式') : tr('No plans today', '今天暂无安排');
    heading.addText('Momentum · ' + today, status || hint);
    table.addRow(heading);
    const controls = new UITableRow();
    controls.addButton(tr('+ Task', '＋ 任务')).onTap = () => perform(addTask);
    controls.addButton(tr('Account', '账号')).onTap = () => perform(async () => { await showAuthFlow(cache); });
    table.addRow(controls);
    for (const task of tasks) {
      const row = new UITableRow();
      row.addText((task.done ? '✓  ' : '○  ') + (task.title.trim() || tr('Untitled','无标题')));
      row.dismissOnSelect = false;
      row.onSelect = () => perform(() => ({ type: 'toggle', id: task.id }));
      table.addRow(row);
    }
    if (reload) table.reload();
  }

  render(false);
  try { await table.present(false); } finally { open = false; }
}

// Never present an empty or inert WebView. Retry a blocked inline bootstrap once
// through Scriptable's own JS bridge, then use the native list if it isn't ready.
async function prepareCalendar(initial) {
  const view = new WebView();
  await view.loadHTML(calendarHTML(initial));
  const ready = `window.momentumReady === true &&
    typeof window.nextAction === 'function' && typeof window.receive === 'function' &&
    document.querySelectorAll('#app [data-cell]').length === 7 && !!document.getElementById('agenda')`;
  if (await view.evaluateJavaScript(ready, false)) return view;
  const retry = `if (!window.nextAction) { ${calendarScript(initial)} }\n${ready}`;
  return await view.evaluateJavaScript(retry, false) ? view : null;
}

async function runInteractiveApp(cache, { action, id }) {
  let timer, view;
  try {
    const initial = { ...pageState(cache), colors: COLOR_HEX, route: { action, id } };
    const deadline = new Promise(resolve => {
      timer = Timer.schedule(5000, false, () => resolve(null));
    });
    view = await Promise.race([prepareCalendar(initial), deadline]);
  } catch {
    // Scriptable may fail to create, load or evaluate a WebView.
  } finally {
    if (timer) timer.invalidate();
  }
  if (!view) return runNativeList(cache);

  let dismissed = false;
  const closed = view.present(false).then(() => { dismissed = true; return null; });
  // Keep accepting local edits during uploads. Coalesce changes made during
  // one request into the next request, and drain them before Script.complete().
  let uploading, again = false;
  function upload(full = false) {
    if (!getCreds().token) return;
    if (uploading) { again = true; return; }
    uploading = (async () => {
      do {
        again = false;
        await syncWithCloud(cache, 4, full);
        full = false;
      } while (again && cache.pending.length);
    })().finally(() => { uploading = null; });
  }
  // A slow pull must not hold the editor's first local write behind a network
  // timeout. Hand WebKit the cached state, then collect the result on a later tick.
  let collecting = false;
  async function pull(full) {
    if (!uploading && !collecting) upload(full);
    if (uploading) {
      let deadline;
      try {
        await Promise.race([uploading, new Promise(resolve => {
          deadline = Timer.schedule(150, false, () => resolve());
        })]);
      } finally { if (deadline) deadline.invalidate(); }
    }
    collecting = !!uploading;
  }
  if (getCreds().token) {
    await pull(true);
    if (!dismissed) {
      const update = { type: 'sync', refreshing: collecting, items: activeItems(cache) };
      await view.evaluateJavaScript(`window.receive(${pageJSON(update)})`, false);
    }
  }
  while (!dismissed) {
    const action = await Promise.race([closed, view.evaluateJavaScript('window.nextAction(completion)', true)]);
    if (!action) break;
    let error = '';
    let changed = false;
    try {
      if (action.type === 'sync') {
        await pull(false);
      } else if (action.type === 'account') {
        if (uploading) await uploading;
        await showAuthFlow(cache);
      } else if (action.type === 'preview') await previewWidget(cache, action.family);
      else {
        // Commit locally before acknowledging the edit or attempting a network request.
        changed = commitAction(cache, action);
      }
    } catch (err) {
      error = err.message || String(err);
    }
    if (changed) upload();
    if (dismissed) break;
    const removed = !!error && !!action.item?.id && cache.items.some(i => i?.id === action.item.id && i.deletedAt);
    const reply = { ...pageState(cache), error, removed, type: action.type,
      refreshing: action.type === 'sync' && collecting };
    await view.evaluateJavaScript(`window.receive(${pageJSON(reply)})`, false);
  }
  if (uploading) await uploading;
}

async function main() {
  const cache = loadCache();
  if (config.runsInWidget) {
    await syncWithCloud(cache);
    Script.setWidget(buildWidget(cache));
  } else {
    const route = args.queryParameters || {};
    if (route.action === 'preview') {
      await syncWithCloud(cache);
      await previewWidget(cache, route.family || 'medium');
    } else if (route.action === 'list') await runNativeList(cache);
    else await runInteractiveApp(cache, route);
  }
  Script.complete();
}

// The installed launcher stays in place. Only the verified application body is
// cached, so an update starts on the next launch and never launches recursively.
async function momentumLaunch(version, builtin) {
  const fm = FileManager.local();
  let root;
  try {
    root = fm.joinPath(fm.libraryDirectory(), 'momentum-update-');
  } catch {
    return builtin();
  }
  const current = root + 'current';
  const checked = root + 'checked';
  const file = tag => root + tag + '.js';

  function rank(tag) {
    const parts = String(tag).slice(1).split('.').map(Number);
    if (parts.length !== 3 || tag !== 'v' + parts.join('.') ||
        !parts.every(n => Number.isInteger(n) && n >= 0 && n < 10000)) return -1;
    return parts[0] * 1e8 + parts[1] * 1e4 + parts[2];
  }

  async function get(url) {
    const request = new Request(url);
    request.timeoutInterval = 8;
    const text = await request.loadString();
    if (request.response.statusCode !== 200) throw Error('Update request failed');
    return text;
  }

  async function check(active) {
    // Record attempts separately, including failed and offline requests.
    const now = Date.now();
    if (fm.fileExists(checked)) {
      const age = now - Number(fm.readString(checked));
      if (age >= 0 && age < 30 * 60 * 1000) return;
    }
    fm.writeString(checked, String(now));

    const repo = 'MiJeffery/momentum';
    const release = JSON.parse(await get('https://api.github.com/repos/' + repo + '/releases/latest'));
    const tag = release.tag_name;
    if (release.draft || release.prerelease || rank(tag) <= rank(active)) return;
    const name = 'Momentum-iOS.scriptable';
    const asset = release.assets.find(a => a.name === name);
    if (!asset || !/^sha256:[0-9a-f]{64}$/.test(asset.digest) ||
        !Number.isInteger(asset.size) || asset.size <= 0 || asset.size > 2000000) return;
    const source = await get('https://github.com/' + repo + '/releases/download/' + tag + '/' + name);
    if (source.length > asset.size) return;

    // Digest the original UTF-8 bytes in a secure WebView context before parsing.
    const view = new WebView();
    await view.loadHTML('<meta charset=utf-8>', 'https://localhost/');
    const data = Data.fromString(source).toBase64String();
    const digest = await view.evaluateJavaScript(`
      const bytes = Uint8Array.from(atob('${data}'), c => c.charCodeAt(0));
      if (bytes.length !== ${asset.size}) completion('');
      else void crypto.subtle.digest('SHA-256', bytes)
        .then(hash => completion(Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')))
        .catch(() => completion(''));
    `, true);
    if (!digest || 'sha256:' + digest !== asset.digest) return;

    const pkg = JSON.parse(source);
    if (pkg.name !== 'Momentum' || typeof pkg.script !== 'string') return;
    const end = pkg.script.indexOf('async function momentumLaunch(');
    const body = pkg.script.slice(0, end);
    if (end < 1000 || !body.includes('async function main()')) return;
    const code = 'module.exports = async function () {\n' + body + '\nawait main();\n}';
    const path = file(tag);
    fm.writeString(path, code);
    if (fm.readString(path) === code && typeof importModule(path) === 'function') {
      fm.writeString(current, tag);
    }
  }

  let run = builtin;
  let active = version;
  try {
    const tag = fm.fileExists(current) && fm.readString(current);
    if (rank(tag) > rank(version) && fm.fileExists(file(tag))) {
      const cached = importModule(file(tag));
      if (typeof cached === 'function') {
        run = cached;
        active = tag;
      }
    }
  } catch {
    // A missing or unreadable module must not prevent a local launch.
  }
  if (config.runsInApp && !config.runsInWidget) check(active).catch(() => {});
  if (run !== builtin) {
    try {
      return await run();
    } catch {
      // A newer download may have completed while this version was open.
      try { if (fm.readString(current) === active) fm.writeString(current, version); } catch {}
    }
  }
  return builtin();
}

await momentumLaunch('v1.0.5', main);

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
