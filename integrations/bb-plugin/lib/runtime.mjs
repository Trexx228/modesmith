import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const RUNTIME_UPDATE_TAG = "bb-plugin/v1.4.1";
export const RUNTIME_UPDATE_COMMIT = "a2f61c1a6668e2c927dbc148eda0cf0bd89a580f";

/**
 * Minimal environment for the runtime selftest child: no approval secrets,
 * vault passphrases, provider tokens or other host variables are inherited.
 * @param {Record<string, string | undefined>} base
 * @returns {Record<string, string>}
 */
export function runtimeSelftestEnv(base = process.env) {
  const env = {};
  for (const key of [
    "PATH", "HOME", "USERPROFILE", "SystemRoot", "SystemDrive", "ComSpec", "PATHEXT",
    "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL",
  ]) {
    if (typeof base?.[key] === "string") env[key] = base[key];
  }
  return env;
}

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

/** @param {string} root */
function verifyRuntimeSelftest(root, { fsImpl = fs, spawnSyncImpl = spawnSync } = {}) {
  const cli = path.join(root, "src", "cli.mjs");
  if (!fsImpl.existsSync(cli)) return { ok: false, exitCode: null, output: "src/cli.mjs отсутствует", error: null };
  const verify = spawnSyncImpl(process.execPath, [cli, "selftest", "--root", root, "--library", root], {
    encoding: "utf8",
    timeout: 60000,
    windowsHide: true,
    env: runtimeSelftestEnv(process.env),
  });
  const output = `${verify.stdout ?? ""}${verify.stderr ? `\n${verify.stderr}` : ""}`.trim();
  return { ok: !verify.error && verify.status === 0, exitCode: verify.status ?? null, output, error: verify.error ?? null };
}

/**
 * Updates a managed ModeSmith runtime clone to the pinned commit
 * (commit-pin; the release tag is only a label in messages). Works for
 * shallow/detached clones created by bootstrap. Refuses local tracked changes
 * instead of overwriting them and verifies the fetched commit before running
 * any code from the new runtime. A leftover runtime.previous backup from a
 * crashed update is healed automatically: a healthy current runtime discards
 * the stale copy, a broken one is restored from the backup.
 */
export function updateRuntimeGit(root, {
  spawnSyncImpl = spawnSync,
  fsImpl = fs,
  expectedCommit = RUNTIME_UPDATE_COMMIT,
  ref = expectedCommit,
} = {}) {
  const backup = `${root}.previous`;
  if (fsImpl.existsSync(backup)) {
    const currentHealthy = verifyRuntimeSelftest(root, { fsImpl, spawnSyncImpl }).ok;
    if (currentHealthy) {
      try {
        fsImpl.rmSync(backup, { recursive: true, force: true });
      } catch (error) {
        return { ok: false, error: `Не удалось очистить устаревшую резервную копию runtime ${backup}: ${error instanceof Error ? error.message : String(error)}` };
      }
    } else {
      try {
        if (fsImpl.existsSync(root)) fsImpl.rmSync(root, { recursive: true, force: true });
        fsImpl.renameSync(backup, root);
      } catch (error) {
        return {
          ok: false,
          rolledBack: false,
          backupPath: backup,
          error: `Не удалось автоматически восстановить runtime из ${backup}: ${error instanceof Error ? error.message : String(error)}. Повторите обновление — резервная копия сохранена и будет восстановлена автоматически.`,
        };
      }
    }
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
      error: rolledBack ? message : `${message} Откат не удался; резервная копия сохранена в ${backup}. Повторите обновление — она будет восстановлена автоматически.`,
      rolledBack,
      ...(rolledBack ? {} : { backupPath: backup }),
    };
  };
  const label = ref === expectedCommit ? RUNTIME_UPDATE_TAG : ref;
  const fetch = spawnSyncImpl("git", ["-C", root, "fetch", "--depth", "1", "origin", ref], {
    encoding: "utf8",
    timeout: 120000,
    windowsHide: true,
  });
  if (fetch.error || fetch.status !== 0) {
    const detail = (fetch.error?.message || fetch.stderr || fetch.stdout || "git fetch failed").trim().slice(0, 500);
    return fail(`Не удалось загрузить runtime ${label} (${ref}): ${detail}`);
  }
  const checkout = spawnSyncImpl("git", ["-C", root, "checkout", "--detach", "FETCH_HEAD"], {
    encoding: "utf8",
    timeout: 120000,
    windowsHide: true,
  });
  if (checkout.error || checkout.status !== 0) {
    return fail((checkout.error?.message || checkout.stderr || checkout.stdout || "git checkout failed").trim().slice(0, 500));
  }
  if (expectedCommit) {
    const head = spawnSyncImpl("git", ["-C", root, "rev-parse", "HEAD"], {
      encoding: "utf8",
      timeout: 10000,
      windowsHide: true,
    });
    const actual = head.error || head.status !== 0 ? "" : String(head.stdout ?? "").trim();
    if (actual !== expectedCommit) {
      return fail(`Закреплённый runtime ${label} указывает на ${actual || "неизвестный commit"}, ожидался ${expectedCommit}; обновление отклонено.`);
    }
  }
  let verification = null;
  const cli = path.join(root, "src", "cli.mjs");
  if (!fsImpl.existsSync(cli)) {
    return fail("Обновлённый runtime не содержит src/cli.mjs; selftest невозможен, выполнен откат.");
  }
  const verify = verifyRuntimeSelftest(root, { fsImpl, spawnSyncImpl });
  verification = { ok: verify.ok, exitCode: verify.exitCode };
  if (!verification.ok) {
    return fail(`Обновлённый runtime не прошёл selftest (exit ${verify.exitCode ?? "error"}): ${verify.output.slice(0, 400) || verify.error?.message || "без вывода"}; выполнен откат.`);
  }
  try {
    fsImpl.rmSync(backup, { recursive: true, force: true });
  } catch {
    // Previous runtime cleanup is best-effort after a successful verification.
  }
  return {
    ok: true,
    rolledBack: false,
    output: String(checkout.stdout ?? "").trim(),
    runtime: runtimeInfo(root, { spawnSyncImpl }),
    ...(verification ? { verification } : {}),
  };
}
