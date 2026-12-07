#!/usr/bin/env node
// codex-runner.mjs — the Codex-for-Antigravity companion runtime.
//
// Drives the `codex` CLI (`codex exec`) on behalf of the Antigravity agent for:
//   setup                check the codex CLI is installed + authenticated
//   review               read-only code review of local git changes
//   adversarial-review   steerable review that challenges the design
//   task                 delegate a coding/diagnosis task to Codex
//   status / result / cancel   manage background jobs
//
// Long runs can be detached with `--background`; the job then survives this
// process and is tracked on disk (see lib/jobs.mjs).
import { spawn } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

import { buildCodexArgs, codexAuthStatus, codexVersion, runCodexSync, runCodexToLog } from "./lib/codex.mjs";
import { describeReviewTarget, isGitRepo } from "./lib/git.mjs";
import {
  createJob,
  elapsed,
  listJobs,
  newJobId,
  paths,
  pidAlive,
  readMeta,
  reconcile,
  updateMeta
} from "./lib/jobs.mjs";

const __filename = fileURLToPath(import.meta.url);
const CWD = process.cwd();

const ADVERSARIAL_PREAMBLE = [
  "Perform an ADVERSARIAL design review of the changes below.",
  "Do not just list implementation defects — challenge the approach itself.",
  "Interrogate: Is this the right design? What assumptions does it depend on, and which are unstated or fragile?",
  "Where could it fail under real-world conditions (auth, data loss, rollback, races, reliability, scale)?",
  "Would a simpler or safer alternative have been better? Name the tradeoff.",
  "Ground every objection in concrete failure scenarios tied to the actual diff and codebase rather than generic checklist nitpicks.",
  "Distinguish blocking design flaws from acceptable tradeoffs or risks. If the approach is sound and no material design flaws exist, say so directly instead of manufacturing objections.",
  "Cite specific `file:line` references, and end with a clear verdict on whether the direction is sound.",
  ""
].join("\n");

const FOCUSED_REVIEW_RUBRIC = [
  "Prioritize real bugs, regressions, edge cases, and risks in the requested focus area.",
  "Cite specific `file:line` references and concrete failure impact for each finding.",
  "Skip style nitpicks unless specifically requested, and state explicitly if no material issues are found.",
  ""
].join("\n");

// ---------------------------------------------------------------------------
// arg parsing
// ---------------------------------------------------------------------------

function stripQuotes(token) {
  if (
    (token.startsWith('"') && token.endsWith('"') && token.length >= 2) ||
    (token.startsWith("'") && token.endsWith("'") && token.length >= 2)
  ) {
    return token.slice(1, -1);
  }
  return token;
}

/**
 * When a caller passes flags + text in a single quoted argument (e.g. `"--base main"`),
 * peel only leading known `--flag` tokens so normal prompts containing `--write`,
 * quotes, or newlines are never corrupted.
 */
