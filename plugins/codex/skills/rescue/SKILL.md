---
name: rescue
description: Delegate a coding, debugging, or implementation task to Codex. Use for /codex:rescue with optional --background, --write, --resume/--fresh, --model, --effort, and task text.
---

# Codex Rescue / Task Delegation

Hand a substantial coding, debugging, or investigation task to Codex via the `codex-rescue` subagent (or run [scripts/codex-runner.mjs](../../scripts/codex-runner.mjs) `task` directly if subagent invocation is not available).

## Routing rules

- Prefer routing to the `codex-rescue` subagent — it is a thin forwarder to `codex exec`.
- `--background`: run detached (the runner returns a job ID immediately). Prefer this for `--write`, open-ended, multi-step, or likely-long work.
- `--write`: let Codex edit files (`workspace-write` sandbox). Without it, Codex runs read-only (diagnosis / research / review only). Default to read-only unless the user clearly wants edits applied.
- `--resume` / `--resume-last`: continue Codex's most recent session in this repo; `--fresh` forces a new one. If the user says "continue", "keep going", or "apply the top fix" and `--fresh` is absent, resume.
- `--model <name>` / `--effort <level>`: override model or reasoning effort; otherwise leave them to Codex's defaults.
- Keep routing flags (`--background`, `--wait`, `--write`, `--resume`, `--resume-last`, `--fresh`, `--model`, `--effort`) separate from the task text itself, and pass them explicitly in the forwarding request to `codex-rescue` (or as CLI flags before the quoted task text if invoking `codex-runner.mjs task` directly).

Return the output verbatim. If it was backgrounded, tell the user to check `/codex:status` and `/codex:result`. If Codex is missing or unauthenticated, tell the user to run `/codex:setup`.
