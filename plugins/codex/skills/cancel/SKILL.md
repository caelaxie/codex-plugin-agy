---
name: cancel
description: Cancel an active background Codex job in this repository. Use for /codex:cancel with optional job-id.
---

# Cancel Codex Job

Resolve [scripts/codex-runner.mjs](../../scripts/codex-runner.mjs) relative to this `SKILL.md` (or fall back to `.agents/plugins/codex/scripts/codex-runner.mjs` then `$HOME/.gemini/config/plugins/codex/scripts/codex-runner.mjs`) and run:

```bash
node "$RUNNER" cancel [job-id]
```

Present the command output verbatim. With no job ID, the runner cancels the most recent active job in this repository.
