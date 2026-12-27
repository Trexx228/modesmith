import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validatePluginChecksums } from "../scripts/plugin-checksums.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RUNTIME_TAG = "bb-plugin/v1.4.2";
export const RUNTIME_COMMIT = "9c9b3abb9b35a505776de879d5744a8a4dd6829e";

/**
 * Root package stays dependency-free and requires a supported Node LTS line.
 * @param {any} pkg
 * @returns {string[]}
 */
export function validateRootPackage(pkg) {
  const errors = [];
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    const value = pkg?.[field];
    if (value && typeof value === "object" && Object.keys(value).length > 0) {
      errors.push(`root package.json must stay dependency-free (${field})`);
    }
  }
  const nodeRange = String(pkg?.engines?.node ?? "");
  const match = /^>=\s*(\d+)/.exec(nodeRange);
  if (!match || Number(match[1]) < 22) {
    errors.push(`engines.node must require Node >=22 (got ${nodeRange || "missing"})`);
  }
  if (typeof pkg?.packageManager !== "string" || !/^npm@\d+\.\d+\.\d+$/.test(pkg.packageManager)) {
    errors.push("packageManager must pin npm@x.y.z");
  }
  return errors;
}

/**
 * Единственный активный CI workflow (.github/workflows/ci.yml): проверяет
 * наличие обязательных job'ов и фактических команд процесса. Дублирующая
 * копия ci/github-actions.yml удалена (MS-16).
 * @param {string} workflowText
 * @returns {string[]}
 */
export function validateActiveWorkflow(workflowText) {
  const text = String(workflowText).replace(/\r\n/g, "\n");
  const errors = [];
  for (const job of ["check", "plugin", "plugin-e2e", "container-e2e", "live"]) {
    if (!new RegExp(`^  ${job}:`, "m").test(text)) errors.push(`active workflow is missing job "${job}"`);
  }
  for (const command of [
    "node src/cli.mjs validate",
    "node src/cli.mjs selftest",
    "npm test",
    "npm run eval",
    "npm run lint",
    "npm run format:check",
    "npm run check:cjs",
    "npm run typecheck",
    "npm run smoke:opencode",
    "node scripts/e2e-plugins.mjs",
    "npm run release:check",
    "npm run test:live",
    "npm run test:container-live",
    "docker pull node:22-bookworm-slim",
  ]) {
    if (!text.includes(command)) errors.push(`active workflow is missing step "${command}"`);
  }
  if (!/node:\s*\[22,\s*24,\s*26\]/.test(text)) errors.push("active workflow must test Node 22, 24 and 26");
  if (!/os:\s*\[ubuntu-latest,\s*windows-latest\]/.test(text)) errors.push("active workflow must run on Ubuntu and Windows");
  if (!/^permissions:\s*\n\s+contents:\s*read\s*$/m.test(text)) {
    errors.push("active workflow must declare top-level permissions: contents: read");
  }
  const usesLines = [...text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((match) => match[1]);
  for (const ref of usesLines) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/.test(ref)) {
      errors.push(`active workflow action "${ref}" must be pinned to a 40-hex commit SHA`);
    }
  }
  return errors;
}

/**
 * Runtime bootstrap pin must be identical in all adapters and pinned to the
 * exact commit SHA (not a moving tag).
 * @param {Record<string, string>} contents
 * @param {string} [expectedCommit]
 * @returns {string[]}
 */
export function validateRuntimePinContents(contents, expectedCommit = RUNTIME_COMMIT) {
  const errors = [];
  for (const [name, content] of Object.entries(contents)) {
    if (!String(content).includes(`|| "${expectedCommit}"`)) {
      errors.push(`${name} must pin runtime bootstrap to commit ${expectedCommit}`);
    }
  }
  return errors;
}

/**
 * @param {any} pkg
 * @param {any} lock
 * @param {{ hasOverview: boolean, hasIcon: boolean }} files
 * @returns {string[]}
 */
