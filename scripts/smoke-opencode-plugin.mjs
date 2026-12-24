#!/usr/bin/env node
// Release smoke for the OpenCode plugin (MS-26).
//
// Static part always runs: plugin.toml, package.json exports, required files
// and CommonJS/ESM syntax. If an `opencode` binary is available (or --opencode-bin
// / OPENCODE_BIN is set), the script installs the plugin into an isolated config
// directory, runs `opencode --standalone plugin list` and starts a headless
// `opencode serve` to check /api/plugin features {server,tui,gui} and
// /api/plugin/gui. Nothing in the real home/config directory is touched.
// Flags: --require-opencode (fail when no binary), --skip-opencode,
// --opencode-bin <path>, --plugin-dir <dir> (tests).

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validatePluginDirChecksums } from "./plugin-checksums.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

function flag(name) {
  return args.includes(name);
}

function option(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

const PLUGIN_DIR = option("--plugin-dir")
  ? path.resolve(option("--plugin-dir"))
  : path.join(ROOT, "integrations", "opencode-plugin");

function readTomlField(toml, name) {
  const match = new RegExp(`^\\s*${name}\\s*=\\s*"([^"]+)"`, "m").exec(toml);
  return match ? match[1] : null;
}

function checkSyntax(file, moduleType) {
  const checkArgs = moduleType === "module"
    ? ["--input-type=module", "--check"]
    : ["--check"];
  const result = moduleType === "module"
    ? spawnSync(process.execPath, checkArgs, { input: fs.readFileSync(file, "utf8"), encoding: "utf8", timeout: 20000, windowsHide: true })
    : spawnSync(process.execPath, [...checkArgs, file], { encoding: "utf8", timeout: 20000, windowsHide: true });
  return result.error ? result.error.message : (result.status === 0 ? null : String(result.stderr || result.stdout || "").trim().slice(0, 300));
}

function staticChecks(errors) {
  const tomlFile = path.join(PLUGIN_DIR, "plugin.toml");
  const toml = fs.existsSync(tomlFile) ? fs.readFileSync(tomlFile, "utf8") : "";
  if (!toml) errors.push("plugin.toml is missing");
  const pkgFile = path.join(PLUGIN_DIR, "package.json");
  let pkg = null;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
  } catch (error) {
    errors.push(`package.json is invalid: ${error.message}`);
  }
  if (toml) {
    if (readTomlField(toml, "id") !== "modesmith") errors.push("plugin.toml: id must be modesmith");
    if (readTomlField(toml, "contract") !== "1.22") errors.push("plugin.toml: contract must be 1.22 (OpenCode 2.6.5)");
    if (readTomlField(toml, "entry") !== "init.js") errors.push("plugin.toml: entry must be init.js");
    if (!/^\s*capabilities\s*=\s*\["process"\]\s*$/m.test(toml)) errors.push("plugin.toml: capabilities must be [\"process\"]");
  }
  if (pkg) {
    if (pkg.name !== "modesmith") errors.push("package.json: name must be modesmith");
    if (!/^\d+\.\d+\.\d+$/.test(String(pkg.version ?? ""))) errors.push("package.json: version must be semver");
    const exportsMap = pkg.exports ?? {};
    if (exportsMap["."] !== "./server.mjs") errors.push("package.json: exports[\".\"] must be ./server.mjs");
    if (exportsMap["./tui"] !== "./tui.mjs") errors.push("package.json: exports[\"./tui\"] must be ./tui.mjs");
    if (exportsMap["./gui-experimental"] !== "./plugin.toml") errors.push("package.json: exports[\"./gui-experimental\"] must be ./plugin.toml");
  }
  if (toml && pkg && readTomlField(toml, "version") !== pkg.version) {
    errors.push(`plugin.toml version (${readTomlField(toml, "version")}) must match package.json (${pkg.version})`);
  }
  for (const name of ["init.js", "helper.js", "server.mjs", "tui.mjs", "skills/modesmith-router/SKILL.md"]) {
    if (!fs.existsSync(path.join(PLUGIN_DIR, ...name.split("/")))) errors.push(`missing plugin file: ${name}`);
  }
  for (const [name, type] of [["init.js", "cjs"], ["helper.js", "cjs"], ["server.mjs", "module"], ["tui.mjs", "module"]]) {
    const file = path.join(PLUGIN_DIR, name);
    if (!fs.existsSync(file)) continue;
    const syntaxError = checkSyntax(file, type);
    if (syntaxError) errors.push(`${name}: ${syntaxError}`);
  }
  const server = fs.existsSync(path.join(PLUGIN_DIR, "server.mjs")) ? fs.readFileSync(path.join(PLUGIN_DIR, "server.mjs"), "utf8") : "";
  if (!server.includes('id: "modesmith"')) errors.push("server.mjs must define plugin id modesmith");
  const tui = fs.existsSync(path.join(PLUGIN_DIR, "tui.mjs")) ? fs.readFileSync(path.join(PLUGIN_DIR, "tui.mjs"), "utf8") : "";
  if (!tui.includes("modesmith.cli") || !tui.includes("slash")) errors.push("tui.mjs must declare the /modesmith slash command");
  const checksums = validatePluginDirChecksums(PLUGIN_DIR);
  if (!checksums.ok) errors.push(...checksums.errors);
  return {
    manifest: toml ? readTomlField(toml, "version") : null,
    contract: toml ? readTomlField(toml, "contract") : null,
    checksums: checksums.ok,
  };
}

