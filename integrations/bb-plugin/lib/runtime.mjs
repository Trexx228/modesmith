import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

/** @param {string} root */
export function runtimeInfo(root, { spawnSyncImpl = spawnSync } = {}) {
  let version = null;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    if (typeof pkg?.version === "string") version = pkg.version;
  } catch {
    version = null;
  }
  let commit = null;
  try {
    const result = spawnSyncImpl("git", ["-C", root, "rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
    });
    if (!result.error && result.status === 0) commit = String(result.stdout ?? "").trim() || null;
  } catch {
    commit = null;
  }
  return { path: root, version, commit };
}

/**
 * Updates a managed ModeSmith runtime clone from origin/main.
 * Works for shallow/detached clones created by bootstrap (tag checkout):
 * fetches a fresh depth-1 tip and points the main branch at it.
 * Refuses local tracked changes instead of overwriting them.
 */
/** @param {string} root */
export function updateRuntimeGit(root, { spawnSyncImpl = spawnSync, fsImpl = fs } = {}) {
  const backup = `${root}.previous`;
  if (fsImpl.existsSync(backup)) {
    return {
      ok: false,
      rolledBack: false,
      backupPath: backup,
      error: `Найден previous-runtime от прошлой неудачной попытки (${backup}); обновление остановлено, чтобы не потерять резервную копию. Восстановите runtime из неё вручную.`,
    };
  }
  if (!fsImpl.existsSync(path.join(root, ".git"))) {
    return { ok: false, error: "Runtime не является git-репозиторием — обновление недоступно." };
  }
  const status = spawnSyncImpl("git", ["-C", root, "status", "--porcelain", "--untracked-files=no"], {
    encoding: "utf8",
    timeout: 10000,
    windowsHide: true,
  });
  if (status.error || status.status !== 0) {
    return { ok: false, error: (status.error?.message || status.stderr || "git status failed").trim().slice(0, 500) };
  }
  if (String(status.stdout ?? "").trim()) {
    return { ok: false, error: "В runtime есть локальные изменения — обновление отменено." };
  }
  try {
    fsImpl.cpSync(root, backup, { recursive: true });
  } catch (error) {
    return { ok: false, error: `Не удалось сохранить предыдущий runtime для отката: ${error instanceof Error ? error.message : String(error)}` };
  }
  const restore = () => {
    try {
      fsImpl.rmSync(root, { recursive: true, force: true });
      fsImpl.renameSync(backup, root);
      return true;
    } catch {
      return false;
    }
  };
  const fail = (message) => {
    const rolledBack = restore();
    return {
      ok: false,
      error: rolledBack ? message : `${message} Откат не удался; previous-runtime сохранён в ${backup}.`,
      rolledBack,
      ...(rolledBack ? {} : { backupPath: backup }),
    };
  };
  const fetch = spawnSyncImpl("git", ["-C", root, "fetch", "--depth", "1", "origin", "main"], {
    encoding: "utf8",
    timeout: 120000,
    windowsHide: true,
  });
  if (fetch.error || fetch.status !== 0) {
    return fail((fetch.error?.message || fetch.stderr || fetch.stdout || "git fetch failed").trim().slice(0, 500));
  }
  const checkout = spawnSyncImpl("git", ["-C", root, "checkout", "-B", "main", "FETCH_HEAD"], {
    encoding: "utf8",
    timeout: 120000,
    windowsHide: true,
  });
  if (checkout.error || checkout.status !== 0) {
    return fail((checkout.error?.message || checkout.stderr || checkout.stdout || "git checkout failed").trim().slice(0, 500));
  }
  let verification = null;
  const cli = path.join(root, "src", "cli.mjs");
  if (!fsImpl.existsSync(cli)) {
    return fail("Обновлённый runtime не содержит src/cli.mjs; selftest невозможен, выполнен откат.");
  }
  const verify = spawnSyncImpl(process.execPath, [cli, "selftest", "--root", root, "--library", root], {
    encoding: "utf8",
    timeout: 60000,
    windowsHide: true,
  });
  const output = `${verify.stdout ?? ""}${verify.stderr ? `\n${verify.stderr}` : ""}`.trim();
  verification = { ok: !verify.error && verify.status === 0, exitCode: verify.status ?? null };
  if (!verification.ok) {
    return fail(`Обновлённый runtime не прошёл selftest (exit ${verify.status ?? "error"}): ${output.slice(0, 400) || verify.error?.message || "без вывода"}; выполнен откат.`);
  }
  try {
    fsImpl.rmSync(backup, { recursive: true, force: true });
  } catch {
    // Previous runtime cleanup is best-effort after a successful verification.
  }
  return {
    ok: true,
    output: String(checkout.stdout ?? "").trim(),
    runtime: runtimeInfo(root, { spawnSyncImpl }),
    ...(verification ? { verification } : {}),
  };
}
