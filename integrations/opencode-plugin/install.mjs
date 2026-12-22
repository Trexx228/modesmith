#!/usr/bin/env node
// Install the ModeSmith OpenCode Desktop plugin into OpenCode's local plugin folder.
// Copies gui-experimental.cjs and writes config.json with this ModeSmith checkout root.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

function flag(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node install.mjs [--root <modesmith-root>] [--target <plugin-dir>] [--dry-run]");
  process.exit(0);
}

const root = path.resolve(flag("--root") || path.resolve(HERE, "..", ".."));
if (!fs.existsSync(path.join(root, "src", "cli.mjs"))) {
  console.error(`ModeSmith root not found: ${root}`);
  process.exit(1);
}

const target = path.resolve(
  flag("--target") || path.join(os.homedir(), ".config", "opencode", "plugins", "modesmith"),
);
const dryRun = args.includes("--dry-run");
const source = path.join(HERE, "gui-experimental.cjs");

if (!fs.existsSync(source)) {
  console.error(`Plugin source not found: ${source}`);
  process.exit(1);
}

console.log(`${dryRun ? "[dry-run] " : ""}install ModeSmith OpenCode plugin`);
console.log(`  source: ${source}`);
console.log(`  target: ${target}`);
console.log(`  root:   ${root}`);

if (!dryRun) {
  fs.mkdirSync(target, { recursive: true });
  fs.copyFileSync(source, path.join(target, "gui-experimental.cjs"));
  fs.copyFileSync(path.join(HERE, "package.json"), path.join(target, "package.json"));
  fs.writeFileSync(path.join(target, "config.json"), `${JSON.stringify({ root }, null, 2)}\n`, "utf8");
  // The plugin bundle runs in Electron's main process without __dirname; keep a stable root marker.
  const markerDir = path.join(os.homedir(), ".modesmith");
  fs.mkdirSync(markerDir, { recursive: true });
  fs.writeFileSync(path.join(markerDir, "opencode-plugin.json"), `${JSON.stringify({ root, target }, null, 2)}\n`, "utf8");
}

console.log(`${dryRun ? "[dry-run] " : ""}done. Restart OpenCode (or run 'opencode reload') to load the plugin.`);
