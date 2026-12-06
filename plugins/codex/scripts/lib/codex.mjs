// Resolve and invoke the Codex CLI (`codex exec`) for the Antigravity plugin.
//
// Everything here only shells out to the `codex` binary, so the runtime works
// identically from `agy`, the Antigravity app/IDE, or a plain terminal.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Resolve the codex binary. Honours CODEX_BIN, then PATH, then common
 * install locations. Returns the command string to spawn.
 */
export function resolveCodexBin() {
  const override = process.env.CODEX_BIN?.trim();
  if (override) {
    return override;
  }
  // Trust PATH first — spawn resolves it on every platform.
  const probe = spawnSync(process.platform === "win32" ? "where" : "which", ["codex"], {
    encoding: "utf8"
  });
  if (probe.status === 0 && probe.stdout.trim()) {
    return "codex";
  }
  // Fallbacks for common global-npm locations.
  const candidates = [
    path.join(os.homedir(), ".local", "bin", "codex"),
    "/usr/local/bin/codex",
    "/opt/homebrew/bin/codex"
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return "codex"; // let spawn fail with a clear ENOENT
}

/** @returns {{ available: boolean, version: string|null, detail: string }} */
export function codexVersion() {
  const bin = resolveCodexBin();
  const result = spawnSync(bin, ["--version"], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    return {
      available: false,
      version: null,
      detail: result.error ? String(result.error.message) : (result.stderr || "codex --version failed").trim()
    };
  }
  return { available: true, version: result.stdout.trim(), detail: result.stdout.trim() };
}

/**
 * Check Codex auth via `codex login status`.
 * @returns {{ loggedIn: boolean, detail: string }}
 */
export function codexAuthStatus() {
  const bin = resolveCodexBin();
  const result = spawnSync(bin, ["login", "status"], { encoding: "utf8" });
  const out = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  if (result.status === 0 && /logged in/i.test(out)) {
    return { loggedIn: true, detail: out || "Logged in" };
  }
  return { loggedIn: false, detail: out || "Not logged in" };
}

/**
 * Build the argv for a `codex exec` invocation.
 * @param {object} o
 * @param {"exec"|"review"} o.kind          exec = free-form task, review = code review
 * @param {string} o.cwd
 * @param {string|null} [o.prompt]           prompt / custom review instructions
 * @param {string|null} [o.model]
 * @param {string|null} [o.effort]           model_reasoning_effort override
 * @param {"read-only"|"workspace-write"|"danger-full-access"} [o.sandbox]
 * @param {string|null} [o.outputFile]       capture final message with -o
 * @param {boolean} [o.resumeLast]           exec: resume most recent session
 * @param {string|null} [o.base]             review: base branch
 * @param {boolean} [o.uncommitted]          review: staged+unstaged+untracked
 * @param {boolean} [o.skipGitCheck]
 * @returns {string[]}
 */
export function buildCodexArgs(o) {
  const args = ["exec"];

  // Shared `codex exec` options must precede subcommands (`review` / `resume`),
  // because `codex exec resume` and `codex exec review` reject `-C` / `-s` after
  // the subcommand name.
  if (o.cwd) {
    args.push("-C", o.cwd);
  }
  args.push("-s", o.kind === "review" ? "read-only" : (o.sandbox ?? "read-only"));
  if (o.model) {
    args.push("-m", o.model);
  }
  if (o.effort) {
    args.push("-c", `model_reasoning_effort=${JSON.stringify(o.effort)}`);
  }
  if (o.skipGitCheck) {
    args.push("--skip-git-repo-check");
  }

  if (o.kind === "review") {
    args.push("review");
    if (o.outputFile) {
      args.push("-o", o.outputFile);
    }
    if (o.prompt && o.prompt.trim()) {
      // `codex exec review` rejects combining [PROMPT] with `--base` or `--uncommitted`.
      if (o.prompt.startsWith("-")) args.push("--");
      args.push(o.prompt);
    } else if (o.base) {
      args.push("--base", o.base);
    } else if (o.uncommitted !== false) {
      args.push("--uncommitted");
    }
    return args;
  }

  if (o.resumeLast) {
    args.push("resume", "--last");
  }
  if (o.outputFile) {
    args.push("-o", o.outputFile);
  }
  if (o.prompt && o.prompt.trim()) {
    if (o.prompt.startsWith("-")) args.push("--");
    args.push(o.prompt);
  }
  return args;
}

/**
 * Run codex synchronously, capturing stdout. Used for foreground runs.
 * @returns {{ code: number, stdout: string, stderr: string }}
 */
export function runCodexSync(args, { cwd, timeoutMs } = {}) {
  const bin = resolveCodexBin();
  const result = spawnSync(bin, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
    timeout: timeoutMs
  });
  return {
    code: result.status ?? (result.signal ? 124 : 1),
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? (result.error ? String(result.error.message) : "")
  };
}

/**
 * Spawn codex with stdout+stderr streamed to a log file. Used by background jobs.
 * Resolves when the process exits.
 * @returns {Promise<number>} exit code
 */
export function runCodexToLog(args, { cwd, logPath, onSpawn } = {}) {
  return new Promise((resolve) => {
    const bin = resolveCodexBin();
    const out = fs.openSync(logPath, "a");
    let fdClosed = false;
    const closeOut = () => {
      if (!fdClosed) {
        fdClosed = true;
        fs.closeSync(out);
      }
    };
    const child = spawn(bin, args, { cwd, stdio: ["ignore", out, out] });
    if (onSpawn) onSpawn(child);
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      closeOut();
      resolve(code);
    };
    child.on("error", (err) => {
      closeOut();
      fs.appendFileSync(logPath, `\n[codex-runner] spawn error: ${err.message}\n`);
      finish(127);
    });
    child.on("close", (code) => {
      finish(code ?? 1);
    });
  });
}
