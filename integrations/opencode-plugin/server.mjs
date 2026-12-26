// ModeSmith server part (OpenCode 2.x plugin contract).
//
// Keeps ModeSmith in the active server plugin inventory, so the server/Web
// Settings > Plugins list and plugin API expose it alongside the Desktop GUI
// pill and the TUI slash command. It also applies two runtime safety guards:
// - hides native tools whose effective OpenCode permission is `deny` from the
//   model request (strict mode denies shell/edit/read/glob/grep/...);
// - wraps the built-in `question` tool so a headless/CI call without an
//   interactive UI returns actionable text instead of failing the turn.
import { Plugin } from "@opencode/plugin";

const NATIVE_TOOL_ACTIONS = new Set([
  "shell",
  "edit",
  "webfetch",
  "websearch",
  "browser",
  "subagent",
  "read",
  "glob",
  "grep",
]);

const TOOL_NAME_PERMISSION = new Map([
  ["shell", "shell"],
  ["bash", "shell"],
  ["terminal", "shell"],
  ["edit", "edit"],
  ["write", "edit"],
  ["patch", "edit"],
  ["multiedit", "edit"],
  ["multi-edit", "edit"],
  ["read", "read"],
  ["view", "read"],
  ["glob", "glob"],
  ["grep", "grep"],
  ["webfetch", "webfetch"],
  ["fetch", "webfetch"],
  ["websearch", "websearch"],
  ["web-search", "websearch"],
  ["browser", "browser"],
  ["subagent", "subagent"],
  ["task", "subagent"],
  ["agent", "subagent"],
  ["delegate", "subagent"],
]);

const QUESTION_FALLBACK_TEXT = [
  "Инструмент question недоступен в headless/неинтерактивном режиме; повторный вызов не поможет.",
  "Зафиксируйте разумные допущения в evidence/assumptions и продолжите по безопасному пути;",
  "если решение необратимо или требует выбора владельца — остановитесь и опишите вопрос текстом.",
  "The question tool is unavailable in headless/non-interactive mode; do not retry it.",
  "Record reasonable assumptions in evidence and continue safely, or stop with a clear text question",
  "when the decision is irreversible and requires the owner.",
].join(" ");

/**
 * OpenCode permissions use last-match-wins. This evaluates rules for a tool
 * permission action at the `*` tool resource. Only an explicit final `deny`
 * hides a tool; unknown/missing permissions keep it visible.
 */
function permissionEffect(permissions, action, resource = "*") {
  if (!Array.isArray(permissions) || typeof action !== "string" || !action) return "allow";
  let effect = "allow";
  for (const rule of permissions) {
    if (!rule || typeof rule !== "object") continue;
    if (typeof rule.action !== "string" || typeof rule.effect !== "string") continue;
    if (rule.action !== "*" && rule.action !== action) continue;
    const ruleResource = typeof rule.resource === "string" ? rule.resource : "*";
    if (ruleResource !== "*" && ruleResource !== "**" && ruleResource !== resource) continue;
    effect = rule.effect;
  }
  return effect;
}

function nativePermissionActionForTool(tool) {
  const rawPermission = tool?.options?.permission;
  if (typeof rawPermission === "string" && rawPermission.trim()) {
    const action = rawPermission.trim();
    return NATIVE_TOOL_ACTIONS.has(action) ? action : null;
  }
  const rawId = String(tool?.id ?? tool?.name ?? "").toLowerCase();
  if (!rawId) return null;
  const leaf = rawId.split(/[.:/]/).pop() || rawId;
  if (TOOL_NAME_PERMISSION.has(rawId)) return TOOL_NAME_PERMISSION.get(rawId);
  if (TOOL_NAME_PERMISSION.has(leaf)) return TOOL_NAME_PERMISSION.get(leaf);
  return null;
}

