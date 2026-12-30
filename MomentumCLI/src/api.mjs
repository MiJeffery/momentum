import { loadCache, loadConfig, mergeLWW, saveCache } from './store.mjs';

export async function apiFetch(server, endpoint, { method = 'GET', body, token, fetchImpl = fetch } = {}) {
  const base = server.replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetchImpl(`${base}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function syncNow({ fetchImpl = fetch } = {}) {
  const cfg = loadConfig();
  if (!cfg.token) {
    throw new Error('Not signed in. Run `momentum auth login` or set MOMENTUM_TOKEN.');
  }

  const cache = loadCache();
  const pending = cache.items.filter((i) => (i.updatedAt ?? 0) > cache.lastSyncedAt);

  const res = await apiFetch(cfg.server, '/api/sync', {
    method: 'POST',
    token: cfg.token,
    body: { lastSyncedAt: cache.lastSyncedAt, changes: pending },
    fetchImpl
  });

  if (Array.isArray(res.items) && res.items.length > 0) {
    mergeLWW(cache, res.items);
  }
  const maxItemTs = (res.items || []).reduce((m, i) => Math.max(m, i.updatedAt || 0), 0);
  cache.lastSyncedAt = Math.max(cache.lastSyncedAt, res.serverTime || 0, maxItemTs);
  saveCache(cache);
  return {
    pushed: pending.length,
    pulled: (res.items || []).length,
    lastSyncedAt: cache.lastSyncedAt,
    cache
  };
}
