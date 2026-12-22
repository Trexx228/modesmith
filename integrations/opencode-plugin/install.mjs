#!/usr/bin/env node
// Install the ModeSmith OpenCode Desktop plugin and its router skill into OpenCode's
// local folders. If no ModeSmith checkout or runtime is found, clones the runtime into
// ~/.modesmith/runtime so a user does not need a pre-existing checkout.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

function flag(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node install.mjs [--root <modesmith-root>] [--target <plugin-dir>] [--skills-dir <dir>] [--no-bootstrap] [--dry-run]");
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
  const ref = process.env.MODESMITH_REPO_REF || "bb-plugin/v0.1.1";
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
  const nextMarker = { ...marker, target, skillsDir };
  if (root) {
    nextMarker.root = root;
    fs.writeFileSync(path.join(target, "config.json"), `${JSON.stringify({ root }, null, 2)}\n`, "utf8");
  }
  writeMarker(nextMarker);
  const skillTargetDir = path.join(skillsDir, "modesmith-router");
  fs.mkdirSync(skillTargetDir, { recursive: true });
  fs.copyFileSync(skillSource, path.join(skillTargetDir, "SKILL.md"));
}

console.log(`${dryRun ? "[dry-run] " : ""}done. Restart OpenCode (or run 'opencode reload') to load the plugin and skill.`);
