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
const MAX_TASK_FILE_BYTES = 512 * 1024;
const MAX_TASK_FILES = 500;
const MAX_REQUESTS_PER_TASK = 200;

function clampText(value, limit) {
  return typeof value === "string" && value.length > limit ? value.slice(0, limit) : value;
}

function clampDetails(details) {
  if (!details || typeof details !== "object" || Array.isArray(details)) return null;
  return {
    ...details,
    ...(details.summary !== undefined ? { summary: clampText(details.summary, 2000) } : {}),
    ...(details.diff !== undefined ? { diff: clampText(details.diff, 20000) } : {}),
    ...(Array.isArray(details.targets)
      ? { targets: details.targets.slice(0, 50).map((item) => clampText(String(item), 500)) }
      : {}),
  };
}

function readTaskFileSafe(tasksDir, name) {
  const file = path.join(tasksDir, name);
  let lstat;
  try {
    lstat = fs.lstatSync(file);
  } catch {
    return null;
  }
  if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > MAX_TASK_FILE_BYTES) return null;
  const nf = fs.constants.O_NOFOLLOW ?? 0;
  let fd = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | nf);
    const fstat = fs.fstatSync(fd);
    if (!fstat.isFile() || fstat.size > MAX_TASK_FILE_BYTES) return null;
    const real = fs.realpathSync(file);
    if (!(real === tasksDir || real.startsWith(`${tasksDir}${path.sep}`))) return null;
    const data = JSON.parse(fs.readFileSync(fd, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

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
      let tasksDirOk = false;
      try {
        const dirStat = fs.lstatSync(tasksDir);
        tasksDirOk = dirStat.isDirectory() && !dirStat.isSymbolicLink() && fs.realpathSync(tasksDir) === tasksDir;
      } catch {
        tasksDirOk = false;
      }
      if (tasksDirOk) {
        const taskFiles = fs.readdirSync(tasksDir).filter((name) => name.endsWith(".json")).sort().slice(0, MAX_TASK_FILES);
        for (const name of taskFiles) {
          try {
            const task = readTaskFileSafe(tasksDir, name);
            if (!task || !Array.isArray(task.approvalRequests)) continue;
            for (const request of task.approvalRequests.slice(0, MAX_REQUESTS_PER_TASK)) {
              if (!request || request.resolvedAt || request.cancelledAt) continue;
              pending.push({
                directory: canonical,
                projectId,
                projectName,
                taskId: task.id ?? name.slice(0, -5),
                project: task.project ?? "",
                requestId: request.id,
                action: request.action,
                scope: clampText(request.scope, 2000),
                note: request.note ? clampText(request.note, 2000) : null,
                details: clampDetails(request.details),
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
