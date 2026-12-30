import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../Momentum.js', import.meta.url), 'utf8');
const script = new vm.Script(`(async () => {\n${source}\n})()`, { filename: 'Momentum.js', lineOffset: -1 });
const cachePath = '/local/momentum_cache.json';
const families = ['small', 'medium', 'large'];
const task = {
  id: 'sample', title: 'Example', type: 'task', startDate: '2000-01-01', endDate: '2100-01-01',
  updatedAt: 10, done: false, content: '[x] done\n- [ ] next'
};

function localCache(...items) {
  return new Map([[cachePath, JSON.stringify({ lastSyncedAt: 0, items })]]);
}

function createPage() {
  const elements = {
    app: {}, agenda: {}, notice: {}, content: {}, checks: {}, name: { focus() {} },
    sheet: { open: false, close() { this.open = false; }, showModal() { this.open = true; } }
  };
  const handlers = {};
  return vm.createContext({
    elements, handlers, window: { scrollTo() {} }, setTimeout() {}, clearTimeout() {},
    document: {
      documentElement: {},
      querySelectorAll: () => elements.app.innerHTML.match(/data-cell="/g) || [],
      getElementById: id => elements[id],
      addEventListener: (key, fn) => { handlers[key] = fn; }
    }
  });
}

// Each run has a fresh Scriptable environment. Only the in-memory files can persist.
async function run({
  files = new Map(), signedIn = false, offline = false, missingDirectory = false,
  family, name = 'Momentum', language = 'en', actions = [], queryParameters = {}, clock = Date,
  preferences = new Map(), choices = [], webFailure, onTable, remoteItems = [{ ...task }]
} = {}) {
  const requests = [];
  const labels = [];
  const links = [];
  const cloudCalls = [];
  const result = { requests, labels, links, bars: [], weekText: [], stackText: [], previews: [], replies: [], events: [], completed: 0 };
  function unavailable(method) {
    cloudCalls.push(method);
    throw new Error(`iCloud unavailable: ${method}`);
  }
  const local = {
    documentsDirectory: () => '/local',
    joinPath: (dir, file) => `${dir}/${file}`,
    fileExists: path => files.has(path),
    readString: path => files.get(path),
    writeString: (path, contents) => files.set(path, contents),
    move(from, to) {
      assert.ok(files.has(from) && !files.has(to));
      files.set(to, files.get(from));
      files.delete(from);
    },
    isFileStoredIniCloud: () => unavailable('isFileStoredIniCloud'),
    downloadFileFromiCloud: () => unavailable('downloadFileFromiCloud')
  };
  const FileManager = {
    local: () => local,
    iCloud() {
      if (!missingDirectory) return unavailable('iCloud');
      cloudCalls.push('iCloud');
      return { ...local, documentsDirectory: () => unavailable('documentsDirectory') };
    }
  };
  const keys = new Map(signedIn ? [['momentum_jwt_token', 'mock-token']] : []);
  const Keychain = {
    contains: k => keys.has(k) || preferences.has(k),
    get: k => keys.get(k) ?? preferences.get(k),
    set: (k, v) => preferences.set(k, v)
  };
  class Alert {
    addAction() {}
    addDestructiveAction() {}
    addCancelAction() {}
    addTextField() {}
    textFieldValue() { return 'New local task'; }
    async presentAlert() { return choices.shift() ?? -1; }
    async presentSheet() { return choices.shift() ?? -1; }
  }
  const Timer = {
    schedule(ms, repeats, callback) {
      result.timeout = ms;
      if (webFailure === 'hang') queueMicrotask(callback);
      return { invalidate() { result.timerCleared = true; } };
    }
  };
  class UITableRow {
    buttons = [];
    addButton(label) {
      const button = { label };
      this.buttons.push(button);
      return button;
    }
    addText(title, subtitle) { Object.assign(this, { title, subtitle }); }
  }
  class UITable {
    removeAllRows() { this.rows = []; }
    addRow(row) { this.rows.push(row); }
    reload() {}
    async present() {
      result.events.push('list');
      result.table = this;
      if (onTable) await onTable(this);
    }
  }
  class Request {
    constructor(url) { this.url = url; }
    set headers(value) { this._headers = { ...value }; }
    get headers() { return { ...this._headers }; }
    async loadJSON() {
      result.events.push('request');
      requests.push(this);
      if (offline) throw new Error('offline');
      this.response = { statusCode: 200 };
      return { serverTime: 15, items: remoteItems };
    }
  }
  // Exercise the native side of the WebView bridge without a browser or external data.
  const queue = [...actions];
  class WebView {
    async loadHTML(html) {
      result.events.push('load');
      if (webFailure === 'hang') return new Promise(() => {});
      if (webFailure === 'load') throw new Error('WebKit failed');
      assert.ok(!family, 'Widgets must not present a WebView');
      assert.ok(!html.includes('mock-token'));
      const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
      assert.equal(scripts.length, 1);
      result.html = html;
      this.page = createPage();
      if (!webFailure) vm.runInContext(scripts[0][1], this.page);
    }
    present() {
      result.events.push('present');
      assert.ok(this.page.window.momentumReady);
      return new Promise(resolve => { this.close = resolve; });
    }
    async evaluateJavaScript(code, useCallback) {
      if (useCallback) {
        assert.match(code, /nextAction/);
        if (queue.length) return queue.shift();
        this.close();
        return null;
      }
      assert.ok(!code.includes('mock-token'));
      if (webFailure === 'blank') return false;
      if (code.startsWith('window.receive(')) {
        vm.runInNewContext(code, { window: { receive: update => result.replies.push(update) } });
      }
      return vm.runInContext(code, this.page);
    }
  }
  class Stack {
    set url(value) {
      this.link = value;
      links.push(new URL(value).searchParams);
    }
    get url() { return this.link; }
    setPadding() {}
    addSpacer() {}
    addText(text) {
      labels.push(text);
      result.stackText.push(text);
      return {};
    }
    addStack() { return new Stack(); }
    addImage() { return {}; }
    layoutHorizontally() {}
    layoutVertically() {}
    centerAlignContent() {}
  }
  class ListWidget extends Stack {
    async presentSmall() { result.previews.push('small'); }
    async presentMedium() { result.previews.push('medium'); }
    async presentLarge() { result.previews.push('large'); }
  }
  class DrawContext {
    setTextAlignedCenter() { this.centered = true; }
    setFont() {}
    setTextColor() {}
    drawTextInRect(text, rect) {
      result.weekText.push({ text, rect, size: this.size, centered: this.centered });
      labels.push(text);
    }
    setFillColor() {}
    fillEllipse() {}
    addPath() {}
    fillPath() {}
    setLineWidth() {}
    setStrokeColor() {}
    strokeEllipse() {}
    strokePath() {}
    getImage() { return {}; }
  }
  class Path {
    move() {}
    addLine() {}
    addRoundedRect(rect) { result.bars.push(rect); }
  }
  class Rect {
    constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); }
  }
  class Size {
    constructor(width, height) { Object.assign(this, { width, height }); }
  }
  class Color {
    static dynamic() {}
    static white() { return new Color('#FFFFFF'); }
  }
  const Font = {
    systemFont() {}, boldSystemFont() {}, mediumSystemFont() {},
    semiboldSystemFont() {}
  };
  const Script = {
    setWidget(w) { result.widget = w; },
    complete() { result.completed++; }
  };
  const URLScheme = { forRunningScript: () => `scriptable:///run?scriptName=${encodeURIComponent(name)}` };
  await script.runInNewContext({
    FileManager, Keychain, Request, Alert, Timer, UITable, UITableRow, Color, Font, WebView, ListWidget, Script, URLScheme,
    DrawContext, Path, Rect, Size, Point: class {}, Date: clock,
    Device: { language: () => language },
    args: { queryParameters },
    config: { runsInWidget: !!family, widgetFamily: family }
  });
  assert.equal(result.completed, 1);
  assert.deepEqual(cloudCalls, [], 'The local cache must never access iCloud');
  if (family) {
    assert.ok(result.widget instanceof ListWidget);
    assert.equal(result.widget.url, URLScheme.forRunningScript());
  } else if (queryParameters.action === 'preview') {
    assert.equal(result.html, undefined);
  } else if (['load', 'hang', 'blank'].includes(webFailure) || queryParameters.action === 'list') {
    assert.ok(result.table);
    assert.ok(!result.events.includes('present'));
  } else {
    assert.ok(result.html);
    assert.ok(result.events.includes('present'));
    assert.ok(result.timerCleared);
    assert.equal(queue.length, 0);
  }
  return result;
}

