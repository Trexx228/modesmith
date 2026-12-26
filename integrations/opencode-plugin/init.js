// ModeSmith OpenCode Desktop GUI plugin (contract 1.22).
//
// Adds a composer pill above the session composer: `ModeSmith ON` / `ModeSmith OFF`.
// A click opens the actions menu: toggling the ModeSmith MCP entry in opencode.json
// through the ModeSmith CLI (connect/disconnect), approving pending agent requests,
// checking health, updating the plugin from GitHub, and checking for updates on startup.
//
// File and CLI work runs in helper.js through the host Process service; this
// window half stays inside the Desktop plugin sandbox.

const plugin = require("@opencode/plugin");

let helperModule = null;
let helperLoadError = "";
try {
  helperModule = require("./helper.js");
} catch (error) {
  helperLoadError = error instanceof Error ? error.message : String(error);
}

const rawHelperSource = typeof helperModule === "function"
  ? helperModule.toString()
  : helperModule && typeof helperModule === "object" && typeof helperModule.default === "function"
    ? helperModule.default.toString()
    : "";
// Windows CreateProcess limits the whole command line to ~32k chars; the helper
// runs via `node -e`, so indentation is stripped (no multi-line templates).
const helperSource = rawHelperSource.replace(/\r\n/g, "\n").replace(/^[ \t]+/gm, "");

const STATUS_TIMEOUT_MS = 30000;
const TOGGLE_TIMEOUT_MS = 60000;
const UPDATE_TIMEOUT_MS = 90000;

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

