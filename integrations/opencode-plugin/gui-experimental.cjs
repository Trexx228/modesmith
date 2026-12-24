// ModeSmith OpenCode Desktop plugin.
//
// Adds a composer pill above the session composer: `ModeSmith ON` / `ModeSmith OFF`.
// A click toggles the ModeSmith MCP entry in OpenCode's opencode.json through the
// ModeSmith CLI (connect/disconnect). The main half runs the CLI; the window half
// renders the pill and keeps its state in sync through the plugin IPC bridge.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, spawn } = require("node:child_process");

const PLUGIN_ID = "modesmith";

// The OpenCode GUI renderer evaluates this module without Node's `process`
// global, while the main half runs in the service process. Every env/pid read
// must tolerate both hosts.
function readProcessEnv() {
  try {
    if (typeof process !== "undefined" && process && process.env && typeof process.env === "object") {
      return process.env;
    }
  } catch {
    // Renderer hosts may block access to process.
  }
  return {};
}

function envValue(name) {
  const value = readProcessEnv()[name];
  return typeof value === "string" ? value : undefined;
}

function processId() {
  try {
    if (typeof process !== "undefined" && process && process.pid) return process.pid;
  } catch {
    // Renderer hosts may block access to process.
  }
  return "renderer";
}

function loadGuiApi() {
  try {
    const { Schema } = require("effect");
    const { Ipc, Plugin, ComposerPill, Command } = require("@opencode/plugin/gui");
    const { createSignal, onCleanup } = require("solid-js");
    // The same bundle is evaluated in both processes. In the main process
    // `@opencode/plugin/gui` exposes only main-side exports (no ComposerPill),
    // and `solid-js` is an inert placeholder. Only Ipc/Plugin/Schema are
    // required for the module to load; window-only symbols are checked in setup().
    if (
      !Schema
      || typeof Schema.Struct !== "function"
      || typeof Ipc?.define !== "function"
      || typeof Plugin?.define !== "function"
    ) {
      return { error: new Error("OpenCode GUI API не содержит Ipc/Plugin/Schema") };
    }
    return { Schema, Ipc, Plugin, ComposerPill, Command, createSignal, onCleanup };
  } catch (error) {
    return { error };
  }
}