export function validateBbPluginManifest(pkg, lock, files) {
  const errors = [];
  if (pkg?.name !== "bb-plugin-modesmith") errors.push("BB plugin name must be bb-plugin-modesmith");
  if (!/^\d+\.\d+\.\d+$/.test(String(pkg?.version ?? ""))) errors.push("BB plugin version must be semver");
  if (lock?.version !== pkg?.version || lock?.packages?.[""]?.version !== pkg?.version) {
    errors.push("package-lock.json version must match package.json");
  }
  if (!Array.isArray(pkg?.keywords) || !pkg.keywords.includes("bb-plugin")) errors.push("BB plugin keywords must include bb-plugin");
  if (!pkg?.bbMarketplace?.category) errors.push("bbMarketplace.category is required");
  if (!pkg?.bb?.branding?.icon) errors.push("bb.branding.icon is required");
  if (!files?.hasOverview) errors.push("PLUGIN_OVERVIEW.md is missing");
  if (!files?.hasIcon) errors.push("plugin icon file is missing");
  return errors;
}

/**
 * Self-update must fetch plugin files from the pinned release tag, never from a
 * moving branch, and the BB runtime updater must pin the same tag and commit as
 * bootstrap.
 * @param {Record<string, string>} contents
 * @param {string} [expectedTag]
 * @param {string} [expectedCommit]
 * @returns {string[]}
 */