module.exports = plugin.defineWindow((ctx) => {
  const options = ctx.options && typeof ctx.options === "object" ? ctx.options : {};
  // Project-local plugin options are untrusted: never pass configPath from
  // plugin options; the helper resolves OPENCODE_CONFIG/OPENCODE_CONFIG_DIR or
  // the standard ~/.config/opencode path itself.
  const configuredPath = "";
  const Process = ctx.GetService("Process");
  const Toast = ctx.GetService("Toast");
  const changed = ctx.CreateSignal();

  const state = {
    phase: "loading",
    ok: false,
    enabled: false,
    configured: false,
    strict: false,
    root: "",
    configPath: configuredPath,
    message: "",
  };

  let current = { ...state };
  let pendingList = [];
  let disposed = false;
  let busy = false;
  let refreshing = false;
  let refreshingPending = false;
  let currentDirectory = "";
  let approving = false;
  let updating = false;
  let autoUpdating = false;
  let refreshSeq = 0;
  let pendingSeq = 0;
  let nodeProgram = options.node === "/usr/bin/node" ? "/usr/bin/node" : "node";
  let pill = null;

  function redraw() {
    if (disposed) return;
    try {
      if (pill && typeof pill.Refresh === "function") pill.Refresh();
    } catch {
      // A refresh is best-effort; the next host frame calls show() again.
    }
    try {
      changed.Fire();
    } catch {
      // The signal only shortens the next redraw.
    }
  }

  function helperPayload(extra) {
    const payload = { ...(extra || {}) };
    if (configuredPath) payload.configPath = configuredPath;
    return payload;
  }

  function helperArgs(command, payload) {
    return ["-e", `(${helperSource})()`, command, JSON.stringify(payload || {})];
  }

  async function runHelper(command, payload, timeoutMs) {
    if (!helperSource) {
      throw new Error(helperLoadError ? `helper.js: ${helperLoadError}` : "ModeSmith helper.js недоступен");
    }
    const args = helperArgs(command, payload);
    // ProcessSpec.timeout is in seconds, while helper budgets are milliseconds.
    const timeoutSeconds = Math.max(1, Math.ceil(timeoutMs / 1000));
    let result = await Process.RunAsync({
      program: nodeProgram,
      args,
      timeout: timeoutSeconds,
    });
    if (result && result.error && !result.stdout && !result.stderr && nodeProgram === "node") {
      try {
        const retry = await Process.RunAsync({
          program: "/usr/bin/node",
          args,
          timeout: timeoutSeconds,
        });
        if (retry && (!retry.error || retry.stdout || retry.stderr)) {
          nodeProgram = "/usr/bin/node";
          result = retry;
        }
      } catch {
        // Report the original spawn failure below.
      }
    }
    const stdout = String(result?.stdout || "").trim();
    if (stdout) {
      try {
        return JSON.parse(stdout);
      } catch (error) {
        throw new Error(`ModeSmith helper ${command}: некорректный JSON (${errorMessage(error)})`);
      }
    }
    if (result?.timedOut) {
      throw new Error(`ModeSmith helper ${command}: превышен таймаут ${Math.round(timeoutMs / 1000)} с`);
    }
    const detail = String(result?.stderr || result?.error || `exit ${result?.code ?? "?"}`).trim().slice(0, 500);
    throw new Error(`ModeSmith helper ${command} failed: ${detail}`);
  }

  function showToast(variant, description, title = "ModeSmith") {
    if (disposed) return;
    try {
      Toast.Show({ variant, title, description });
    } catch {
      // A toast is best-effort; the pill still shows the state.
    }
  }

  function reportError(message) {
    showToast("error", message);
  }

  function failedSnapshot(message) {
    return {
      phase: "error",
      ok: false,
      enabled: false,
      configured: false,
      strict: false,
      root: "",
      configPath: configuredPath,
      message,
    };
  }

  function refresh() {
    if (busy || disposed || refreshing) return;
    refreshing = true;
    const seq = ++refreshSeq;
    task.spawn(async () => {
      let snapshot;
      try {
        const result = await runHelper("status", helperPayload(), STATUS_TIMEOUT_MS);
        snapshot = result && typeof result === "object" ? result : failedSnapshot("Пустой ответ status");
      } catch (error) {
        snapshot = failedSnapshot(errorMessage(error));
      }
      refreshing = false;
      if (disposed || seq !== refreshSeq) return;
      current = { ...snapshot, phase: snapshot.ok ? "ready" : "error" };
      redraw();
    });
  }

  function refreshPending(directory = currentDirectory) {
    if (disposed || !directory || refreshingPending) return;
    refreshingPending = true;
    const seq = ++pendingSeq;
    task.spawn(async () => {
      let list = [];
      try {
        const result = await runHelper("pending", helperPayload({ directory }), STATUS_TIMEOUT_MS);
        list = result && result.ok && Array.isArray(result.pending) ? result.pending : [];
      } catch {
        list = [];
      }
      refreshingPending = false;
      if (disposed || seq !== pendingSeq || directory !== currentDirectory) return;
      pendingList = list;
      redraw();
    });
  }

  function toggle() {
    if (busy || disposed) return;
    if (current.phase !== "ready") {
      refresh();
      return;
    }
    const before = current;
    const want = !before.enabled;
    busy = true;
    redraw();
    task.spawn(async () => {
      let snapshot;
      try {
        const result = await runHelper("setEnabled", helperPayload({ enabled: want }), TOGGLE_TIMEOUT_MS);
        snapshot = result && typeof result === "object"
          ? result
          : { ...before, ok: false, message: "Пустой ответ setEnabled" };
      } catch (error) {
        snapshot = { ...before, ok: false, message: errorMessage(error) };
      }
      busy = false;
      if (disposed) return;
      current = { ...current, ...snapshot, phase: snapshot.ok ? "ready" : "error" };
      redraw();
      if (!snapshot.ok) reportError(snapshot.message || "Не удалось переключить ModeSmith");
    });
  }

  function approveRequest(item) {
    if (disposed || approving || !currentDirectory) return;
    approving = true;
    const directory = currentDirectory;
    task.spawn(async () => {
      let result;
      try {
        result = await runHelper("approve", helperPayload({
          directory,
          taskId: item.taskId,
          requestId: item.requestId,
        }), TOGGLE_TIMEOUT_MS);
      } catch (error) {
        result = { ok: false, pending: [], error: errorMessage(error) };
      }
      approving = false;
      if (disposed) return;
      if (directory === currentDirectory && result && Array.isArray(result.pending)) {
        pendingList = result.pending;
      }
      redraw();
      if (!result || !result.ok) {
        reportError((result && result.error) || "Не удалось подтвердить запрос");
        return;
      }
      showToast("success", `Подтверждено: ${item.action} ${item.scope}`);
    });
  }

  function autoUpdatePluginOnStart() {
    if (autoUpdating || updating || disposed) return;
    autoUpdating = true;
    task.spawn(async () => {
      let result = null;
      try {
        result = await runHelper("autoUpdate", helperPayload(), UPDATE_TIMEOUT_MS);
      } catch {
        result = null;
      }
      autoUpdating = false;
      if (disposed || !result || !result.ok) return;
      if (Array.isArray(result.updated) && result.updated.length > 0) {
        showToast(
          "success",
          result.message || `Плагин обновлён${result.version ? ` (${result.version})` : ""}; перезапустите OpenCode или выполните Reload.`,
        );
      }
    });
  }

  function updatePluginFromGithub() {
    if (updating || autoUpdating || disposed) return;
    updating = true;
    redraw();
    task.spawn(async () => {
      let result;
      try {
        result = await runHelper("update", helperPayload(), UPDATE_TIMEOUT_MS);
      } catch (error) {
        result = { ok: false, message: errorMessage(error), error: errorMessage(error) };
      }
      updating = false;
      if (disposed) return;
      redraw();
      if (!result || !result.ok) {
        reportError((result && (result.error || result.message)) || "Не удалось обновить плагин");
        return;
      }
      showToast("success", result.message || "Плагин обновлён из GitHub.");
    });
  }

  function updateRow() {
    return {
      id: "update-plugin",
      label: updating ? "Обновляю плагин…" : "Обновить плагин из GitHub",
      detail: "GitHub",
      run: updatePluginFromGithub,
    };
  }

  function statusText() {
    if (current.phase === "loading") return "Проверяю состояние ModeSmith…";
    if (current.phase === "error") return `ModeSmith: ошибка — ${current.message || "неизвестно"}`;
    const pending = pendingList.length;
    return `ModeSmith: MCP ${current.enabled ? "включён" : "выключен"}${current.strict ? " (strict)" : ""}${pending ? `; ожидает подтверждений: ${pending}` : ""}.`;
  }

  function refreshWithToast() {
    refresh();
    refreshPending();
    showToast("default", "Проверяю состояние…");
  }

  function runSlash(input) {
    const command = String(input ?? "").trim().toLowerCase();
    if (command === "update" || command === "обновить") {
      updatePluginFromGithub();
      return;
    }
    if (command === "on" || command === "off" || command === "enable" || command === "disable") {
      if (current.phase !== "ready") {
        refresh();
        return;
      }
      const want = command === "on" || command === "enable";
      if (Boolean(current.enabled) !== want) toggle();
      else showToast("default", statusText());
      return;
    }
    if (command === "pending" || command === "подтверждения") {
      refreshPending();
      showToast("default", statusText());
      return;
    }
    if (command === "status" || command === "статус" || command === "") {
      refreshWithToast();
      return;
    }
    showToast("default", "Используйте: /modesmith on | off | update | status | pending");
  }

  ctx.AddCommand({
    id: "toggle",
    title: "ModeSmith: переключить ON/OFF",
    description: "Включить или выключить MCP-сервер modesmith в opencode.json",
    keywords: "marketing modes mcp toggle opencode",
    section: "general",
    run: toggle,
  });
  ctx.AddCommand({
    id: "update",
    title: "ModeSmith: обновить плагин из GitHub",
    description: "Скачать актуальные файлы плагина и modesmith-router из закреплённого релиза",
    keywords: "update upgrade github plugin modesmith",
    section: "general",
    run: updatePluginFromGithub,
  });
  ctx.AddCommand({
    id: "status",
    title: "ModeSmith: проверить статус",
    description: "Показать состояние MCP, strict и ожидающих подтверждений",
    keywords: "status check mcp strict approvals modesmith",
    section: "general",
    run: refreshWithToast,
  });
  ctx.AddCommand({
    id: "slash",
    title: "ModeSmith",
    hidden: true,
    slash: { name: "modesmith", arguments: true },
    run: runSlash,
  });

  // Register the pill before any helper call or the polling timer, so a slow
  // or failed helper can never leave a session without the ModeSmith control.
  pill = ctx.AddComposerPill({
    id: "toggle",
    order: 0,
    show(input) {
      const directory = input?.directory ?? input?.session?.directory ?? input?.session?.workspace?.directory;
      if (typeof directory === "string" && directory && directory !== currentDirectory) {
        currentDirectory = directory;
        pendingList = [];
        task.defer(() => refreshPending(directory));
      }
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
      const pending = pendingList;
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
  autoUpdatePluginOnStart();
  const timer = setInterval(() => {
    refresh();
    refreshPending();
  }, 4000);
  ctx.Disposing.Connect(() => {
    disposed = true;
    refreshSeq += 1;
    pendingSeq += 1;
    clearInterval(timer);
  });
});