function unpackLeadingFlags(raw, valueFlags, boolFlags) {
  const known = new Set([...valueFlags, ...(boolFlags ?? [])]);
  const out = [];
  let s = raw;
  while (true) {
    const trimmed = s.trimStart();
    if (!trimmed.startsWith("--")) break;
    if (trimmed === "--" || /^--\s/.test(trimmed)) {
      out.push("--");
      s = trimmed.slice(2).replace(/^\s+/, "");
      break;
    }
    const m = /^--([a-z0-9-]+)(?:=("[^"]*"|'[^']*'|\S*)|(?=\s|$))/.exec(trimmed);
    if (!m || !known.has(m[1])) break;
    const name = m[1];
    if (m[2] !== undefined) {
      out.push(`--${name}=${stripQuotes(m[2])}`);
      s = trimmed.slice(m[0].length);
    } else if (valueFlags.includes(name)) {
      out.push(`--${name}`);
      const afterFlag = trimmed.slice(m[0].length).replace(/^\s+/, "");
      s = afterFlag;
      if (!afterFlag) break;
      const vm = /^("[^"]*"|'[^']*'|\S+)/.exec(afterFlag);
      if (vm) {
        const val = stripQuotes(vm[1]);
        if (!(val.startsWith("--") && known.has(val.slice(2).split("=")[0]))) {
          out.push(val);
          s = afterFlag.slice(vm[0].length);
        }
      }
    } else {
      out.push(`--${name}`);
      s = trimmed.slice(m[0].length);
    }
  }
  if (out.length === 0) return [raw];
  const remainder = s.replace(/^\s+/, "");
  if (remainder.length > 0) out.push(remainder);
  return out;
}

/**
 * Pull known flags out of a token list, returning { flags, rest, missingValue }.
 * `rest` keeps positional/free text (e.g. review focus, task prompt).
 */
function parseFlags(rawTokens, valueFlags = [], boolFlags = []) {
  const tokens =
    rawTokens.length === 1 ? unpackLeadingFlags(rawTokens[0], valueFlags, boolFlags) : rawTokens;
  const known = new Set([...valueFlags, ...boolFlags]);
  const flags = {};
  const rest = [];
  let missingValue = null;
  let afterSeparator = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (afterSeparator) {
      rest.push(t);
      continue;
    }
    if (t === "--") {
      afterSeparator = true;
      continue;
    }
    if (t.startsWith("--")) {
      const eq = t.indexOf("=");
      const name = eq === -1 ? t.slice(2) : t.slice(2, eq);
      if (valueFlags.includes(name)) {
        if (eq !== -1) {
          const val = t.slice(eq + 1);
          if (!val) {
            missingValue = missingValue ?? name;
          } else {
            flags[name] = val;
          }
        } else {
          const next = tokens[i + 1];
          if (
            next === undefined ||
            next === "" ||
            next === "--" ||
            (next.startsWith("--") && known.has(next.slice(2).split("=")[0]))
          ) {
            missingValue = missingValue ?? name;
          } else {
            flags[name] = tokens[++i];
          }
        }
      } else if (eq === -1 && boolFlags.includes(name)) {
        flags[name] = true;
      } else {
        rest.push(t);
      }
    } else {
      rest.push(t);
    }
  }
  return { flags, rest, missingValue };
}

// ---------------------------------------------------------------------------
// setup
// ---------------------------------------------------------------------------

function cmdSetup(tokens) {
  const { flags } = parseFlags(tokens, [], ["json"]);
  const version = codexVersion();
  const report = { tool: "codex", available: version.available, version: version.version };

  if (!version.available) {
    report.loggedIn = false;
    report.ready = false;
    report.detail = version.detail;
    report.fix = "Install Codex: `npm install -g @openai/codex` (Node 18.18+), then rerun setup.";
  } else {
    const auth = codexAuthStatus();
    report.loggedIn = auth.loggedIn;
    report.authDetail = auth.detail;
    report.ready = auth.loggedIn;
    if (!auth.loggedIn) {
      report.fix = "Authenticate Codex: run `codex login` in a terminal (ChatGPT sign-in or API key), then rerun setup.";
    }
  }

  if (flags.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return report.ready ? 0 : 1;
  }

  const lines = [];
  lines.push("## Codex for Antigravity — setup check\n");
  lines.push(`- Codex CLI: ${version.available ? `✅ installed (${version.version})` : "❌ not found"}`);
  if (version.available) {
    lines.push(`- Auth: ${report.loggedIn ? `✅ ${report.authDetail}` : "❌ not authenticated"}`);
  }
  lines.push(`- Ready: ${report.ready ? "✅ yes — Codex review and task delegation are good to go" : "⚠️ not yet"}`);
  if (report.fix) {
    lines.push(`\n**Next step:** ${report.fix}`);
  }
  process.stdout.write(lines.join("\n") + "\n");
  return report.ready ? 0 : 1;
}

// ---------------------------------------------------------------------------
// review / adversarial-review
// ---------------------------------------------------------------------------

