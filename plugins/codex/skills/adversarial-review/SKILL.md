---
name: adversarial-review
description: Run a steerable Codex review that challenges the implementation approach and design. Use for /codex:adversarial-review with optional --background, --base <ref>, --scope, and focus text.
---

# Codex Adversarial Review

Run an **adversarial** Codex review that questions the chosen design — not just a stricter pass over implementation defects.

## Core constraints

- This skill is **review-only**. Do not fix issues, apply patches, or offer to make changes.
- Keep the framing on whether the current approach is the right one, what assumptions it depends on, and where the design could fail under real-world conditions (auth, data loss, rollback, races, reliability, scale).
- Return Codex's output verbatim.

## Execution

- Resolve [scripts/codex-runner.mjs](../../scripts/codex-runner.mjs) relative to this `SKILL.md` (or fall back to `.agents/plugins/codex/scripts/codex-runner.mjs` then `$HOME/.gemini/config/plugins/codex/scripts/codex-runner.mjs`).
- Uses the same review-target selection as `/codex:review` (working tree by default, `--base <ref>` for a branch diff).
- Any free text after the flags (`[--wait|--background] [--base <ref>] [--scope auto|working-tree|branch] [--model <name>] [--effort <level>] [focus ...]`) is passed through as extra focus for the challenge.
- `--background` detaches the run; otherwise it blocks in the foreground.

```bash
node "$RUNNER" adversarial-review <user args>
```

Return the command stdout verbatim — do not weaken the framing, summarize, or act on the findings.

If it was started in the background, point the user to `/codex:status` and `/codex:result`.