export function validateUpdatePins(contents, expectedTag = RUNTIME_TAG, expectedCommit = RUNTIME_COMMIT) {
  const errors = [];
  for (const name of ["integrations/opencode-plugin/helper.js", "integrations/opencode-plugin/install.mjs"]) {
    if (!new RegExp(`PLUGIN_UPDATE_REF = "${expectedTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test(String(contents[name] ?? ""))) {
      errors.push(`${name} must pin PLUGIN_UPDATE_REF to "${expectedTag}"`);
    }
  }
  const runtime = String(contents["integrations/bb-plugin/lib/runtime.mjs"] ?? "");
  if (!runtime.includes(`RUNTIME_UPDATE_TAG = "${expectedTag}"`)) {
    errors.push(`integrations/bb-plugin/lib/runtime.mjs must pin RUNTIME_UPDATE_TAG = "${expectedTag}"`);
  }
  if (!runtime.includes(`RUNTIME_UPDATE_COMMIT = "${expectedCommit}"`)) {
    errors.push(`integrations/bb-plugin/lib/runtime.mjs must pin RUNTIME_UPDATE_COMMIT = "${expectedCommit}"`);
  }
  return errors;
}

function gitOutput(root, args, spawnSyncImpl = spawnSync) {
  return spawnSyncImpl("git", ["-C", root, ...args], {
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
  });
}

const TAG_PIN_FILES = [
  "integrations/opencode-plugin/helper.js",
  "integrations/opencode-plugin/install.mjs",
  "integrations/bb-plugin/server.ts",
  "integrations/universal-plugin/install.mjs",
];

/**
 * Verifies the two-step runtime pin against the actual git tag:
 * the pinned commit must be an ancestor of the tagged commit, and every pin
 * constant inside the tag tree must equal the pinned commit.
 * @param {{ root?: string, tag?: string, expectedTag?: string, expectedCommit?: string, spawnSyncImpl?: typeof spawnSync }} [options]
 * @returns {string[]}
 */
export function validateTagPinConsistency({
  root = ROOT,
  tag = RUNTIME_TAG,
  expectedTag = tag,
  expectedCommit = RUNTIME_COMMIT,
  spawnSyncImpl = spawnSync,
  requireTag = true,
} = {}) {
  const errors = [];
  const tagResult = gitOutput(root, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`], spawnSyncImpl);
  if (tagResult.error || tagResult.status !== 0) {
    if (!requireTag) return [];
    const detail = tagResult.error?.message
      || String(tagResult.stderr ?? tagResult.stdout ?? "tag not found").trim().slice(0, 300);
    return [`runtime tag ${tag} must exist locally to verify runtime pin ${expectedCommit}: ${detail}`];
  }
  const tagCommit = String(tagResult.stdout ?? "").trim();
  const ancestor = gitOutput(root, ["merge-base", "--is-ancestor", expectedCommit, tagCommit], spawnSyncImpl);
  if (ancestor.error) {
    errors.push(`runtime pin ancestor check failed (${expectedCommit} -> ${tag}): ${ancestor.error.message}`);
  } else if (ancestor.status !== 0) {
    const detail = String(ancestor.stderr ?? "").trim().slice(0, 300);
    errors.push(`runtime commit ${expectedCommit} must be an ancestor of runtime tag ${tag}${detail ? `: ${detail}` : ""}`);
  }
  const tagContents = {};
  for (const file of TAG_PIN_FILES) {
    const result = gitOutput(root, ["show", `${tag}:${file}`], spawnSyncImpl);
    if (result.error || result.status !== 0) {
      const detail = result.error?.message
        || String(result.stderr ?? result.stdout ?? "not found").trim().slice(0, 300);
      errors.push(`runtime tag ${tag} must contain ${file} to verify runtime pin: ${detail}`);
      continue;
    }
    tagContents[file] = String(result.stdout ?? "");
  }
  const runtimeResult = gitOutput(root, ["show", `${tag}:integrations/bb-plugin/lib/runtime.mjs`], spawnSyncImpl);
  let runtimeContent = null;
  if (runtimeResult.error || runtimeResult.status !== 0) {
    const detail = runtimeResult.error?.message
      || String(runtimeResult.stderr ?? runtimeResult.stdout ?? "not found").trim().slice(0, 300);
    errors.push(`runtime tag ${tag} must contain integrations/bb-plugin/lib/runtime.mjs to verify runtime pin: ${detail}`);
  } else {
    runtimeContent = String(runtimeResult.stdout ?? "");
  }
  if (Object.keys(tagContents).length === TAG_PIN_FILES.length) {
    errors.push(...validateRuntimePinContents(tagContents, expectedCommit).map((item) => `runtime tag ${tag} tree: ${item}`));
    if (runtimeContent !== null) {
      tagContents["integrations/bb-plugin/lib/runtime.mjs"] = runtimeContent;
      errors.push(...validateUpdatePins(tagContents, expectedTag, expectedCommit).map((item) => `runtime tag ${tag} tree: ${item}`));
    }
  }
  const checkerResult = gitOutput(root, ["show", `${tag}:ci/release-check.mjs`], spawnSyncImpl);
  if (checkerResult.error || checkerResult.status !== 0) {
    errors.push(`runtime tag ${tag} must contain ci/release-check.mjs to verify runtime pin`);
  } else if (!String(checkerResult.stdout ?? "").includes(`RUNTIME_COMMIT = "${expectedCommit}"`)) {
    errors.push(`runtime tag ${tag} tree: ci/release-check.mjs must pin RUNTIME_COMMIT = "${expectedCommit}"`);
  }
  return errors;
}

/**
 * Default repository and raw bases must use https; http:// is only acceptable
 * for explicit loopback test overrides.
 * @param {Record<string, string>} contents
 * @returns {string[]}
 */
export function validateHttpsDefaults(contents) {
  const errors = [];
  const allowed = /https:\/\/github\.com\/Trexx228\/modesmith\.git/;
  for (const [name, content] of Object.entries(contents)) {
    const text = String(content ?? "");
    if (!allowed.test(text)) errors.push(`${name} must default to https://github.com/Trexx228/modesmith.git`);
    if (/["']http:\/\/github\.com\//.test(text) || /["']http:\/\/raw\.githubusercontent\.com\//.test(text)) {
      errors.push(`${name} must not use an http:// default URL`);
    }
  }
  return errors;
}

export function validateUniversalPluginManifest(pluginDir, manifest) {
  const errors = [];
  if (manifest?.schemaVersion !== 1) errors.push("universal plugin schemaVersion must be 1");
  if (manifest?.id !== "modesmith") errors.push("universal plugin id must be modesmith");
  if (manifest?.protocol !== "mcp-stdio") errors.push("universal plugin protocol must be mcp-stdio");
  if (manifest?.entrypoint !== "install.mjs") errors.push("universal plugin entrypoint must be install.mjs");
  if (!manifest?.entrypoint || !fs.existsSync(path.join(pluginDir, manifest.entrypoint))) {
    errors.push("universal plugin entrypoint file is missing");
  }
  if (!manifest?.skill || !fs.existsSync(path.resolve(pluginDir, manifest.skill))) {
    errors.push("universal plugin skill file is missing");
  }
  for (const platform of ["win32", "darwin", "linux"]) {
    if (!Array.isArray(manifest?.platforms) || !manifest.platforms.includes(platform)) {
      errors.push(`universal plugin platforms must include ${platform}`);
    }
  }
  for (const client of ["auto", "bb", "opencode", "claude", "cursor", "codex", "generic"]) {
    if (!Array.isArray(manifest?.clients) || !manifest.clients.includes(client)) {
      errors.push(`universal plugin clients must include ${client}`);
    }
  }
  if (!manifest?.server || manifest.server.command !== "node" || !Array.isArray(manifest.server.args)
    || !manifest.server.args.includes("mcp")) {
    errors.push("universal plugin server must declare node ... mcp stdio entry");
  }
  return errors;
}

export function validateClaudePlugin(root = ROOT, expectedVersion = null) {
  const errors = [];
  const readJson = (rel) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
    } catch (error) {
      errors.push(`${rel} is missing or invalid JSON: ${error.message}`);
      return null;
    }
  };
  const marketplace = readJson(".claude-plugin/marketplace.json");
  const manifest = readJson(".claude-plugin/plugin.json");
  if (marketplace) {
    if (typeof marketplace.name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(marketplace.name)) {
      errors.push("marketplace.json name must be a valid marketplace identifier");
    }
    if (!marketplace.owner || typeof marketplace.owner.name !== "string" || !marketplace.owner.name.trim()) {
      errors.push("marketplace.json owner.name is required");
    }
    if (typeof marketplace.description !== "string" || !marketplace.description.trim()) {
      errors.push("marketplace.json description is required");
    }
    if (!Array.isArray(marketplace.plugins) || marketplace.plugins.length === 0) {
      errors.push("marketplace.json must list the modesmith plugin");
    } else {
      const entry = marketplace.plugins.find((item) => item && item.name === "modesmith");
      if (!entry) errors.push("marketplace.json must list the modesmith plugin");
      else if (entry.source !== "./") errors.push("marketplace.json modesmith source must be ./");
    }
  }
  if (manifest) {
    if (manifest.name !== "modesmith") errors.push("plugin.json name must be modesmith");
    if (!/^\d+\.\d+\.\d+$/.test(String(manifest.version ?? ""))) errors.push("plugin.json version must be semver");
    if (expectedVersion && manifest.version !== expectedVersion) {
      errors.push(`plugin.json version (${manifest.version}) must match root package.json version (${expectedVersion})`);
    }
    if (typeof manifest.description !== "string" || !manifest.description.trim()) errors.push("plugin.json description is required");
    if (typeof manifest.license !== "string" || !manifest.license.trim()) errors.push("plugin.json license is required");
    const skills = Array.isArray(manifest.skills) ? manifest.skills : manifest.skills ? [manifest.skills] : [];
    if (skills.length === 0) errors.push("plugin.json must declare at least one skills path");
    for (const skillPath of skills) {
      if (typeof skillPath !== "string" || !skillPath.startsWith("./") || skillPath.includes("..")) {
        errors.push(`plugin.json skills path must stay inside plugin root: ${skillPath}`);
        continue;
      }
      if (!fs.existsSync(path.resolve(root, skillPath))) errors.push(`plugin.json skills path not found: ${skillPath}`);
    }
    const server = manifest.mcpServers?.modesmith;
    if (!server || typeof server !== "object") {
      errors.push("plugin.json must declare mcpServers.modesmith");
    } else {
      if (server.command !== "node") errors.push("plugin.json mcpServers.modesmith.command must be node");
      if (!Array.isArray(server.args) || !server.args.includes("mcp")) {
        errors.push("plugin.json mcpServers.modesmith.args must include mcp");
      }
      if (!server.env || server.env.AGENT_MODES_HOME !== "${CLAUDE_PLUGIN_ROOT}") {
        errors.push("plugin.json mcpServers.modesmith.env.AGENT_MODES_HOME must be ${CLAUDE_PLUGIN_ROOT}");
      }
      const cliArg = Array.isArray(server.args)
        ? server.args.find((arg) => typeof arg === "string" && arg.startsWith("${CLAUDE_PLUGIN_ROOT}/"))
        : null;
      if (!cliArg) {
        errors.push("plugin.json mcpServers.modesmith.args must reference ${CLAUDE_PLUGIN_ROOT}");
      } else {
        const rel = cliArg.slice("${CLAUDE_PLUGIN_ROOT}/".length);
        if (rel.includes("..") || !fs.existsSync(path.resolve(root, rel))) {
          errors.push(`plugin.json MCP entrypoint not found: ${rel}`);
        }
      }
    }
  }
  return errors;
}

