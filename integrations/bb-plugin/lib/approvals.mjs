import fs from "node:fs";
import path from "node:path";

/** @typedef {{ directory: string, projectId: string, projectName: string, kind?: string }} WorkspaceRoot */
/** @typedef {{ id?: string, name?: string, sources?: Array<{ path?: string }>, threads?: Array<{ environmentPath?: string | null }> }} ProjectLike */

/**
 * Collect local project sources and thread/worktree paths from the BB SDK
 * projects payload (`projects.list` or `projects.sidebarBootstrap`).
 *
 * @param {unknown} payload
 * @returns {WorkspaceRoot[]}
 */
export function extractWorkspaceRoots(payload) {
  /** @type {ProjectLike[]} */
  const projects = [];
  if (Array.isArray(payload)) {
    projects.push(...payload);
  } else if (payload && typeof payload === "object") {
    const value = /** @type {{ projects?: unknown, personalProject?: unknown }} */ (payload);
    if (Array.isArray(value.projects)) projects.push(...value.projects);
    if (value.personalProject && typeof value.personalProject === "object") {
      projects.push(/** @type {ProjectLike} */ (value.personalProject));
    }
  }

  /** @type {WorkspaceRoot[]} */
  const roots = [];
  const seen = new Set();

  /** @param {unknown} candidate @param {string} projectId @param {string} projectName @param {string} kind */
  const add = (candidate, projectId, projectName, kind) => {
    if (typeof candidate !== "string" || !candidate.trim()) return;
    const resolved = path.resolve(candidate.trim());
    let canonical = resolved;
    try {
      canonical = fs.realpathSync(resolved);
    } catch {
      // Keep the resolved path for later per-root error reporting.
    }
    const key = pathKey(canonical);
    if (seen.has(key)) return;
    seen.add(key);
    roots.push({ directory: canonical, projectId, projectName, kind });
  };

  for (const project of projects) {
    if (!project || typeof project !== "object") continue;
    const projectId = typeof project.id === "string" ? project.id : "";
    const projectName = typeof project.name === "string" ? project.name : "";
    if (Array.isArray(project.sources)) {
      for (const source of project.sources) add(source?.path, projectId, projectName, "source");
    }
    if (Array.isArray(project.threads)) {
      for (const thread of project.threads) add(thread?.environmentPath, projectId, projectName, "worktree");
    }
  }
  return roots;
}

/**
 * Whether the directory looks like a workspace where ModeSmith is enabled
 * (has `.agent/modes` state: profile, policy, project marker, tasks, ...).
 *
 * @param {string} directory
 * @returns {boolean}
 */
export function isModesmithWorkspace(directory) {
  try {
    return fs.statSync(path.join(directory, ".agent", "modes")).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Aggregate pending approval requests across several project/workspace roots.
 * A broken or missing root never hides requests from the other roots.
 *
 * @param {Array<string | Partial<WorkspaceRoot>>} roots
 * @param {{ requireEnabled?: boolean, maxRoots?: number }} [options]
 * @returns {{ ok: boolean, pending: any[], paths: any[], errors: Array<{ directory: string, error: string }>, error?: string }}
 */
export function collectPendingApprovals(roots, { requireEnabled = true, maxRoots = 500 } = {}) {
  const inputs = Array.isArray(roots) ? roots.slice(0, maxRoots) : [];
  const pending = [];
  const paths = [];
  const errors = [];
  const seen = new Set();

  for (const input of inputs) {
    const raw = typeof input === "string" ? { directory: input } : input;
    if (!raw || typeof raw.directory !== "string" || !raw.directory.trim()) continue;
    const resolved = path.resolve(raw.directory.trim());
    let canonical = resolved;
    try {
      canonical = fs.realpathSync(resolved);
    } catch {
      // Report the canonicalization failure as a per-root error below.
    }
    const key = pathKey(canonical);
    if (seen.has(key)) continue;
    seen.add(key);
    const projectId = typeof raw.projectId === "string" ? raw.projectId : "";
    const projectName = typeof raw.projectName === "string" ? raw.projectName : "";

    try {
      if (!fs.existsSync(canonical) || !fs.statSync(canonical).isDirectory()) {
        throw new Error("Каталог проекта не найден");
      }
      const enabled = isModesmithWorkspace(canonical);
      if (requireEnabled && !enabled) continue;

      const tasksDir = path.join(canonical, ".agent", "modes", "tasks");
      let pendingCount = 0;
      if (fs.existsSync(tasksDir)) {
        const taskFiles = fs.readdirSync(tasksDir).filter((name) => name.endsWith(".json")).sort();
        for (const name of taskFiles) {
          try {
            const task = JSON.parse(fs.readFileSync(path.join(tasksDir, name), "utf8"));
            if (!task || typeof task !== "object" || !Array.isArray(task.approvalRequests)) continue;
            for (const request of task.approvalRequests) {
              if (!request || request.resolvedAt || request.cancelledAt) continue;
              pending.push({
                directory: canonical,
                projectId,
                projectName,
                taskId: task.id ?? name.slice(0, -5),
                project: task.project ?? "",
                requestId: request.id,
                action: request.action,
                scope: request.scope,
                note: request.note ?? null,
                details: request.details ?? null,
                risk: task.route?.risk ?? null,
                mode: task.mode ?? null,
                stage: task.stage ?? null,
                requestedAt: request.requestedAt ?? null,
              });
              pendingCount += 1;
            }
          } catch {
            // A broken task file must not hide pending requests from other tasks/roots.
          }
        }
      }
      paths.push({
        directory: canonical,
        projectId,
        projectName,
        enabled,
        pendingCount,
      });
    } catch (error) {
      errors.push({
        directory: canonical,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  pending.sort((a, b) => String(a.requestedAt ?? "").localeCompare(String(b.requestedAt ?? "")));
  const ok = errors.length === 0 || paths.length > 0;
  return {
    ok,
    pending,
    paths,
    errors,
    ...(ok ? {} : { error: errors.map((item) => `${item.directory}: ${item.error}`).join("; ") }),
  };
}

/** @param {string} directory */
function pathKey(directory) {
  return process.platform === "win32" ? directory.toLowerCase() : directory;
}
