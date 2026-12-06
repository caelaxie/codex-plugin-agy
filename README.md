# Codex plugin for Antigravity

Use **OpenAI Codex** from inside **Google Antigravity** (the `agy` CLI, 2.0 app, or IDE) for code review and task delegation — without leaving the agent you already work with.

## How it works in Antigravity

The plugin ships Antigravity **skills** and a **`codex-rescue` subagent** backed by a bundled Node runner that shells out to your local `codex` CLI (`codex exec`). Codex's output comes back verbatim.

You can invoke it either in natural language:

> **“review these changes with Codex”**, **“ask Codex to fix the failing test”**, **“get a second opinion from Codex on this design.”**

or directly via `/codex:*` slash commands (registered automatically from `skills/`):

```
/codex:setup
/codex:review [--base <ref>] [--background]
/codex:adversarial-review [--base <ref>] [focus …]
/codex:rescue [--write] [--background] [--resume|--fresh] <what codex should do>
/codex:status | /codex:result | /codex:cancel
```

## What you can ask for

| Say something like… | What runs |
|---|---|
| “Is Codex set up?” | `codex-runner setup` |
| “Review my changes with Codex” / “…against main” | `codex exec -s read-only review [--base …]` |
| “Adversarially review this design with Codex” | a design-challenge review |
| “Delegate this to Codex” / “ask Codex to fix X” | `codex exec` (read-only; `--write` to edit) |
| “How’s the Codex job?” / “show the result” / “cancel it” | background job `status` / `result` / `cancel` |

## Performance & background jobs

Codex is a real autonomous agent, so a non-trivial task (generating files, a refactor, anything with `--write`) legitimately takes **1–3 minutes** — that is Codex working, not the plugin hanging.

- The runner uses `codex exec` (non-interactive) with a `-s` sandbox, so **Codex never pauses for an approval prompt and never waits on stdin**. A foreground run that looks "stuck" is just Codex still thinking. You do **not** need `--dangerously-bypass-approvals-and-sandbox` (the plugin deliberately avoids it — `-s workspace-write` is the safer path and is enough to write files).
- **A foreground run blocks the terminal** until Codex finishes. That's fine for quick read-only questions.
- For **`--write` or long / multi-step work, use the background mode**: the runner returns a job ID immediately, then you check `status` and fetch `result`. In Antigravity, just say *"…in the background"* (e.g. "generate the dashboard with Codex in the background"), and the `codex` skill runs it detached and reports the job ID.

Background jobs are tracked on disk under `${CODEX_HOME:-~/.codex}/antigravity-plugin/jobs/`, so `status` / `result` / `cancel` keep working across separate calls and restarts.

## Requirements

- **OpenAI Codex CLI** — `npm install -g @openai/codex`
- A **ChatGPT subscription (incl. Free) or an OpenAI API key** — usage counts toward your Codex limits
- **Node.js 18.18+**
- **Google Antigravity** (IDE, 2.0 app, or the `agy` CLI)

## Install

First get the bundle:

```bash
git clone https://github.com/vacuityv/codex-plugin-antigravity.git
cd codex-plugin-antigravity
```

Then install it into whichever Antigravity surface you use.

### A. `agy` CLI — use the plugin manager (recommended)

```bash
agy plugin install ./plugins/codex
agy plugin list          # should show "codex" with skills and agents
```

You can also install directly from GitHub without cloning first:

```bash
agy plugin install https://github.com/vacuityv/codex-plugin-antigravity/tree/main/plugins/codex
```

To validate before installing: `agy plugin validate ./plugins/codex --strict`.
To update later: `git pull` in this repo, then re-run `agy plugin install ./plugins/codex`. To remove: `agy plugin uninstall codex`.

### B. Antigravity 2.0 app / IDE — copy into the global plugins folder

```bash
mkdir -p ~/.gemini/config/plugins
cp -r plugins/codex ~/.gemini/config/plugins/codex
```

Restart Antigravity, then run `/skills` — you should see the `codex:*` skills (such as `codex:setup` and `codex:review`). This makes it active in every workspace.

### C. Single workspace only — copy into the project

```bash
mkdir -p /path/to/your/project/.agents/plugins
cp -r plugins/codex /path/to/your/project/.agents/plugins/codex
```

### Then verify

In Antigravity, run `/skills` (you should see the `codex:*` skills), then run `/codex:setup` or ask: **“check if Codex is set up.”** If Codex is installed but not logged in, run `codex login` in a terminal.

> Prefer a symlink so `git pull` updates the plugin in place (methods B/C):
> `ln -s "$(pwd)/plugins/codex" ~/.gemini/config/plugins/codex`

## Runtime design

Everything runs through one entrypoint, `scripts/codex-runner.mjs`, which shells out to `codex exec`:

- **review / adversarial-review** → `codex exec -C <cwd> -s read-only review` (uses `--uncommitted` / `--base <ref>` for standard reviews, or a scoped custom prompt for adversarial / focused reviews). Always read-only.
- **task** → `codex exec -C <cwd> -s read-only|workspace-write [resume --last] "<prompt>"`.
- **background jobs** → the runner detaches a child process with `-o <file>` to capture Codex's final message cleanly, tracks jobs under `${CODEX_HOME:-~/.codex}/antigravity-plugin/jobs/`, and `status` / `result` / `cancel` manage that store.

## Environment variables

- `CODEX_BIN` — path to the codex binary, if it is not on `PATH`.
- `CODEX_HOME` — Codex home dir (defaults to `~/.codex`); also where background jobs are stored.

## Layout

```
plugins/codex/
  plugin.json                          # Antigravity plugin manifest
  skills/
    codex/SKILL.md                     # natural-language entry skill (slash command disabled)
    setup/SKILL.md                     # /codex:setup
    review/SKILL.md                    # /codex:review
    adversarial-review/SKILL.md        # /codex:adversarial-review
    rescue/SKILL.md                    # /codex:rescue
    status/SKILL.md                    # /codex:status
    result/SKILL.md                    # /codex:result
    cancel/SKILL.md                    # /codex:cancel
    codex-cli-runtime/SKILL.md         # internal runtime contract (slash command disabled)
    gpt-5-prompting/SKILL.md           # internal prompt-shaping guidance (slash command disabled)
  agents/codex-rescue.md               # forwarding subagent
  scripts/
    codex-runner.mjs                   # companion runtime
    lib/{codex,git,jobs}.mjs
```

## License

MIT — see [LICENSE](LICENSE).