test('startup avoids iCloud whether the manager or its directory is unavailable', async () => {
  await run();
  await run({ missingDirectory: true });
});

test('first paint contains the full local week even before WebKit runs the script', async () => {
  const files = localCache({ ...task, title: 'Local </script><script>bad()</script>' });
  const { html, events, replies, requests } = await run({ signedIn: true, files });
  const markup = html.split('<script>')[0];
  assert.ok(markup.includes('min-height:clamp(150px,31dvh,270px)'));
  assert.ok(markup.includes('grid-auto-rows:clamp(30px,4.4dvh,36px)'));
  assert.equal(markup.match(/data-cell="/g).length, 7);
  assert.match(markup, /Local &lt;\/script&gt;/);
  assert.match(markup, /id="agenda"/);
  assert.deepEqual(events, ['load', 'present', 'request']);
  assert.equal(requests[0].timeoutInterval, 4);
  assert.equal(replies[0].type, 'sync');
  assert.equal(replies[0].items[0].title, task.title);
});

test('incomplete cached and synced records cannot blank the calendar or destroy the original data', async () => {
  const legacy = { id: 'legacy', type: 'task', title: 'Legacy', startDate: '2000-01-01', content: {} };
  const files = localCache(null, legacy, { ...task, content: {} });
  const before = files.get(cachePath);
  const { html } = await run({ files });
  assert.ok(html.split('<script>')[0].includes(task.title));
  assert.equal(files.get(cachePath), before);
  const { replies } = await run({ files, signedIn: true, remoteItems: [null, { ...legacy, id: 'synced' }] });
  for (const id of ['legacy', 'synced']) {
    const item = replies[0].items.find(i => i.id === id);
    assert.equal(item.endDate, legacy.startDate);
    assert.equal(item.content, '');
  }
  const stored = JSON.parse(files.get(cachePath)).items;
  assert.deepEqual(stored.find(i => i?.id === legacy.id), legacy);
  assert.ok(stored.includes(null));
});

test('blocked inline script is restarted via the native JS bridge before presentation', async () => {
  const { events } = await run({ webFailure: 'inline' });
  assert.deepEqual(events, ['load', 'present']);
});

test('an item linked from a widget can arrive after the first paint', async () => {
  const { html, replies } = await run({
    signedIn: true, queryParameters: { action: 'item', id: task.id, token: 'mock-token' }
  });
  const page = createPage();
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], page);
  assert.equal(page.elements.sheet.open, false);
  page.window.receive(replies[0]);
  assert.equal(page.elements.sheet.open, true);
  assert.ok(page.elements.sheet.innerHTML.includes(task.title));
});

