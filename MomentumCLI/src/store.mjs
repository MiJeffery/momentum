import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_SERVER = 'https://momentum.loomaic.tech';
export const VALID_COLORS = ['blue', 'orange', 'green', 'purple', 'pink', 'teal'];

export function getConfigDir() {
  return process.env.MOMENTUM_HOME || path.join(os.homedir(), '.momentum');
}

function ensureConfigDir() {
  const dir = getConfigDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function loadConfig() {
  const p = path.join(getConfigDir(), 'config.json');
  if (!fs.existsSync(p)) {
    return {
      server: process.env.MOMENTUM_SERVER || DEFAULT_SERVER,
      token: process.env.MOMENTUM_TOKEN || '',
      email: '',
      name: ''
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    return {
      server: process.env.MOMENTUM_SERVER || raw.server || DEFAULT_SERVER,
      token: process.env.MOMENTUM_TOKEN || raw.token || '',
      email: raw.email || '',
      name: raw.name || ''
    };
  } catch {
    return { server: DEFAULT_SERVER, token: '', email: '', name: '' };
  }
}

export function saveConfig(cfg) {
  const dir = ensureConfigDir();
  const p = path.join(dir, 'config.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

export function loadCache() {
  const p = path.join(getConfigDir(), 'cache.json');
  if (!fs.existsSync(p)) {
    return { lastSyncedAt: 0, items: [] };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    return {
      lastSyncedAt: Number(raw.lastSyncedAt) || 0,
      items: Array.isArray(raw.items) ? raw.items : []
    };
  } catch {
    return { lastSyncedAt: 0, items: [] };
  }
}

export function saveCache(cache) {
  const dir = ensureConfigDir();
  const p = path.join(dir, 'cache.json');
  fs.writeFileSync(p, JSON.stringify(cache, null, 2), { mode: 0o600 });
}

export function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(dateStr, delta) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function checkStats(content) {
  const lines = (content || '').split('\n');
  let done = 0;
  let total = 0;
  const items = [];
  lines.forEach((line, lineIndex) => {
    const m = line.match(/^\s*(?:-\s*)?\[([ xX])\]\s?(.*)$/);
    if (m) {
      total++;
      const checked = m[1].toLowerCase() === 'x';
      if (checked) done++;
      items.push({ index: items.length + 1, lineIndex, checked, text: m[2] });
    }
  });
  return { done, total, items };
}

export function toggleChecklistItem(content, selector, targetChecked) {
  const lines = (content || '').split('\n');
  const { items } = checkStats(content);
  if (items.length === 0) {
    throw new Error('No checklist [ ] items found in this record.');
  }

  let matched = null;
  const asNum = Number(selector);
  if (Number.isInteger(asNum) && asNum >= 1 && asNum <= items.length) {
    matched = items[asNum - 1];
  } else {
    const q = String(selector).toLowerCase();
    matched = items.find((it) => it.text.toLowerCase().includes(q));
  }
  if (!matched) {
    throw new Error(`Checklist item "${selector}" not found.`);
  }

  lines[matched.lineIndex] = lines[matched.lineIndex].replace(/\[[ xX]\]/, targetChecked ? '[x]' : '[ ]');
  return { content: lines.join('\n'), toggled: { ...matched, checked: targetChecked } };
}

export function activeItems(cache) {
  return cache.items
    .filter((i) => !i.deletedAt)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export function findItem(cache, idOrQuery) {
  const list = activeItems(cache);
  // Exact ID match
  let found = list.find((i) => i.id === idOrQuery);
  if (found) return found;
  // Prefix ID match
  found = list.find((i) => i.id.toLowerCase().startsWith(idOrQuery.toLowerCase()));
  if (found) return found;
  // Title substring match
  const q = idOrQuery.toLowerCase();
  const titleMatches = list.filter((i) => (i.title || '').toLowerCase().includes(q));
  if (titleMatches.length === 1) return titleMatches[0];
  if (titleMatches.length > 1) {
    throw new Error(
      `Multiple items match "${idOrQuery}". Please specify a full or prefix ID:\n` +
        titleMatches.map((m) => `  ${m.id.slice(0, 8)}  ${m.title}`).join('\n')
    );
  }
  throw new Error(`Item "${idOrQuery}" not found.`);
}

export function mergeLWW(cache, remoteItems) {
  const map = new Map(cache.items.map((i) => [i.id, i]));
  for (const r of remoteItems) {
    const existing = map.get(r.id);
    if (!existing || (r.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      map.set(r.id, r);
    }
  }
  cache.items = Array.from(map.values());
}

export function createLocalItem(cache, opts) {
  const now = Date.now();
  const today = todayStr();
  const startDate = opts.startDate || today;
  const endDate = opts.endDate && opts.endDate >= startDate ? opts.endDate : startDate;
  const active = activeItems(cache);
  const minSort = active.reduce((m, i) => Math.min(m, i.sortOrder ?? 1000), 1000);
  const color = VALID_COLORS.includes(opts.color) ? opts.color : VALID_COLORS[active.length % VALID_COLORS.length];

  const item = {
    id: crypto.randomUUID(),
    type: opts.type === 'note' ? 'note' : 'task',
    title: opts.title || '',
    color,
    done: Boolean(opts.done),
    startDate,
    endDate,
    content: opts.content || '',
    sortOrder: minSort - 100,
    updatedAt: now,
    deletedAt: null
  };
  cache.items.unshift(item);
  saveCache(cache);
  return item;
}