function cleanEnv(configDir, homeDir) {
  const env = {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: homeDir,
    USER: process.env.USER ?? "modesmith-smoke",
    TMPDIR: os.tmpdir(),
    OPENCODE_CONFIG_DIR: configDir,
    XDG_DATA_HOME: path.join(homeDir, ".local", "share"),
    XDG_STATE_HOME: path.join(homeDir, ".local", "state"),
    XDG_CACHE_HOME: path.join(homeDir, ".cache"),
  };
  if (process.platform === "win32") {
    env.USERPROFILE = homeDir;
    env.TEMP = os.tmpdir();
    env.TMP = os.tmpdir();
    env.SystemRoot = process.env.SystemRoot ?? "C:\\Windows";
    env.ComSpec = process.env.ComSpec ?? "cmd.exe";
  }
  return env;
}

function resolveOpencode() {
  const candidates = [option("--opencode-bin"), process.env.OPENCODE_BIN, "opencode"].filter(Boolean);
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ["--version"], { encoding: "utf8", timeout: 10000, windowsHide: true });
    if (!result.error && result.status === 0) return candidate;
  }
  return null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : null;
      server.close(() => (port ? resolve(port) : reject(new Error("no free port"))));
    });
  });
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function pluginApi(port, password, pathname) {
  const auth = Buffer.from(`opencode:${password}`).toString("base64");
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(5000),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { status: response.status, data, text };
}