function cmdReview(kind, tokens) {
  const { flags, rest, missingValue } = parseFlags(
    tokens,
    ["base", "scope", "model", "effort"],
    ["background", "wait"]
  );
  if (missingValue) {
    process.stdout.write(`Missing value for --${missingValue}.\n`);
    return 1;
  }
  const focus = rest.join(" ").trim();
  const background = Boolean(flags.background);
  const scope = flags.scope || "auto";
  if (!["auto", "working-tree", "branch"].includes(scope)) {
    process.stdout.write(`Invalid --scope \`${scope}\`. Expected auto, working-tree, or branch.\n`);
    return 1;
  }
  const base = flags.base || null;

  if (!isGitRepo(CWD)) {
    process.stdout.write("Not inside a git repository — nothing for Codex to review.\n");
    return 1;
  }

  const target = describeReviewTarget(CWD, { base, scope });
  if (target.invalidRef) {
    process.stdout.write(`Cannot review: ${target.summary}.\n`);
    return 1;
  }
  if (target.empty) {
    process.stdout.write(`No changes to review (${target.scope}: ${target.summary}).\n`);
    return 0;
  }

  // `codex exec review` forbids combining [PROMPT] with `--base` or `--uncommitted`,
  // so custom-prompt reviews (adversarial-review, or review with focus text) include
  // the target scope in the prompt itself.
  const targetDirective =
    target.scope === "branch"
      ? `Review the committed changes against base branch \`${target.base}\` (inspect \`git diff ${target.base}...HEAD\` and commits in \`${target.base}..HEAD\`). Do not modify any files.`
      : "Review the uncommitted working-tree changes (staged, unstaged, and untracked files — inspect `git status`, `git diff`, and `git diff --cached`, and read any untracked files listed by `git status`). Do not modify any files.";

  let prompt = null;
  if (kind === "adversarial-review") {
    prompt = `${ADVERSARIAL_PREAMBLE}${targetDirective}\n${focus ? `Extra focus from the user: ${focus}\n` : ""}`;
  } else if (focus) {
    prompt = `${targetDirective}\n\n${FOCUSED_REVIEW_RUBRIC}Focus: ${focus}\n`;
  }

  const argOpts = {
    kind: "review",
    cwd: CWD,
    prompt,
    model: flags.model || null,
    effort: flags.effort || null,
    base: target.scope === "branch" ? target.base : null,
    uncommitted: target.scope !== "branch"
  };

  if (background) {
    return launchBackground({ kind, argOpts, summary: `${kind} (${target.scope})` });
  }

  const label = kind === "adversarial-review" ? "adversarial review" : "review";
  process.stderr.write(`Running Codex ${label} on ${target.scope} changes (${target.summary})…\n`);
  const res = runCodexSync(buildCodexArgs(argOpts), { cwd: CWD, timeoutMs: 55 * 60 * 1000 });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.code !== 0 && res.stderr) {
    process.stdout.write(`\n[codex exited ${res.code}]\n${res.stderr}\n`);
  }
  return res.code;
}

// ---------------------------------------------------------------------------
// task (rescue / delegation)
// ---------------------------------------------------------------------------

function cmdTask(tokens) {
  const { flags, rest, missingValue } = parseFlags(
    tokens,
    ["model", "effort", "sandbox"],
    ["background", "wait", "write", "resume-last", "resume", "fresh"]
  );
  if (missingValue) {
    process.stdout.write(`Missing value for --${missingValue}.\n`);
    return 1;
  }
  const prompt = rest.join(" ").trim();
  if (!prompt) {
    process.stdout.write("No task text provided. Usage: task [--background] [--write] [--resume|--resume-last] <what codex should do>\n");
    return 1;
  }
  const background = Boolean(flags.background);
  const write = Boolean(flags.write);
  const sandbox = flags.sandbox || (write ? "workspace-write" : "read-only");
  const resumeLast = !flags.fresh && Boolean(flags["resume-last"] || flags.resume);

  const argOpts = {
    kind: "exec",
    cwd: CWD,
    prompt,
    model: flags.model || null,
    effort: flags.effort || null,
    sandbox,
    resumeLast,
    skipGitCheck: !isGitRepo(CWD)
  };

  if (background) {
    return launchBackground({ kind: "task", argOpts, summary: shorten(prompt) });
  }

  process.stderr.write(`Delegating to Codex (${sandbox}${resumeLast ? ", resume" : ""})…\n`);
  const res = runCodexSync(buildCodexArgs(argOpts), { cwd: CWD, timeoutMs: 55 * 60 * 1000 });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.code !== 0 && res.stderr) {
    process.stdout.write(`\n[codex exited ${res.code}]\n${res.stderr}\n`);
  }
  return res.code;
}

