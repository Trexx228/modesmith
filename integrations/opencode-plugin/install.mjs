#!/usr/bin/env node
// Install the ModeSmith OpenCode plugin (Psychoscript GUI + server + TUI parts) and
// its router skill into OpenCode's local folders. If no ModeSmith checkout or runtime
// is found, clones the runtime into ~/.modesmith/runtime so a user does not need a
// pre-existing checkout.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

function flag(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node install.mjs [--root <modesmith-root>] [--target <plugin-dir>] [--skills-dir <dir>] [--all-skills] [--no-bootstrap] [--no-connect] [--dry-run]");
  process.exit(0);
  process.exit(0);
}

function isRuntimeRoot(dir) {
  return typeof dir === "string" && dir.length > 0 && fs.existsSync(path.join(dir, "src", "cli.mjs"));
}

function markerFile() {
  return path.join(os.homedir(), ".modesmith", "opencode-plugin.json");
}

function readMarker() {
  try {
    const data = JSON.parse(fs.readFileSync(markerFile(), "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function writeMarker(patch) {
  const file = markerFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ...readMarker(), ...patch }, null, 2)}\n`, "utf8");
}

function runtimeDir() {
  return process.env.MODESMITH_RUNTIME_DIR
    ? path.resolve(process.env.MODESMITH_RUNTIME_DIR)
    : path.join(os.homedir(), ".modesmith", "runtime");
}

function bootstrapRuntime() {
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

function checkOpencodeVersion() {
  const candidates = [process.env.OPENCODE_BIN, "opencode"].filter(Boolean);
  for (const bin of candidates) {
    const result = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 5000, windowsHide: true });
    if (result.error || result.status !== 0) continue;
    const output = String(result.stdout ?? result.stderr ?? "").trim();
    const match = /v?(\d+\.\d+\.\d+)/.exec(output);
    if (!match) return;
    if (!match[1].startsWith("2.6.")) {
      console.warn(`warning: OpenCode ${match[1]} не проверялся с этим плагином (эталон — 2.6.5: Psychoscript GUI contract 1.22, серверная и TUI части; при несовпадении API проверьте /api/plugin и журнал OpenCode).`);
    }
    return;
  }
}

function resolveRoot() {
  const explicit = flag("--root");
  const candidates = [
    explicit,
    process.env.MODESMITH_HOME,
    process.env.AGENT_MODES_HOME,
    path.resolve(HERE, "..", ".."),
    readMarker().root,
  ].filter((item) => typeof item === "string" && item.length > 0);
  for (const candidate of candidates) {
    const root = path.resolve(candidate);
    if (isRuntimeRoot(root)) return root;
  }
  if (args.includes("--no-bootstrap")) return null;
  try {
    return bootstrapRuntime();
  } catch (error) {
    console.warn(`warning: ${error instanceof Error ? error.message : String(error)}`);
    console.warn("warning: plugin installed; it will retry the runtime bootstrap on first use.");
    return null;
  }
}

function readNativeSkillCandidates(root, localSkillsDir) {
  const candidates = new Map();
  const add = (directory) => {
    if (typeof directory !== "string" || !directory.trim() || !fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const skillDir = path.join(directory, entry.name);
      const recordFile = path.join(skillDir, "record.json");
      if (!fs.existsSync(recordFile)) continue;
      try {
        const record = JSON.parse(fs.readFileSync(recordFile, "utf8"));
        if (!record || typeof record !== "object") continue;
        if (record.status && record.status !== "verified") continue;
        const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : entry.name;
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(id)) continue;
        const files = [];
        for (const item of Array.isArray(record.files) ? record.files : []) {
          if (!item || typeof item.path !== "string" || !/^[A-Za-z0-9._/-]+$/.test(item.path) || item.path.split("/").includes("..")) continue;
          const full = path.join(skillDir, ...item.path.split("/"));
          try {
            const lstatFile = fs.lstatSync(full);
            if (lstatFile.isSymbolicLink() || !lstatFile.isFile()) continue;
            const data = fs.readFileSync(full);
            if (data.length !== item.bytes) continue;
            const digest = createHash("sha256").update(data).digest("hex");
            if (item.sha256 !== digest) continue;
            files.push({ rel: item.path, data });
          } catch {
            // Пропускаем файл, который не прошёл проверку манифеста.
          }
        }
        const skillFile = files.find((item) => item.rel === "SKILL.md");
        if (!skillFile || files.length === 0) continue;
        candidates.set(id, { id, data: skillFile.data, files, source: path.join(skillDir, "SKILL.md") });
      } catch {
        // Битый скилл не должен ломать установку остальных.
      }
    }
  };
  if (root) add(path.join(root, "catalog", "skills"));
  add(localSkillsDir);
  return candidates;
}

function syncNativeSkills(root, skillsDir, dryRun) {
  const localSkillsDir = process.env.AGENT_MODES_SKILLS_DIR || path.join(os.homedir(), ".modesmith", "skills");
  const managedDir = path.join(skillsDir, "modesmith");
  const nativeAll = args.includes("--all-skills") || process.env.MODESMITH_NATIVE_SKILLS === "all";
  if (!nativeAll) {
    const removed = [];
    if (fs.existsSync(managedDir)) {
      for (const entry of fs.readdirSync(managedDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !fs.existsSync(path.join(managedDir, entry.name, "SKILL.md"))) continue;
        if (!dryRun) fs.rmSync(path.join(managedDir, entry.name), { recursive: true, force: true });
        removed.push(entry.name);
      }
    }
    return { synced: [], unchanged: [], removed, target: managedDir, mode: "minimal" };
  }
  const candidates = readNativeSkillCandidates(root, localSkillsDir);
  const synced = [];
  const unchanged = [];
  const removed = [];
  for (const skill of candidates.values()) {
    const dir = path.join(managedDir, skill.id);
    const target = path.join(dir, "SKILL.md");
    const files = skill.files ?? [{ rel: "SKILL.md", data: skill.data }];
    const expected = new Set(files.map((item) => item.rel));
    let extra = false;
    if (fs.existsSync(dir)) {
      const walk = (rel = "") => {
        let found = false;
        for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
          const child = rel ? `${rel}/${entry.name}` : entry.name;
          if (entry.isDirectory()) found = walk(child) || found;
          else if (!expected.has(child)) found = true;
        }
        return found;
      };
      extra = walk();
    }
    const changed = extra || files.some((item) => {
      try {
        return !fs.readFileSync(path.join(dir, ...item.rel.split("/"))).equals(item.data);
      } catch {
        return true;
      }
    });
    if (!changed) {
      unchanged.push(skill.id);
      continue;
    }
    if (!dryRun) {
      fs.rmSync(dir, { recursive: true, force: true });
      for (const item of files) {
        const dest = path.join(dir, ...item.rel.split("/"));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const tmp = `${dest}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, item.data);
        fs.renameSync(tmp, dest);
      }
    }
    synced.push(skill.id);
  }
  if (fs.existsSync(managedDir)) {
    for (const entry of fs.readdirSync(managedDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || candidates.has(entry.name)) continue;
      if (!fs.existsSync(path.join(managedDir, entry.name, "SKILL.md"))) continue;
      if (!dryRun) fs.rmSync(path.join(managedDir, entry.name), { recursive: true, force: true });
      removed.push(entry.name);
    }
  }
  return { synced, unchanged, removed, target: managedDir, mode: "all" };
}