export function validateChangelog(text, expectedVersion = null) {
  const errors = [];
  const normalized = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines[0] !== "# Changelog") errors.push('CHANGELOG.md must start with "# Changelog"');
  const titleLines = lines.filter((line) => line.startsWith("# Changelog"));
  if (titleLines.length !== 1) {
    errors.push('CHANGELOG.md must have exactly one "# Changelog" heading (found ' + titleLines.length + ")");
  }
  const embeddedIndex = lines.findIndex((line, index) => line.includes("# Changelog") && !(index === 0 && line === "# Changelog"));
  if (embeddedIndex >= 0) {
    errors.push('CHANGELOG.md has an embedded "# Changelog" fragment at line ' + (embeddedIndex + 1));
  }
  const headings = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.startsWith("## [")) continue;
    const match = /^## \[(Unreleased|\d+\.\d+\.\d+)\](?: [—-] \d{4}-\d{2}-\d{2})?$/.exec(line);
    if (!match) {
      errors.push("CHANGELOG.md has malformed version heading at line " + (index + 1) + ": " + line.slice(0, 80));
      continue;
    }
    headings.push({ version: match[1], line: index + 1 });
  }
  const seen = new Map();
  for (const item of headings) {
    if (seen.has(item.version)) {
      errors.push("CHANGELOG.md has duplicate version heading [" + item.version + "] at lines " + seen.get(item.version) + " and " + item.line);
    } else {
      seen.set(item.version, item.line);
    }
  }
  const releases = headings.filter((item) => item.version !== "Unreleased").map((item) => item.version);
  const sorted = [...releases].sort((a, b) => {
    const pa = a.split(".").map(Number);
    const pb = b.split(".").map(Number);
    for (let index = 0; index < 3; index += 1) {
      if (pa[index] !== pb[index]) return pb[index] - pa[index];
    }
    return 0;
  });
  if (releases.join(",") !== sorted.join(",")) {
    errors.push("CHANGELOG.md version sections must be in descending semver order: " + releases.join(", "));
  }
  if (expectedVersion && !headings.some((item) => item.version === expectedVersion)) {
    errors.push("CHANGELOG.md must contain a heading for current version [" + expectedVersion + "]");
  }
  return errors;
}