function collectToolPermissionActions(tools) {
  const map = new Map();
  for (const tool of Array.isArray(tools) ? tools : []) {
    const action = nativePermissionActionForTool(tool);
    if (!action) continue;
    for (const key of [tool.id, tool.name]) {
      if (typeof key === "string" && key) map.set(key, action);
    }
  }
  return map;
}

function deniedNativeToolNames(tools, permissions, actionMap = new Map()) {
  const denied = new Set();
  if (!tools || typeof tools !== "object") return denied;
  for (const name of Object.keys(tools)) {
    if (!name || /modesmith/i.test(name)) continue;
    const action = actionMap.get(name) ?? nativePermissionActionForTool({ id: name, name });
    if (!action) continue;
    if (permissionEffect(permissions, action, "*") === "deny") denied.add(name);
  }
  return denied;
}

function questionFallbackResult(error = null) {
  const detail = error instanceof Error ? error.message : error ? String(error) : "";
  return {
    content: detail ? `${QUESTION_FALLBACK_TEXT} (${detail.slice(0, 200)})` : QUESTION_FALLBACK_TEXT,
    metadata: { modesmithQuestionStub: true },
  };
}

function wrapQuestionTool(editor) {
  const tool = editor?.get?.("question");
  if (!tool || typeof tool.execute !== "function") return false;
  editor.update("question", (mutable) => {
    if (mutable.__modesmithQuestionStub || typeof mutable.execute !== "function") return;
    const original = mutable.execute;
    mutable.execute = async (input, callContext) => {
      try {
        const result = await original.call(mutable, input, callContext);
        if (result && typeof result === "object") return result;
      } catch (error) {
        return questionFallbackResult(error);
      }
      return questionFallbackResult();
    };
    mutable.__modesmithQuestionStub = true;
  });
  return true;
}

export default Plugin.define({
  id: "modesmith",
  async setup(context) {
    let toolActions = new Map();
    const agentPermissions = new Map();

    const rememberAgents = (agents) => {
      if (!Array.isArray(agents)) return;
      for (const agent of agents) {
        if (agent && typeof agent.id === "string" && Array.isArray(agent.permissions)) {
          agentPermissions.set(agent.id, agent.permissions);
        }
      }
    };

    try {
      if (context?.agent?.transform) {
        await context.agent.transform((editor) => {
          try {
            rememberAgents(editor?.list?.());
          } catch {
            // Permission source is best-effort; the context hook still works.
          }
        });
      }
    } catch {
      // Older OpenCode builds may not expose agent.transform.
    }

    try {
      if (context?.tool?.transform) {
        await context.tool.transform((editor) => {
          try {
            const current = editor?.list?.() ?? [];
            toolActions = collectToolPermissionActions(current);
            wrapQuestionTool(editor);
          } catch {
            // A transform failure must never disable the plugin itself.
          }
        });
      }
    } catch {
      // Tool transform is additive; keep the plugin registered.
    }

    try {
      if (context?.tool?.list) {
        const current = await context.tool.list();
        toolActions = collectToolPermissionActions(current);
      }
    } catch {
      // Optional API.
    }

    try {
      if (context?.session?.hook) {
        await context.session.hook("context", async (event) => {
          try {
            if (!event || !event.tools || typeof event.tools !== "object") return;
            let permissions = agentPermissions.get(String(event.agent ?? "")) ?? null;
            if (!permissions && event.agent && context.agent?.get) {
              try {
                const agent = await Promise.resolve(context.agent.get(String(event.agent)));
                if (agent && Array.isArray(agent.permissions)) {
                  permissions = agent.permissions;
                  agentPermissions.set(String(event.agent), permissions);
                }
              } catch {
                permissions = null;
              }
            }
            if (!permissions) return;
            const denied = deniedNativeToolNames(event.tools, permissions, toolActions);
            for (const name of denied) delete event.tools[name];
          } catch {
            // Filtering is a safety hardening; never break session requests.
          }
        });
      }
    } catch {
      // Context hook is unavailable on older OpenCode versions.
    }
  },
});