async function headlessCheck(binary, root, errors, warnings) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "modesmith-oc-smoke-"));
  const configDir = path.join(temp, "config", "opencode");
  const homeDir = path.join(temp, "home");
  const installed = path.join(configDir, "plugins", "modesmith");
  const env = cleanEnv(configDir, homeDir);
  let child = null;
  try {
    fs.mkdirSync(path.join(configDir, "plugins"), { recursive: true });
    fs.mkdirSync(homeDir, { recursive: true });
    fs.writeFileSync(path.join(configDir, "opencode.json"), "{}\n", "utf8");
    fs.cpSync(PLUGIN_DIR, installed, { recursive: true });

    const versionResult = spawnSync(binary, ["--version"], { encoding: "utf8", timeout: 10000, env, cwd: homeDir, windowsHide: true });
    const versionText = `${versionResult.stdout ?? ""}${versionResult.stderr ?? ""}`.trim();
    const version = /(\d+\.\d+\.\d+)/.exec(versionText)?.[1] ?? null;
    if (version && !version.startsWith("2.6.")) {
      warnings.push(`OpenCode ${version} differs from the validated line 2.6.x (reference 2.6.5); plugin features are checked against the running API.`);
    }

    const list = spawnSync(binary, ["--standalone", "plugin", "list"], { encoding: "utf8", timeout: 30000, env, cwd: homeDir, windowsHide: true });
    if (list.error || list.status !== 0) {
      errors.push(`opencode plugin list failed: ${list.error ? list.error.message : String(list.stderr || list.stdout || "").trim().slice(0, 300)}`);
      return { version, pluginList: false };
    }
    const listed = String(list.stdout ?? "").split(/\r?\n/).some((line) => {
      const trimmed = line.trim();
      return /^modesmith\s/.test(trimmed) || trimmed.includes(path.join("plugins", "modesmith"));
    });
    if (!listed) errors.push("opencode plugin list does not show modesmith");
    return await verifyServer(binary, env, homeDir, installed, errors, { version, pluginList: listed });
  } finally {
    if (child) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
    fs.rmSync(temp, { recursive: true, force: true });
  }

  async function verifyServer(binaryPath, cleanEnvironment, workingDir, installedPath, errorList, base) {
    const port = await freePort();
    const server = spawn(binaryPath, ["serve", "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: workingDir,
      env: cleanEnvironment,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    child = server;
    let log = "";
    let password = null;
    let exitInfo = null;
    server.stdout?.on("data", (chunk) => {
      log += String(chunk);
      if (log.length > 8000) log = log.slice(-8000);
    });
    server.stderr?.on("data", (chunk) => {
      log += String(chunk);
      if (log.length > 8000) log = log.slice(-8000);
    });
    server.on("exit", (code, signal) => {
      exitInfo = { code, signal };
    });
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const match = /server password\s+(\S+)/.exec(log);
      if (match) {
        password = match[1];
        break;
      }
      if (exitInfo) break;
      await delay(250);
    }
    if (!password) {
      errorList.push(`opencode serve did not print a password (exit ${JSON.stringify(exitInfo)}): ${log.trim().slice(0, 300)}`);
      return { ...base, server: false };
    }
    let entry = null;
    let count = 0;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await delay(attempt === 0 ? 300 : 500);
      try {
        const response = await pluginApi(port, password, "/api/plugin");
        if (response.status !== 200 || !response.data) {
          errorList.push(`/api/plugin returned HTTP ${response.status}: ${response.text.slice(0, 200)}`);
          return { ...base, server: true, pluginApi: false };
        }
        const data = Array.isArray(response.data.data) ? response.data.data : [];
        count = data.length;
        entry = data.find((item) => item && item.id === "modesmith") ?? null;
        if (count > 0 && entry) break;
      } catch (error) {
        if (attempt === 11) {
          errorList.push(`/api/plugin request failed: ${error instanceof Error ? error.message : String(error)}`);
          return { ...base, server: true, pluginApi: false };
        }
      }
    }
    if (!entry) {
      errorList.push(`/api/plugin does not list modesmith (plugins: ${count})`);
      return { ...base, server: true, pluginApi: true, plugins: count, features: null };
    }
    const features = entry.features ?? {};
    if (entry.state?.status !== "active") errorList.push(`modesmith state must be active (got ${entry.state?.status})`);
    if (!(features.server === true && features.tui === true && features.gui === true)) {
      errorList.push(`modesmith features must be {server:true,tui:true,gui:true} (got ${JSON.stringify(features)})`);
    }
    if (entry.source?.type !== "local" || path.resolve(entry.source?.path ?? "") !== path.resolve(installedPath)) {
      errorList.push(`modesmith source must point to the isolated install ${installedPath} (got ${JSON.stringify(entry.source)})`);
    }
    const gui = await pluginApi(port, password, "/api/plugin/gui?id=modesmith");
    if (gui.status !== 200 || !gui.data?.data?.manifest || !/^[0-9a-f]{64}$/.test(String(gui.data.data.revision ?? ""))) {
      errorList.push(`/api/plugin/gui must return the Psychoscript manifest descriptor (HTTP ${gui.status})`);
    }
    return {
      ...base,
      server: true,
      pluginApi: true,
      plugins: count,
      features: { server: features.server === true, tui: features.tui === true, gui: features.gui === true },
      guiManifest: Boolean(gui.data?.data?.manifest),
      revision: gui.data?.data?.revision ? String(gui.data.data.revision).slice(0, 12) : null,
    };
  }
}

async function main() {
  const errors = [];
  const warnings = [];
  const manifest = staticChecks(errors);
  const binary = flag("--skip-opencode") ? null : resolveOpencode();
  const report = {
    ok: false,
    checked: { static: true, manifest: { dir: PLUGIN_DIR, ...manifest } },
    opencode: null,
    errors,
    warnings,
  };
  if (!binary && flag("--skip-opencode")) {
    report.opencode = { skipped: true, reason: "--skip-opencode" };
  } else if (!binary) {
    if (flag("--require-opencode")) {
      errors.push("OpenCode binary not found (OPENCODE_BIN / --opencode-bin / opencode in PATH)");
    } else {
      report.opencode = { skipped: true, reason: "opencode binary not found; static smoke only" };
      warnings.push("headless /api/plugin smoke skipped: install OpenCode 2.6.5 and rerun with --require-opencode for the release checklist");
    }
  } else {
    report.opencode = await headlessCheck(binary, ROOT, errors, warnings);
  }
  report.ok = errors.length === 0;
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}

await main();
