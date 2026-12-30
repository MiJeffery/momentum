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

// Each run has a fresh Scriptable environment. Only the in-memory files can persist.
async function run({
  files = new Map(), signedIn = false, offline = false, missingDirectory = false,
  family, name = 'Momentum', language = 'en', actions = [], queryParameters = {},
  preferences = new Map(), choices = []
} = {}) {
  const requests = [];
  const labels = [];
  const links = [];
  const cloudCalls = [];
  const result = { requests, labels, links, bars: [], previews: [], replies: [], completed: 0 };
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
    async presentSheet() { return choices.shift() ?? -1; }
  }
  class Request {
    constructor(url) { this.url = url; }
    set headers(value) { this._headers = { ...value }; }
    get headers() { return { ...this._headers }; }
    async loadJSON() {
      requests.push(this);
      if (offline) throw new Error('offline');
      this.response = { statusCode: 200 };
      return { serverTime: 15, items: [{ ...task }] };
    }
  }
  // Exercise the native side of the WebView bridge without a browser or external data.
  const queue = [...actions];
  class WebView {
    async loadHTML(html) {
      assert.ok(!family, 'Widgets must not present a WebView');
      assert.ok(!html.includes('mock-token'));
      const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
      assert.equal(scripts.length, 1);
      new vm.Script(scripts[0][1], { filename: 'Momentum WebView' });
      result.html = html;
    }
    present() { return new Promise(resolve => { this.close = resolve; }); }
    async evaluateJavaScript(code, useCallback) {
      if (useCallback) {
        assert.match(code, /nextAction/);
        if (queue.length) return queue.shift();
        this.close();
        return null;
      }
      assert.ok(!code.includes('mock-token'));
      vm.runInNewContext(code, { window: { receive: update => result.replies.push(update) } });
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
  class Color { static dynamic() {} }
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
    FileManager, Keychain, Request, Alert, Color, Font, WebView, ListWidget, Script, URLScheme,
    DrawContext, Path, Rect, Size: class {}, Point: class {},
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
  } else {
    assert.ok(result.html);
    assert.equal(queue.length, 0);
  }
  return result;
}

test('startup avoids iCloud whether the manager or its directory is unavailable', async () => {
  await run();
  await run({ missingDirectory: true });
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
  assert.equal(en.replies[0].zh, false);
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
    const { labels } = await run({ family, files });
    assert.ok(!labels.includes(task.title));
    assert.equal(labels.filter(text => text.startsWith('Task ')).length, count);
    if (family !== 'small') assert.ok(labels.includes(`+${tasks.length - count} more`));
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
  const elements = {
    app: {}, agenda: {}, content: {}, checks: {}, name: { focus() {} },
    sheet: { open: false, close() { this.open = false; }, showModal() { this.open = true; } }
  };
  const handlers = {};
  const page = {
    window: { scrollTo() {} },
    document: {
      getElementById: id => elements[id],
      addEventListener: (key, fn) => { handlers[key] = fn; }
    }
  };
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], page);
  const tap = dataset => handlers.click({ target: { closest: () => ({ dataset }) }, clientX: 50, clientY: 100 });
  const cells = [...elements.app.innerHTML.matchAll(/data-cell="([0-9-]+)"/g)].map(match => match[1]);
  assert.equal(cells.length, 7);
  tap({ cell: cells[3] });
  tap({ cell: cells[4] });
  assert.equal(elements.sheet.open, false);
  tap({ cell: cells[4] });
  assert.equal(elements.sheet.open, true);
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
