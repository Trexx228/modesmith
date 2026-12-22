// ModeSmith OpenCode Desktop plugin.
//
// Adds a composer pill above the session composer: `ModeSmith ON` / `ModeSmith OFF`.
// A click toggles the ModeSmith MCP entry in OpenCode's opencode.json through the
// ModeSmith CLI (connect/disconnect). The main half runs the CLI; the window half
// renders the pill and keeps its state in sync through the plugin IPC bridge.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Schema } = require("effect");
const { Ipc, Plugin, ComposerPill } = require("@opencode/plugin/gui");
const { createSignal, onCleanup } = require("solid-js");

const PLUGIN_ID = "modesmith";

const StatusSchema = Schema.Struct({
  ok: Schema.Boolean,
  enabled: Schema.Boolean,
  configured: Schema.Boolean,
  strict: Schema.Boolean,
  root: Schema.String,
  configPath: Schema.String,
  message: Schema.String,
});

const Modesmith = Ipc.define({
  id: PLUGIN_ID,
  methods: {
    status: { output: StatusSchema },
    setEnabled: { input: Schema.Boolean, output: StatusSchema },
  },
});

function configPath() {
  return (
    process.env.OPENCODE_CONFIG ||
    path.join(os.homedir(), ".config", "opencode", "opencode.json")
  );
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

function resolveRoot() {
  const candidates = [
    process.env.MODESMITH_HOME,
    process.env.AGENT_MODES_HOME,
    readInstalledRoot(),
    readConfiguredRoot(),
  ].filter((item) => typeof item === "string" && item.length > 0);

  for (const candidate of candidates) {
    const root = path.resolve(candidate);
    if (fs.existsSync(path.join(root, "src", "cli.mjs"))) return root;
  }

  throw new Error(
    `ModeSmith CLI not found (tried: ${candidates.join(", ") || "none"}). ` +
      "Reinstall the OpenCode plugin with install.mjs or set MODESMITH_HOME.",
  );
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function runCli(root, args) {
  const cli = path.join(root, "src", "cli.mjs");
  const nodeBin = process.env.MODESMITH_NODE || "node";
  const env = { ...process.env, AGENT_MODES_HOME: root };
  delete env.AGENT_MODES_PROFILE;
  delete env.AGENT_MODES_PROJECT;

  const result = spawnSync(nodeBin, [cli, ...args], {
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
    env,
  });

  if (result.error) throw new Error(`ModeSmith CLI failed to start: ${result.error.message}`);

  let payload = null;
  try {
    payload = result.stdout.trim() ? JSON.parse(result.stdout) : null;
  } catch {
    payload = null;
  }

  if (result.status !== 0) {
    if (payload && payload.error) {
      throw new Error(`ModeSmith CLI ${args[0]} failed: ${JSON.stringify(payload.error)}`);
    }
    if (!payload) {
      const detail = (result.stderr || result.stdout || `exit ${result.status}`).trim().slice(0, 500);
      throw new Error(`ModeSmith CLI ${args[0]} failed: ${detail}`);
    }
    // `mcp-status` exits non-zero when ModeSmith is not configured; its JSON payload is still the status.
  }

  return payload;
}

function statusSnapshot() {
  const cp = configPath();
  try {
    const root = resolveRoot();
    const diag = runCli(root, ["mcp-status", "--root", root]) ?? {};
    const configured = Boolean(diag.configured);
    const strict = Boolean(diag.strict && diag.strict.rulesPresent);
    if (configured) writeMarker({ preferStrict: strict });
    return {
      ok: true,
      enabled: configured,
      configured,
      strict,
      root,
      configPath: typeof diag.configPath === "string" ? diag.configPath : cp,
      message: "",
    };
  } catch (error) {
    return {
      ok: false,
      enabled: false,
      configured: false,
      strict: false,
      root: "",
      configPath: cp,
      message: errorMessage(error),
    };
  }
}

function setEnabled(enabled) {
  const before = statusSnapshot();
  try {
    const root = resolveRoot();
    if (enabled) {
      const args = ["connect", "opencode", "--root", root];
      if (before.strict || readMarker().preferStrict === true) args.push("--strict");
      runCli(root, args);
    } else {
      runCli(root, ["disconnect", "opencode"]);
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

module.exports = Plugin.define({
  main(ctx) {
    ctx.provide(Modesmith, {
      status: async () => statusSnapshot(),
      setEnabled: async (enabled) => setEnabled(enabled),
    });
  },
  setup(ctx) {
    const api = ctx.main(Modesmith);
    const [state, setState] = createSignal({
      phase: "loading",
      ok: false,
      enabled: false,
      strict: false,
      message: "",
    });
    let disposed = false;
    let busy = false;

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

    const refresh = () => {
      if (busy || disposed) return;
      api.status().then(
        (snapshot) => update({ ...snapshot, phase: snapshot.ok ? "ready" : "error" }),
        (error) => update({ phase: "error", ok: false, enabled: false, strict: false, message: errorMessage(error) }),
      );
    };

    const toggle = () => {
      const current = state();
      if (busy || disposed) return;
      if (current.phase === "loading") {
        refresh();
        return;
      }
      busy = true;
      update({ ...current, phase: "ready", busy: true });
      api.setEnabled(!current.enabled).then(
        (snapshot) => {
          busy = false;
          update({ ...snapshot, phase: snapshot.ok ? "ready" : "error" });
          if (!snapshot.ok) reportError(snapshot.message);
        },
        (error) => {
          busy = false;
          const message = errorMessage(error);
          update({ ...current, ok: false, phase: "error", busy: false, message });
          reportError(message);
        },
      );
    };

    refresh();
    const timer = setInterval(refresh, 4000);
    onCleanup(() => {
      disposed = true;
      clearInterval(timer);
    });

    ctx.add(ComposerPill, {
      id: "toggle",
      order: 0,
      show() {
        const current = state();
        if (current.phase === "loading") {
          return {
            label: "ModeSmith …",
            title: "ModeSmith: проверяю состояние",
            run: toggle,
          };
        }
        if (current.phase === "error") {
          return {
            label: "ModeSmith !",
            icon: "circle-exclamation",
            tone: "danger",
            title: `ModeSmith: ${current.message || "ошибка"}`,
            run: toggle,
          };
        }
        const on = Boolean(current.enabled);
        return {
          label: `ModeSmith ${on ? "ON" : "OFF"}`,
          ...(on ? { icon: "circle-check", tone: "success" } : {}),
          title: on
            ? `ModeSmith включён${current.strict ? " (strict)" : ""} — нажмите, чтобы выключить`
            : "ModeSmith выключен — нажмите, чтобы включить",
          run: toggle,
        };
      },
    });
  },
});