const REMOTE_RAW_BASE = "https://raw.githubusercontent.com/Trexx228/modesmith";
const PLUGIN_UPDATE_REF = "bb-plugin/v1.3.0";
const REMOTE_MAX_BYTES = 1024 * 1024;
const PLUGIN_FILE_NAMES = ["plugin.toml", "init.js", "helper.js", "server.mjs", "tui.mjs", "package.json"];
const LEGACY_FILE_NAMES = ["gui-experimental.cjs", "gui-experimental.impl.cjs", "gui-experimental.previous.cjs"];

function readPluginFiles(dir) {
  if (typeof dir !== "string" || !dir) return null;
  try {
    if (!PLUGIN_FILE_NAMES.every((name) => fs.existsSync(path.join(dir, name)))) return null;
    const files = {};
    for (const name of PLUGIN_FILE_NAMES) files[name] = fs.readFileSync(path.join(dir, name), "utf8");
    const checksumsFile = path.join(dir, "checksums.json");
    const checksumsText = fs.existsSync(checksumsFile) ? fs.readFileSync(checksumsFile, "utf8") : null;
    return { origin: dir, files, checksumsText };
  } catch {
    return null;
  }
}

function readSkillFile(dir) {
  if (typeof dir !== "string" || !dir) return null;
  try {
    const file = path.join(dir, "skills", "modesmith-router", "SKILL.md");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  } catch {
    return null;
  }
}

