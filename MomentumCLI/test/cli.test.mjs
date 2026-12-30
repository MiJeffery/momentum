import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCLI } from '../bin/momentum.mjs';

async function captureRun(args, opts = {}) {
  const logs = [];
  const origLog = console.log;
  console.log = (...a) => logs.push(a.join(' '));
  try {
    await runCLI(args, opts);
  } finally {
    console.log = origLog;
  }
  return logs.join('\n');
}

test('CLI offline CRUD, checklist check/uncheck, append, filters, and JSON output', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'momentum-cli-test-'));
  process.env.MOMENTUM_HOME = tmpDir;
  delete process.env.MOMENTUM_TOKEN;

  try {
    // 1. Add task with checklist
    const addOut = await captureRun([
      'add', 'Ship v1.1',
      '--start', '2026-12-30',
      '--end', '2027-01-02',
      '--color', 'blue',
      '--content', '[ ] Write changelog\\n[ ] Publish CLI',
      '--offline', '--json'
    ]);
    const created = JSON.parse(addOut);
    assert.equal(created.title, 'Ship v1.1');
    assert.equal(created.checklist.total, 2);
    assert.equal(created.checklist.done, 0);

    // 2. Append a checklist item
    const updOut = await captureRun([
      'update', 'Ship v1.1',
      '--append', '[ ] Ping Dots agent',
      '--offline', '--json'
    ]);
    const updated = JSON.parse(updOut);
    assert.equal(updated.checklist.total, 3);

    // 3. Check off item #1 and item by substring
    const chk1 = JSON.parse(await captureRun(['check', created.id.slice(0, 8), '1', '--offline', '--json']));
    assert.equal(chk1.item.checklist.done, 1);

    const chk2 = JSON.parse(await captureRun(['check', 'Ship v1.1', 'Dots', '--offline', '--json']));
    assert.equal(chk2.item.checklist.done, 2);

    // 4. Uncheck item #1
    const unchk = JSON.parse(await captureRun(['uncheck', 'Ship v1.1', '1', '--offline', '--json']));
    assert.equal(unchk.item.checklist.done, 1);

    // 5. Add a note & filter by type/date
    await captureRun(['add', 'Agent Scratchpad', '--note', '--content', 'Hello Dots', '--offline', '--json']);

    const tasksOnDate = JSON.parse(await captureRun(['list', '--date', '2026-12-31', '--offline', '--json']));
    assert.equal(tasksOnDate.count, 1);
    assert.equal(tasksOnDate.items[0].title, 'Ship v1.1');

    const notesOnly = JSON.parse(await captureRun(['list', '--type', 'note', '--offline', '--json']));
    assert.equal(notesOnly.count, 1);
    assert.equal(notesOnly.items[0].title, 'Agent Scratchpad');

    // 6. Done & delete
    const doneOut = JSON.parse(await captureRun(['done', 'Ship v1.1', '--offline', '--json']));
    assert.equal(doneOut.done, true);

    const delOut = JSON.parse(await captureRun(['delete', 'Ship v1.1', '--offline', '--json']));
    assert.equal(delOut.ok, true);

    const remaining = JSON.parse(await captureRun(['list', '--type', 'task', '--offline', '--json']));
    assert.equal(remaining.count, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.MOMENTUM_HOME;
  }
});

test('CLI auth login + delta sync with mocked server', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'momentum-cli-sync-'));
  process.env.MOMENTUM_HOME = tmpDir;
  delete process.env.MOMENTUM_TOKEN;

  const remoteItems = [
    {
      id: 'remote-1',
      type: 'task',
      title: 'Synced From Mac',
      color: 'green',
      done: false,
      startDate: '2026-12-30',
      endDate: '2026-12-31',
      content: '[x] Ready',
      sortOrder: 100,
      updatedAt: 5000,
      deletedAt: null
    }
  ];

  const mockFetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    if (url.endsWith('/api/auth/login')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { token: 'mock-jwt', user: { id: 'u1', email: 'dev@example.com' } };
        }
      };
    }
    if (url.endsWith('/api/sync')) {
      for (const ch of body.changes || []) {
        remoteItems.push(ch);
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { serverTime: 6000, items: remoteItems };
        }
      };
    }
    return { ok: false, status: 404, async json() { return { error: 'not found' }; } };
  };

  try {
    const loginRes = JSON.parse(
      await captureRun(
        ['auth', 'login', '--email', 'dev@example.com', '--password', 'secret12', '--server', 'https://mock.local', '--json'],
        { fetchImpl: mockFetch }
      )
    );
    assert.equal(loginRes.ok, true);

    const listRes = JSON.parse(await captureRun(['list', '--json'], { fetchImpl: mockFetch }));
    assert.equal(listRes.count, 1);
    assert.equal(listRes.items[0].title, 'Synced From Mac');

    const tokRes = JSON.parse(await captureRun(['auth', 'token', '--json']));
    assert.equal(tokRes.token, 'mock-jwt');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.MOMENTUM_HOME;
  }
});
