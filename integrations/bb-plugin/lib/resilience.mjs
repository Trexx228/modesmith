import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** @param {unknown} error */
export function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Resolve a required runtime root without letting bootstrap failures stop the
 * host plugin from loading. The caller gets a fallback path plus the error text
 * so it can register diagnostics and degrade instead of failing.
 * @template T
 * @param {() => Promise<T> | T} resolve
 * @param {T} fallback
 * @returns {Promise<{ root: T, error: string }>}
 */
export async function safeResolveRoot(resolve, fallback) {
  try {
    return { root: await resolve(), error: "" };
  } catch (error) {
    return { root: fallback, error: errorMessage(error) };
  }
}

/** @param {Record<string, unknown>} entry */
export function writeBbPluginHealth(entry) {
  try {
    const dir = path.join(os.homedir(), ".modesmith");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "bb-plugin-health.json");
    const tmp = path.join(dir, `.bb-plugin-health.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
    const payload = `${JSON.stringify({
      schemaVersion: 1,
      ...entry,
      at: new Date().toISOString(),
    }, null, 2)}\n`;
    try {
      fs.writeFileSync(tmp, payload, "utf8");
      try {
        fs.renameSync(tmp, file);
      } catch {
        fs.rmSync(file, { force: true });
        fs.renameSync(tmp, file);
      }
    } finally {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // Temp cleanup is best-effort.
      }
    }
  } catch {
    // Diagnostics must never break plugin loading.
  }
}
