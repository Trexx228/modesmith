import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RUNTIME_TAG = "bb-plugin/v0.1.21";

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
 * ci/github-actions.yml must stay byte-identical (modulo EOL) to the active workflow.
 * @param {string} mirrorText
 * @param {string} activeText
 * @returns {string[]}
 */
export function validateWorkflowSyncFiles(mirrorText, activeText) {
  const normalize = (value) => String(value).replace(/\r\n/g, "\n");
  return normalize(mirrorText) === normalize(activeText)
    ? []
    : ["ci/github-actions.yml and .github/workflows/ci.yml are out of sync"];
}

/**
 * Runtime bootstrap pin must be identical in all three adapters.
 * @param {Record<string, string>} contents
 * @param {string} [expectedTag]
 * @returns {string[]}
 */
export function validateRuntimePinContents(contents, expectedTag = RUNTIME_TAG) {
  const errors = [];
  for (const [name, content] of Object.entries(contents)) {
    if (!String(content).includes(`|| "${expectedTag}"`)) {
      errors.push(`${name} must pin runtime bootstrap to ${expectedTag}`);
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

export function validateRepository(root = ROOT) {
  const errors = [];
  const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  errors.push(...validateRootPackage(rootPkg));

  const mirror = fs.readFileSync(path.join(root, "ci", "github-actions.yml"), "utf8");
  const active = fs.readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8");
  errors.push(...validateWorkflowSyncFiles(mirror, active));

  const pinFiles = [
    "integrations/opencode-plugin/gui-experimental.cjs",
    "integrations/opencode-plugin/install.mjs",
    "integrations/bb-plugin/server.ts",
  ];
  const pinContents = Object.fromEntries(pinFiles.map((file) => [
    file,
    fs.readFileSync(path.join(root, file), "utf8"),
  ]));
  errors.push(...validateRuntimePinContents(pinContents));

  const pluginDir = path.join(root, "integrations", "bb-plugin");
  const pluginPkg = JSON.parse(fs.readFileSync(path.join(pluginDir, "package.json"), "utf8"));
  const pluginLock = JSON.parse(fs.readFileSync(path.join(pluginDir, "package-lock.json"), "utf8"));
  const iconRelative = String(pluginPkg?.bb?.branding?.icon ?? "").replace(/^\.\//, "");
  errors.push(...validateBbPluginManifest(pluginPkg, pluginLock, {
    hasOverview: fs.existsSync(path.join(pluginDir, "PLUGIN_OVERVIEW.md")),
    hasIcon: Boolean(iconRelative) && fs.existsSync(path.join(pluginDir, iconRelative)),
  }));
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
  const checked = ["root-package", "workflow-sync", "runtime-pin", "bb-plugin-manifest"];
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
