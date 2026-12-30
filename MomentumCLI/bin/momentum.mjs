#!/usr/bin/env node
import { apiFetch, syncNow } from '../src/api.mjs';
import {
  DEFAULT_SERVER,
  VALID_COLORS,
  activeItems,
  addDays,
  checkStats,
  createLocalItem,
  findItem,
  loadCache,
  loadConfig,
  saveCache,
  saveConfig,
  todayStr,
  toggleChecklistItem
} from '../src/store.mjs';

const HELP = `Momentum CLI — Fast task & note CLI for humans and AI agents

Usage:
  momentum <command> [options]

Auth:
  momentum auth login --email <e> --password <p> [--server <url>]
  momentum auth register --email <e> --password <p> [--server <url>]
  momentum auth login --token <jwt> [--server <url>]
  momentum auth status
  momentum auth token                 Print current JWT (for iOS Scriptable or agents)
  momentum auth logout

Sync:
  momentum sync                       Pull & push delta changes with cloud

Tasks & Notes:
  momentum list [filters]             List tasks/notes (auto-syncs unless --offline)
    --today                           Tasks active today
    --date YYYY-MM-DD                 Tasks active on a specific date
    --week                            Tasks active in the next 7 days
    --type task|note                  Filter by item type
    --pending | --done                Filter by completion status
    --search <query>                  Search title and markdown content
  momentum get <id|title>             Inspect a single task/note with checklist breakdown
  momentum add <title> [options]      Create a new task or note
    --note                            Create as a note (default: task)
    --start YYYY-MM-DD                Start date (default: today)
    --end YYYY-MM-DD                  End date (default: start date)
    --color <name>                    blue|orange|green|purple|pink|teal
    --content <markdown>              Initial markdown body
  momentum update <id|title> [opts]   Modify title, dates, color, status, or body
    --title <text>
    --start YYYY-MM-DD
    --end YYYY-MM-DD
    --color <name>
    --done | --undone
    --content <markdown>              Replace full markdown body
    --append <line>                   Append a line/note to the end of body
  momentum check <id|title> <n|text>  Check off a [ ] item inside a task's markdown
  momentum uncheck <id|title> <n|txt> Uncheck a [x] item inside a task's markdown
  momentum done <id|title>            Mark a task completed
  momentum undone <id|title>          Mark a task incomplete
  momentum delete <id|title>          Soft-delete an item (syncs tombstone to cloud)

Global Flags:
  --json                              Output machine-readable JSON (recommended for AI agents)
  --offline                           Operate on local cache only without syncing
  -h, --help                          Show this help message
`;

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        const boolFlags = new Set([
          'json', 'offline', 'today', 'week', 'pending', 'done', 'undone', 'note', 'help'
        ]);
        if (boolFlags.has(key) || next === undefined || next.startsWith('--')) {
          flags[key] = true;
        } else {
          flags[key] = next;
          i++;
        }
      }
    } else if (a === '-h') {
      flags.help = true;
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

function output(data, flags, prettyFn) {
  if (flags.json) {
    console.log(JSON.stringify(data, null, 2));
  } else if (prettyFn) {
    prettyFn(data);
  } else {
    console.log(data);
  }
}

function enrichItem(item) {
  const stats = checkStats(item.content);
  return {
    ...item,
    checklist: {
      done: stats.done,
      total: stats.total,
      items: stats.items.map(({ index, checked, text }) => ({ index, checked, text }))
    }
  };
}

function formatRow(item) {
  const stats = checkStats(item.content);
  const icon = item.type === 'note' ? '✎' : item.done ? '✓' : '○';
  const dates = item.type === 'task'
    ? (item.startDate === item.endDate ? item.startDate : `${item.startDate}..${item.endDate}`)
    : item.startDate;
  const ratio = stats.total > 0 ? ` [${stats.done}/${stats.total}]` : '';
  return `${icon} ${item.id.slice(0, 8)}  ${(item.title || 'Untitled').padEnd(28)}  ${dates.padEnd(22)}  (${item.color})${ratio}`;
}

async function maybeSync(flags, fetchImpl) {
  if (flags.offline) return;
  const cfg = loadConfig();
  if (!cfg.token) return;
  await syncNow({ fetchImpl });
}

export async function runCLI(argv, { fetchImpl = fetch } = {}) {
  const { positionals, flags } = parseArgs(argv);
  const cmd = positionals[0];

  if (!cmd || flags.help || cmd === 'help') {
    console.log(HELP);
    return 0;
  }

  // ---------- AUTH ----------
  if (cmd === 'auth') {
    const sub = positionals[1];
    const cfg = loadConfig();

    if (sub === 'status') {
      const info = {
        signedIn: Boolean(cfg.token),
        server: cfg.server,
        email: cfg.email || null,
        name: cfg.name || null
      };
      output(info, flags, (d) => {
        if (!d.signedIn) {
          console.log(`Not signed in (server: ${d.server})`);
        } else {
          console.log(`Signed in as ${d.name || d.email || 'user'} (${d.email || '-'})`);
          console.log(`Server: ${d.server}`);
        }
      });
      return 0;
    }

    if (sub === 'token') {
      if (!cfg.token) throw new Error('Not signed in.');
      output({ token: cfg.token }, flags, (d) => console.log(d.token));
      return 0;
    }

    if (sub === 'logout') {
      saveConfig({ server: cfg.server, token: '', email: '', name: '' });
      output({ ok: true, signedIn: false }, flags, () => console.log('Signed out.'));
      return 0;
    }

    if (sub === 'login' || sub === 'register') {
      const server = (flags.server || cfg.server || DEFAULT_SERVER).replace(/\/+$/, '');
      if (flags.token) {
        const me = await apiFetch(server, '/api/auth/me', { token: flags.token, fetchImpl });
        saveConfig({
          server,
          token: flags.token,
          email: me.user?.email || '',
          name: me.user?.name || ''
        });
        const cache = loadCache();
        cache.lastSyncedAt = 0;
        saveCache(cache);
        if (!flags.offline) await syncNow({ fetchImpl });
        output({ ok: true, server, user: me.user }, flags, () => {
          console.log(`Signed in via token as ${me.user?.name || me.user?.email} (${server})`);
        });
        return 0;
      }

      const email = flags.email;
      const password = flags.password;
      if (!email || !password) {
        throw new Error(`Usage: momentum auth ${sub} --email <email> --password <password> [--server <url>]`);
      }
      const res = await apiFetch(server, sub === 'register' ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        body: { email, password },
        fetchImpl
      });
      saveConfig({
        server,
        token: res.token,
        email: res.user.email,
        name: res.user.name || ''
      });
      const cache = loadCache();
      cache.lastSyncedAt = 0;
      saveCache(cache);
      if (!flags.offline) await syncNow({ fetchImpl });
      output({ ok: true, server, user: res.user }, flags, () => {
        console.log(`Signed in as ${res.user.email} (${server})`);
      });
      return 0;
    }

    throw new Error(`Unknown auth subcommand "${sub || ''}". Run \`momentum --help\`.`);
  }

  // ---------- SYNC ----------
  if (cmd === 'sync') {
    const res = await syncNow({ fetchImpl });
    output(
      { ok: true, pushed: res.pushed, pulled: res.pulled, lastSyncedAt: res.lastSyncedAt },
      flags,
      (d) => console.log(`Synced (pushed ${d.pushed}, pulled ${d.pulled})`)
    );
    return 0;
  }

  // ---------- LIST ----------
  if (cmd === 'list' || cmd === 'ls') {
    await maybeSync(flags, fetchImpl);
    const cache = loadCache();
    let list = activeItems(cache);
    const today = todayStr();

    if (flags.type) {
      list = list.filter((i) => i.type === flags.type);
    }
    if (flags.today) {
      list = list.filter((i) => i.type === 'task' && i.startDate <= today && i.endDate >= today);
    }
    if (flags.date) {
      list = list.filter((i) => i.type === 'task' && i.startDate <= flags.date && i.endDate >= flags.date);
    }
    if (flags.week) {
      const end = addDays(today, 6);
      list = list.filter((i) => i.type === 'task' && i.endDate >= today && i.startDate <= end);
    }
    if (flags.pending) {
      list = list.filter((i) => !i.done);
    }
    if (flags.done) {
      list = list.filter((i) => i.done);
    }
    if (flags.search) {
      const q = String(flags.search).toLowerCase();
      list = list.filter(
        (i) => (i.title || '').toLowerCase().includes(q) || (i.content || '').toLowerCase().includes(q)
      );
    }

    const enriched = list.map(enrichItem);
    output({ count: enriched.length, items: enriched }, flags, () => {
      if (enriched.length === 0) {
        console.log('No items found.');
        return;
      }
      for (const item of enriched) {
        console.log(formatRow(item));
      }
    });
    return 0;
  }

  // ---------- GET ----------
  if (cmd === 'get' || cmd === 'show') {
    const query = positionals[1];
    if (!query) throw new Error('Usage: momentum get <id|title>');
    await maybeSync(flags, fetchImpl);
    const cache = loadCache();
    const item = enrichItem(findItem(cache, query));
    output(item, flags, (it) => {
      console.log(`${it.title || 'Untitled'} (${it.id})`);
      console.log(`Type: ${it.type} | Status: ${it.done ? 'done' : 'pending'} | Color: ${it.color}`);
      if (it.type === 'task') {
        console.log(`Dates: ${it.startDate} -> ${it.endDate}`);
      }
      if (it.checklist.total > 0) {
        console.log(`Checklist: ${it.checklist.done}/${it.checklist.total}`);
      }
      if (it.content) {
        console.log('---');
        console.log(it.content);
      }
    });
    return 0;
  }

  // ---------- ADD ----------
  if (cmd === 'add' || cmd === 'new') {
    const title = positionals.slice(1).join(' ').trim();
    if (!title) throw new Error('Usage: momentum add <title> [--start YYYY-MM-DD] [--end YYYY-MM-DD] [--note]');
    await maybeSync(flags, fetchImpl);
    const cache = loadCache();
    const item = createLocalItem(cache, {
      type: flags.note ? 'note' : 'task',
      title,
      startDate: flags.start,
      endDate: flags.end,
      color: flags.color,
      content: flags.content ? String(flags.content).replace(/\\n/g, '\n') : ''
    });
    await maybeSync(flags, fetchImpl);
    const out = enrichItem(item);
    output(out, flags, () => console.log(`Created: ${formatRow(item)}`));
    return 0;
  }

  // ---------- UPDATE ----------
  if (cmd === 'update' || cmd === 'edit') {
    const query = positionals[1];
    if (!query) throw new Error('Usage: momentum update <id|title> [--title ...] [--append ...] [--start ...] [--end ...]');
    await maybeSync(flags, fetchImpl);
    const cache = loadCache();
    const item = findItem(cache, query);

    if (flags.title !== undefined) item.title = String(flags.title);
    if (flags.start !== undefined) item.startDate = String(flags.start);
    if (flags.end !== undefined) item.endDate = String(flags.end);
    if (item.endDate < item.startDate) item.endDate = item.startDate;
    if (flags.color !== undefined) {
      if (!VALID_COLORS.includes(flags.color)) {
        throw new Error(`Invalid color "${flags.color}". Valid: ${VALID_COLORS.join(', ')}`);
      }
      item.color = flags.color;
    }
    if (flags.done) item.done = true;
    if (flags.undone) item.done = false;
    if (flags.content !== undefined) {
      item.content = String(flags.content).replace(/\\n/g, '\n');
    }
    if (flags.append !== undefined) {
      const addition = String(flags.append).replace(/\\n/g, '\n');
      item.content = item.content ? `${item.content.trimEnd()}\n${addition}` : addition;
    }

    item.updatedAt = Date.now();
    saveCache(cache);
    await maybeSync(flags, fetchImpl);
    const out = enrichItem(item);
    output(out, flags, () => console.log(`Updated: ${formatRow(item)}`));
    return 0;
  }

  // ---------- CHECK / UNCHECK ----------
  if (cmd === 'check' || cmd === 'uncheck') {
    const query = positionals[1];
    const selector = positionals.slice(2).join(' ').trim();
    if (!query || !selector) throw new Error(`Usage: momentum ${cmd} <id|title> <index|text>`);
    await maybeSync(flags, fetchImpl);
    const cache = loadCache();
    const item = findItem(cache, query);
    const targetChecked = cmd === 'check';
    const { content, toggled } = toggleChecklistItem(item.content, selector, targetChecked);
    item.content = content;
    item.updatedAt = Date.now();
    saveCache(cache);
    await maybeSync(flags, fetchImpl);
    output({ item: enrichItem(item), toggled }, flags, () => {
      console.log(`${targetChecked ? '☑' : '☐'} ${toggled.text} (${item.title})`);
    });
    return 0;
  }

  // ---------- DONE / UNDONE ----------
  if (cmd === 'done' || cmd === 'undone') {
    const query = positionals[1];
    if (!query) throw new Error(`Usage: momentum ${cmd} <id|title>`);
    await maybeSync(flags, fetchImpl);
    const cache = loadCache();
    const item = findItem(cache, query);
    item.done = cmd === 'done';
    item.updatedAt = Date.now();
    saveCache(cache);
    await maybeSync(flags, fetchImpl);
    output(enrichItem(item), flags, () => console.log(formatRow(item)));
    return 0;
  }

  // ---------- DELETE ----------
  if (cmd === 'delete' || cmd === 'rm') {
    const query = positionals[1];
    if (!query) throw new Error('Usage: momentum delete <id|title>');
    await maybeSync(flags, fetchImpl);
    const cache = loadCache();
    const item = findItem(cache, query);
    const ts = Date.now();
    item.deletedAt = ts;
    item.updatedAt = ts;
    saveCache(cache);
    await maybeSync(flags, fetchImpl);
    output({ ok: true, deletedId: item.id, title: item.title }, flags, () => {
      console.log(`Deleted: ${item.title || item.id}`);
    });
    return 0;
  }

  throw new Error(`Unknown command "${cmd}". Run \`momentum --help\`.`);
}

// Run when invoked directly as CLI binary
const isDirect = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*\//, ''));
if (isDirect) {
  runCLI(process.argv.slice(2)).catch((err) => {
    if (process.argv.includes('--json')) {
      console.error(JSON.stringify({ ok: false, error: err.message }));
    } else {
      console.error(`Error: ${err.message}`);
    }
    process.exit(1);
  });
}
