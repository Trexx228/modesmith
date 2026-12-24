#!/usr/bin/env node
// Checksums for the OpenCode plugin files fetched by install.mjs and helper.js
// self-update. The manifest is committed next to the plugin and fetched from the
// same pinned release ref; downloaded files that do not match are rejected.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PLUGIN_DIR = path.join(ROOT, "integrations", "opencode-plugin");
export const PLUGIN_FILES = [
  "plugin.toml",
  "init.js",
  "helper.js",
  "server.mjs",
  "tui.mjs",
  "package.json",
  "skills/modesmith-router/SKILL.md",
];

export function computePluginChecksums(dir = PLUGIN_DIR) {
  const files = {};
  for (const rel of PLUGIN_FILES) {
    const file = path.join(dir, ...rel.split("/"));
    const data = fs.readFileSync(file);
    files[rel] = createHash("sha256").update(data).digest("hex");
  }
  return { schemaVersion: 1, algorithm: "sha256", files };
}

export function verifyChecksumsText(checksumsText, filesByRel) {
  let manifest;
  try {
    manifest = JSON.parse(checksumsText);
  } catch (error) {
    return { ok: false, errors: [`checksums.json is not valid JSON: ${error.message}`] };
  }
  const errors = [];
  if (manifest?.schemaVersion !== 1) errors.push("checksums.json: schemaVersion must be 1");
  if (manifest?.algorithm !== "sha256") errors.push("checksums.json: algorithm must be sha256");
  const expected = manifest?.files && typeof manifest.files === "object" ? manifest.files : {};
  for (const rel of PLUGIN_FILES) {
    const digest = expected[rel];
    if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) {
      errors.push(`checksums.json: missing sha256 for ${rel}`);
      continue;
    }
    if (filesByRel[rel] === undefined) {
      errors.push(`checksums.json: no content supplied for ${rel}`);
      continue;
    }
    const actual = createHash("sha256").update(filesByRel[rel]).digest("hex");
    if (actual !== digest) errors.push(`checksums.json: sha256 mismatch for ${rel}`);
  }
  return { ok: errors.length === 0, errors };
}

export function validatePluginDirChecksums(dir = PLUGIN_DIR) {
  const checksumsFile = path.join(dir, "checksums.json");
  if (!fs.existsSync(checksumsFile)) return { ok: false, errors: ["checksums.json is missing in the OpenCode plugin directory"] };
  const files = {};
  for (const rel of PLUGIN_FILES) {
    const file = path.join(dir, ...rel.split("/"));
    if (!fs.existsSync(file)) return { ok: false, errors: [`OpenCode plugin file is missing: ${rel}`] };
    files[rel] = fs.readFileSync(file);
  }
  const result = verifyChecksumsText(fs.readFileSync(checksumsFile, "utf8"), files);
  return { ok: result.ok, errors: result.errors, checked: PLUGIN_FILES.length };
}

export function validatePluginChecksums(root = ROOT) {
  return validatePluginDirChecksums(path.join(root, "integrations", "opencode-plugin"));
}

function main() {
  const write = process.argv.includes("--write");
  if (write) {
    const manifest = computePluginChecksums(PLUGIN_DIR);
    fs.writeFileSync(path.join(PLUGIN_DIR, "checksums.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({ ok: true, written: "integrations/opencode-plugin/checksums.json", files: PLUGIN_FILES.length }, null, 2));
    return;
  }
  const result = validatePluginChecksums(ROOT);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