test('broken, unresponsive or empty WebViews fall back to native tasks', async () => {
  for (const webFailure of ['load', 'hang', 'blank']) {
    const result = await run({ webFailure, files: localCache(task), language: 'zh' });
    assert.deepEqual(result.events, ['load', 'list']);
    assert.equal(result.timeout, 5000);
    assert.ok(result.timerCleared);
    assert.ok(result.table.rows[2].title.includes(task.title));
  }
});

test('direct list mode skips WebKit and can complete and add tasks offline', async () => {
  const files = localCache(task);
  const { events } = await run({
    files, choices: [0], queryParameters: { action: 'list' },
    async onTable(table) {
      await table.rows[2].onSelect();
      await table.rows[1].buttons[0].onTap();
    }
  });
  assert.deepEqual(events, ['list']);
  const items = JSON.parse(files.get(cachePath)).items;
  assert.equal(items[0].title, 'New local task');
  assert.equal(items[1].done, true);
});

test('language overrides persist for the app and widgets, with a system reset', async () => {
  const preferences = new Map();
  const account = { type: 'account' };
  const app = await run({ preferences, actions: [account], choices: [4, 1] });
  assert.match(app.html, /<html lang="en">/);
  assert.equal(app.replies[0].zh, true);
  assert.match((await run({ preferences })).html, /<html lang="zh-CN">/);
  for (const family of families) {
    const widget = await run({ preferences, family });
    assert.ok(widget.labels.includes('今天暂无安排'));
  }
  const en = await run({ preferences, signedIn: true, language: 'zh-Hans', actions: [account], choices: [1, 2] });
  assert.equal(en.replies.at(-1).zh, false);
  const reset = await run({ preferences, language: 'zh-Hans', actions: [account], choices: [4, 0] });
  assert.equal(reset.replies[0].zh, true);
  assert.match((await run({ preferences, language: 'fr' })).html, /<html lang="en">/);
});

