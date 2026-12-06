---
name: setup
description: Check whether the local Codex CLI is installed and authenticated for use from Antigravity. Use for /codex:setup or when checking Codex setup.
---

# Codex Setup Check

Resolve [scripts/codex-runner.mjs](../../scripts/codex-runner.mjs) relative to this `SKILL.md` (or fall back to `.agents/plugins/codex/scripts/codex-runner.mjs` then `$HOME/.gemini/config/plugins/codex/scripts/codex-runner.mjs`) and run:

```bash
node "$RUNNER" setup [--json]
```

Pass `--json` through if the user asked for JSON output.

Present the setup output to the user as-is.

If the output says Codex is **not installed**:
- Tell the user to install it: `npm install -g @openai/codex` (requires Node.js 18.18+).
- If a package manager is available and the user agrees, you may run that install and rerun setup.

If Codex is installed but **not authenticated**:
- Tell the user to run `codex login` in a terminal (ChatGPT sign-in or an OpenAI API key), then rerun `/codex:setup`.

Do not attempt to review code or delegate tasks until setup reports **Ready: ✅**.
