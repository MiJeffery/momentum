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
    app: {}, agenda: {}, notice: {}, checks: {}, formError: {},
    sheet: {
      open: false,
      close() { this.open = false; },
      showModal() {
        this.open = true;
        for (const [, id, value] of this.innerHTML.matchAll(/<input id="(\w+)"[^>]* value="([^"]*)"/g)) {
          elements[id].value = value;
        }
      },
      querySelectorAll() { return []; },
      querySelector() { return {}; }
    }
  };
  const handlers = {};
  // Advance the page's real throttle and polling callbacks without wall-clock sleeps.
  let now = 0;
  const timers = new Set();
  function schedule(fn, delay, repeat = false) {
    const timer = { fn, at: now + delay, repeat: repeat ? delay : 0 };
    timers.add(timer);
    return timer;
  }
  const page = vm.createContext({
    elements, handlers, window: { scrollTo() {} },
    setTimeout: schedule, clearTimeout: timer => timers.delete(timer),
    setInterval: (fn, delay) => schedule(fn, delay, true),
    advance(ms) {
      const end = now + ms;
      while (timers.size) {
        const timer = [...timers].sort((a, b) => a.at - b.at)[0];
        if (timer.at > end) break;
        now = timer.at;
        if (timer.repeat) timer.at += timer.repeat;
        else timers.delete(timer);
        timer.fn();
      }
      now = end;
    },
    tap(dataset) {
      handlers.click({ target: { closest: () => ({ dataset }) }, clientX: 50, clientY: 100 });
    },
    input(id, value) {
      const target = elements[id];
      target.focus();
      target.value = value;
      target.setSelectionRange(value.length, value.length);
      handlers.input({ target });
    },
    document: {
      documentElement: {},
      querySelectorAll: () => elements.app.innerHTML.match(/data-cell="/g) || [],
      getElementById: id => elements[id],
      addEventListener: (key, fn) => { handlers[key] = fn; }
    }
  });
  for (const id of ['name', 'content', 'start', 'end']) {
    elements[id] = {
      id, value: '',
      focus() { page.document.activeElement = this; },
      setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
    };
  }
  return page;
}

function nextAction(page) {
  let queued;
  page.window.nextAction(action => { queued = action; });
  assert.ok(queued, 'Expected an editor action');
  return queued;
}

