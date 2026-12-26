// ModeSmith helper for the OpenCode Desktop GUI plugin.
//
// The window half of a Desktop plugin runs in a sandbox without Node's fs or
// child_process modules. init.js passes this function's source to a supervised
// `node -e` child through the host Process service, passes one JSON payload,
// and reads back one JSON result.

module.exports = function modesmithHelper() {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { createHash } = require("node:crypto");
  const { spawnSync } = require("node:child_process");

  const DEFAULT_RAW_BASE = "https://raw.githubusercontent.com/Trexx228/modesmith";
  const PLUGIN_UPDATE_REF = "bb-plugin/v1.3.0";
  const UPDATE_MAX_BYTES = 1024 * 1024;
  const UPDATE_TIMEOUT_MS = 15000;
  const CLI_TIMEOUT_MS = 30000;

  const argv = process.argv.slice(1);
  const command = argv[0] || "";
  let payload = {};
  try {
    payload = argv[1] ? JSON.parse(argv[1]) : {};
  } catch {
    payload = {};
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) payload = {};

  function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
  }

  function readJson(file) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  }

  function resolveConfigPath() {
    if (typeof payload.configPath === "string" && payload.configPath.trim()) {
      const candidate = path.resolve(payload.configPath.trim());
      try {
        const ls = fs.lstatSync(candidate);
        if (!ls.isSymbolicLink() && ls.isFile() && ls.size <= 1024 * 1024) return candidate;
      } catch { /* fall through to env/default */ }
    }
    const env = process.env;
    if (typeof env.OPENCODE_CONFIG === "string" && env.OPENCODE_CONFIG.trim()) {
      return path.resolve(env.OPENCODE_CONFIG.trim());
    }
    const dir = typeof env.OPENCODE_CONFIG_DIR === "string" && env.OPENCODE_CONFIG_DIR.trim()
      ? path.resolve(env.OPENCODE_CONFIG_DIR.trim())
      : path.join(os.homedir(), ".config", "opencode");
    for (const name of ["opencode.json", "opencode.jsonc"]) {
      const file = path.join(dir, name);
      if (fs.existsSync(file)) return file;
    }
    return path.join(dir, "opencode.json");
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
      // A missing marker only loses preferences; toggling still works.
    }
  }

  function installedPaths(configPath) {
    const marker = readMarker();
    const configDir = path.dirname(configPath || resolveConfigPath());
    const target = typeof marker.target === "string" && marker.target.trim()
      ? path.resolve(marker.target.trim())
      : path.join(configDir, "plugins", "modesmith");
    const skillsDir = typeof marker.skillsDir === "string" && marker.skillsDir.trim()
      ? path.resolve(marker.skillsDir.trim())
      : path.join(configDir, "skills");
    const root = typeof marker.root === "string" && marker.root.trim()
      ? path.resolve(marker.root.trim())
      : null;
    return { target, skillsDir, root };
  }

  function installedPluginVersion() {
    try {
      const pkg = readJson(path.join(installedPaths(resolveConfigPath()).target, "package.json"));
      return pkg && typeof pkg.version === "string" ? pkg.version : null;
    } catch {
      return null;
    }
  }

  function writePluginHealth(entry) {
    try {
      const dir = path.join(os.homedir(), ".modesmith");
      const file = path.join(dir, "opencode-plugin-health.json");
      const next = {
        schemaVersion: 1,
        pluginVersion: installedPluginVersion(),
        file: "init.js",
        ...entry,
      };
      const existing = readJson(file);
      if (
        existing
        && existing.schemaVersion === 1
        && existing.pluginVersion === next.pluginVersion
        && existing.status === next.status
        && existing.file === next.file
        && existing.stage === next.stage
        && existing.reason === next.reason
        && Array.isArray(existing.attempted)
        && existing.attempted.length === (Array.isArray(next.attempted) ? next.attempted.length : 0)
      ) {
        return;
      }
      fs.mkdirSync(dir, { recursive: true });
      const tmp = path.join(dir, `.opencode-plugin-health.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
      const payload = `${JSON.stringify({ ...next, at: new Date().toISOString() }, null, 2)}\n`;
      try {
        fs.writeFileSync(tmp, payload, "utf8");
        try {
          fs.renameSync(tmp, file);
        } catch {
          fs.rmSync(file, { force: true });
          fs.renameSync(tmp, file);
        }
      } finally {
        try {
          fs.rmSync(tmp, { force: true });
        } catch {
          // Temp cleanup is best-effort.
        }
      }
    } catch {
      // Health diagnostics must never prevent the plugin from working.
    }
  }

  function readInstalledRoot(configPath) {
    const marker = readMarker();
    if (typeof marker.root === "string" && marker.root) return marker.root;
    const data = readJson(path.join(installedPaths(configPath).target, "config.json"));
    return data && typeof data.root === "string" && data.root ? data.root : null;
  }

  function runtimeDir() {
    const configured = process.env.MODESMITH_RUNTIME_DIR;
    return configured ? path.resolve(configured) : path.join(os.homedir(), ".modesmith", "runtime");
  }

  function isRuntimeRoot(dir) {
    return typeof dir === "string" && dir.length > 0 && fs.existsSync(path.join(dir, "src", "cli.mjs"));
  }

  let rootCache = null;
  let bootstrapFailure = null;

  function bootstrapRuntime() {
    const runtime = runtimeDir();
    if (isRuntimeRoot(runtime)) return runtime;
    if (bootstrapFailure && Date.now() - bootstrapFailure.at < 60000) {
      throw new Error(bootstrapFailure.message);
    }
    const url = process.env.MODESMITH_REPO_URL || "https://github.com/Trexx228/modesmith.git";
    const RUNTIME_TAG = "bb-plugin/v1.3.0";
    const commit = process.env.MODESMITH_REPO_COMMIT || "8c9e14213cec98240481e361e7e550f1d551ebb0";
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
        const detail = result.error
          ? result.error.message
          : (result.stderr || result.stdout || "git failed").trim().slice(0, 400);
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

  function resolveRoot(configPath) {
    if (isRuntimeRoot(rootCache)) return rootCache;
    const marker = readMarker();
    const candidates = [
      payload.root,
      process.env.MODESMITH_HOME,
      process.env.AGENT_MODES_HOME,
      marker.root,
      readInstalledRoot(configPath),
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

  function runCli(root, args, timeout = CLI_TIMEOUT_MS) {
    const cli = path.join(root, "src", "cli.mjs");
    const nodeBin = process.env.MODESMITH_NODE || process.execPath;
    const env = { ...process.env, AGENT_MODES_HOME: root };
    delete env.AGENT_MODES_PROFILE;
    delete env.AGENT_MODES_PROJECT;
    const result = spawnSync(nodeBin, [cli, ...args], {
      encoding: "utf8",
      env,
      timeout,
      windowsHide: true,
      cwd: os.homedir(),
    });
    let parsed = null;
    const stdout = String(result.stdout || "").trim();
    if (stdout) {
      try {
        parsed = JSON.parse(stdout);
      } catch {
        parsed = null;
      }
    }
    if (result.error) {
      if (result.error.code === "ETIMEDOUT") {
        throw new Error(`ModeSmith CLI ${args[0]} не ответил за ${Math.round(timeout / 1000)} с`);
      }
      throw new Error(`ModeSmith CLI failed to start: ${result.error.message}`);
    }
    if (result.status !== 0) {
      if (parsed && parsed.error) {
        throw new Error(`ModeSmith CLI ${args[0]} failed: ${JSON.stringify(parsed.error)}`);
      }
      if (!parsed) {
        const detail = (result.stderr || result.stdout || `exit ${result.status}`).trim().slice(0, 500);
        throw new Error(`ModeSmith CLI ${args[0]} failed: ${detail}`);
      }
      // `mcp-status` exits non-zero when ModeSmith is not configured; its JSON payload is still the status.
    }
    return parsed;
  }

  function failedStatus(message, configPath) {
    return {
      ok: false,
      enabled: false,
      configured: false,
      degraded: false,
      healthy: false,
      strict: false,
      preferStrict: false,
      root: "",
      configPath,
      warnings: [],
      health: null,
      message,
    };
  }

  function legacyStatusSnapshot(root, configPath, legacy) {
    const configured = legacy.configured === true;
    const strict = legacy.strict?.rulesPresent === true || legacy.strict === true;
    const warnings = Array.isArray(legacy.warnings) ? legacy.warnings : [];
    const degraded = configured && legacy.ok === false;
    if (configured && readMarker().preferStrict !== strict) {
      writeMarker({ preferStrict: strict });
    }
    const preferStrict = configured ? strict : readMarker().preferStrict === true;
    return {
      ok: !degraded,
      enabled: configured,
      configured,
      degraded,
      healthy: !degraded,
      strict,
      preferStrict,
      root,
      configPath,
      warnings,
      health: { ok: !degraded, configured, warnings },
      message: degraded
        ? `ModeSmith degraded: ${warnings[0] ? String(warnings[0]) : "MCP не прошёл проверку"}`
        : "",
    };
  }

  function statusSnapshot() {
    const configPath = resolveConfigPath();
    let root;
    try {
      root = resolveRoot(configPath);
    } catch (error) {
      writePluginHealth({ status: "degraded", stage: "status", reason: errorMessage(error), attempted: [] });
      return failedStatus(errorMessage(error), configPath);
    }
    let state = null;
    let primaryError = null;
    try {
      const payload = runCli(root, ["opencode-state", "--root", root, "--config", configPath]);
      if (!payload || typeof payload !== "object" || payload.schemaVersion !== 1) {
        primaryError = new Error("ModeSmith CLI не поддерживает контракт opencode-state");
      } else {
        state = payload;
      }
    } catch (error) {
      primaryError = error;
    }
    if (!state) {
      // Older pinned runtime snapshots (before opencode-state) still serve mcp-status.
      try {
        const legacy = runCli(root, ["mcp-status", "--root", root, "--config", configPath]);
        if (legacy && typeof legacy === "object" && !legacy.error && ("configured" in legacy || "ok" in legacy)) {
          writePluginHealth({ status: "ok", stage: "status", reason: "", attempted: [] });
          return legacyStatusSnapshot(root, configPath, legacy);
        }
      } catch {
        // Fall through to the primary error.
      }
      const detail = errorMessage(primaryError ?? new Error("Не удалось получить состояние ModeSmith"));
      writePluginHealth({ status: "degraded", stage: "status", reason: detail, attempted: [] });
      return failedStatus(detail, configPath);
    }
    const configured = state.configured === true;
    const strict = state.strict === true;
    const configValid = state.configValid !== false;
    const health = state.health && typeof state.health === "object" ? state.health : null;
    const warnings = Array.isArray(health?.warnings)
      ? health.warnings
      : Array.isArray(state.warnings) ? state.warnings : [];
    const degraded = !configValid || (configured && health ? health.ok === false : false);
    const warning = warnings.length > 0 ? String(warnings[0]) : "";
    writePluginHealth({ status: "ok", stage: "status", reason: "", attempted: [] });
    return {
      ok: !degraded,
      enabled: configured,
      configured,
      degraded,
      healthy: !degraded,
      strict,
      preferStrict: state.preferStrict === true || strict,
      root,
      configPath,
      warnings,
      health: health
        ? { ok: health.ok !== false, configured, warnings: Array.isArray(health.warnings) ? health.warnings : [] }
        : null,
      message: degraded
        ? `ModeSmith degraded: ${warning || (configValid ? "MCP не прошёл проверку" : "Некорректный конфиг OpenCode")}`
        : "",
    };
  }

  function setEnabled(enabled) {
    const configPath = resolveConfigPath();
    const before = statusSnapshot();
    try {
      const root = resolveRoot(configPath);
      if (enabled) {
        const args = ["connect", "opencode", "--root", root, "--config", configPath];
        const wantStrict = before.strict || before.preferStrict === true || readMarker().preferStrict === true;
        args.push(wantStrict ? "--strict" : "--no-strict");
        runCli(root, args);
      } else {
        runCli(root, ["disconnect", "opencode", "--config", configPath]);
      }
      const after = statusSnapshot();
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

  const TASK_MAX = 512 * 1024;
  function readSafeTask(taskListDir, name) {
    const file = path.join(taskListDir, name);
    let ls;
    try { ls = fs.lstatSync(file); } catch { return null; }
    if (ls.isSymbolicLink() || !ls.isFile() || ls.size > TASK_MAX) return null;
    try {
      const real = fs.realpathSync(file);
      if (!real.startsWith(taskListDir + path.sep)) return null;
      const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        const st = fs.fstatSync(fd);
        if (!st.isFile() || st.size > TASK_MAX) return null;
        const data = JSON.parse(fs.readFileSync(fd, "utf8"));
        return data && typeof data === "object" && !Array.isArray(data) ? data : null;
      } finally { fs.closeSync(fd); }
    } catch { return null; }
  }

  function readPendingApprovals(directory) {
    const taskListDir = tasksDirectory(directory);
    try {
      const st = fs.lstatSync(taskListDir);
      if (st.isSymbolicLink() || !st.isDirectory() || fs.realpathSync(taskListDir) !== taskListDir) return [];
    } catch { return []; }
    const pending = [];
    for (const name of fs.readdirSync(taskListDir).sort().filter((n) => n.endsWith(".json")).slice(0, 500)) {
      const task = readSafeTask(taskListDir, name);
      if (!task || !Array.isArray(task.approvalRequests)) continue;
      for (const request of task.approvalRequests.slice(0, 200)) {
        if (!request || request.resolvedAt || request.cancelledAt) continue;
        pending.push({
          taskId: task.id ?? name.slice(0, -5),
          project: task.project ?? "",
          requestId: request.id,
          action: request.action,
          scope: String(request.scope ?? "").slice(0, 2000),
          ...(request.note ? { note: String(request.note).slice(0, 2000) } : {}),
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

  function approvePending(input) {
    const configPath = resolveConfigPath();
    const directory = input?.directory;
    try {
      if (typeof directory !== "string" || !directory.trim()) {
        return { ok: false, pending: [], error: "Не указан каталог проекта" };
      }
      const taskId = input?.taskId;
      const requestId = input?.requestId;
      if (typeof taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(taskId)) {
        return { ok: false, pending: [], error: "Некорректный taskId" };
      }
      if (typeof requestId !== "string" || !/^req-[A-Za-z0-9._-]{1,64}$/.test(requestId)) {
        return { ok: false, pending: [], error: "Некорректный requestId" };
      }
      const resolved = path.resolve(directory);
      const taskDir = tasksDirectory(resolved);
      const task = readSafeTask(taskDir, `${taskId}.json`);
      const request = Array.isArray(task?.approvalRequests)
        ? task.approvalRequests.find((item) => item && item.id === requestId && !item.resolvedAt && !item.cancelledAt)
        : null;
      if (!request) {
        return {
          ok: false,
          pending: readPendingApprovals(resolved),
          error: "Запрос подтверждения не найден или уже обработан",
        };
      }
      const root = resolveRoot(configPath);
      runCli(root, [
        "approve",
        "--tasks-dir", taskDir,
        "--task", taskId,
        "--request", requestId,
        "--action", request.action,
        "--scope", request.scope,
      ]);
      return { ok: true, pending: readPendingApprovals(resolved) };
    } catch (error) {
      let pending = [];
      try {
        pending = input?.directory ? readPendingApprovals(path.resolve(input.directory)) : [];
      } catch {
        pending = [];
      }
      return { ok: false, pending, error: errorMessage(error) };
    }
  }

  async function fetchUpdateText(url) {
    if (typeof fetch !== "function") throw new Error("глобальный fetch недоступен");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPDATE_TIMEOUT_MS);
    if (typeof timer === "object" && typeof timer.unref === "function") timer.unref();
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "modesmith-plugin-updater" },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (!text || text.length > UPDATE_MAX_BYTES) {
        throw new Error("ответ GitHub пуст или слишком большой");
      }
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  function updateSource() {
    const rawBase = process.env.MODESMITH_RAW_BASE;
    const rawRef = process.env.MODESMITH_UPDATE_REF;
    const hasOverride = Boolean(rawBase || rawRef);
    const trusted = process.env.MODESMITH_TRUST_UPDATE_OVERRIDE === "1";
    if (hasOverride && !trusted) {
      throw new Error("MODESMITH_RAW_BASE/MODESMITH_UPDATE_REF требуют явного доверенного сценария (MODESMITH_TRUST_UPDATE_OVERRIDE=1)");
    }
    const base = String(rawBase || DEFAULT_RAW_BASE).replace(/\/+$/, "");
    const ref = String(rawRef || PLUGIN_UPDATE_REF).replace(/^\/+|\/+$/g, "") || PLUGIN_UPDATE_REF;
    if (!/^[A-Za-z0-9._/-]+$/.test(ref) || ref.includes("..")) {
      throw new Error("некорректный MODESMITH_UPDATE_REF");
    }
    if (!trusted) {
      if (base !== DEFAULT_RAW_BASE) throw new Error("источник обновления плагина закреплён");
      if (ref !== PLUGIN_UPDATE_REF) throw new Error("обновление плагина берётся только с закреплённого тега выпуска");
    } else if (!/^https:\/\//.test(base) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(base)) {
      throw new Error("MODESMITH_RAW_BASE с trusted override допускает только https или loopback http");
    }
    return { base, ref };
  }

  function verifyUpdateChecksums(checksumsText, filesByRel) {
    let manifest;
    try {
      manifest = JSON.parse(checksumsText);
    } catch (error) {
      throw new Error(`checksums.json обновления некорректен: ${errorMessage(error)}`);
    }
    if (
      !manifest
      || manifest.schemaVersion !== 1
      || manifest.algorithm !== "sha256"
      || !manifest.files
      || typeof manifest.files !== "object"
    ) {
      throw new Error("checksums.json обновления не соответствует схеме");
    }
    for (const [rel, content] of Object.entries(filesByRel)) {
      const digest = manifest.files[rel];
      if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) {
        throw new Error(`checksums.json обновления не содержит sha256 для ${rel}`);
      }
      const actual = createHash("sha256").update(content).digest("hex");
      if (actual !== digest) throw new Error(`sha256 не совпал для ${rel}: обновление отклонено`);
    }
  }

  function checkPluginSyntax(name, source) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modesmith-plugin-check-"));
    try {
      const file = path.join(dir, name);
      fs.writeFileSync(file, source, "utf8");
      const env = { PATH: process.env.PATH || "" };
      if (process.platform === "win32") {
        if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
        if (process.env.ComSpec) env.ComSpec = process.env.ComSpec;
      }
      const check = spawnSync(process.execPath, ["--check", file], {
        encoding: "utf8",
        timeout: UPDATE_TIMEOUT_MS,
        windowsHide: true,
        env,
      });
      if (check.error || check.status !== 0) {
        const detail = check.error ? check.error.message : String(check.stderr || check.stdout || "").trim().slice(0, 300);
        throw new Error(`синтаксическая ошибка в ${name}: ${detail}`);
      }
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Temp directory cleanup is best-effort.
      }
    }
  }

  function validatePluginUpdate(files) {
    const { pluginToml, init, helper, server, tui, manifestText, skill, checksumsText } = files;
    if (
      typeof pluginToml !== "string"
      || pluginToml.length < 40
      || !/^\s*id\s*=\s*"modesmith"\s*$/m.test(pluginToml)
      || !/^\s*entry\s*=\s*"init\.js"\s*$/m.test(pluginToml)
      || /^\s*</.test(pluginToml)
    ) {
      throw new Error("скачанный plugin.toml не похож на манифест ModeSmith");
    }
    if (
      typeof init !== "string"
      || init.length < 500
      || !init.includes("defineWindow")
      || !init.includes("AddComposerPill")
      || !init.includes("@opencode/plugin")
      || !init.includes('require("./helper.js")')
      || /^\s*</.test(init)
    ) {
      throw new Error("скачанный init.js не похож на плагин ModeSmith");
    }
    if (
      typeof helper !== "string"
      || helper.length < 500
      || !helper.includes("module.exports = function")
      || !helper.includes("node:child_process")
      || /^\s*</.test(helper)
    ) {
      throw new Error("скачанный helper.js не похож на helper ModeSmith");
    }
    if (
      typeof server !== "string"
      || server.length < 50
      || !server.includes('@opencode/plugin')
      || !server.includes('id: "modesmith"')
      || !server.includes("Plugin.define")
      || /^\s*</.test(server)
    ) {
      throw new Error("скачанный server.mjs не похож на серверную часть ModeSmith");
    }
    if (
      typeof tui !== "string"
      || tui.length < 100
      || !tui.includes("@opencode/plugin/tui")
      || !tui.includes("Plugin.define")
      || !tui.includes("modesmith")
      || /^\s*</.test(tui)
    ) {
      throw new Error("скачанный tui.mjs не похож на TUI-часть ModeSmith");
    }
    verifyUpdateChecksums(checksumsText, {
      "plugin.toml": pluginToml,
      "init.js": init,
      "helper.js": helper,
      "server.mjs": server,
      "tui.mjs": tui,
      "package.json": manifestText,
      "skills/modesmith-router/SKILL.md": skill,
    });
    for (const [name, source] of [["init.js", init], ["helper.js", helper], ["server.mjs", server], ["tui.mjs", tui]]) {
      checkPluginSyntax(name, source);
    }
    let pkg;
    try {
      pkg = JSON.parse(manifestText);
    } catch (error) {
      throw new Error(`некорректный package.json обновления: ${errorMessage(error)}`);
    }
    if (
      !pkg
      || typeof pkg !== "object"
      || pkg.name !== "modesmith"
      || !pkg.exports
      || pkg.exports["./gui-experimental"] !== "./plugin.toml"
      || pkg.exports["./tui"] !== "./tui.mjs"
      || (pkg.exports["."] !== "./server.mjs" && pkg.exports["./server"] !== "./server.mjs")
    ) {
      throw new Error("package.json обновления не относится к ModeSmith");
    }
    if (typeof skill !== "string" || !skill.trim()) throw new Error("пустой SKILL.md обновления");
    return pkg;
  }

  function pluginFilePaths(target, skillsDir) {
    return {
      "plugin.toml": path.join(target, "plugin.toml"),
      "init.js": path.join(target, "init.js"),
      "helper.js": path.join(target, "helper.js"),
      "server.mjs": path.join(target, "server.mjs"),
      "tui.mjs": path.join(target, "tui.mjs"),
      "package.json": path.join(target, "package.json"),
      "skills/modesmith-router/SKILL.md": path.join(skillsDir, "modesmith-router", "SKILL.md"),
    };
  }

  function pluginVersion(target) {
    return String(readJson(path.join(target, "package.json"))?.version ?? "");
  }

  function versionAtLeast(left, right) {
    const a = String(left).split(".").map((n) => parseInt(n, 10) || 0);
    const b = String(right).split(".").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
      if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
    }
    return true;
  }

  function installedMatchesChecksums(checksumsText, target, skillsDir) {
    let manifest;
    try { manifest = JSON.parse(checksumsText); } catch { return false; }
    if (manifest?.schemaVersion !== 1 || manifest?.algorithm !== "sha256" || !manifest.files) return false;
    for (const [rel, file] of Object.entries(pluginFilePaths(target, skillsDir))) {
      const expected = manifest.files[rel];
      if (typeof expected !== "string" || !/^[0-9a-f]{64}$/.test(expected)) return false;
      try {
        if (createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== expected) return false;
      } catch { return false; }
    }
    return true;
  }

  function autoUpdateEnabled() {
    const value = String(process.env.MODESMITH_PLUGIN_AUTO_UPDATE ?? "").trim().toLowerCase();
    return !["0", "false", "off", "no"].includes(value);
  }

  async function updatePlugin({ auto = false } = {}) {
    const result = {
      ok: false,
      message: "",
      version: "",
      updated: [],
      unchanged: [],
      warnings: [],
      error: "",
    };
    if (auto && !autoUpdateEnabled()) {
      return { ...result, ok: true, skipped: true, message: "Автообновление плагина отключено." };
    }
    try {
      const configPath = resolveConfigPath();
      const { base, ref } = updateSource();
      const raw = `${base}/${ref}/integrations/opencode-plugin`;
      const { target, skillsDir, root } = installedPaths(configPath);
      const checksumsText = await fetchUpdateText(`${raw}/checksums.json`);
      if (installedMatchesChecksums(checksumsText, target, skillsDir)) {
        result.ok = true;
        result.version = pluginVersion(target);
        result.unchanged = Object.values(pluginFilePaths(target, skillsDir));
        result.message = "Плагин уже соответствует GitHub.";
        return result;
      }
      const [pluginToml, init, helper, server, tui, manifestText, skill] = await Promise.all([
        fetchUpdateText(`${raw}/plugin.toml`),
        fetchUpdateText(`${raw}/init.js`),
        fetchUpdateText(`${raw}/helper.js`),
        fetchUpdateText(`${raw}/server.mjs`),
        fetchUpdateText(`${raw}/tui.mjs`),
        fetchUpdateText(`${raw}/package.json`),
        fetchUpdateText(`${raw}/skills/modesmith-router/SKILL.md`),
      ]);
      const pkg = validatePluginUpdate({ pluginToml, init, helper, server, tui, manifestText, skill, checksumsText });
      result.version = typeof pkg.version === "string" ? pkg.version : "";
      if (auto) {
        const localVersion = pluginVersion(target);
        if (localVersion && result.version && versionAtLeast(localVersion, result.version)) {
          result.ok = true;
          result.unchanged = Object.values(pluginFilePaths(target, skillsDir));
          result.message = "Плагин уже соответствует GitHub.";
          return result;
        }
      }
      const targets = [
        { file: path.join(target, "plugin.toml"), content: pluginToml },
        { file: path.join(target, "init.js"), content: init },
        { file: path.join(target, "helper.js"), content: helper },
        { file: path.join(target, "server.mjs"), content: server },
        { file: path.join(target, "tui.mjs"), content: tui },
        { file: path.join(target, "package.json"), content: manifestText },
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
          const tmp = `${item.file}.${process.pid}.${Date.now()}.tmp`;
          fs.writeFileSync(tmp, item.content, "utf8");
          try {
            fs.renameSync(tmp, item.file);
          } catch {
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
      for (const legacyName of ["gui-experimental.cjs", "gui-experimental.impl.cjs", "gui-experimental.previous.cjs"]) {
        try {
          const legacyFile = path.join(target, legacyName);
          if (fs.existsSync(legacyFile)) fs.rmSync(legacyFile, { force: true });
        } catch {
          // Stale legacy files are harmless once package.json exports plugin.toml.
        }
      }
      if (root && isRuntimeRoot(root)) {
        try {
          runCli(root, [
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

  function failureFor(cmd, error) {
    const message = errorMessage(error);
    if (cmd === "status") return failedStatus(message, resolveConfigPath());
    if (cmd === "setEnabled") {
      const before = statusSnapshot();
      return { ...before, ok: false, message };
    }
    if (cmd === "pending" || cmd === "approve") return { ok: false, pending: [], error: message };
    if (cmd === "update" || cmd === "autoUpdate") {
      return { ok: false, message: `Обновление не выполнено: ${message}`, version: "", updated: [], unchanged: [], warnings: [], error: message };
    }
    return { ok: false, error: message, message };
  }

  (async () => {
    let result;
    try {
      if (command === "status") result = statusSnapshot();
      else if (command === "setEnabled") result = setEnabled(Boolean(payload.enabled));
      else if (command === "pending") result = pendingSnapshot(payload.directory);
      else if (command === "approve") result = approvePending(payload);
      else if (command === "update") result = await updatePlugin();
      else if (command === "autoUpdate") result = await updatePlugin({ auto: true });
      else throw new Error(`Неизвестная команда ModeSmith helper: ${command}`);
    } catch (error) {
      result = failureFor(command, error);
    }
    process.stdout.write(JSON.stringify(result));
  })();
};