test('signed-out tasks persist locally across launches without network requests', async () => {
  const files = new Map();
  const { type, title, content, startDate, endDate } = task;
  const first = await run({ files, actions: [
    { type: 'save', item: { type, title, content, startDate, endDate, color: 'blue' } }
  ] });
  const [saved] = JSON.parse(files.get(cachePath)).items;
  assert.equal(saved.title, task.title);
  assert.equal(saved.content, task.content);
  const reopened = await run({ files });
  assert.ok(reopened.html.includes(task.title));
  assert.deepEqual([...first.requests, ...reopened.requests], []);
});

test('HTML-like titles and multiline note text cannot terminate the WebView script', async () => {
  const title = 'Report </script><script>broken()</script>';
  const content = 'Quote " and backtick `\n[ ] 中文\u2028next';
  const files = localCache({ ...task, type: 'note', title, content });
  const { html } = await run({ files, queryParameters: { action: 'item', id: task.id } });
  assert.ok(html.includes('Report'));
  assert.ok(!html.includes(title));
  assert.equal(JSON.parse(files.get(cachePath)).items[0].content, content);
});

test('task toggles and deletions persist through the WebView bridge', async () => {
  const files = localCache(task);
  await run({ files, actions: [{ type: 'toggle', id: task.id }] });
  assert.equal(JSON.parse(files.get(cachePath)).items[0].done, true);
  await run({ files, actions: [{ type: 'delete', id: task.id }] });
  assert.ok(JSON.parse(files.get(cachePath)).items[0].deletedAt > 0);
  assert.ok(!(await run({ family: 'medium', files })).labels.includes(task.title));
});

test('an invalid date cannot overwrite a saved task', async () => {
  const files = localCache(task);
  const original = files.get(cachePath);
  const { replies } = await run({ files, actions: [
    { type: 'save', item: { ...task, startDate: '2026-02-30' } }
  ] });
  assert.ok(replies[0].error);
  assert.equal(files.get(cachePath), original);
});

test('sync includes authorization when the headers getter returns a copy', async () => {
  const files = new Map();
  const { requests } = await run({ files, signedIn: true });
  assert.equal(requests.length, 1);
  const [req] = requests;
  assert.equal(req.method, 'POST');
  assert.ok(req.url.endsWith('/api/sync'));
  assert.equal(req.headers.Authorization, 'Bearer mock-token');
  assert.equal(req.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(req.body), { lastSyncedAt: 0, changes: [] });
  assert.equal(JSON.parse(files.get(cachePath)).lastSyncedAt, 15);
});

test('the medium widget renders a synced checklist online and from local cache offline', async () => {
  const files = new Map();
  for (const offline of [false, true]) {
    const { labels } = await run({ files, family: 'medium', signedIn: true, offline });
    assert.ok(labels.includes(task.title));
    assert.ok(labels.includes('1/2'));
  }
});

test('all three widget sizes preview in the app without being installed', async () => {
  const actions = families.map(family => ({ type: 'preview', family }));
  const { previews } = await run({ actions });
  assert.deepEqual(previews, families);
  const direct = await run({ queryParameters: { action: 'preview', family: 'large' } });
  assert.deepEqual(direct.previews, ['large']);
});