// Each run has a fresh Scriptable environment. Only the in-memory files can persist.
async function run({
  files = new Map(), signedIn = false, offline = false, missingDirectory = false,
  family, name = 'Momentum', language = 'en', actions = [], queryParameters = {}, clock = Date,
  preferences = new Map(), choices = [], webFailure, onTable, remoteItems = [{ ...task }],
  onPresent, onRequest, slowPull = false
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
      if (webFailure === 'hang' || (slowPull && ms === 150)) queueMicrotask(callback);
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
      if (onRequest) return onRequest(JSON.parse(this.body), requests.length, this);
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
      if (onPresent) onPresent(this.page);
      return new Promise(resolve => { this.close = resolve; });
    }
    async evaluateJavaScript(code, useCallback) {
      if (useCallback) {
        assert.match(code, /nextAction/);
        if (queue.length) {
          const action = queue.shift();
          return typeof action === 'function' ? action(this.page) : action;
        }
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

test('a new note uploads immediately, then throttles continuous typing without pressing Done', async () => {
  const files = new Map();
  const { requests, replies } = await run({
    files, signedIn: true, remoteItems: [], clock: WidgetDate,
    actions: [
      page => {
        page.tap({ mode: 'notes' });
        page.tap({ action: 'new' });
        return nextAction(page);
      },
      page => {
        let action;
        page.window.nextAction(value => { action = value; });
        for (const title of ['M', 'Mo', 'Mom', 'Mome', 'Momen']) {
          page.input('name', title);
          page.advance(90);
          if (title !== 'Momen') assert.equal(action, undefined);
        }
        assert.equal(action.item.title, 'Momen');
        return action;
      },
      page => {
        page.input('name', 'Momentum');
        page.input('content', '没有写完的');
        page.advance(450);
        assert.equal(page.elements.sheet.open, true);
        return nextAction(page);
      }
    ]
  });
  assert.deepEqual(replies.map(r => r.type), ['sync', 'draft', 'draft', 'draft']);
  const changes = requests.flatMap(r => JSON.parse(r.body).changes);
  assert.deepEqual(changes.map(i => [i.title, i.content]), [
    ['', ''], ['Momen', ''], ['Momentum', '没有写完的']
  ]);
  assert.ok(changes.every(i => i.type === 'note' && i.id === changes[0].id));
  const { items, pending } = JSON.parse(files.get(cachePath));
  assert.deepEqual(items, changes.slice(-1));
  assert.deepEqual(pending, []);
});

test('a launch pull preserves dirty, queued and in-flight fields of an open editor', async () => {
  const files = localCache({ ...task, color: 'blue' });
  const remote = { ...task, title: 'Mac title', content: 'Mac body', updatedAt: 20, color: 'blue' };
  const { requests } = await run({
    files, signedIn: true, queryParameters: { action: 'item', id: task.id },
    onPresent(page) {
      page.input('name', '正在输入');
      page.advance(450);
      page.input('content', '本地正文');
    },
    onRequest: ({ changes }, n) => ({ items: n === 1 ? [remote] : changes, serverTime: 100000 + n }),
    actions: [
      page => {
        const { name, content, sheet } = page.elements;
        assert.equal(sheet.open, true);
        assert.equal(name.value, '正在输入');
        assert.equal(content.value, '本地正文');
        const queued = nextAction(page);
        assert.deepEqual([...queued.fields], ['title']);
        page.window.receive({ type: 'sync', items: [{ ...remote, title: 'Incoming edit' }] });
        assert.equal(name.value, '正在输入');
        assert.equal(content.value, '本地正文');
        return queued;
      },
      page => {
        page.advance(450);
        assert.equal(page.elements.content.value, '本地正文');
        return nextAction(page);
      }
    ]
  });
  const uploads = requests.map(r => JSON.parse(r.body));
  assert.equal(uploads[0].lastSyncedAt, 0);
  assert.equal(uploads[1].lastSyncedAt, 70001);
  assert.equal(uploads[1].changes[0].content, 'Mac body');
  const { items: [saved] } = JSON.parse(files.get(cachePath));
  assert.equal(saved.title, '正在输入');
  assert.equal(saved.content, '本地正文');
});

test('polling in an open editor updates untouched fields and preserves text mid-keystroke', async () => {
  const files = localCache(task);
  const { requests } = await run({
    files, signedIn: true, clock: WidgetDate, queryParameters: { action: 'item', id: task.id },
    onPresent(page) { page.input('name', 'Local title'); },
    onRequest({ changes }, n) {
      if (n === 1) return { items: [{ ...task, content: 'Remote body', updatedAt: 20 }], serverTime: 100000 };
      if (n === 3) return {
        items: [{ ...task, title: 'Remote revision', updatedAt: WidgetDate.now() + 1000 }], serverTime: 110000
      };
      return { items: changes, serverTime: 100000 };
    },
    actions: [
      page => {
        assert.equal(page.elements.name.value, 'Local title');
        assert.equal(page.elements.content.value, 'Remote body');
        page.advance(450);
        return nextAction(page);
      },
      async page => {
        await new Promise(resolve => setImmediate(resolve));
        page.advance(3450);
        page.input('content', '正在输入');
        page.advance(100);
        const poll = nextAction(page);
        assert.equal(poll.type, 'sync');
        return poll;
      },
      page => {
        const { name, content, sheet } = page.elements;
        assert.ok(sheet.open);
        assert.equal(name.value, 'Remote revision');
        assert.equal(content.value, '正在输入');
        page.advance(350);
        return nextAction(page);
      }
    ]
  });
  assert.equal(JSON.parse(requests[2].body).lastSyncedAt, 70000);
  const { items: [saved] } = JSON.parse(files.get(cachePath));
  assert.equal(saved.title, 'Remote revision');
  assert.equal(saved.content, '正在输入');
});

test('offline drafts survive relaunch and HTTP or malformed responses cannot acknowledge them', async () => {
  const files = new Map();
  const draft = { ...task, title: 'Unfinished', content: 'Still offline' };
  await run({ files, signedIn: true, offline: true, actions: [
    { type: 'draft', item: draft, create: true, fields: ['title', 'content'] }
  ] });
  const stored = JSON.parse(files.get(cachePath));
  assert.deepEqual(stored.pending, [draft.id]);
  for (const onRequest of [
    (_body, _n, request) => { request.response.statusCode = 503; return { items: [], serverTime: 100 }; },
    () => ({ items: [], serverTime: 'invalid' }),
    () => ({ items: null, serverTime: 100 }),
    () => { throw new Error('Timed out'); }
  ]) {
    const { requests, html } = await run({ files, signedIn: true, onRequest });
    assert.ok(html.includes(draft.title));
    assert.deepEqual(JSON.parse(requests[0].body).changes, stored.items);
    assert.deepEqual(JSON.parse(files.get(cachePath)), stored);
  }
  const { requests } = await run({ files, signedIn: true, remoteItems: [] });
  assert.deepEqual(JSON.parse(requests[0].body).changes, stored.items);
  assert.deepEqual(JSON.parse(files.get(cachePath)).pending, []);
  const again = await run({ files, signedIn: true, remoteItems: [] });
  assert.deepEqual(JSON.parse(again.requests[0].body).changes, []);
});

test('a full pull repairs a missed local tombstone and rejects edits to a remotely deleted task', async () => {
  const deleted = { ...task, deletedAt: 20, updatedAt: 20 };
  const other = { ...task, id: 'other' };
  const files = new Map([[cachePath, JSON.stringify({ items: [deleted, other], lastSyncedAt: 90000 })]]);
  const { requests, replies } = await run({
    files, signedIn: true,
    remoteItems: [task, { ...other, deletedAt: 30, updatedAt: 30 }],
    actions: [{ type: 'sync' }, { type: 'draft', item: { ...other, title: 'Stale' }, fields: ['title'] }]
  });
  assert.deepEqual(JSON.parse(requests[0].body), { lastSyncedAt: 0, changes: [] });
  assert.deepEqual(JSON.parse(requests[1].body).changes, [deleted]);
  assert.ok(replies.at(-1).error);
  const { items, pending } = JSON.parse(files.get(cachePath));
  assert.ok(items.every(i => i.deletedAt));
  assert.deepEqual(pending, []);
});

test('a delayed upload cannot acknowledge a newer edit even when serverTime jumps ahead', async () => {
  const files = new Map();
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  const draft = title => ({ type: 'draft', item: { ...task, title }, fields: ['title'] });
  const { requests } = await run({
    files, signedIn: true, clock: WidgetDate,
    async onRequest({ changes }, n) {
      if (n === 1) return { items: [task], serverTime: 90000 };
      if (n === 2) await delayed;
      if (n === 3) throw new Error('Connection lost');
      return { items: changes, serverTime: WidgetDate.now() + 50000 };
    },
    actions: [
      draft('First'), draft('Second'), draft('Third'),
      () => { release(); return { type: 'sync' }; }
    ]
  });
  const uploads = requests.slice(1).map(r => JSON.parse(r.body).changes[0]);
  assert.deepEqual(uploads.map(i => i.title), ['First', 'Third']);
  assert.ok(uploads[1].updatedAt > uploads[0].updatedAt);
  const saved = JSON.parse(files.get(cachePath));
  assert.deepEqual(saved.items, [uploads[1]]);
  assert.deepEqual(saved.pending, [task.id]);
  assert.ok(saved.lastSyncedAt > saved.items[0].updatedAt);
  const restarted = await run({ files, signedIn: true, remoteItems: [] });
  assert.deepEqual(JSON.parse(restarted.requests[0].body).changes, [uploads[1]]);
  assert.deepEqual(JSON.parse(files.get(cachePath)).pending, []);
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

const wed = { ...task, id: 'wed', title: 'Call', startDate: '2026-12-30', endDate: '2026-12-30' };

test('large widget labels single-day and multi-day bars and keeps date ranges in the list', async () => {
  for (const title of ['  Study  ', '']) {
    const files = localCache(wed, { ...wed, id: 'span', startDate: '2026-12-29', title, content: '- [ ] Draft' });
    const { bars, weekText, stackText } = await run({ family: 'large', files, clock: WidgetDate });
    assert.equal(bars.length, 2);
    assert.ok(bars.every(bar => bar.height === 27 && bar.y >= 68));
    const single = bars.find(bar => bar.width <= 50);
    const multi = bars.find(bar => bar.width > 50);
    assert.ok(single && single.x >= 100 && single.x + single.width <= 150);
    assert.ok(multi && multi.x >= 50 && multi.x < 100 && multi.x + multi.width <= 150);
    const captions = weekText.filter(({ rect }) => rect.y >= 68);
    assert.deepEqual(captions.map(entry => entry.text), ['Call', title.trim() || 'Draft']);
    assert.ok(stackText.includes('12/29–12/30') && stackText.includes('0/1'));
    captions.forEach(({ rect, centered }, i) => {
      const bar = bars[i];
      assert.ok(centered);
      assert.ok(rect.y >= bar.y && rect.y + rect.height <= bar.y + bar.height);
      assert.ok(rect.x >= bar.x && rect.x + rect.width <= bar.x + bar.width);
    });
  }
});

test('widget titles prefer explicit text, then a plain first line, then a localized placeholder', async () => {
  for (const [language, title, content, expected] of [
    ['en', '  Call  ', 'Different body', 'Call'],
    ['zh', ' ', '\n## 12/30\n> - [x] **会议**\n下一行', '会议'],
    ['en', '', '\n### Plan\nsecond line', 'Plan'],
    ['en', ' ', ' \n## 12/30\n', 'Untitled'],
    ['zh', '', '', '无标题']
  ]) {
    for (const family of families) {
      const files = localCache({ ...wed, title, content });
      const { stackText, weekText } = await run({ family, files, language, clock: WidgetDate });
      assert.ok(stackText.includes(expected), family + ' ' + expected);
      if (family === 'large') assert.equal(weekText.find(({ rect }) => rect.y >= 68).text, expected);
    }
  }
});

test('long widget bar titles shorten by glyph without shortening the task list', async () => {
  for (const [language, title, first] of [
    ['zh', 'Plan international review', 'Plan'],
    ['en', '用户测试和协调会议', '用户'],
    ['en', '👩‍💻开发评审和会议', '👩‍💻']
  ]) {
    const files = localCache({ ...wed, title });
    const { stackText, weekText } = await run({ family: 'large', files, language, clock: WidgetDate });
    const caption = weekText.find(({ rect }) => rect.y >= 68).text;
    assert.ok(caption.startsWith(first) && caption.endsWith('…'), caption);
    assert.ok(stackText.includes(title));
  }
});

test('the large widget uses compact lanes for more than three tasks', async () => {
  const tasks = Array.from({ length: 4 }, (_, i) => ({ ...task, id: String(i), title: 'Trip ' + i }));
  for (const count of [3, 4]) {
    const files = localCache(...tasks.slice(0, count));
    const { bars, weekText } = await run({ family: 'large', files });
    assert.equal(bars.length, 3);
    const captions = weekText.filter(({ rect }) => rect.y >= 68);
    assert.equal(captions.length, bars.length);
    const bottom = Math.max(...weekText.filter(({ rect }) => rect.y < 68).map(({ rect }) => rect.y + rect.height));
    assert.ok(bars[0].y >= bottom);
    bars.forEach((bar, i) => {
      assert.equal(bar.height, count > 3 ? 15 : 27);
      const { rect } = captions[i];
      assert.ok(rect.y >= bar.y && rect.y + rect.height <= bar.y + bar.height);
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
  const files = new Map();
  const { replies, previews } = await run({ files, actions: [
    page => {
      const { elements, tap } = page;
      const cells = [...elements.app.innerHTML.matchAll(/data-cell="([0-9-]+)"/g)].map(match => match[1]);
      assert.equal(cells.length, 7);
      tap({ cell: cells[3] });
      tap({ cell: cells[4] });
      assert.equal(elements.sheet.open, false);
      tap({ cell: cells[4] });
      assert.equal(elements.sheet.open, true);
      const draft = nextAction(page);
      assert.ok(draft.create && draft.item.id);
      assert.equal(draft.item.title, '');
      assert.equal(draft.item.content, '');
      for (const key of ['startDate', 'endDate']) assert.equal(draft.item[key], cells[4]);
      return draft;
    },
    page => {
      assert.equal(page.elements.sheet.open, true);
      page.input('name', 'Follow-up');
      page.tap({ action: 'save' });
      return nextAction(page);
    },
    page => {
      assert.equal(page.elements.sheet.open, false);
      page.tap({ mode: 'month' });
      assert.ok(page.elements.app.innerHTML.includes('class="panel month"'));
      page.tap({ action: 'widgets' });
      page.tap({ preview: 'large' });
      return nextAction(page);
    }
  ] });
  assert.deepEqual(replies.map(r => r.type), ['draft', 'save', 'preview']);
  assert.deepEqual(previews, ['large']);
  const { items } = JSON.parse(files.get(cachePath));
  assert.equal(items.length, 1);
  assert.equal(items[0].id, replies[0].items[0].id);
  assert.equal(items[0].title, 'Follow-up');
});

test('a slow launch request never holds the first local draft until the network responds', async () => {
  const files = new Map();
  const slow = Promise.withResolvers();
  const { requests } = await run({
    files, signedIn: true, slowPull: true,
    onRequest: ({ changes }, n) => n === 1 ? slow.promise : { items: changes, serverTime: 16 },
    actions: [
      page => { page.tap({action:'new'}); return nextAction(page); },
      page => {
        const saved = JSON.parse(files.get(cachePath));
        assert.equal(saved.items[0].title, '');
        assert.deepEqual(saved.pending, [saved.items[0].id]);
        slow.resolve({ items: [], serverTime: 15 });
        page.input('content', 'typing');
        page.advance(450);
        return nextAction(page);
      }
    ]
  });
  assert.equal(JSON.parse(requests.at(-1).body).changes[0].content, 'typing');
  assert.deepEqual(JSON.parse(files.get(cachePath)).pending, []);
});

test('remote deletion leaves the text available to copy and Done exits without reviving it', async () => {
  const files = localCache(task);
  const { requests } = await run({
    files, signedIn: true, queryParameters: { action: 'item', id: task.id },
    onPresent(page) { page.input('content', 'draft to copy'); },
    remoteItems: [{ ...task, updatedAt: 50, deletedAt: 50 }],
    actions: [page => {
      assert.equal(page.elements.content.value, 'draft to copy');
      assert.match(page.elements.formError.textContent, /Deleted/);
      page.tap({ action: 'save' });
      assert.equal(page.elements.sheet.open, false);
      return { type: 'preview', family: 'small' };
    }]
  });
  assert.equal(requests.length, 1);
  assert.equal(JSON.parse(files.get(cachePath)).items[0].deletedAt, 50);
});