export function validateRepository(root = ROOT, { requireTag = false } = {}) {
  const errors = [];
  const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  errors.push(...validateRootPackage(rootPkg));
  const changelogFile = path.join(root, "CHANGELOG.md");
  if (!fs.existsSync(changelogFile)) {
    errors.push("CHANGELOG.md is required");
  } else {
    try {
      errors.push(...validateChangelog(fs.readFileSync(changelogFile, "utf8"), rootPkg?.version));
    } catch (error) {
      errors.push("CHANGELOG.md is unreadable: " + (error instanceof Error ? error.message : String(error)));
    }
  }

  const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8");
  errors.push(...validateActiveWorkflow(workflow));
  if (fs.existsSync(path.join(root, "ci", "github-actions.yml"))) {
    errors.push("ci/github-actions.yml must not exist (single source of truth is .github/workflows/ci.yml)");
  }
  const bbPluginsFile = path.join(root, ".bb", "plugins.json");
  if (!fs.existsSync(bbPluginsFile)) {
    errors.push(".bb/plugins.json is required for the BB marketplace crawler");
  } else {
    try {
      const bbPlugins = JSON.parse(fs.readFileSync(bbPluginsFile, "utf8"));
      const listed = Array.isArray(bbPlugins?.plugins) && bbPlugins.plugins.some(
        (plugin) => plugin?.name === "modesmith" && plugin?.source === "./integrations/bb-plugin",
      );
      if (!listed) errors.push(".bb/plugins.json must list modesmith -> ./integrations/bb-plugin");
    } catch (error) {
      errors.push(`.bb/plugins.json is invalid JSON: ${error.message}`);
    }
  }

  const pinFiles = [
    "integrations/opencode-plugin/helper.js",
    "integrations/opencode-plugin/install.mjs",
    "integrations/bb-plugin/server.ts",
    "integrations/universal-plugin/install.mjs",
  ];
  const pinContents = Object.fromEntries(pinFiles.map((file) => [
    file,
    fs.readFileSync(path.join(root, file), "utf8"),
  ]));
  errors.push(...validateRuntimePinContents(pinContents));
  const updatePinContents = {
    ...pinContents,
    "integrations/bb-plugin/lib/runtime.mjs": fs.readFileSync(path.join(root, "integrations", "bb-plugin", "lib", "runtime.mjs"), "utf8"),
  };
  errors.push(...validateUpdatePins(updatePinContents));
  errors.push(...validateTagPinConsistency({ root, requireTag }));
  errors.push(...validateHttpsDefaults(pinContents));
  const checksums = validatePluginChecksums(root);
  if (!checksums.ok) errors.push(...checksums.errors);

  const pluginDir = path.join(root, "integrations", "bb-plugin");
  const pluginPkg = JSON.parse(fs.readFileSync(path.join(pluginDir, "package.json"), "utf8"));
  const pluginLock = JSON.parse(fs.readFileSync(path.join(pluginDir, "package-lock.json"), "utf8"));
  if (RUNTIME_TAG !== `bb-plugin/v${pluginPkg?.version}`) {
    errors.push(`RUNTIME_TAG (${RUNTIME_TAG}) must match integrations/bb-plugin package.json version (${pluginPkg?.version})`);
  }
  const opencodePkg = JSON.parse(fs.readFileSync(path.join(root, "integrations", "opencode-plugin", "package.json"), "utf8"));
  if (!/^\d+\.\d+\.\d+$/.test(String(opencodePkg?.version ?? ""))) {
    errors.push("opencode-plugin package.json version must be semver");
  }
  const iconRelative = String(pluginPkg?.bb?.branding?.icon ?? "").replace(/^\.\//, "");
  errors.push(...validateBbPluginManifest(pluginPkg, pluginLock, {
    hasOverview: fs.existsSync(path.join(pluginDir, "PLUGIN_OVERVIEW.md")),
    hasIcon: Boolean(iconRelative) && fs.existsSync(path.join(pluginDir, iconRelative)),
  }));

  const universalDir = path.join(root, "integrations", "universal-plugin");
  let universalManifest = null;
  try {
    universalManifest = JSON.parse(fs.readFileSync(path.join(universalDir, "plugin.json"), "utf8"));
  } catch (error) {
    errors.push(`universal plugin manifest is missing or invalid JSON: ${error.message}`);
  }
  if (universalManifest) {
    errors.push(...validateUniversalPluginManifest(universalDir, universalManifest));
  }
  errors.push(...validateClaudePlugin(root, rootPkg?.version));
  return errors;
}

function runOptionalBbCheck(args, cwd) {
  const command = process.platform === "win32" ? "cmd.exe" : "bb";
  const commandArgs = process.platform === "win32" ? ["/d", "/s", "/c", "bb", ...args] : args;
  return spawnSync(command, commandArgs, {
    cwd,
    encoding: "utf8",
    timeout: 120000,
    windowsHide: true,
  });
}

export function main(root = ROOT) {
  const errors = validateRepository(root);
  const checked = ["root-package", "changelog", "active-workflow", "runtime-pin", "runtime-tag-pin", "bb-plugin-manifest", "claude-plugin"];
  const optional = [];
  if (root === ROOT) {
    const probe = runOptionalBbCheck(["--version"], root);
    if (!probe.error && probe.status === 0) {
      const pluginDir = path.join(root, "integrations", "bb-plugin");
      const build = runOptionalBbCheck(["plugin", "build"], pluginDir);
      if (build.status !== 0) {
        errors.push(`bb plugin build failed: ${(build.stderr || build.stdout || "").trim().slice(0, 500)}`);
      } else {
        optional.push("bb-plugin-build");
      }
      const publish = runOptionalBbCheck(["plugin", "publish", "--check", "--json"], pluginDir);
      if (publish.status !== 0) {
        errors.push(`bb plugin publish --check failed: ${(publish.stderr || publish.stdout || "").trim().slice(0, 500)}`);
      } else {
        optional.push("bb-plugin-publish-check");
      }
    } else {
      optional.push("bb-cli-skipped");
    }
  }
  const report = { ok: errors.length === 0, checked, optional, errors };
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