test('local widgets work after a rename and link to tasks without losing URL parameters', async () => {
  const name = 'My Momentum + Notes';
  const id = 'item + &? /任务';
  const files = localCache({ ...task, id });
  for (const family of families) {
    const { labels, requests, links } = await run({ family, files, name });
    assert.ok(labels.includes(task.title));
    assert.deepEqual(requests, []);
    assert.ok(links.every(params => params.get('scriptName') === name));
    if (family !== 'small') {
      assert.ok(links.some(params => params.get('action') === 'new'));
      assert.ok(links.some(params => params.get('action') === 'item' && params.get('id') === id));
    }
  }
});

test('a full widget limits rows, reports overflow and excludes notes and deleted tasks', async () => {
  const tasks = Array.from({ length: 12 }, (_, i) => ({ ...task, id: String(i), title: 'Task ' + i }));
  const files = localCache({ ...task, type: 'note' }, { ...task, id: 'removed', deletedAt: 1 }, ...tasks);
  for (const [family, count] of [['small', 1], ['medium', 3], ['large', 5]]) {
    const { labels, stackText } = await run({ family, files });
    assert.ok(!labels.includes(task.title));
    assert.equal(stackText.filter(text => text.startsWith('Task ')).length, count);
    if (family !== 'small') assert.ok(labels.includes(`+${tasks.length - count} more`));
  }
});

