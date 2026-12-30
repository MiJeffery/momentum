import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../Momentum.js', import.meta.url), 'utf8');
const script = new vm.Script(`(async () => {\n${source}\n})()`, { filename: 'Momentum.js', lineOffset: -1 });
const cachePath = '/local/momentum_cache.json';
const task = {
  id: 'sample', title: 'Example', type: 'task', startDate: '2000-01-01', endDate: '2100-01-01',
  updatedAt: 10, done: false, content: '[x] done\n- [ ] next'
};

// Each run has a fresh Scriptable environment. Only the in-memory files can persist.
async function run({
  files = new Map(), signedIn = false, create = false, offline = false,
  missingDirectory = false, widget = false, name = 'Momentum'
} = {}) {
  const requests = [];
  const labels = [];
  const cloudCalls = [];
  const result = { requests, labels, completed: 0 };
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
  const Keychain = { contains: k => keys.has(k), get: k => keys.get(k) };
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
  class Alert {
    fields = [];
    addAction() {}
    addCancelAction() {}
    addTextField(_, value = '') { this.fields.push(value); }
    async presentAlert() {
      assert.equal(this.title, 'New Task');
      this.fields[0] = task.title;
      this.fields[3] = task.content;
      return 0;
    }
    textFieldValue(i) { return this.fields[i]; }
  }
  class UITableRow {
    cells = [];
    addText(text) {
      const cell = { text, leftAligned() {}, rightAligned() {}, centerAligned() {} };
      this.cells.push(cell);
      return cell;
    }
    addButton(text) { return this.addText(text); }
  }
  class UITable {
    rows = [];
    addRow(row) { this.rows.push(row); }
    removeAllRows() { this.rows = []; }
    reload() {}
    async present() {
      const cells = () => this.rows.flatMap(row => row.cells);
      if (create) await cells().find(c => c.text === '+ Task').onTap();
      labels.push(...cells().map(c => c.text));
    }
  }
  class ListWidget {
    setPadding() {}
    addSpacer() {}
    addText(text) {
      labels.push(text);
      return {};
    }
    addStack() { return new ListWidget(); }
    layoutHorizontally() {}
    centerAlignContent() {}
  }
  class Color { static dynamic() {} static gray() {} }
  const Font = {
    systemFont() {}, regularSystemFont() {}, mediumSystemFont() {},
    semiboldSystemFont() {}, regularMonospacedSystemFont() {}
  };
  const Script = {
    setWidget(w) { result.widget = w; },
    complete() { result.completed++; }
  };
  const URLScheme = { forRunningScript: () => `scriptable:///run?scriptName=${encodeURIComponent(name)}` };
  await script.runInNewContext({
    FileManager, Keychain, Request, Color, Font, Alert, UITable, UITableRow, ListWidget, Script,
    URLScheme, config: { runsInWidget: widget, widgetFamily: 'medium' }
  });
  assert.equal(result.completed, 1);
  assert.deepEqual(cloudCalls, [], 'The local cache must never access iCloud');
  if (widget) {
    assert.ok(result.widget instanceof ListWidget);
    assert.equal(result.widget.url, URLScheme.forRunningScript());
  }
  return result;
}

test('startup avoids iCloud whether the manager or its directory is unavailable', async () => {
  await run();
  await run({ missingDirectory: true });
});

test('signed-out tasks persist locally across launches without network requests', async () => {
  const files = new Map();
  const first = await run({ files, create: true });
  const [saved] = JSON.parse(files.get(cachePath)).items;
  assert.equal(saved.title, task.title);
  assert.equal(saved.content, task.content);
  for (const result of [first, await run({ files })]) {
    assert.ok(result.labels.some(label => label.includes(task.title)));
    assert.deepEqual(result.requests, []);
  }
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
    const { labels } = await run({ files, widget: true, signedIn: true, offline });
    assert.ok(labels.includes(task.title));
    assert.ok(labels.includes('1/2'));
  }
});

test('the signed-out widget opens the running script after a rename', async () => {
  await run({ widget: true, name: 'My Momentum + Notes' });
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
