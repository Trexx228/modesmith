import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { collectPendingApprovals, extractWorkspaceRoots } from "./lib/approvals.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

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
  const ref = process.env.MODESMITH_REPO_REF || "bb-plugin/v0.1.5";
  const git = process.env.MODESMITH_GIT || "git";
  const tmp = `${runtime}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(runtime), { recursive: true });
  const result = spawnSync(git, ["clone", "--depth", "1", "--branch", ref, url, tmp], {
    encoding: "utf8",
    timeout: 120000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    fs.rmSync(tmp, { recursive: true, force: true });
    const detail = result.error ? result.error.message : (result.stderr || result.stdout || "git clone failed").trim().slice(0, 400);
    throw new Error(`ModeSmith runtime bootstrap failed (${url}@${ref}): ${detail}`);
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

export const rpcContract = defineRpcContract({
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
  modesmith_skill_acquire: {
    input: z.object({
      repo: z.string().min(3),
      path: z.string().min(1),
      ref: z.string().min(1),
      target: z.string().min(1),
    }),
    output: z.any(),
  },
  modesmith_runtime_update: {
    input: z.null(),
    output: z.any(),
  },
});

function runtimeInfo(root: string) {
  let version: string | null = null;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    if (typeof pkg?.version === "string") version = pkg.version;
  } catch {
    version = null;
  }
  let commit: string | null = null;
  try {
    const result = spawnSync("git", ["-C", root, "rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
    });
    if (result.status === 0) commit = String(result.stdout ?? "").trim() || null;
  } catch {
    commit = null;
  }
  return { path: root, version, commit };
}

export default async function plugin(bb: BbPluginApi) {
  const root = await resolveLibraryRoot();
  bb.log.info(`ModeSmith plugin: library root ${root}`);

  const settings = bb.settings.define({
    enabled: {
      type: "boolean",
      label: "ModeSmith enabled",
      default: true,
    },
    strict: {
      type: "boolean",
      label: "Strict mode (block direct shell/edit/network tools in new threads)",
      default: false,
    },
  });
  let currentSettings = await settings.get();
  let lastAppliedKey = "";

  const readStatus = () => {
    try {
      const status = runCli(root, ["mcp-status", "--root", root], { allowNonZero: true }) as Record<string, unknown> | null;
      return {
        ok: Boolean(currentSettings.enabled && status && status.configured),
        enabled: currentSettings.enabled,
        configured: Boolean(status?.configured),
        libraryRoot: root,
        runtime: runtimeInfo(root),
        strictSetting: currentSettings.strict,
        status,
      };
    } catch (error) {
      return {
        ok: false,
        enabled: currentSettings.enabled,
        configured: false,
        libraryRoot: root,
        strictSetting: currentSettings.strict,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const connect = (nextStrict = currentSettings.strict) => {
    const args = ["connect", "opencode", "--root", root];
    if (nextStrict) args.push("--strict");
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

  const pendingApprovalsAcrossProjects = async (input?: { directory?: string; directories?: string[] } | null) => {
    const explicitRoots: string[] = [];
    if (Array.isArray(input?.directories)) explicitRoots.push(...input.directories);
    if (typeof input?.directory === "string" && input.directory.trim()) explicitRoots.push(input.directory);
    if (explicitRoots.length > 0) {
      return collectPendingApprovals(explicitRoots, { requireEnabled: false });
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
      const task = JSON.parse(fs.readFileSync(taskFile, "utf8"));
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
      const task = JSON.parse(fs.readFileSync(taskFile, "utf8"));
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
      sandbox: null,
      vault: null,
      tasks: [],
      activeTask: null,
      doctor: null,
    };
    try {
      const status = runCli(root, ["status", "--root", dir, "--tasks-dir", tasksDir]) as Record<string, any> | null;
      overview.project = status?.project ?? null;
      overview.phase = status?.phase ?? null;
      overview.sandbox = status?.sandbox ?? null;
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

  const acquireSkillFromHub = (input: { repo: string; path: string; ref: string; target: string }) => {
    try {
      return runCli(root, [
        "skills", "acquire",
        "--repo", String(input.repo).trim(),
        "--path", String(input.path).trim(),
        "--ref", String(input.ref).trim(),
        "--target", String(input.target).trim(),
      ]);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };

  const updateRuntime = () => {
    if (!fs.existsSync(path.join(root, ".git"))) {
      return { ok: false, error: "Runtime не является git-репозиторием — обновление недоступно." };
    }
    const fetch = spawnSync("git", ["-C", root, "fetch", "origin", "main"], {
      encoding: "utf8",
      timeout: 120000,
      windowsHide: true,
    });
    if (fetch.error || fetch.status !== 0) {
      return { ok: false, error: (fetch.error?.message || fetch.stderr || fetch.stdout || "git fetch failed").trim().slice(0, 500) };
    }
    const merge = spawnSync("git", ["-C", root, "merge", "--ff-only", "origin/main"], {
      encoding: "utf8",
      timeout: 120000,
      windowsHide: true,
    });
    if (merge.error || merge.status !== 0) {
      return { ok: false, error: (merge.error?.message || merge.stderr || merge.stdout || "git merge --ff-only failed").trim().slice(0, 500) };
    }
    return { ok: true, output: String(merge.stdout ?? "").trim(), runtime: runtimeInfo(root), status: readStatus() };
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

  settings.onChange((next) => {
    applySettings(next).catch((error) => {
      bb.log.error(`ModeSmith settings apply failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  });

  try {
    await applySettings(currentSettings);
    bb.log.info(`ModeSmith feature enabled=${currentSettings.enabled} strict=${currentSettings.strict}; new threads will use it`);
  } catch (error) {
    lastAppliedKey = "";
    bb.log.error(`ModeSmith initial apply failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  bb.rpc.register(rpcContract, {
    modesmith_status: async () => readStatus(),
    modesmith_connect: async (input) => connect(input?.strict ?? currentSettings.strict),
    modesmith_disconnect: async () => disconnect(),
    modesmith_update_settings: async (input) => {
      const next = await settings.experimental_set(input ?? {});
      return applySettings(next);
    },
    modesmith_pending: async (input) => pendingApprovalsAcrossProjects(input),
    modesmith_approve: async (input) => approvePending(input.directory, input.taskId, input.requestId),
    modesmith_reject: async (input) => rejectPending(input.directory, input.taskId, input.requestId),
    modesmith_workspaces: async () => workspacesOverview(),
    modesmith_project_overview: async (input) => projectOverview(input.directory),
    modesmith_init_profile: async (input) => initProjectProfile(input.directory),
    modesmith_sync_skills: async () => syncSkills(),
    modesmith_library: async () => libraryOverview(),
    modesmith_skill_acquire: async (input) => acquireSkillFromHub(input),
    modesmith_runtime_update: async () => updateRuntime(),
  });

  bb.cli.register({
    name: "modesmith",
    summary: "Thin BB adapter for the ModeSmith MCP/skills layer",
    commands: [
      { name: "status", summary: "Show ModeSmith MCP configuration and heartbeat", usage: "bb modesmith status [--json]" },
      { name: "enable", summary: "Enable the ModeSmith feature toggle", usage: "bb modesmith enable" },
      { name: "disable", summary: "Disable the ModeSmith feature toggle", usage: "bb modesmith disable" },
      { name: "connect", summary: "Configure ModeSmith MCP in OpenCode", usage: "bb modesmith connect [--strict]" },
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
          const next = await settings.experimental_set({ enabled: command === "enable" });
          const value = await applySettings(next);
          return { exitCode: 0, stdout: json ? JSON.stringify(value) : `ModeSmith enabled=${value.enabled}; start a new thread to pick it up.` };
        }
        if (command === "connect") {
          const value = connect(args.includes("--strict"));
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
        return { exitCode: 1, stderr: "Usage: bb modesmith status | pending | approve ... | enable | disable | connect [--strict] | disconnect" };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return json ? { exitCode: 1, stdout: JSON.stringify({ ok: false, error: message }) } : { exitCode: 1, stderr: message };
      }
    },
  });

  const instanceFile = path.join(os.homedir(), ".modesmith", "plugin-instance");
  const instanceToken = randomUUID();
  try {
    fs.mkdirSync(path.dirname(instanceFile), { recursive: true });
    fs.writeFileSync(instanceFile, instanceToken, "utf8");
  } catch (error) {
    bb.log.warn(`ModeSmith plugin instance token write failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  bb.onDispose(() => {
    // On reload BB starts the new instance before disposing the old one: the
    // new instance rewrites the token, so the old dispose leaves its config.
    // On a real disable the token is still ours, so remove our MCP entry.
    try {
      const current = fs.existsSync(instanceFile) ? fs.readFileSync(instanceFile, "utf8").trim() : "";
      if (current === instanceToken) {
        runCli(root, ["disconnect", "opencode"]);
        bb.log.info("ModeSmith MCP removed from OpenCode on plugin disable");
      } else {
        bb.log.info("ModeSmith plugin disposed after reload; OpenCode config left intact");
      }
    } catch (error) {
      bb.log.warn(`ModeSmith dispose handling failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}
