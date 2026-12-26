import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as bbPluginSdk from "@get-bb/plugin-sdk";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { collectPendingApprovals, extractWorkspaceRoots } from "./lib/approvals.mjs";
import { runtimeInfo, updateRuntimeGit } from "./lib/runtime.mjs";
import { resolveConnectStrict } from "./lib/cli.mjs";
import { errorMessage, safeResolveRoot, writeBbPluginHealth } from "./lib/resilience.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function log(bb: BbPluginApi, level: "info" | "warn" | "error", message: string) {
  try {
    const logger = (bb.log as unknown as Record<string, unknown> | undefined)?.[level];
    if (typeof logger === "function") logger.call(bb.log, message);
  } catch {
    // Logging is best-effort and must not stop plugin registration.
  }
}

function isRuntimeRoot(root: string): boolean {
  return fs.existsSync(path.join(root, "src", "cli.mjs"));
}

function runtimeDir(): string {
  return process.env.MODESMITH_RUNTIME_DIR
    ? path.resolve(process.env.MODESMITH_RUNTIME_DIR)
    : path.join(os.homedir(), ".modesmith", "runtime");
}

function bootstrapRuntime(): string {
  const runtime = runtimeDir();
  if (isRuntimeRoot(runtime)) return runtime;
  const url = process.env.MODESMITH_REPO_URL || "https://github.com/Trexx228/modesmith.git";
  const RUNTIME_TAG = "bb-plugin/v1.3.0";
  const commit = process.env.MODESMITH_REPO_COMMIT || process.env.MODESMITH_REPO_REF || "2cdc07433fb4941b0112f3772e6364f3ebd72c87";
  const git = process.env.MODESMITH_GIT || "git";
  const tmp = `${runtime}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(runtime), { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const args of [
    ["init", "-q", tmp],
    ["-C", tmp, "remote", "add", "origin", url],
    ["-C", tmp, "fetch", "--depth", "1", "origin", commit],
    ["-C", tmp, "checkout", "--detach", "FETCH_HEAD"],
  ]) {
    const result = spawnSync(git, args, { encoding: "utf8", timeout: 120000, windowsHide: true });
    if (result.error || result.status !== 0) {
      fs.rmSync(tmp, { recursive: true, force: true });
      const detail = result.error ? result.error.message : (result.stderr || result.stdout || "git failed").trim().slice(0, 400);
      throw new Error(`ModeSmith runtime bootstrap failed (${url}@${commit}, ${RUNTIME_TAG}): ${detail}`);
    }
  }
  if (!isRuntimeRoot(tmp)) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw new Error(`ModeSmith runtime bootstrap produced no src/cli.mjs in ${tmp}`);
  }
  if (fs.existsSync(runtime)) {
    if (isRuntimeRoot(runtime)) {
      fs.rmSync(tmp, { recursive: true, force: true });
      return runtime;
    }
    fs.rmSync(runtime, { recursive: true, force: true });
  }
  fs.renameSync(tmp, runtime);
  return runtime;
}

async function resolveLibraryRoot(): Promise<string> {
  const candidates = [
    process.env.AGENT_MODES_HOME,
    process.env.MODESMITH_HOME,
    path.resolve(HERE, "..", ".."),
  ].filter((item): item is string => Boolean(item));
  for (const candidate of candidates) {
    const root = path.resolve(candidate);
    if (isRuntimeRoot(root)) return root;
  }
  return bootstrapRuntime();
}

function runCli(root: string, args: string[], { allowNonZero = false }: { allowNonZero?: boolean } = {}): unknown {
  const cli = path.join(root, "src", "cli.mjs");
  const nodeBin = process.env.MODESMITH_NODE || "node";
  const env: NodeJS.ProcessEnv = { ...process.env, AGENT_MODES_HOME: root };
  delete env.AGENT_MODES_PROFILE;
  delete env.AGENT_MODES_PROJECT;
  const result = spawnSync(nodeBin, [cli, ...args], {
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
    env,
  });
  if (result.error) throw new Error(`ModeSmith CLI failed: ${result.error.message}`);
  let payload: unknown = null;
  try {
    payload = result.stdout.trim() ? JSON.parse(result.stdout) : null;
  } catch {
    payload = null;
  }
  if (result.status !== 0 && !(allowNonZero && payload)) {
    const message = payload && typeof payload === "object" && "error" in payload
      ? JSON.stringify((payload as { error?: unknown }).error)
      : (result.stderr || result.stdout || `exit ${result.status}`).trim().slice(0, 500);
    throw new Error(`ModeSmith CLI ${args[0]} failed: ${message}`);
  }
  return payload;
}

export const rpcContract: any = (() => {
  try {
    const define = (bbPluginSdk as { defineRpcContract?: (spec: unknown) => unknown }).defineRpcContract;
    if (typeof define !== "function") return null;
    return define({
  modesmith_status: {
    input: z.null(),
    output: z.any(),
  },
  modesmith_connect: {
    input: z.object({ strict: z.boolean().optional() }).nullable(),
    output: z.any(),
  },
  modesmith_disconnect: {
    input: z.null(),
    output: z.any(),
  },
  modesmith_update_settings: {
    input: z.object({ enabled: z.boolean().optional(), strict: z.boolean().optional() }),
    output: z.any(),
  },
  modesmith_pending: {
    input: z.object({
      directory: z.string().min(1).optional(),
      directories: z.array(z.string().min(1)).max(500).optional(),
    }).nullable(),
    output: z.any(),
  },
  modesmith_approve: {
    input: z.object({ directory: z.string().min(1), taskId: z.string().min(1), requestId: z.string().min(1) }),
    output: z.any(),
  },
  modesmith_reject: {
    input: z.object({ directory: z.string().min(1), taskId: z.string().min(1), requestId: z.string().min(1) }),
    output: z.any(),
  },
  modesmith_workspaces: {
    input: z.null(),
    output: z.any(),
  },
  modesmith_project_overview: {
    input: z.object({ directory: z.string().min(1) }),
    output: z.any(),
  },
  modesmith_init_profile: {
    input: z.object({ directory: z.string().min(1) }),
    output: z.any(),
  },
  modesmith_sync_skills: {
    input: z.null(),
    output: z.any(),
  },
  modesmith_library: {
    input: z.null(),
    output: z.any(),
  },
  modesmith_runtime_update: {
    input: z.null(),
    output: z.any(),
  },
    });
  } catch {
    return null;
  }
})();

async function modesmithPlugin(bb: BbPluginApi): Promise<void> {
  const registrationWarnings: string[] = [];
  const resolved = await safeResolveRoot(resolveLibraryRoot, runtimeDir());
  const root = resolved.root;
  if (resolved.error) {
    registrationWarnings.push(`bootstrap: ${resolved.error}`);
    log(bb, "error", `ModeSmith runtime bootstrap failed: ${resolved.error}`);
  } else {
    log(bb, "info", `ModeSmith plugin: library root ${root}`);
  }

  let settings: any = null;
  let currentSettings: { enabled: boolean; strict: boolean } = { enabled: true, strict: true };
  try {
    if (typeof bb.settings?.define !== "function") {
      throw new Error("settings API недоступен");
    }
    settings = bb.settings.define({
      enabled: {
        type: "boolean",
        label: "ModeSmith enabled",
        default: true,
      },
      strict: {
        type: "boolean",
        label: "Strict mode (block direct shell/edit/network/read tools in new threads)",
        default: true,
      },
    });
    currentSettings = { ...currentSettings, ...(await settings.get()) };
  } catch (error) {
    const message = `settings: ${errorMessage(error)}`;
    registrationWarnings.push(message);
    log(bb, "warn", `ModeSmith ${message}; используется встроенный тумблер по умолчанию.`);
  }
  let lastAppliedKey = "";

  const readStatus = () => {
    try {
      const status = runCli(root, ["mcp-status", "--root", root], { allowNonZero: true }) as Record<string, any> | null;
      const configured = Boolean(status?.configured);
      const degraded = Boolean(currentSettings.enabled && configured && status?.ok === false);
      const warningMessage = Array.isArray(status?.warnings) && status.warnings.length > 0 ? String(status.warnings[0]) : "";
      return {
        ok: Boolean(currentSettings.enabled && configured && !degraded),
        enabled: currentSettings.enabled,
        configured,
        degraded,
        message: degraded ? (warningMessage || "MCP не прошёл проверку") : "",
        libraryRoot: root,
        runtime: runtimeInfo(root),
        strictSetting: currentSettings.strict,
        warnings: registrationWarnings,
        ...(resolved.error ? { bootstrapError: resolved.error } : {}),
        status,
      };
    } catch (error) {
      const cliError = errorMessage(error);
      return {
        ok: false,
        enabled: currentSettings.enabled,
        configured: false,
        libraryRoot: root,
        strictSetting: currentSettings.strict,
        warnings: registrationWarnings,
        ...(resolved.error ? { bootstrapError: resolved.error } : {}),
        error: resolved.error ? `${resolved.error}; ${cliError}` : cliError,
      };
    }
  };

  const connect = (nextStrict = currentSettings.strict) => {
    const args = ["connect", "opencode", "--root", root];
    args.push(nextStrict ? "--strict" : "--no-strict");
    runCli(root, args);
    return readStatus();
  };

  const disconnect = () => {
    runCli(root, ["disconnect", "opencode"]);
    return readStatus();
  };

  const pendingForSingleRoot = (directory: string) =>
    collectPendingApprovals([{ directory }], { requireEnabled: false });

  const discoverProjectRoots = async () => {
    let firstError: unknown = null;
    try {
      const payload = await bb.sdk.projects.sidebarBootstrap({ limit: 500 });
      return extractWorkspaceRoots(payload);
    } catch (error) {
      firstError = error;
    }
    try {
      const payload = await bb.sdk.projects.list({ includePersonal: true });
      return extractWorkspaceRoots(payload);
    } catch (fallbackError) {
      const first = firstError instanceof Error ? firstError.message : String(firstError);
      const second = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
      throw new Error(`${first}; projects.list fallback: ${second}`);
    }
  };

  const knownProjectDirectories = async (): Promise<Set<string>> => {
    const roots = await discoverProjectRoots();
    return new Set(roots.map((root) => path.resolve(root.directory)));
  };

  const assertKnownDirectory = async (directory: unknown): Promise<string> => {
    if (typeof directory !== "string" || !directory.trim()) throw new Error("Не указан каталог проекта");
    const resolved = path.resolve(directory.trim());
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) throw new Error("Каталог проекта не найден");
    const canonical = fs.realpathSync(resolved);
    const allowed = await knownProjectDirectories();
    if (!allowed.has(canonical)) throw new Error("Каталог не входит в проекты BB; действие отклонено");
    return canonical;
  };

  const MAX_TASK_STATE_BYTES = 512 * 1024;
  const readTaskStateSafe = (tasksDir: string, taskId: string): any => {
    const file = path.join(tasksDir, `${taskId}.json`);
    const lstat = fs.lstatSync(file);
    if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > MAX_TASK_STATE_BYTES) {
      throw new Error("Файл задачи должен быть обычным файлом допустимого размера");
    }
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const fstat = fs.fstatSync(fd);
      if (!fstat.isFile() || fstat.size > MAX_TASK_STATE_BYTES) throw new Error("Некорректный файл задачи");
      return JSON.parse(fs.readFileSync(fd, "utf8"));
    } finally {
      fs.closeSync(fd);
    }
  };

  const pendingApprovalsAcrossProjects = async (input?: { directory?: string; directories?: string[] } | null) => {
    const explicitRoots: string[] = [];
    if (Array.isArray(input?.directories)) explicitRoots.push(...input.directories);
    if (typeof input?.directory === "string" && input.directory.trim()) explicitRoots.push(input.directory);
    if (explicitRoots.length > 0) {
      try {
        const allowed = await knownProjectDirectories();
        const checked: string[] = [];
        for (const candidate of explicitRoots) {
          if (typeof candidate !== "string" || !candidate.trim()) continue;
          const resolved = path.resolve(candidate.trim());
          if (!fs.existsSync(resolved)) continue;
          const canonical = fs.realpathSync(resolved);
          if (!allowed.has(canonical)) {
            return { ok: false, pending: [], paths: [], errors: [], error: "Каталог не входит в проекты BB" };
          }
          checked.push(canonical);
        }
        return collectPendingApprovals(checked, { requireEnabled: false });
      } catch (error) {
        return {
          ok: false,
          pending: [],
          paths: [],
          errors: [],
          error: `Не удалось проверить проекты BB: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    }
    try {
      const roots = await discoverProjectRoots();
      return collectPendingApprovals(roots, { requireEnabled: true });
    } catch (error) {
      return {
        ok: false,
        pending: [],
        paths: [],
        errors: [],
        error: `Не удалось получить проекты BB: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  };

  const approvePending = (directory: string, taskId: string, requestId: string) => {
    try {
      const resolved = path.resolve(directory);
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(taskId)) return { ok: false, pending: [], error: "Некорректный taskId" };
      if (!/^req-[A-Za-z0-9._-]{1,64}$/.test(requestId)) return { ok: false, pending: [], error: "Некорректный requestId" };
      const tasksDir = path.join(resolved, ".agent", "modes", "tasks");
      const taskFile = path.join(tasksDir, `${taskId}.json`);
      if (!fs.existsSync(taskFile)) return { ok: false, pending: [], error: `Задача ${taskId} не найдена` };
      const task = readTaskStateSafe(tasksDir, taskId);
      const request = Array.isArray(task?.approvalRequests)
        ? task.approvalRequests.find((item: any) => item?.id === requestId && !item.resolvedAt && !item.cancelledAt)
        : null;
      if (!request) return { ok: false, pending: pendingForSingleRoot(resolved).pending, error: "Запрос не найден или уже обработан" };
      runCli(root, [
        "approve",
        "--tasks-dir", tasksDir,
        "--task", taskId,
        "--request", requestId,
        "--action", request.action,
        "--scope", request.scope,
      ]);
      const next = pendingForSingleRoot(resolved);
      return { ...next, ok: true, approved: { taskId, requestId, action: request.action, scope: request.scope } };
    } catch (error) {
      return { ok: false, pending: pendingForSingleRoot(directory).pending, error: error instanceof Error ? error.message : String(error) };
    }
  };

  const rejectPending = (directory: string, taskId: string, requestId: string) => {
    try {
      const resolved = path.resolve(directory);
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(taskId)) return { ok: false, pending: [], error: "Некорректный taskId" };
      if (!/^req-[A-Za-z0-9._-]{1,64}$/.test(requestId)) return { ok: false, pending: [], error: "Некорректный requestId" };
      const tasksDir = path.join(resolved, ".agent", "modes", "tasks");
      const taskFile = path.join(tasksDir, `${taskId}.json`);
      if (!fs.existsSync(taskFile)) return { ok: false, pending: [], error: `Задача ${taskId} не найдена` };
      const task = readTaskStateSafe(tasksDir, taskId);
      const request = Array.isArray(task?.approvalRequests)
        ? task.approvalRequests.find((item: any) => item?.id === requestId && !item.resolvedAt && !item.cancelledAt)
        : null;
      if (!request) return { ok: false, pending: pendingForSingleRoot(resolved).pending, error: "Запрос не найден или уже обработан" };
      runCli(root, [
        "reject",
        "--tasks-dir", tasksDir,
        "--task", taskId,
        "--request", requestId,
        "--note", "Отклонено в BB",
      ]);
      const next = pendingForSingleRoot(resolved);
      return { ...next, ok: true, rejected: { taskId, requestId } };
    } catch (error) {
      return { ok: false, pending: pendingForSingleRoot(directory).pending, error: error instanceof Error ? error.message : String(error) };
    }
  };

  const workspacesOverview = async () => {
    try {
      const roots = await discoverProjectRoots();
      const collected = collectPendingApprovals(roots, { requireEnabled: false });
      return {
        ok: collected.ok,
        workspaces: collected.paths,
        errors: collected.errors,
        ...(collected.error ? { error: collected.error } : {}),
      };
    } catch (error) {
      return {
        ok: false,
        workspaces: [],
        errors: [],
        error: `Не удалось получить проекты BB: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  };

  const projectOverview = (directory: string) => {
    const dir = path.resolve(directory);
    const tasksDir = path.join(dir, ".agent", "modes", "tasks");
    const profilePath = path.join(dir, ".agent", "modes", "profile.json");
    const overview: Record<string, any> = {
      ok: true,
      directory: dir,
      profileExists: fs.existsSync(profilePath),
      tasksDir,
      project: null,
      phase: null,
      vault: null,
      tasks: [],
      activeTask: null,
      doctor: null,
    };
    try {
      const status = runCli(root, ["status", "--root", dir, "--tasks-dir", tasksDir]) as Record<string, any> | null;
      overview.project = status?.project ?? null;
      overview.phase = status?.phase ?? null;
      overview.vault = status?.vault ?? null;
    } catch (error) {
      overview.ok = false;
      overview.error = error instanceof Error ? error.message : String(error);
    }
    try {
      const policy = runCli(root, ["policy", "show", "--root", dir]) as Record<string, any> | null;
      overview.policy = policy?.policy ?? null;
      overview.policySources = Array.isArray(policy?.sources) ? policy.sources : [];
      overview.projectPolicyFile = policy?.projectFile ?? null;
    } catch {
      overview.policy = null;
      overview.policySources = [];
      overview.projectPolicyFile = null;
    }
    try {
      const audit = runCli(root, ["audit", "report", "--tasks-dir", tasksDir], { allowNonZero: true }) as Record<string, any> | null;
      overview.audit = audit;
    } catch {
      overview.audit = null;
    }
    try {
      const listed = runCli(root, ["task", "list", "--tasks-dir", tasksDir]) as Record<string, any> | null;
      overview.tasks = Array.isArray(listed?.tasks) ? listed.tasks.slice(0, 10) : [];
    } catch {
      overview.tasks = [];
    }
    const activeSummary = overview.tasks.find((item: any) => item?.status === "active");
    if (activeSummary?.id) {
      try {
        const shown = runCli(root, ["task", "show", "--task", String(activeSummary.id), "--tasks-dir", tasksDir]) as Record<string, any> | null;
        overview.activeTask = shown?.task ?? null;
      } catch {
        overview.activeTask = null;
      }
    }
    if (overview.project && overview.profileExists) {
      try {
        overview.doctor = runCli(root, ["doctor", "--project", String(overview.project), "--root", dir], { allowNonZero: true });
      } catch (error) {
        overview.doctor = { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
      }
    }
    return overview;
  };

  const initProjectProfile = (directory: string) => {
    try {
      const dir = path.resolve(directory);
      return runCli(root, ["init-profile", "--root", dir]);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };

  const syncSkills = () => {
    try {
      return runCli(root, ["skills", "sync", "opencode", "--root", root]);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };

  const libraryOverview = () => {
    try {
      const modes = runCli(root, ["modes", "list"]) as Record<string, any> | null;
      const methods = runCli(root, ["methods", "list"]) as Record<string, any> | null;
      const skills = runCli(root, ["skills", "list"]) as Record<string, any> | null;
      return {
        ok: true,
        modes: Array.isArray(modes?.modes) ? modes.modes : [],
        methods: Array.isArray(methods?.methods) ? methods.methods : [],
        skills: Array.isArray(skills?.skills) ? skills.skills : [],
      };
    } catch (error) {
      return { ok: false, modes: [], methods: [], skills: [], error: error instanceof Error ? error.message : String(error) };
    }
  };

  const updateRuntime = () => {
    const result = updateRuntimeGit(root);
    if (!result.ok) return result;
    return { ...result, status: readStatus() };
  };

  const experimentalSetSettings = async (patch: { enabled?: boolean; strict?: boolean }) => {
    if (settings && typeof settings.experimental_set === "function") {
      return await settings.experimental_set(patch);
    }
    return { ...currentSettings, ...patch };
  };

  const applySettings = async (next: { enabled?: boolean; strict?: boolean }) => {
    currentSettings = { ...currentSettings, ...next };
    const key = `${currentSettings.enabled}:${currentSettings.strict}`;
    if (key === lastAppliedKey) return readStatus();
    lastAppliedKey = key;
    if (currentSettings.enabled) connect(currentSettings.strict);
    else disconnect();
    return readStatus();
  };

  if (settings && typeof settings.onChange === "function") {
    try {
      settings.onChange((next: { enabled?: boolean; strict?: boolean }) => {
        applySettings(next).catch((error) => {
          log(bb, "error", `ModeSmith settings apply failed: ${errorMessage(error)}`);
        });
      });
    } catch (error) {
      const message = `settings.onChange: ${errorMessage(error)}`;
      registrationWarnings.push(message);
      log(bb, "warn", `ModeSmith ${message}`);
    }
  }

  try {
    await applySettings(currentSettings);
    log(bb, "info", `ModeSmith feature enabled=${currentSettings.enabled} strict=${currentSettings.strict}; new threads will use it`);
  } catch (error) {
    lastAppliedKey = "";
    log(bb, "error", `ModeSmith initial apply failed: ${errorMessage(error)}`);
  }

  try {
    if (!rpcContract) throw new Error("defineRpcContract недоступен или не принял контракт");
    if (typeof bb.rpc?.register !== "function") throw new Error("rpc.register API недоступен");
    bb.rpc.register(rpcContract, {
      modesmith_status: async () => readStatus(),
      modesmith_connect: async (input) => connect(input?.strict ?? currentSettings.strict),
      modesmith_disconnect: async () => disconnect(),
      modesmith_update_settings: async (input) => {
        const next = await experimentalSetSettings(input ?? {});
        return applySettings(next);
      },
      modesmith_pending: async (input) => pendingApprovalsAcrossProjects(input),
      modesmith_approve: async (input) => {
        try {
          const directory = await assertKnownDirectory(input?.directory);
          return approvePending(directory, input?.taskId, input?.requestId);
        } catch (error) {
          return { ok: false, pending: [], error: error instanceof Error ? error.message : String(error) };
        }
      },
      modesmith_reject: async (input) => {
        try {
          const directory = await assertKnownDirectory(input?.directory);
          return rejectPending(directory, input?.taskId, input?.requestId);
        } catch (error) {
          return { ok: false, pending: [], error: error instanceof Error ? error.message : String(error) };
        }
      },
      modesmith_workspaces: async () => workspacesOverview(),
      modesmith_project_overview: async (input) => {
        try {
          return projectOverview(await assertKnownDirectory(input?.directory));
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      },
      modesmith_init_profile: async (input) => {
        try {
          return initProjectProfile(await assertKnownDirectory(input?.directory));
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      },
      modesmith_sync_skills: async () => syncSkills(),
      modesmith_library: async () => libraryOverview(),
      modesmith_runtime_update: async () => updateRuntime(),
    });
  } catch (error) {
    registrationWarnings.push(`rpc: ${errorMessage(error)}`);
    log(bb, "warn", `ModeSmith rpc API недоступен: ${errorMessage(error)}`);
  }

  try {
    bb.cli.register({
      name: "modesmith",
      summary: "Thin BB adapter for the ModeSmith MCP/skills layer",
      commands: [
        { name: "status", summary: "Show ModeSmith MCP configuration and heartbeat", usage: "bb modesmith status [--json]" },
        { name: "enable", summary: "Enable the ModeSmith feature toggle", usage: "bb modesmith enable" },
        { name: "disable", summary: "Disable the ModeSmith feature toggle", usage: "bb modesmith disable" },
        { name: "connect", summary: "Configure ModeSmith MCP in OpenCode", usage: "bb modesmith connect [--strict|--no-strict]" },
        { name: "disconnect", summary: "Remove ModeSmith MCP from OpenCode", usage: "bb modesmith disconnect" },
        { name: "pending", summary: "List pending approval requests", usage: "bb modesmith pending [--tasks-dir <dir>] [--json]" },
        { name: "approve", summary: "Approve a pending request as the user", usage: "bb modesmith approve --task <id> --request <req-id> --action <action> --scope <scope> [--tasks-dir <dir>]" },
        { name: "reject", summary: "Reject a pending request as the user", usage: "bb modesmith reject --task <id> --request <req-id> [--tasks-dir <dir>]" },
      ],
      async run(argv) {
        const json = argv.includes("--json");
        const args = argv.filter((item) => item !== "--json");
        const [command = "status"] = args;
        try {
          if (command === "status" || command === "help" || command === "--help") {
            const value = readStatus();
            return { exitCode: 0, stdout: json ? JSON.stringify(value) : JSON.stringify(value, null, 2) };
          }
          if (command === "enable" || command === "disable") {
            const next = await experimentalSetSettings({ enabled: command === "enable" });
            const value = await applySettings(next);
            return { exitCode: 0, stdout: json ? JSON.stringify(value) : `ModeSmith enabled=${value.enabled}; start a new thread to pick it up.` };
          }
          if (command === "connect") {
            const value = connect(resolveConnectStrict(args.slice(1), currentSettings.strict));
            return { exitCode: 0, stdout: json ? JSON.stringify(value) : "ModeSmith MCP configured; start a new thread to pick it up." };
          }
          if (command === "disconnect") {
            const value = disconnect();
            return { exitCode: 0, stdout: json ? JSON.stringify(value) : "ModeSmith MCP removed from OpenCode." };
          }
          if (command === "pending") {
            const rest = args.slice(1).filter((item) => item !== "--json");
            const value = runCli(root, ["task", "pending", ...rest], { allowNonZero: true });
            return { exitCode: 0, stdout: json ? JSON.stringify(value) : JSON.stringify(value, null, 2) };
          }
          if (command === "approve") {
            const rest = args.slice(1).filter((item) => item !== "--json");
            const value = runCli(root, ["approve", ...rest], { allowNonZero: true });
            return { exitCode: 0, stdout: json ? JSON.stringify(value) : JSON.stringify(value, null, 2) };
          }
          if (command === "reject") {
            const rest = args.slice(1).filter((item) => item !== "--json");
            const value = runCli(root, ["reject", ...rest], { allowNonZero: true });
            return { exitCode: 0, stdout: json ? JSON.stringify(value) : JSON.stringify(value, null, 2) };
          }
          return { exitCode: 1, stderr: "Usage: bb modesmith status | pending | approve ... | enable | disable | connect [--strict|--no-strict] | disconnect" };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return json ? { exitCode: 1, stdout: JSON.stringify({ ok: false, error: message }) } : { exitCode: 1, stderr: message };
        }
      },
    });
  } catch (error) {
    registrationWarnings.push(`cli: ${errorMessage(error)}`);
    log(bb, "warn", `ModeSmith cli API недоступен: ${errorMessage(error)}`);
  }

  const instanceFile = path.join(os.homedir(), ".modesmith", "plugin-instance");
  const instanceToken = randomUUID();
  try {
    fs.mkdirSync(path.dirname(instanceFile), { recursive: true });
    fs.writeFileSync(instanceFile, instanceToken, "utf8");
  } catch (error) {
    log(bb, "warn", `ModeSmith plugin instance token write failed: ${errorMessage(error)}`);
  }

  if (typeof bb.onDispose === "function") {
    try {
      bb.onDispose(() => {
        // On reload BB starts the new instance before disposing the old one: the
        // new instance rewrites the token, so the old dispose leaves its config.
        // On a real disable the token is still ours, so remove our MCP entry.
        try {
          const current = fs.existsSync(instanceFile) ? fs.readFileSync(instanceFile, "utf8").trim() : "";
          if (current === instanceToken) {
            runCli(root, ["disconnect", "opencode"]);
            log(bb, "info", "ModeSmith MCP removed from OpenCode on plugin disable");
          } else {
            log(bb, "info", "ModeSmith plugin disposed after reload; OpenCode config left intact");
          }
        } catch (error) {
          log(bb, "warn", `ModeSmith dispose handling failed: ${errorMessage(error)}`);
        }
      });
    } catch (error) {
      registrationWarnings.push(`onDispose: ${errorMessage(error)}`);
      log(bb, "warn", `ModeSmith onDispose API недоступен: ${errorMessage(error)}`);
    }
  } else {
    registrationWarnings.push("onDispose: API недоступен");
  }

  writeBbPluginHealth({
    status: resolved.error || registrationWarnings.length > 0 ? "degraded" : "ok",
    root,
    ...(resolved.error ? { bootstrapError: resolved.error } : {}),
    warnings: registrationWarnings,
  });
}

export default async function plugin(bb: BbPluginApi): Promise<void> {
  try {
    await modesmithPlugin(bb);
  } catch (error) {
    const message = errorMessage(error);
    log(bb, "error", `ModeSmith plugin failed safely: ${message}`);
    writeBbPluginHealth({ status: "failed", error: message });
  }
}
