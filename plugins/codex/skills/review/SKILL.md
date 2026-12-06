---
name: review
description: Run a read-only Codex code review of your local git changes. Use for /codex:review with optional --background, --base <ref>, --scope auto|working-tree|branch, --model, or --effort.
---

# Codex Code Review

Run a Codex review of the current work and return Codex's output verbatim.

## Core constraints

- This skill is **review-only**. Do not fix issues, apply patches, or offer to make changes.
- Your only job is to run the review and return Codex's output exactly as-is.

## Execution

- Resolve [scripts/codex-runner.mjs](../../scripts/codex-runner.mjs) relative to this `SKILL.md` (or fall back to `.agents/plugins/codex/scripts/codex-runner.mjs` then `$HOME/.gemini/config/plugins/codex/scripts/codex-runner.mjs`).
- The runner detects the review target (working-tree changes by default, or a branch diff with `--base <ref>`), guards against empty diffs, and runs `codex exec -s read-only review`.
- If the user passed `--background`, the runner detaches the run and returns a job ID immediately. Otherwise it runs in the foreground until Codex finishes.
- Pass the user's flags and arguments through unchanged (e.g. `[--wait|--background] [--base <ref>] [--scope auto|working-tree|branch] [--model <name>] [--effort <level>]`):

```bash
node "$RUNNER" review <user args>
```

Return the command stdout verbatim — do not paraphrase, summarize, or add commentary, and do not act on the findings.

If it was started in the background, tell the user to check `/codex:status` for progress and `/codex:result` for the review.
