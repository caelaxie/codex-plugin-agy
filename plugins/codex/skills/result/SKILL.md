---
name: result
description: Show the stored final output for a finished background Codex job. Use for /codex:result with optional job-id.
---

# Codex Job Result

Resolve [scripts/codex-runner.mjs](../../scripts/codex-runner.mjs) relative to this `SKILL.md` (or fall back to `.agents/plugins/codex/scripts/codex-runner.mjs` then `$HOME/.gemini/config/plugins/codex/scripts/codex-runner.mjs`) and run:

```bash
node "$RUNNER" result [job-id]
```

Present the full command output to the user verbatim. Do not summarize or condense it — preserve the job ID, status, the complete result payload, file paths, and line numbers exactly as reported. With no job ID, the runner shows the most recently finished job.