const guiApi = loadGuiApi();
if (guiApi.error) {
  const detail = guiApi.error instanceof Error ? guiApi.error.message : String(guiApi.error);
  console.warn(`[modesmith] OpenCode GUI API недоступен (${detail}); плагин загружен в no-op режиме, CLI/настройки ModeSmith продолжают работать.`);
  module.exports = { id: PLUGIN_ID, main() {}, setup() {} };
} else {
  const { Schema, Ipc, Plugin, ComposerPill, Command, createSignal, onCleanup } = guiApi;
  const StatusSchema = Schema.Struct({
    ok: Schema.Boolean,
    enabled: Schema.Boolean,
    configured: Schema.Boolean,
    strict: Schema.Boolean,
    root: Schema.String,
    configPath: Schema.String,
    message: Schema.String,
  });

  const PendingSchema = Schema.Struct({
    taskId: Schema.String,
    project: Schema.String,
    requestId: Schema.String,
    action: Schema.String,
    scope: Schema.String,
    note: Schema.optional(Schema.String),
    requestedAt: Schema.optional(Schema.String),
  });

  const PendingResultSchema = Schema.Struct({
    ok: Schema.Boolean,
    pending: Schema.Array(PendingSchema),
    error: Schema.optional(Schema.String),
  });

  const ApproveInputSchema = Schema.Struct({
    directory: Schema.String,
    taskId: Schema.String,
    requestId: Schema.String,
  });

  const UpdateResultSchema = Schema.Struct({
    ok: Schema.Boolean,
    message: Schema.String,
    version: Schema.String,
    updated: Schema.Array(Schema.String),
    unchanged: Schema.Array(Schema.String),
    warnings: Schema.Array(Schema.String),
    error: Schema.String,
  });

  // OpenCode passes the plugin id in ctx.id; Ipc tokens must belong to it:
  // `ctx.main(token)` and `ctx.provide(token, ...)` reject foreign ids.
  function modesmithToken(pluginId) {
    const id = typeof pluginId === "string" && pluginId ? pluginId : PLUGIN_ID;
    return Ipc.define({
      id,
      methods: {
        status: { output: StatusSchema },
        setEnabled: { input: Schema.Boolean, output: StatusSchema },
        pending: { input: Schema.String, output: PendingResultSchema },
        approve: { input: ApproveInputSchema, output: PendingResultSchema },
        update: { output: UpdateResultSchema },
      },
    });
  }

  const STRICT_ACTIONS = ["shell", "edit", "webfetch", "websearch", "browser", "subagent"];
  const configuredTimeout = Number(envValue("MODESMITH_IPC_TIMEOUT_MS"));
  const IPC_TIMEOUT_MS = configuredTimeout > 0 ? configuredTimeout : 8000;

  function configPath() {
    try {
      return (
        envValue("OPENCODE_CONFIG") ||
        path.join(os.homedir(), ".config", "opencode", "opencode.json")
      );
    } catch {
      return "";
    }
  }

  function configSnapshot(file) {
    const config = readJson(file);
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      return { configured: false, strict: false };
    }
    const entry = config?.mcp?.servers?.modesmith ?? config?.mcp?.modesmith ?? null;
    const configured = Boolean(
      entry && typeof entry === "object" && entry.enabled !== false && entry.disabled !== true,
    );
    const denied = new Set(
      (Array.isArray(config.permissions) ? config.permissions : [])
        .filter((item) => item && item.effect === "deny" && typeof item.action === "string")
        .filter((item) => item.resource === "*" || item.resource === "**")
        .map((item) => item.action),
    );
    const strict = STRICT_ACTIONS.every((action) => denied.has(action));
    return { configured, strict };
  }

  function readJson(file) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  }

  function markerFile() {
    return path.join(os.homedir(), ".modesmith", "opencode-plugin.json");
  }

  function readMarker() {
    const data = readJson(markerFile());
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  }

  function writeMarker(patch) {
    try {
      const file = markerFile();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify({ ...readMarker(), ...patch }, null, 2)}\n`, "utf8");
    } catch {
      // A missing marker only loses the remembered strict preference; toggling still works.
    }
  }

  function readInstalledRoot() {
    const marker = readMarker();
    if (typeof marker.root === "string" && marker.root) return marker.root;
    const data = readJson(path.join(os.homedir(), ".config", "opencode", "plugins", "modesmith", "config.json"));
    return data && typeof data.root === "string" && data.root ? data.root : null;
  }

  function readConfiguredRoot() {
    const config = readJson(configPath());
    const entry = config?.mcp?.servers?.modesmith ?? config?.mcp?.modesmith;
    const root = entry?.environment?.AGENT_MODES_HOME;
    return typeof root === "string" ? root : null;
  }

  let rootCache = null;
  let bootstrapFailure = null;

  function runtimeDir() {
    const configured = envValue("MODESMITH_RUNTIME_DIR");
    return configured
      ? path.resolve(configured)
      : path.join(os.homedir(), ".modesmith", "runtime");
  }

  function isRuntimeRoot(dir) {
    return typeof dir === "string" && dir.length > 0 && fs.existsSync(path.join(dir, "src", "cli.mjs"));
  }

  function bootstrapRuntime() {
    const runtime = runtimeDir();
    if (isRuntimeRoot(runtime)) return runtime;
    if (bootstrapFailure && Date.now() - bootstrapFailure.at < 60000) {
      throw new Error(bootstrapFailure.message);
    }
    const url = envValue("MODESMITH_REPO_URL") || "https://github.com/Trexx228/modesmith.git";
    const RUNTIME_TAG = "bb-plugin/v0.1.24";
    const commit = envValue("MODESMITH_REPO_COMMIT") || "df968cd750afb2ccd5bd919549090e19a011816a";
    const git = envValue("MODESMITH_GIT") || "git";
    const tmp = `${runtime}.${processId()}.${Date.now()}.tmp`;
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
        const message = `ModeSmith runtime bootstrap failed (${url}@${commit}, ${RUNTIME_TAG}): ${detail}`;
        bootstrapFailure = { at: Date.now(), message };
        throw new Error(message);
      }
    }
    if (!isRuntimeRoot(tmp)) {
      fs.rmSync(tmp, { recursive: true, force: true });
      const message = `ModeSmith runtime bootstrap produced no src/cli.mjs in ${tmp}`;
      bootstrapFailure = { at: Date.now(), message };
      throw new Error(message);
    }
    if (fs.existsSync(runtime)) {
      if (isRuntimeRoot(runtime)) {
        fs.rmSync(tmp, { recursive: true, force: true });
        return runtime;
      }
      fs.rmSync(runtime, { recursive: true, force: true });
    }
    fs.renameSync(tmp, runtime);
    writeMarker({ root: runtime, bootstrappedAt: new Date().toISOString() });
    return runtime;
  }

  function resolveRoot() {
    if (isRuntimeRoot(rootCache)) return rootCache;
    const candidates = [
      envValue("MODESMITH_HOME"),
      envValue("AGENT_MODES_HOME"),
      readInstalledRoot(),
      readConfiguredRoot(),
    ].filter((item) => typeof item === "string" && item.length > 0);

    for (const candidate of candidates) {
      const root = path.resolve(candidate);
      if (isRuntimeRoot(root)) {
        rootCache = root;
        return root;
      }
    }

    rootCache = bootstrapRuntime();
    return rootCache;
  }

  function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
  }

  function runCli(root, args) {
    const cli = path.join(root, "src", "cli.mjs");
    const nodeBin = envValue("MODESMITH_NODE") || "node";
    const env = { ...readProcessEnv(), AGENT_MODES_HOME: root };
    delete env.AGENT_MODES_PROFILE;
    delete env.AGENT_MODES_PROJECT;

    return new Promise((resolve, reject) => {
      let settled = false;
      let stdout = "";
      let stderr = "";
      let timer = null;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        fn(value);
      };
      const child = spawn(nodeBin, [cli, ...args], {
        windowsHide: true,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // The child may have exited between the check and kill.
        }
        finish(reject, new Error(`ModeSmith CLI ${args[0]} не ответил за 30 с`));
      }, 30000);
      child.stdout?.setEncoding?.("utf8");
      child.stderr?.setEncoding?.("utf8");
      child.stdout?.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr?.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("error", (error) => {
        finish(reject, new Error(`ModeSmith CLI failed to start: ${error.message}`));
      });
      child.on("close", (code) => {
        let payload = null;
        try {
          payload = stdout.trim() ? JSON.parse(stdout) : null;
        } catch {
          payload = null;
        }
        if (code !== 0) {
          if (payload && payload.error) {
            finish(reject, new Error(`ModeSmith CLI ${args[0]} failed: ${JSON.stringify(payload.error)}`));
            return;
          }
          if (!payload) {
            const detail = (stderr || stdout || `exit ${code}`).trim().slice(0, 500);
            finish(reject, new Error(`ModeSmith CLI ${args[0]} failed: ${detail}`));
            return;
          }
          // `mcp-status` exits non-zero when ModeSmith is not configured; its JSON payload is still the status.
        }
        finish(resolve, payload);
      });
    });
  }

  async function statusSnapshot() {
    const cp = configPath();
    try {
      const root = resolveRoot();
      const { configured, strict } = configSnapshot(cp);
      if (configured && readMarker().preferStrict !== strict) {
        writeMarker({ preferStrict: strict });
      }
      let health = null;
      let degraded = false;
      let warning = "";
      if (configured) {
        try {
          const payload = await runCli(root, ["mcp-status", "--root", root, "--config", cp]);
          if (payload && typeof payload === "object") {
            health = payload;
            degraded = payload.ok === false;
            warning = Array.isArray(payload.warnings) && payload.warnings.length > 0 ? String(payload.warnings[0]) : "";
          }
        } catch (error) {
          degraded = true;
          warning = errorMessage(error);
        }
      }
      return {
        ok: !degraded,
        enabled: configured,
        configured,
        degraded,
        healthy: !degraded,
        strict,
        root,
        configPath: cp,
        warnings: Array.isArray(health?.warnings) ? health.warnings : [],
        health: health ? { ok: health.ok !== false, configured: Boolean(health.configured), warnings: Array.isArray(health.warnings) ? health.warnings : [] } : null,
        message: degraded ? `ModeSmith degraded: ${warning || "MCP не прошёл проверку"}` : "",
      };
    } catch (error) {
      return {
        ok: false,
        enabled: false,
        configured: false,
        degraded: false,
        healthy: false,
        strict: false,
        root: "",
        configPath: cp,
        message: errorMessage(error),
      };
    }
  }

  async function setEnabled(enabled) {
    const before = await statusSnapshot();
    const cp = configPath();
    try {
      const root = resolveRoot();
      if (enabled) {
        const args = ["connect", "opencode", "--root", root, "--config", cp];
        if (before.strict || readMarker().preferStrict === true) args.push("--strict");
        await runCli(root, args);
      } else {
        await runCli(root, ["disconnect", "opencode", "--config", cp]);
      }
      const after = await statusSnapshot();
      return {
        ...after,
        message: enabled ? "ModeSmith включён." : "ModeSmith выключен.",
      };
    } catch (error) {
      return { ...before, ok: false, message: errorMessage(error) };
    }
  }

  function tasksDirectory(directory) {
    return path.join(path.resolve(directory), ".agent", "modes", "tasks");
  }

  const DEFAULT_RAW_BASE = "https://raw.githubusercontent.com/Trexx228/modesmith";
  const UPDATE_MAX_BYTES = 1024 * 1024;
  const UPDATE_TIMEOUT_MS = 60000;

  function installedPaths() {
    const marker = readMarker();
    const target = typeof marker.target === "string" && marker.target.trim()
      ? path.resolve(marker.target.trim())
      : path.join(os.homedir(), ".config", "opencode", "plugins", "modesmith");
    const skillsDir = typeof marker.skillsDir === "string" && marker.skillsDir.trim()
      ? path.resolve(marker.skillsDir.trim())
      : path.join(os.homedir(), ".config", "opencode", "skills");
    const root = typeof marker.root === "string" && marker.root.trim()
      ? path.resolve(marker.root.trim())
      : null;
    return { target, skillsDir, root };
  }

  async function fetchUpdateText(url) {
    if (typeof fetch !== "function") throw new Error("глобальный fetch недоступен");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    if (typeof timer === "object" && typeof timer.unref === "function") timer.unref();
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "modesmith-plugin-updater" },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (!text || text.length > UPDATE_MAX_BYTES) throw new Error("ответ GitHub пуст или слишком большой");
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  function validatePluginUpdate({ gui, manifest, skill }) {
    if (
      typeof gui !== "string"
      || gui.length < 500
      || !gui.includes("Plugin.define")
      || !gui.includes("ComposerPill")
      || /^\s*</.test(gui)
    ) {
      throw new Error("скачанный gui-experimental.cjs не похож на плагин ModeSmith");
    }
    try {
      // Compile-only syntax check; the downloaded code is not executed here.
      new Function("require", "module", "exports", gui);
    } catch (error) {
      throw new Error(`синтаксическая ошибка в обновлении плагина: ${errorMessage(error)}`);
    }
    let pkg;
    try {
      pkg = JSON.parse(manifest);
    } catch (error) {
      throw new Error(`некорректный package.json обновления: ${errorMessage(error)}`);
    }
    if (!pkg || typeof pkg !== "object" || pkg.name !== "modesmith") {
      throw new Error("package.json обновления не относится к ModeSmith");
    }
    if (typeof skill !== "string" || !skill.trim()) throw new Error("пустой SKILL.md обновления");
    return pkg;
  }

  async function updatePlugin() {
    const result = {
      ok: false,
      message: "",
      version: "",
      updated: [],
      unchanged: [],
      warnings: [],
      error: "",
    };
    try {
      const base = String(envValue("MODESMITH_RAW_BASE") || DEFAULT_RAW_BASE).replace(/\/+$/, "");
      const ref = String(envValue("MODESMITH_UPDATE_REF") || "main").replace(/^\/+|\/+$/g, "") || "main";
      if (!/^[A-Za-z0-9._/-]+$/.test(ref) || ref.includes("..")) {
        throw new Error("некорректный MODESMITH_UPDATE_REF");
      }
      const raw = `${base}/${ref}/integrations/opencode-plugin`;
      const [gui, manifest, skill] = await Promise.all([
        fetchUpdateText(`${raw}/gui-experimental.cjs`),
        fetchUpdateText(`${raw}/package.json`),
        fetchUpdateText(`${raw}/skills/modesmith-router/SKILL.md`),
      ]);
      const pkg = validatePluginUpdate({ gui, manifest, skill });
      result.version = typeof pkg.version === "string" ? pkg.version : "";
      const { target, skillsDir, root } = installedPaths();
      const targets = [
        { file: path.join(target, "gui-experimental.cjs"), content: gui },
        { file: path.join(target, "package.json"), content: manifest },
        { file: path.join(skillsDir, "modesmith-router", "SKILL.md"), content: skill },
      ];
      const changes = [];
      for (const item of targets) {
        let old = null;
        try {
          old = fs.readFileSync(item.file, "utf8");
        } catch {
          old = null;
        }
        if (old === item.content) result.unchanged.push(item.file);
        else changes.push({ ...item, old });
      }
      const written = [];
      try {
        for (const item of changes) {
          fs.mkdirSync(path.dirname(item.file), { recursive: true });
          const tmp = `${item.file}.${processId()}.${Date.now()}.tmp`;
          fs.writeFileSync(tmp, item.content, "utf8");
          try {
            fs.renameSync(tmp, item.file);
          } catch {
            // Windows may refuse to rename over an existing file.
            fs.rmSync(item.file, { force: true });
            fs.renameSync(tmp, item.file);
          }
          written.push(item);
          result.updated.push(item.file);
        }
      } catch (error) {
        for (const item of written) {
          try {
            if (typeof item.old === "string") fs.writeFileSync(item.file, item.old, "utf8");
            else fs.rmSync(item.file, { force: true });
          } catch {
            // Best-effort rollback; original error is reported below.
          }
        }
        throw error;
      }
      if (root && isRuntimeRoot(root)) {
        try {
          await runCli(root, [
            "skills", "sync", "opencode",
            "--root", root,
            "--opencode-skills-dir", skillsDir,
          ]);
        } catch (error) {
          result.warnings.push(`не удалось синхронизировать скиллы: ${errorMessage(error)}`);
        }
      }
      result.ok = true;
      result.message = result.updated.length > 0
        ? `Плагин обновлён${result.version ? ` (${result.version})` : ""}; перезапустите OpenCode или выполните Reload.`
        : "Плагин уже соответствует GitHub.";
      if (result.warnings.length > 0) result.message += ` ${result.warnings.join("; ")}.`;
    } catch (error) {
      result.error = errorMessage(error);
      result.message = `Обновление не выполнено: ${result.error}`;
    }
    return result;
  }

  function readPendingApprovals(directory) {
    const tasksDir = tasksDirectory(directory);
    if (!fs.existsSync(tasksDir)) return [];
    const pending = [];
    for (const name of fs.readdirSync(tasksDir).sort()) {
      if (!name.endsWith(".json")) continue;
      const task = readJson(path.join(tasksDir, name));
      if (!task || typeof task !== "object" || !Array.isArray(task.approvalRequests)) continue;
      for (const request of task.approvalRequests) {
        if (!request || request.resolvedAt || request.cancelledAt) continue;
        pending.push({
          taskId: task.id ?? name.slice(0, -5),
          project: task.project ?? "",
          requestId: request.id,
          action: request.action,
          scope: request.scope,
          ...(request.note ? { note: request.note } : {}),
          ...(request.requestedAt ? { requestedAt: request.requestedAt } : {}),
        });
      }
    }
    return pending.sort((a, b) => String(a.requestedAt ?? "").localeCompare(String(b.requestedAt ?? "")));
  }

  function pendingSnapshot(directory) {
    try {
      if (typeof directory !== "string" || !directory.trim()) {
        return { ok: false, pending: [], error: "Не указан каталог проекта" };
      }
      const resolved = path.resolve(directory);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        return { ok: false, pending: [], error: `Каталог проекта не найден: ${resolved}` };
      }
      return { ok: true, pending: readPendingApprovals(resolved) };
    } catch (error) {
      return { ok: false, pending: [], error: errorMessage(error) };
    }
  }

  async function approvePending({ directory, taskId, requestId }) {
    try {
      if (typeof directory !== "string" || !directory.trim()) {
        return { ok: false, pending: [], error: "Не указан каталог проекта" };
      }
      if (typeof taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(taskId)) {
        return { ok: false, pending: [], error: "Некорректный taskId" };
      }
      if (typeof requestId !== "string" || !/^req-[A-Za-z0-9._-]{1,64}$/.test(requestId)) {
        return { ok: false, pending: [], error: "Некорректный requestId" };
      }
      const resolved = path.resolve(directory);
      const tasksDir = tasksDirectory(resolved);
      const task = readJson(path.join(tasksDir, `${taskId}.json`));
      const request = Array.isArray(task?.approvalRequests)
        ? task.approvalRequests.find((item) => item && item.id === requestId && !item.resolvedAt && !item.cancelledAt)
        : null;
      if (!request) return { ok: false, pending: readPendingApprovals(resolved), error: "Запрос подтверждения не найден или уже обработан" };
      const root = resolveRoot();
      await runCli(root, [
        "approve",
        "--tasks-dir", tasksDir,
        "--task", taskId,
        "--request", requestId,
        "--action", request.action,
        "--scope", request.scope,
      ]);
      return { ok: true, pending: readPendingApprovals(resolved) };
    } catch (error) {
      let pending = [];
      try {
        pending = readPendingApprovals(path.resolve(directory));
      } catch {
        pending = [];
      }
      return { ok: false, pending, error: errorMessage(error) };
    }
  }

  module.exports = Plugin.define({
    main(ctx) {
      if (typeof ctx?.provide !== "function") return;
      const token = modesmithToken(ctx?.id);
      ctx.provide(token, {
        status: async () => await statusSnapshot(),
        setEnabled: async (enabled) => setEnabled(enabled),
        pending: async (directory) => pendingSnapshot(directory),
        approve: async (input) => approvePending(input ?? {}),
        update: async () => updatePlugin(),
      });
    },
    setup(ctx) {
      if (
        !ComposerPill
        || typeof createSignal !== "function"
        || typeof onCleanup !== "function"
        || typeof ctx?.add !== "function"
      ) {
        return;
      }
      const token = modesmithToken(ctx?.id);
      let api = null;
      const call = (method, ...args) => {
        if (!api) api = ctx.main(token);
        const fn = api?.[method];
        if (typeof fn !== "function") throw new Error(`ModeSmith IPC метод ${method} недоступен`);
        return fn.apply(api, args);
      };

      const [state, setState] = createSignal({
        phase: "loading",
        ok: false,
        enabled: false,
        configured: false,
        strict: false,
        message: "",
      });
      const [pendingList, setPendingList] = createSignal([]);
      let disposed = false;
      let busy = false;
      let refreshing = false;
      let currentDirectory = "";
      let approving = false;
      let updating = false;
      let refreshSeq = 0;

      const update = (next) => {
        if (!disposed) setState(next);
      };

      const reportError = (message) => {
        try {
          ctx.toast.show({ variant: "error", title: "ModeSmith", description: message });
        } catch {
          // A toast is best-effort; the pill still shows the error state.
        }
      };

      const invoke = (method, ...args) => Promise.resolve().then(() => call(method, ...args));
      const withTimeout = (promise, label, timeoutMs = IPC_TIMEOUT_MS) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`IPC ${label}: нет ответа за ${timeoutMs} мс`));
        }, timeoutMs);
        if (typeof timer === "object" && typeof timer.unref === "function") timer.unref();
        Promise.resolve(promise).then(
          (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          (error) => {
            clearTimeout(timer);
            reject(error);
          },
        );
      });

      const failedSnapshot = (message) => ({
        phase: "error",
        ok: false,
        enabled: false,
        configured: false,
        strict: false,
        root: "",
        configPath: configPath(),
        message,
      });

      const refresh = () => {
        if (busy || disposed || refreshing) return;
        refreshing = true;
        const seq = ++refreshSeq;
        const settle = (snapshot) => {
          refreshing = false;
          if (disposed || seq !== refreshSeq) return;
          const next = snapshot && typeof snapshot === "object"
            ? snapshot
            : {
                ok: false,
                enabled: false,
                configured: false,
                strict: false,
                root: "",
                configPath: configPath(),
                message: "Пустой ответ status",
              };
          update({ ...next, phase: next.ok ? "ready" : "error" });
        };
        withTimeout(invoke("status"), "status").then(
          (snapshot) => settle(snapshot),
          (error) => settle(failedSnapshot(errorMessage(error))),
        );
      };

      const refreshPending = (directory = currentDirectory) => {
        if (disposed || !directory) return;
        withTimeout(invoke("pending", directory), "pending").then(
          (result) => {
            if (!disposed) setPendingList(result?.ok ? result.pending : []);
          },
          () => {
            if (!disposed) setPendingList([]);
          },
        );
      };

      const approveRequest = (item) => {
        if (disposed || approving || !currentDirectory) return;
        approving = true;
        withTimeout(invoke("approve", {
          directory: currentDirectory,
          taskId: item.taskId,
          requestId: item.requestId,
        }), "approve").then(
          (result) => {
            approving = false;
            if (disposed) return;
            setPendingList(result?.pending ?? []);
            if (!result?.ok) {
              reportError(result?.error || "Не удалось подтвердить запрос");
            } else {
              try {
                ctx.toast.show({
                  variant: "success",
                  title: "ModeSmith",
                  description: `Подтверждено: ${item.action} ${item.scope}`,
                });
              } catch {
                // Toast is best-effort.
              }
            }
          },
          (error) => {
            approving = false;
            if (!disposed) reportError(errorMessage(error));
          },
        );
      };

      const updatePluginFromGithub = () => {
        if (updating || disposed) return;
        updating = true;
        update({ ...state(), updating: true });
        withTimeout(invoke("update"), "update", UPDATE_TIMEOUT_MS).then(
          (result) => {
            updating = false;
            if (disposed) return;
            update({ ...state(), updating: false });
            if (!result?.ok) {
              reportError(result?.error || result?.message || "Не удалось обновить плагин");
              return;
            }
            try {
              ctx.toast.show({
                variant: "success",
                title: "ModeSmith",
                description: result.message || "Плагин обновлён из GitHub.",
              });
            } catch {
              // Toast is best-effort.
            }
          },
          (error) => {
            updating = false;
            if (disposed) return;
            update({ ...state(), updating: false });
            reportError(errorMessage(error));
          },
        );
      };

      const toggle = () => {
        const current = state();
        if (busy || disposed) return;
        if (current.phase !== "ready") {
          refresh();
          return;
        }
        busy = true;
        update({ ...current, phase: "ready", busy: true });
        withTimeout(invoke("setEnabled", !current.enabled), "setEnabled").then(
          (snapshot) => {
            busy = false;
            if (disposed) return;
            const next = snapshot && typeof snapshot === "object"
              ? snapshot
              : failedSnapshot("Пустой ответ setEnabled");
            update({ ...next, busy: false, phase: next.ok ? "ready" : "error" });
            if (!next.ok) reportError(next.message || "Не удалось переключить ModeSmith");
          },
          (error) => {
            busy = false;
            if (disposed) return;
            const message = errorMessage(error);
            update({ ...current, ok: false, phase: "error", busy: false, message });
            reportError(message);
          },
        );
      };

      const updateRow = () => ({
        id: "update-plugin",
        label: updating ? "Обновляю плагин…" : "Обновить плагин из GitHub",
        detail: "GitHub",
        run: updatePluginFromGithub,
      });

      const statusText = () => {
        const current = state();
        if (current.phase === "loading") return "Проверяю состояние ModeSmith…";
        if (current.phase === "error") return `ModeSmith: ошибка — ${current.message || "неизвестно"}`;
        const pending = pendingList().length;
        return `ModeSmith: MCP ${current.enabled ? "включён" : "выключен"}${current.strict ? " (strict)" : ""}${pending ? `; ожидает подтверждений: ${pending}` : ""}.`;
      };

      const refreshWithToast = () => {
        refresh();
        refreshPending();
        try {
          ctx.toast.show({ variant: "info", title: "ModeSmith", description: "Проверяю состояние…" });
        } catch {
          // Toast is best-effort.
        }
      };

      const runSlash = (input) => {
        const command = String(input ?? "").trim().toLowerCase();
        if (command === "update" || command === "обновить") return updatePluginFromGithub();
        if (command === "on" || command === "off" || command === "enable" || command === "disable") {
          const current = state();
          if (current.phase !== "ready") {
            refresh();
            return;
          }
          const want = command === "on" || command === "enable";
          if (Boolean(current.enabled) !== want) toggle();
          else {
            try {
              ctx.toast.show({ variant: "info", title: "ModeSmith", description: statusText() });
            } catch {
              // Toast is best-effort.
            }
          }
          return;
        }
        if (command === "pending" || command === "подтверждения") {
          refreshPending();
          try {
            ctx.toast.show({ variant: "info", title: "ModeSmith", description: statusText() });
          } catch {
            // Toast is best-effort.
          }
          return;
        }
        if (command === "status" || command === "статус" || command === "") {
          refreshWithToast();
          return;
        }
        try {
          ctx.toast.show({
            variant: "warning",
            title: "ModeSmith",
            description: "Используйте: /modesmith on | off | update | status | pending",
          });
        } catch {
          // Toast is best-effort.
        }
      };

      if (Command && typeof ctx.add === "function") {
        ctx.add(Command, {
          id: "toggle",
          title: "ModeSmith: переключить ON/OFF",
          description: "Включить или выключить MCP-сервер modesmith в opencode.json",
          keywords: "marketing modes mcp toggle opencode",
          section: "general",
          run: toggle,
        });
        ctx.add(Command, {
          id: "update",
          title: "ModeSmith: обновить плагин из GitHub",
          description: "Скачать актуальный gui-experimental.cjs, package.json и modesmith-router из main",
          keywords: "update upgrade github plugin modesmith",
          section: "general",
          run: () => updatePluginFromGithub(),
        });
        ctx.add(Command, {
          id: "status",
          title: "ModeSmith: проверить статус",
          description: "Показать состояние MCP, strict и ожидающих подтверждений",
          keywords: "status check mcp strict approvals modesmith",
          section: "general",
          run: refreshWithToast,
        });
        ctx.add(Command, {
          id: "slash",
          title: "ModeSmith",
          hidden: true,
          slash: { name: "modesmith", arguments: true },
          run: runSlash,
        });
      }

      // Register the pill before any IPC call (and before the interval) so a slow or
      // failed main handler can never leave a session without the ModeSmith control.
      ctx.add(ComposerPill, {
        id: "toggle",
        order: 0,
        show(input) {
          const directory = input?.directory ?? input?.session?.directory ?? input?.session?.workspace?.directory;
          if (typeof directory === "string" && directory && directory !== currentDirectory) {
            currentDirectory = directory;
            refreshPending(directory);
          }
          const current = state();
          if (current.phase === "loading") {
            return {
              label: "ModeSmith …",
              title: "ModeSmith: проверяю состояние",
              rows: [
                { id: "refresh", label: "Проверить состояние", detail: "MCP", run: toggle },
                updateRow(),
              ],
            };
          }
          if (current.phase === "error") {
            return {
              label: "ModeSmith !",
              icon: "circle-exclamation",
              tone: "danger",
              title: `ModeSmith: ${current.message || "ошибка"}`,
              rows: [
                { id: "retry", label: "Повторить проверку", detail: "MCP", run: toggle },
                updateRow(),
              ],
            };
          }
          const on = Boolean(current.enabled);
          const pending = pendingList();
          const base = {
            label: `ModeSmith ${on ? "ON" : "OFF"}`,
            ...(on ? { icon: "circle-check", tone: "success" } : {}),
            title: on
              ? `ModeSmith включён${current.strict ? " (strict)" : ""} — нажмите, чтобы выключить`
              : "ModeSmith выключен — нажмите, чтобы включить",
          };
          const rows = [
            {
              id: "toggle",
              label: on ? "Выключить ModeSmith" : "Включить ModeSmith",
              detail: "тумблер",
              run: toggle,
            },
            ...pending.map((item) => ({
              id: `approve-${item.requestId}`,
              label: `Подтвердить: ${item.action} ${item.scope}`,
              icon: "circle-check",
              tone: "success",
              detail: item.taskId,
              run: () => approveRequest(item),
            })),
            updateRow(),
            {
              id: "status",
              label: `Проверить состояние: MCP ${on ? "ON" : "OFF"}${current.strict ? " · strict" : ""}${pending.length ? ` · ${pending.length} pending` : ""}`,
              detail: "статус",
              run: refreshWithToast,
            },
          ];
          if (pending.length > 0) {
            return {
              ...base,
              label: `${base.label} · ${pending.length}`,
              title: `ModeSmith: ${pending.length} ожидающих подтверждений`,
              rows,
            };
          }
          return { ...base, rows };
        },
      });

      refresh();
      const timer = setInterval(() => {
        refresh();
        refreshPending();
      }, 4000);
      onCleanup(() => {
        disposed = true;
        refreshSeq += 1;
        clearInterval(timer);
      });
    },
  });
}