test('large widget keeps seven full weekday and date columns with or without tasks', async () => {
  for (const language of ['en', 'zh']) {
    const days = language === 'zh' ? [...'一二三四五六日'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    for (const files of [localCache(), localCache(task)]) {
      const { weekText: drawn, bars } = await run({ family: 'large', files, language });
      const weekText = drawn.filter(({ rect }) => rect.y < 68);
      assert.equal(weekText.length, 14);
      const headerBottom = Math.max(...weekText.map(({ rect }) => rect.y + rect.height));
      assert.ok(bars.every(bar => bar.y >= 68 && bar.y >= headerBottom));
      for (const { rect, size, centered } of weekText) {
        assert.equal(centered, true);
        assert.equal(size.width, 350);
        assert.ok(rect.width >= 40 && rect.width <= size.width / 7);
        assert.ok(rect.x >= 0 && rect.x + rect.width <= size.width);
        assert.ok(rect.height > 0 && rect.y >= 0 && rect.y + rect.height <= size.height);
      }
      const dates = weekText.filter(({ text }) => /^(?:0?[1-9]|[12]\d|3[01])$/.test(text));
      assert.equal(new Set(dates.map(({ text }) => Number(text))).size, 7);
      const center = ({ rect }) => rect.x + rect.width / 2;
      days.forEach((day, i) => {
        const label = weekText.find(({ text }) => text === day);
        assert.ok(label, day);
        assert.equal(center(label), 25 + 50 * i);
        const date = dates.find(entry => center(entry) === center(label));
        assert.ok(date && date.rect.y > label.rect.y, day);
      });
    }
  }
});

// Anchor these tasks to a local Wednesday in a week that crosses New Year's Day.
class WidgetDate extends Date {
  static now() { return new Date(2026, 11, 30, 12).getTime(); }
  constructor(...args) { super(...(args.length ? args : [WidgetDate.now()])); }
}

test('large widget aligns single-day and multi-day bars and labels date ranges without titles', async () => {
  const wed = { ...task, id: 'wed', startDate: '2026-12-30', endDate: '2026-12-30' };
  const span = { ...wed, id: 'span', startDate: '2026-12-29', title: 'Study' };
  for (const title of ['Study', '']) {
    const files = localCache(wed, { ...span, title });
    const { bars, weekText } = await run({ family: 'large', files, clock: WidgetDate });
    assert.equal(bars.length, 2);
    assert.ok(bars.every(bar => bar.height === 27 && bar.y >= 68));
    const single = bars.find(bar => bar.width <= 50);
    const multi = bars.find(bar => bar.width > 50);
    assert.ok(single && single.x >= 100 && single.x + single.width <= 150);
    assert.ok(multi && multi.x >= 50 && multi.x < 100 && multi.x + multi.width <= 150);
    const captions = weekText.filter(({ rect }) => rect.y >= 68);
    assert.deepEqual(captions.map(entry => entry.text), [title || '12/29-12/30']);
    const [caption] = captions;
    assert.ok(caption.rect.y >= multi.y && caption.rect.y < multi.y + multi.height);
    assert.ok(caption.rect.x >= multi.x && caption.rect.x + caption.rect.width <= multi.x + multi.width);
  }
});

test('the large widget uses compact lanes for more than three tasks', async () => {
  const tasks = Array.from({ length: 4 }, (_, i) => ({ ...task, id: String(i), title: 'Trip ' + i }));
  for (const count of [3, 4]) {
    const files = localCache(...tasks.slice(0, count));
    const { bars, weekText } = await run({ family: 'large', files });
    assert.equal(bars.length, 3);
    const bottom = Math.max(...weekText.filter(({ rect }) => rect.y < 68).map(({ rect }) => rect.y + rect.height));
    assert.ok(bars[0].y >= bottom);
    bars.forEach((bar, i) => {
      assert.equal(bar.height, count > 3 ? 15 : 27);
      if (count > 3) assert.equal(bar.y, bars[0].y + i * 20);
    });
  }
});

test('the large widget shows a Monday-first week and separates overlapping task bars', async () => {
  const files = localCache(task, { ...task, id: 'second' }, { ...task, id: 'note', type: 'note' });
  const { labels, bars } = await run({ family: 'large', files });
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  assert.deepEqual(labels.filter(label => days.includes(label)).slice(-7), days);
  assert.equal(bars.length, 2);
  assert.ok(bars[0].width > 0 && bars[0].width === bars[1].width);
  assert.ok(bars[0].y + bars[0].height <= bars[1].y);
});

test('empty and all-complete widget states are distinct', async () => {
  const files = localCache({ ...task, done: true });
  for (const family of families) {
    assert.ok((await run({ family })).labels.includes('No plans today'));
    assert.ok((await run({ family, files })).labels.includes('All done'));
  }
  const { labels } = await run({ family: 'medium', language: 'zh' });
  assert.ok(labels.includes('今天暂无安排'));
});

test('damaged caches move to a single backup before the next successful sync', async () => {
  for (const damaged of ['{"items":[', '{"items":{}}']) {
    const files = new Map([[cachePath, damaged]]);
    await run({ files });
    await run({ files });
    assert.equal(files.size, 1);
    const [backup] = files.keys();
    assert.ok(backup.endsWith('.bak'));
    await run({ files, signedIn: true });
    assert.equal(JSON.parse(files.get(cachePath)).items[0].id, task.id);
    assert.equal(files.get(backup), damaged);
  }
});

// Execute the actual embedded calendar with just the DOM surface used by this flow.
test('the week grid selects on one tap and drafts one single-day task on a second tap', async () => {
  const { html } = await run();
  const page = createPage();
  const { elements, handlers } = page;
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], page);
  const tap = dataset => handlers.click({ target: { closest: () => ({ dataset }) }, clientX: 50, clientY: 100 });
  const cells = [...elements.app.innerHTML.matchAll(/data-cell="([0-9-]+)"/g)].map(match => match[1]);
  assert.equal(cells.length, 7);
  tap({ cell: cells[3] });
  tap({ cell: cells[4] });
  assert.equal(elements.sheet.open, false);
  tap({ cell: cells[4] });
  assert.equal(elements.sheet.open, true);
  elements.name.value = 'Unsaved';
  page.window.receive({ type: 'sync', items: [task] });
  assert.equal(elements.sheet.open, true);
  assert.equal(elements.name.value, 'Unsaved');
  for (const field of ['start', 'end']) {
    assert.ok(elements.sheet.innerHTML.includes(`id="${field}" type="date" value="${cells[4]}"`));
  }
  tap({ action: 'close' });
  tap({ mode: 'month' });
  assert.ok(elements.app.innerHTML.includes('class="panel month"'));
  tap({ action: 'widgets' });
  tap({ preview: 'large' });
  let request;
  page.window.nextAction(value => { request = value; });
  assert.equal(request.type, 'preview');
  assert.equal(request.family, 'large');
});