// ---------------------------------------------------------------------------
// background job lifecycle
// ---------------------------------------------------------------------------

function launchBackground({ kind, argOpts, summary }) {
  const id = newJobId(kind);
  const p = paths(id);
  const finalArgs = buildCodexArgs({ ...argOpts, outputFile: p.output });
  createJob({ id, kind, cwd: CWD, summary, args: finalArgs });

  const child = spawn(process.execPath, [__filename, "__run-job", id], {
    detached: true,
    stdio: "ignore"
  });
  if (child.pid) {
    updateMeta(id, { pid: child.pid });
  }
  child.unref();

  process.stdout.write(
    [
      `Started Codex ${kind} in the background.`,
      `Job ID: ${id}`,
      ``,
      `Check progress:  /codex:status ${id}`,
      `Get the result:  /codex:result ${id}`,
      `Cancel it:       /codex:cancel ${id}`
    ].join("\n") + "\n"
  );
  return 0;
}

async function runJob(id) {
  const meta = readMeta(id);
  if (!meta) process.exit(1);
  if (meta.status === "cancelled") process.exit(0);
  const p = paths(id);
  updateMeta(id, { status: "running", phase: "codex working", pid: process.pid });

  let childProc = null;
  let cancelled = false;
  const onSignal = () => {
    cancelled = true;
    if (childProc && !childProc.killed) {
      try {
        childProc.kill("SIGTERM");
      } catch {
        /* already gone */
      }
    }
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);

  const code = await runCodexToLog(meta.args, {
    cwd: meta.cwd,
    logPath: p.log,
    onSpawn: (child) => {
      childProc = child;
      if (cancelled) {
        try {
          child.kill("SIGTERM");
        } catch {
          /* already gone */
        }
      }
    }
  });

  if (cancelled || readMeta(id)?.status === "cancelled") {
    process.exit(0);
  }

  // Capture a result payload. Codex writes its final message via `-o`; fall back to the log.
  let output = "";
  if (fs.existsSync(p.output) && fs.statSync(p.output).size > 0) {
    output = fs.readFileSync(p.output, "utf8");
  } else if (fs.existsSync(p.log)) {
    output = fs.readFileSync(p.log, "utf8");
    fs.writeFileSync(p.output, output);
  }

  updateMeta(id, {
    status: code === 0 ? "completed" : "failed",
    phase: code === 0 ? "done" : `codex exited ${code}`,
    exitCode: code,
    finishedAt: new Date().toISOString()
  });
  process.exit(0);
}

// ---------------------------------------------------------------------------
// status / result / cancel
// ---------------------------------------------------------------------------

function cmdStatus(tokens) {
  const { flags, rest } = parseFlags(tokens, [], ["all"]);
  const id = rest[0];

  if (id) {
    const meta = readMeta(id);
    if (!meta) {
      process.stdout.write(`No Codex job found with ID \`${id}\`.\n`);
      return 1;
    }
    reconcile(meta);
    const lines = [
      `# Codex job ${id}`,
      ``,
      `- Kind: ${meta.kind}`,
      `- Status: ${meta.status}`,
      `- Phase: ${meta.phase}`,
      `- Elapsed: ${elapsed(meta)}`,
      `- Summary: ${meta.summary ?? "—"}`
    ];
    if (meta.status === "completed" || meta.status === "failed") {
      lines.push(``, `Result: \`/codex:result ${id}\``);
    }
    process.stdout.write(lines.join("\n") + "\n");
    return 0;
  }

  const jobs = listJobs({ cwd: CWD, all: Boolean(flags.all) });
  if (jobs.length === 0) {
    process.stdout.write("No Codex jobs recorded for this repository yet.\n");
    return 0;
  }
  const cell = (v) => String(v ?? "").replace(/\|/g, "\\|");
  const rows = jobs
    .slice(0, 20)
    .map((j) => `| ${cell(j.id)} | ${cell(j.kind)} | ${cell(j.status)} | ${cell(j.phase)} | ${cell(elapsed(j))} | ${cell(j.summary)} |`)
    .join("\n");
  process.stdout.write(
    `| Job ID | Kind | Status | Phase | Elapsed | Summary |\n|---|---|---|---|---|---|\n${rows}\n`
  );
  return 0;
}

