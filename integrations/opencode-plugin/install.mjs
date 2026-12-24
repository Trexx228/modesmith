#!/usr/bin/env node
// Install the ModeSmith OpenCode Desktop plugin and its router skill into OpenCode's
// local folders. If no ModeSmith checkout or runtime is found, clones the runtime into
// ~/.modesmith/runtime so a user does not need a pre-existing checkout.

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
  console.log("Usage: node install.mjs [--root <modesmith-root>] [--target <plugin-dir>] [--skills-dir <dir>] [--all-skills] [--no-bootstrap] [--dry-run]");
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
  const RUNTIME_TAG = "bb-plugin/v0.1.24";
  const commit = process.env.MODESMITH_REPO_COMMIT || "2c8ee8b11e526c5a2652bd610b1cab5f83222a14";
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
    if (!match[1].startsWith("2.3.")) {
      console.warn(`warning: OpenCode ${match[1]} не проверялся с этим плагином (эталон — 2.3.0; GUI API экспериментальный).`);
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
const localSource = path.join(HERE, "gui-experimental.cjs");
const pluginSourceDir = fs.existsSync(localSource)
  ? HERE
  : root
    ? path.join(root, "integrations", "opencode-plugin")
    : HERE;
const skillSource = path.join(pluginSourceDir, "skills", "modesmith-router", "SKILL.md");
const dryRun = args.includes("--dry-run");
const source = path.join(pluginSourceDir, "gui-experimental.cjs");
const manifestSource = path.join(pluginSourceDir, "package.json");

if (!fs.existsSync(source)) {
  console.error(`Plugin source not found: ${source}`);
  process.exit(1);
}
if (!fs.existsSync(skillSource)) {
  console.error(`Plugin skill source not found: ${skillSource}`);
  process.exit(1);
}

console.log(`${dryRun ? "[dry-run] " : ""}install ModeSmith OpenCode plugin`);
checkOpencodeVersion();
console.log(`  source: ${source}`);
console.log(`  target: ${target}`);
console.log(`  skill:  ${path.join(skillsDir, "modesmith-router", "SKILL.md")}`);
console.log(`  root:   ${root ?? "(will be bootstrapped into ~/.modesmith/runtime on first use)"}`);

if (!dryRun) {
  fs.mkdirSync(target, { recursive: true });
  fs.copyFileSync(source, path.join(target, "gui-experimental.cjs"));
  fs.copyFileSync(manifestSource, path.join(target, "package.json"));
  const marker = readMarker();
  const nextMarker = { ...marker, target, skillsDir, nativeSkills: args.includes("--all-skills") || process.env.MODESMITH_NATIVE_SKILLS === "all" ? "all" : "minimal" };
  if (root) {
    nextMarker.root = root;
    fs.writeFileSync(path.join(target, "config.json"), `${JSON.stringify({ root }, null, 2)}\n`, "utf8");
  }
  writeMarker(nextMarker);
  const skillTargetDir = path.join(skillsDir, "modesmith-router");
  fs.mkdirSync(skillTargetDir, { recursive: true });
  fs.copyFileSync(skillSource, path.join(skillTargetDir, "SKILL.md"));
}
const nativeSkills = syncNativeSkills(root, skillsDir, dryRun);
console.log(
  `  native skills: ${nativeSkills.synced.length} synced, ${nativeSkills.unchanged.length} unchanged`
  + `${nativeSkills.removed.length ? `, ${nativeSkills.removed.length} removed` : ""} -> ${nativeSkills.target}`,
);

console.log(`${dryRun ? "[dry-run] " : ""}done. Restart OpenCode (or run 'opencode reload') to load the plugin and skill.`);
