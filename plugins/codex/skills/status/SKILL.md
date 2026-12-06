---
name: status
description: Show active and recent background Codex jobs for this repository. Use for /codex:status with optional job-id or --all.
---

# Codex Job Status

Resolve [scripts/codex-runner.mjs](../../scripts/codex-runner.mjs) relative to this `SKILL.md` (or fall back to `.agents/plugins/codex/scripts/codex-runner.mjs` then `$HOME/.gemini/config/plugins/codex/scripts/codex-runner.mjs`) and run:

```bash
node "$RUNNER" status [job-id] [--all]
```

If the user passed no job ID, render the output as a compact Markdown table (job ID, kind, status, phase, elapsed, summary). If the user passed a job ID, present the full detail output as-is. Do not add commentary beyond the table/detail.