function checkSyntax(name, code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modesmith-plugin-check-"));
  try {
    const file = path.join(dir, name);
    fs.writeFileSync(file, code, "utf8");
    const env = { PATH: process.env.PATH || "" };
    if (process.platform === "win32") {
      if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
      if (process.env.ComSpec) env.ComSpec = process.env.ComSpec;
    }
    const result = spawnSync(process.execPath, ["--check", file], {
      encoding: "utf8",
      timeout: 15000,
      windowsHide: true,
      env,
    });
    if (result.error || result.status !== 0) {
      const detail = result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().slice(0, 300);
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

function verifyPluginChecksums(checksumsText, filesByRel) {
  if (typeof checksumsText !== "string" || !checksumsText.trim()) {
    throw new Error("отсутствует checksums.json плагина (SHA-256 манифест файлов)");
  }
  let manifest;
  try {
    manifest = JSON.parse(checksumsText);
  } catch (error) {
    throw new Error(`checksums.json плагина некорректен: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (
    !manifest
    || manifest.schemaVersion !== 1
    || manifest.algorithm !== "sha256"
    || !manifest.files
    || typeof manifest.files !== "object"
  ) {
    throw new Error("checksums.json плагина не соответствует схеме");
  }
  for (const [rel, content] of Object.entries(filesByRel)) {
    const digest = manifest.files[rel];
    if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) {
      throw new Error(`checksums.json плагина не содержит sha256 для ${rel}`);
    }
    const actual = createHash("sha256").update(content).digest("hex");
    if (actual !== digest) throw new Error(`sha256 не совпал для ${rel}: файлы плагина изменены`);
  }
}

function validatePluginFiles(bundle) {
  const files = bundle.files ?? bundle;
  const { "plugin.toml": pluginToml, "init.js": init, "helper.js": helper, "server.mjs": server, "tui.mjs": tui, "package.json": manifest } = files;
  if (
    typeof pluginToml !== "string"
    || pluginToml.length < 40
    || !/^\s*id\s*=\s*"modesmith"\s*$/m.test(pluginToml)
    || !/^\s*version\s*=\s*"\d+\.\d+\.\d+[^"]*"\s*$/m.test(pluginToml)
    || !/^\s*contract\s*=\s*"1\.\d+"\s*$/m.test(pluginToml)
    || !/^\s*entry\s*=\s*"init\.js"\s*$/m.test(pluginToml)
    || /^\s*</.test(pluginToml)
  ) {
    throw new Error("plugin.toml не похож на манифест ModeSmith");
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
    throw new Error("init.js не похож на плагин ModeSmith");
  }
  if (
    typeof helper !== "string"
    || helper.length < 500
    || !helper.includes("module.exports = function")
    || !helper.includes("node:child_process")
    || !helper.includes("opencode-state")
    || /^\s*</.test(helper)
  ) {
    throw new Error("helper.js не похож на helper ModeSmith");
  }
  if (
    typeof server !== "string"
    || server.length < 50
    || !server.includes("@opencode/plugin")
    || !server.includes("Plugin.define")
    || !server.includes('id: "modesmith"')
    || /^\s*</.test(server)
  ) {
    throw new Error("server.mjs не похож на серверную часть ModeSmith");
  }
  if (
    typeof tui !== "string"
    || tui.length < 100
    || !tui.includes("@opencode/plugin/tui")
    || !tui.includes("Plugin.define")
    || !tui.includes("modesmith")
    || /^\s*</.test(tui)
  ) {
    throw new Error("tui.mjs не похож на TUI-часть ModeSmith");
  }
  for (const [name, code] of [["init.js", init], ["helper.js", helper], ["server.mjs", server], ["tui.mjs", tui]]) {
    checkSyntax(name, code);
  }
  if (!(bundle.existingFallback && bundle.checksumsText == null)) {
    verifyPluginChecksums(bundle.checksumsText, {
      "plugin.toml": pluginToml,
      "init.js": init,
      "helper.js": helper,
      "server.mjs": server,
      "tui.mjs": tui,
      "package.json": manifest,
      "skills/modesmith-router/SKILL.md": bundle.skill,
    });
  }
  let pkg;
  try {
    pkg = JSON.parse(manifest);
  } catch (error) {
    throw new Error(`некорректный package.json плагина: ${error instanceof Error ? error.message : String(error)}`);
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
    throw new Error("package.json плагина не относится к ModeSmith");
  }
  if (typeof bundle.skill !== "string" || !bundle.skill.trim()) throw new Error("пустой SKILL.md плагина");
}

async function fetchPluginText(url) {
  if (typeof fetch !== "function") throw new Error("глобальный fetch недоступен");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  if (typeof timer === "object" && typeof timer.unref === "function") timer.unref();
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "modesmith-installer" },
    });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    const text = await response.text();
    if (!text || text.length > REMOTE_MAX_BYTES) throw new Error(`${url}: ответ пуст или слишком большой`);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

function pluginUpdateSource(env = process.env) {
  const rawBase = env.MODESMITH_RAW_BASE;
  const rawRef = env.MODESMITH_UPDATE_REF;
  const hasOverride = Boolean(rawBase || rawRef);
  const trusted = env.MODESMITH_TRUST_UPDATE_OVERRIDE === "1";
  if (hasOverride && !trusted) {
    throw new Error("MODESMITH_RAW_BASE/MODESMITH_UPDATE_REF требуют явного доверенного сценария (MODESMITH_TRUST_UPDATE_OVERRIDE=1)");
  }
  const base = String(rawBase || REMOTE_RAW_BASE).replace(/\/+$/, "");
  const ref = String(rawRef || PLUGIN_UPDATE_REF).replace(/^\/+|\/+$/g, "") || PLUGIN_UPDATE_REF;
  if (!/^[A-Za-z0-9._/-]+$/.test(ref) || ref.includes("..")) {
    throw new Error("некорректный MODESMITH_UPDATE_REF");
  }
  if (!trusted) {
    if (base !== REMOTE_RAW_BASE) throw new Error("источник обновления плагина закреплён");
    if (ref !== PLUGIN_UPDATE_REF) throw new Error("обновление плагина берётся только с закреплённого тега выпуска");
  } else if (!/^https:\/\//.test(base) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(base)) {
    throw new Error("MODESMITH_RAW_BASE с trusted override допускает только https или loopback http");
  }
  return { base, ref };
}

async function fetchPluginFiles(env = process.env) {
  const { base, ref } = pluginUpdateSource(env);
  const raw = `${base}/${ref}/integrations/opencode-plugin`;
  const [checksumsText, ...entries] = await Promise.all([
    fetchPluginText(`${raw}/checksums.json`),
    ...PLUGIN_FILE_NAMES.map(async (name) => [name, await fetchPluginText(`${raw}/${name}`)]),
  ]);
  const skill = await fetchPluginText(`${raw}/skills/modesmith-router/SKILL.md`);
  const files = { origin: raw, files: Object.fromEntries(entries), skill, checksumsText };
  validatePluginFiles(files);
  return files;
}

const root = resolveRoot();
if (flag("--root") && !isRuntimeRoot(path.resolve(flag("--root")))) {
  console.error(`ModeSmith root not found: ${path.resolve(flag("--root"))}`);
  process.exit(1);
}

const target = path.resolve(
  flag("--target") || path.join(os.homedir(), ".config", "opencode", "plugins", "modesmith"),
);
const skillsDir = path.resolve(
  flag("--skills-dir") || process.env.OPENCODE_SKILLS_DIR || path.join(os.homedir(), ".config", "opencode", "skills"),
);
const localCandidates = [HERE, root ? path.join(root, "integrations", "opencode-plugin") : null].filter(Boolean);
const dryRun = args.includes("--dry-run");
let pluginFiles = null;
for (const candidate of localCandidates) {
  const files = readPluginFiles(candidate);
  const skill = readSkillFile(candidate);
  if (files && skill) {
    pluginFiles = { ...files, skill };
    validatePluginFiles(pluginFiles);
    break;
  }
}
if (!pluginFiles) {
  try {
    pluginFiles = await fetchPluginFiles(process.env);
    console.log(`  plugin source: ${pluginFiles.origin} (runtime snapshot has no Psychoscript plugin files)`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const existing = readPluginFiles(target);
    let existingSkill = null;
    try {
      existingSkill = fs.readFileSync(path.join(skillsDir, "modesmith-router", "SKILL.md"), "utf8");
    } catch {
      existingSkill = null;
    }
    if (!existing || !existingSkill) {
      console.error(`Plugin source not found: ${detail}`);
      console.error("Нужны Psychoscript-файлы плагина (plugin.toml, init.js, helper.js, server.mjs, tui.mjs, package.json): запустите install.mjs из чекаута или дайте доступ к GitHub raw.");
      process.exit(1);
    }
    let existingChecksums = null;
    try {
      existingChecksums = fs.readFileSync(path.join(target, "checksums.json"), "utf8");
    } catch {
      existingChecksums = null;
    }
    const fallback = { origin: `${target} (existing install)`, files: existing.files, skill: existingSkill, checksumsText: existingChecksums, existingFallback: true };
    validatePluginFiles(fallback);
    console.warn(`warning: не удалось скачать актуальные файлы плагина (${detail}); используется уже установленная версия в ${target}.`);
    pluginFiles = fallback;
  }
}

console.log(`${dryRun ? "[dry-run] " : ""}install ModeSmith OpenCode plugin`);
checkOpencodeVersion();
console.log(`  source: ${pluginFiles.origin}`);
console.log(`  target: ${target}`);
console.log(`  skill:  ${path.join(skillsDir, "modesmith-router", "SKILL.md")}`);
console.log(`  root:   ${root ?? "(will be bootstrapped into ~/.modesmith/runtime on first use)"}`);

if (!dryRun) {
  fs.mkdirSync(target, { recursive: true });
  let legacyExports = false;
  try {
    const oldPkg = JSON.parse(fs.readFileSync(path.join(target, "package.json"), "utf8"));
    legacyExports = oldPkg?.name === "modesmith"
      && typeof oldPkg?.exports?.["./gui-experimental"] === "string"
      && oldPkg.exports["./gui-experimental"].endsWith(".cjs");
  } catch {
    legacyExports = false;
  }
  const writeAtomic = (file, content) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, content, "utf8");
    try {
      fs.renameSync(tmp, file);
    } catch {
      fs.rmSync(file, { force: true });
      fs.renameSync(tmp, file);
    }
  };
  for (const name of ["plugin.toml", "init.js", "helper.js", "server.mjs", "tui.mjs"]) {
    writeAtomic(path.join(target, name), pluginFiles.files[name]);
  }
  writeAtomic(path.join(target, "package.json"), pluginFiles.files["package.json"]);
  if (legacyExports) {
    for (const name of LEGACY_FILE_NAMES) {
      try {
        fs.rmSync(path.join(target, name), { force: true });
      } catch {
        // A stale legacy bundle is harmless once package.json exports plugin.toml.
      }
    }
  }
  const marker = readMarker();
  const nextMarker = { ...marker, target, skillsDir, nativeSkills: args.includes("--all-skills") || process.env.MODESMITH_NATIVE_SKILLS === "all" ? "all" : "minimal" };
  if (root) {
    nextMarker.root = root;
    writeAtomic(path.join(target, "config.json"), `${JSON.stringify({ root }, null, 2)}\n`);
  }
  writeMarker(nextMarker);
  writeAtomic(path.join(skillsDir, "modesmith-router", "SKILL.md"), pluginFiles.skill);
}
const nativeSkills = syncNativeSkills(root, skillsDir, dryRun);
console.log(
  `  native skills: ${nativeSkills.synced.length} synced, ${nativeSkills.unchanged.length} unchanged`
  + `${nativeSkills.removed.length ? `, ${nativeSkills.removed.length} removed` : ""} -> ${nativeSkills.target}`,
);

const connectConfig = !dryRun && !args.includes("--no-connect") && root ? path.join(root, "src", "cli.mjs") : null;
if (connectConfig && fs.existsSync(connectConfig)) {
  const connect = spawnSync(process.execPath, [connectConfig, "connect", "opencode", "--strict", "--root", root], {
    cwd: root,
    env: process.env,
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
  });
  if (connect.error || connect.status !== 0) {
    console.error(`warning: plugin installed, but MCP/strict config was not applied: ${(connect.error?.message || connect.stderr || connect.stdout || `exit ${connect.status}`).trim().slice(0, 500)}`);
    console.error("Run manually: node \"<runtime>/src/cli.mjs\" connect opencode --strict --root \"<runtime>\" (or pass --no-connect to skip).");
    process.exitCode = 1;
  } else {
    console.log("  opencode config: mcp.modesmith + AGENT_MODES_PHASE=build + strict deny rules");
  }
} else if (!dryRun && !args.includes("--no-connect") && !root) {
  console.warn("warning: runtime root not resolved; MCP/strict config not applied (run connect opencode after bootstrap).");
}

console.log(`${dryRun ? "[dry-run] " : ""}done. Restart OpenCode (or run 'opencode reload') to load the plugin and skill.`);
