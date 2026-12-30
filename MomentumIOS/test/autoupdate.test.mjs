import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';
import vm from 'node:vm';

const source = readFileSync(new URL('../Momentum.js', import.meta.url), 'utf8');
const start = source.indexOf('async function momentumLaunch(');
const end = source.lastIndexOf('await momentumLaunch(');
assert.ok(start >= 0 && end > start, 'Expected the launcher before its entry point');
const launcher = new vm.Script(source.slice(start, end) + '\nmomentumLaunch', { filename: 'Momentum.js' });

const latest = 'https://api.github.com/repos/MiJeffery/momentum/releases/latest';
const download = 'https://github.com/MiJeffery/momentum/releases/download/v1.0.6/Momentum-iOS.scriptable';
const current = '/library/momentum-update-current';
const modulePath = '/library/momentum-update-v1.0.6.js';
const payload = JSON.stringify({
  name: 'Momentum',
  script: `/* Momentum for iOS (Scriptable) ${'本机任务 '.repeat(400)} */
async function main() { record('v1.0.6'); }
async function momentumLaunch(version, builtin) { throw Error('Nested launcher'); }
await momentumLaunch('v1.0.6', main);`
});
const asset = {
  name: 'Momentum-iOS.scriptable', size: Buffer.byteLength(payload),
  digest: 'sha256:' + createHash('sha256').update(payload).digest('hex')
};
const release = { tag_name: 'v1.0.6', draft: false, prerelease: false, assets: [asset] };

// New Scriptable context per launch. Only the on-device files and clock persist.
function device() {
  const files = new Map(), modified = new Map();
  const runs = [], requests = [], imports = [], digests = [];
  let now = Date.UTC(2026, 11, 30, 10);
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const local = {
    libraryDirectory: () => '/library',
    joinPath: (dir, file) => dir + '/' + file,
    fileExists: path => files.has(path),
    modificationDate: path => modified.get(path),
    readString: path => files.get(path),
    writeString(path, text) { files.set(path, text); modified.set(path, new Clock()); }
  };
  const record = version => runs.push(version);
  function importModule(path) {
    imports.push(path);
    const module = { exports: {} };
    vm.runInNewContext(files.get(path), { module, record }, { filename: path });
    return module.exports;
  }
  class WebView {
    async loadHTML(html, base) { this.base = base; }
    evaluateJavaScript(code, callback) {
      // Run the actual WebView digest code, including its base64 decoding.
      const result = new Promise((completion, reject) => {
        assert.equal(this.base, 'https://localhost/');
        assert.equal(callback, true);
        const globals = { crypto: webcrypto, atob, TextEncoder, completion };
        const value = vm.runInNewContext(code, { ...globals, window: globals });
        Promise.resolve(value).catch(reject);
      });
      digests.push(result);
      return result;
    }
  }
  async function launch({
    widget = false, app = !widget, metadata = release, body = payload, offline = false, untilClosed
  } = {}) {
    class Request {
      constructor(url) { this.url = url; }
      async loadString() {
        requests.push(this.url);
        if (offline) throw Error('Offline');
        this.response = { statusCode: 200 };
        if (this.url === latest) return JSON.stringify(metadata);
        if (this.url === download) return body;
        throw Error('Unexpected URL: ' + this.url);
      }
    }
    const run = launcher.runInNewContext({
      FileManager: { local: () => local }, Date: Clock, Request, WebView, importModule,
      Data: { fromString: text => ({ toBase64String: () => Buffer.from(text).toString('base64') }) },
      config: { runsInApp: app, runsInWidget: widget }
    });
    await run('v1.0.5', async () => { record('builtin'); await untilClosed; });
    // Background requests may outlive main(). Drain promises before checking files.
    await tick();
    await Promise.all(digests);
    await tick();
  }
  return { launch, files, runs, requests, imports, digests, advance: minutes => { now += minutes * 60000; } };
}

test('download never blocks startup and a verified update runs in the next widget without a request', async () => {
  const phone = device();
  const downloadReady = Promise.withResolvers();
  const closed = Promise.withResolvers();
  const first = phone.launch({ body: downloadReady.promise, untilClosed: closed.promise });
  await tick();
  assert.deepEqual(phone.requests, [latest, download]);
  assert.deepEqual(phone.runs, ['builtin']);
  assert.ok(!phone.files.has(current));
  downloadReady.resolve(payload);
  closed.resolve();
  await first;
  assert.equal(phone.digests.length, 1);
  assert.equal(phone.files.get(current), 'v1.0.6');
  assert.doesNotMatch(phone.files.get(modulePath), /Nested launcher/);
  phone.advance(31);
  await phone.launch({ widget: true });
  assert.deepEqual(phone.runs, ['builtin', 'v1.0.6']);
  assert.deepEqual(phone.requests, [latest, download]);
});

test('a same-size modified package fails the digest check before import or activation', async () => {
  const phone = device();
  await phone.launch({ body: payload.replace('本机任务', '其他任务') });
  assert.equal(phone.digests.length, 1);
  assert.deepEqual(phone.runs, ['builtin']);
  assert.deepEqual(phone.imports, []);
  assert.ok(!phone.files.has(current) && !phone.files.has(modulePath));
});

test('offline launches keep the last working update and throttle repeated checks for 30 minutes', async () => {
  const phone = device();
  await phone.launch();
  phone.advance(29);
  await phone.launch({ offline: true });
  assert.deepEqual(phone.requests, [latest, download]);
  phone.advance(2);
  await phone.launch({ offline: true });
  assert.deepEqual(phone.requests, [latest, download, latest]);
  assert.deepEqual(phone.runs, ['builtin', 'v1.0.6', 'v1.0.6']);
  assert.equal(phone.files.get(current), 'v1.0.6');
});

test('drafts, prereleases, old versions and missing digests never trigger a download', async () => {
  for (const override of [
    { draft: true }, { prerelease: true }, { tag_name: 'v1.0.4' },
    { tag_name: 'v1.0.5' }, { assets: [{ ...asset, digest: undefined }] }
  ]) {
    const phone = device();
    await phone.launch({ metadata: { ...release, ...override } });
    assert.deepEqual(phone.requests, [latest], JSON.stringify(override));
    assert.deepEqual(phone.runs, ['builtin']);
    assert.ok(!phone.files.has(current));
  }
});

test('unreadable cached code falls back to the built-in app without network outside the app', async () => {
  const phone = device();
  phone.files.set(current, 'v1.0.6');
  phone.files.set(modulePath, 'module.exports = (');
  await phone.launch({ widget: true });
  await phone.launch({ app: false });
  assert.deepEqual(phone.requests, []);
  assert.deepEqual(phone.runs, ['builtin', 'builtin']);
});
