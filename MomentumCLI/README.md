# Momentum CLI

Zero-dependency English CLI for **Momentum** — built for both terminal workflows and AI Agents (such as Dots, Codex, Claude, etc.) to read, summarize, schedule, and update your tasks and notes in real time.

## Install

Requires Node.js 18+.

```bash
cd MomentumCLI
npm link
momentum --help
```

Or run directly without installing:

```bash
node MomentumCLI/bin/momentum.mjs --help
```

## Authentication

```bash
# Sign in with email & password (default server: https://momentum.loomaic.tech)
momentum auth login --email you@example.com --password yourpassword

# Or sign in with a Bearer JWT token (great for GitHub-authenticated accounts or CI/Agents)
momentum auth login --token <your-jwt-token>

# Or pass via environment variables for headless agents (Dots, cron jobs, etc.)
export MOMENTUM_SERVER="https://momentum.loomaic.tech"
export MOMENTUM_TOKEN="<your-jwt-token>"
```

## Agent-Friendly Usage (`--json`)

Every command supports `--json` for structured output:

```bash
# Today's active tasks
momentum list --today --pending --json

# Next 7 days overview
momentum list --week --json

# Inspect a task (including parsed [ ] checklist items)
momentum get "Mac" --json

# Create a multi-day task
momentum add "Ship v1.1 release" --start 2026-12-30 --end 2027-01-03 --color blue --content "[ ] Write changelog\n[ ] Tag release" --json

# Append a progress note or checklist item to an existing task
momentum update "Ship v1.1" --append "[ ] Notify users" --json

# Check off checklist item #1 (or by text match)
momentum check "Ship v1.1" 1 --json
momentum check "Ship v1.1" "Tag release" --json

# Mark entire task complete / incomplete
momentum done "Ship v1.1" --json
momentum undone "Ship v1.1" --json

# Create a note
momentum add "Product ideas" --note --content "## Ideas\nFast capture everywhere." --json

# Soft-delete an item (syncs tombstone to all devices)
momentum delete "Ship v1.1" --json
```