function cmdResult(tokens) {
  const { rest } = parseFlags(tokens);
  let id = rest[0];
  if (!id) {
    const jobs = listJobs({ cwd: CWD }).filter((j) => j.status === "completed" || j.status === "failed");
    if (jobs.length === 0) {
      process.stdout.write("No finished Codex jobs to show. Try `/codex:status`.\n");
      return 1;
    }
    id = jobs[0].id;
  }
  const meta = readMeta(id);
  if (!meta) {
    process.stdout.write(`No Codex job found with ID \`${id}\`.\n`);
    return 1;
  }
  reconcile(meta);
  if (meta.status === "running" || meta.status === "starting") {
    process.stdout.write(`Job \`${id}\` is still ${meta.status}. Check \`/codex:status ${id}\`.\n`);
    return 0;
  }
  const p = paths(id);
  let body = "";
  if (fs.existsSync(p.output) && fs.statSync(p.output).size > 0) {
    body = fs.readFileSync(p.output, "utf8");
  } else if (fs.existsSync(p.log) && fs.statSync(p.log).size > 0) {
    body = fs.readFileSync(p.log, "utf8");
  } else {
    body = "(no output captured)";
  }
  process.stdout.write(`# Codex ${meta.kind} result — ${id} (${meta.status})\n\n${body}\n`);
  return meta.status === "completed" ? 0 : 1;
}

function cmdCancel(tokens) {
  const { rest } = parseFlags(tokens);
  let id = rest[0];
  if (!id) {
    const active = listJobs({ cwd: CWD }).filter((j) => j.status === "running" || j.status === "starting");
    if (active.length === 0) {
      process.stdout.write("No active Codex jobs to cancel.\n");
      return 0;
    }
    id = active[0].id;
  }
  const meta = readMeta(id);
  if (!meta) {
    process.stdout.write(`No Codex job found with ID \`${id}\`.\n`);
    return 1;
  }
  reconcile(meta);
  if (meta.status !== "running" && meta.status !== "starting") {
    process.stdout.write(`Job \`${id}\` is already ${meta.status}.\n`);
    return 0;
  }
  if (meta.pid && pidAlive(meta.pid)) {
    try {
      process.kill(meta.pid);
    } catch {
      /* already gone */
    }
  }
  updateMeta(id, { status: "cancelled", phase: "cancelled by user", finishedAt: new Date().toISOString() });
  process.stdout.write(`Cancelled Codex job \`${id}\`.\n`);
  return 0;
}

// ---------------------------------------------------------------------------
// helpers + dispatch
// ---------------------------------------------------------------------------

function shorten(text, limit = 72) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length <= limit ? s : `${s.slice(0, limit - 1)}…`;
}

async function main() {
  const [command, ...tokens] = process.argv.slice(2);

  switch (command) {
    case "setup":
      return cmdSetup(tokens);
    case "review":
      return cmdReview("review", tokens);
    case "adversarial-review":
      return cmdReview("adversarial-review", tokens);
    case "task":
      return cmdTask(tokens);
    case "status":
      return cmdStatus(tokens);
    case "result":
      return cmdResult(tokens);
    case "cancel":
      return cmdCancel(tokens);
    case "__run-job":
      return runJob(tokens[0]);
    default:
      process.stdout.write(
        "Usage: codex-runner.mjs <setup|review|adversarial-review|task|status|result|cancel> [args]\n"
      );
      return 1;
  }
}

main()
  .then((code) => {
    if (typeof code === "number") process.exitCode = code;
  })
  .catch((err) => {
    process.stderr.write(`codex-runner error: ${err?.stack || err}\n`);
    process.exitCode = 1;
  });
