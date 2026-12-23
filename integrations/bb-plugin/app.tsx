import { useCallback, useEffect, useRef, useState } from "react";
import { definePluginApp, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";

type BadgeTone = "ok" | "warn" | "muted" | "error";
type TabId = "project" | "approvals" | "diagnostics";

const ACTION_LABELS: Record<string, string> = {
  write: "Запись файлов",
  "local-exec": "Запуск команды",
  transition: "Переход в режим",
  publish: "Публикация",
  deploy: "Деплой",
};

const TASK_STATUS_LABELS: Record<string, string> = {
  active: "В работе",
  completed: "Завершена",
  blocked: "Заблокирована",
  needs_clarification: "Нужно уточнение",
};

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function actionLabel(action: unknown): string {
  const value = String(action ?? "");
  return ACTION_LABELS[value] ?? (value || "Действие");
}

function taskStatusLabel(status: unknown): string {
  const value = String(status ?? "");
  return TASK_STATUS_LABELS[value] ?? (value || "—");
}

function formatTime(value: unknown): string {
  const raw = String(value ?? "");
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function Badge({ tone, children }: { tone: BadgeTone; children: any }) {
  const toneClass = tone === "ok"
    ? "border-cyan-400/50 bg-cyan-400/10 text-cyan-200"
    : tone === "warn"
      ? "border-amber-400/50 bg-amber-400/10 text-amber-200"
      : tone === "error"
        ? "border-red-400/50 bg-red-400/10 text-red-200"
        : "border-border bg-transparent text-muted-foreground";
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none ${toneClass}`}>
      {children}
    </span>
  );
}

function ActionButton({
  children,
  onClick,
  disabled = false,
  tone = "default",
}: {
  children: any;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "primary" | "danger";
}) {
  const toneClass = tone === "primary"
    ? "border-cyan-400/50 bg-cyan-400/10 text-cyan-100"
    : tone === "danger"
      ? "border-red-400/40 text-red-200"
      : "border-border";
  return (
    <button
      type="button"
      className={`shrink-0 rounded border px-2 py-0.5 text-[11px] leading-tight transition-colors disabled:opacity-50 ${toneClass}`}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function HealthRow({
  ok,
  title,
  detail,
  action,
}: {
  ok: boolean;
  title: string;
  detail: string;
  action?: any;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          aria-hidden="true"
          className={`inline-block size-1.5 shrink-0 rounded-full ${ok ? "bg-cyan-300" : "bg-amber-400"}`}
        />
        <span className="shrink-0 text-xs font-medium">{title}</span>
        <span className="min-w-0 truncate text-[11px] text-muted-foreground">{detail}</span>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

function ProjectTasks({ overview }: { overview: any }) {
  const tasks = Array.isArray(overview?.tasks) ? overview.tasks : [];
  const active = overview?.activeTask;
  const otherTasks = active ? tasks.filter((task: any) => task?.id !== active.id) : tasks;
  return (
    <div className="space-y-1.5 border-t pt-2">
      {active ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border px-2 py-1.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-medium">{active.route?.modeTitle ?? active.mode ?? "Задача"}</span>
              <span className="text-[11px] text-muted-foreground">этап: {active.route?.stageTitle ?? active.stage ?? "—"}</span>
              <Badge tone="ok">{taskStatusLabel(active.status)}</Badge>
            </div>
            <div className="text-[11px] text-muted-foreground">
              {`задача ${active.id}`}
              {Array.isArray(active.requiredSkills) && active.requiredSkills.length > 0
                ? ` · скиллы ${Array.isArray(active.loadedSkills) ? active.loadedSkills.length : 0}/${active.requiredSkills.length}`
                : ""}
            </div>
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">Активных задач нет.</p>
      )}
      {otherTasks.length > 0 ? (
        <details className="text-[11px] text-muted-foreground">
          <summary className="cursor-pointer select-none">Последние задачи: {otherTasks.length}</summary>
          <div className="mt-1 space-y-0.5">
            {otherTasks.slice(0, 8).map((task: any) => (
              <div key={String(task.id)} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  <span className="text-foreground">{task.mode ?? "—"}</span>
                  {` · ${task.stage ?? "—"} · ${task.id}`}
                </span>
                <span className="shrink-0">{taskStatusLabel(task.status)}</span>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function ApprovalsPanel({
  onChanged,
  onCountChange,
}: {
  onChanged?: () => void;
  onCountChange?: (count: number) => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionKey, setActionKey] = useState<string | null>(null);
  const refreshing = useRef(0);

  const refresh = useCallback(() => {
    const seq = ++refreshing.current;
    setBusy(true);
    return rpc.call("modesmith_pending", null).then(
      (response) => {
        if (seq !== refreshing.current) return;
        setResult(response);
        const count = Array.isArray(response?.pending) ? response.pending.length : 0;
        onCountChange?.(count);
        setError(response?.ok ? null : response?.error ?? "Не удалось получить список запросов");
      },
      (cause) => {
        if (seq !== refreshing.current) return;
        setError(errorMessage(cause));
      },
    ).finally(() => {
      if (seq === refreshing.current) setBusy(false);
    });
  }, [rpc, onCountChange]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 10000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const runAction = (kind: "approve" | "reject", item: any, key: string) => {
    if (actionKey) return;
    setActionKey(`${kind}:${key}`);
    setError(null);
    const payload = {
      directory: String(item.directory),
      taskId: String(item.taskId),
      requestId: String(item.requestId),
    };
    const action = kind === "approve"
      ? rpc.call("modesmith_approve", payload)
      : rpc.call("modesmith_reject", payload);
    action.then(
      (response: any) => {
        if (!response?.ok) {
          setError(response?.error ?? (kind === "approve" ? "Не удалось подтвердить запрос" : "Не удалось отклонить запрос"));
        }
        refresh();
        onChanged?.();
      },
      (cause: unknown) => setError(errorMessage(cause)),
    ).finally(() => setActionKey(null));
  };

  const pending = Array.isArray(result?.pending) ? result.pending : [];
  const roots = Array.isArray(result?.paths) ? result.paths : [];
  const rootErrors = Array.isArray(result?.errors) ? result.errors : [];
  const groups: Array<{ directory: string; projectName: string; items: any[] }> = [];
  const byDirectory = new Map<string, { directory: string; projectName: string; items: any[] }>();
  for (const item of pending) {
    const directory = String(item.directory ?? "");
    let group = byDirectory.get(directory);
    if (!group) {
      group = { directory, projectName: String(item.projectName ?? ""), items: [] };
      byDirectory.set(directory, group);
      groups.push(group);
    }
    group.items.push(item);
  }

  return (
    <section className="space-y-2 rounded border p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium">Запросы на подтверждение</span>
        <ActionButton onClick={refresh} disabled={busy}>{busy ? "Обновление…" : "Обновить"}</ActionButton>
      </div>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      {result === null ? <p className="text-[11px] text-muted-foreground">Загрузка…</p> : null}
      {result?.ok && pending.length === 0 ? (
        <div className="space-y-1">
          <p className="text-xs">Подтверждений не требуется.</p>
          {roots.length > 0 ? (
            <details className="text-[11px] text-muted-foreground">
              <summary className="cursor-pointer select-none">Проверено проектов: {roots.length} · показать проекты</summary>
              <div className="mt-1 space-y-0.5">
                {roots.map((root: any) => (
                  <div key={String(root.directory)} className="break-all">
                    {root.projectName ? `${root.projectName} · ` : ""}{root.directory}
                  </div>
                ))}
              </div>
            </details>
          ) : (
            <p className="text-[11px] text-muted-foreground">Проекты с ModeSmith не найдены.</p>
          )}
        </div>
      ) : null}
      {pending.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-medium">Ожидают подтверждения: {pending.length}</p>
          {groups.map((group) => (
            <div key={group.directory} className="space-y-1.5">
              <div className="text-[11px] font-medium">{group.projectName || group.directory}</div>
              {group.items.map((item: any) => {
                const key = `${item.directory}:${item.taskId}:${item.requestId}`;
                const scope = String(item.scope ?? "");
                const meta = [
                  item.project ? `проект ${item.project}` : "",
                  `задача ${item.taskId}`,
                  formatTime(item.requestedAt),
                ].filter(Boolean).join(" · ");
                return (
                  <div key={key} className="space-y-1.5 rounded border px-2 py-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-xs font-medium">{actionLabel(item.action)}</span>
                      <code className="min-w-0 rounded bg-muted px-1 py-0.5 text-[11px] break-all">{scope}</code>
                    </div>
                    {item.note ? <div className="text-[11px] text-muted-foreground">{String(item.note)}</div> : null}
                    {meta ? <div className="text-[11px] text-muted-foreground">{meta}</div> : null}
                    <div className="flex flex-wrap gap-1.5">
                      <ActionButton
                        tone="primary"
                        disabled={actionKey !== null}
                        onClick={() => runAction("approve", item, key)}
                      >
                        {actionKey === `approve:${key}` ? "Подтверждаю…" : "Подтвердить"}
                      </ActionButton>
                      <ActionButton
                        tone="danger"
                        disabled={actionKey !== null}
                        onClick={() => runAction("reject", item, key)}
                      >
                        {actionKey === `reject:${key}` ? "Отклоняю…" : "Отклонить"}
                      </ActionButton>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
      {rootErrors.length > 0 ? (
        <details className="text-[11px] text-amber-500">
          <summary className="cursor-pointer select-none">Не удалось проверить проектов: {rootErrors.length}</summary>
          <div className="mt-1 space-y-0.5">
            {rootErrors.map((item: any) => (
              <div key={String(item.directory)} className="break-all">{item.directory}: {item.error}</div>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}

function StatusPage() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<any>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [workspaceErrors, setWorkspaceErrors] = useState<any[]>([]);
  const [workspacesLoaded, setWorkspacesLoaded] = useState(false);
  const [selectedDir, setSelectedDir] = useState("");
  const [overview, setOverview] = useState<any>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("project");
  const [pendingCount, setPendingCount] = useState(0);

  const loadStatus = useCallback(() => {
    setActionBusy((current) => current ?? "status");
    return rpc.call("modesmith_status", null).then(
      (value) => {
        setData(value);
        setStatusError(null);
      },
      (cause) => setStatusError(errorMessage(cause)),
    ).finally(() => {
      setActionBusy((current) => current === "status" ? null : current);
    });
  }, [rpc]);

  const loadWorkspaces = useCallback(() => {
    return rpc.call("modesmith_workspaces", null).then(
      (response) => {
        const list = Array.isArray(response?.workspaces) ? response.workspaces : [];
        setWorkspaces(list);
        setWorkspaceErrors(Array.isArray(response?.errors) ? response.errors : []);
        setWorkspacesLoaded(true);
        if (response?.ok === false && response?.error) setStatusError(response.error);
        setSelectedDir((current) => {
          if (current && list.some((item: any) => item.directory === current)) return current;
          return list.find((item: any) => item.enabled)?.directory ?? list[0]?.directory ?? "";
        });
      },
      (cause) => {
        setWorkspacesLoaded(true);
        setStatusError(errorMessage(cause));
      },
    );
  }, [rpc]);

  const loadOverview = useCallback((directory: string) => {
    if (!directory) {
      setOverview(null);
      setOverviewError(null);
      return Promise.resolve();
    }
    setOverviewLoading(true);
    setOverviewError(null);
    return rpc.call("modesmith_project_overview", { directory }).then(
      (value) => {
        setOverview(value);
        if (value?.ok === false && value?.error) setOverviewError(value.error);
      },
      (cause) => {
        setOverview(null);
        setOverviewError(errorMessage(cause));
      },
    ).finally(() => setOverviewLoading(false));
  }, [rpc]);

  useEffect(() => {
    loadStatus();
    loadWorkspaces();
  }, [loadStatus, loadWorkspaces]);

  useEffect(() => {
    if (selectedDir) loadOverview(selectedDir);
  }, [selectedDir, loadOverview]);

  const refreshAll = () => {
    setNotice(null);
    loadStatus();
    loadWorkspaces();
    if (selectedDir) loadOverview(selectedDir);
  };

  const update = (patch: { enabled?: boolean; strict?: boolean }) => {
    if (actionBusy) return;
    setActionBusy("settings");
    setNotice(null);
    rpc.call("modesmith_update_settings", patch).then(
      (value) => {
        setData(value);
        setStatusError(null);
      },
      (cause) => setStatusError(errorMessage(cause)),
    ).finally(() => setActionBusy(null));
  };

  const connect = () => {
    if (actionBusy) return;
    setActionBusy("connect");
    setNotice(null);
    rpc.call("modesmith_connect", { strict: Boolean(data?.strictSetting) }).then(
      (value) => {
        setData(value);
        setStatusError(null);
        if (value?.ok === false) setStatusError(value?.error ?? "Не удалось подключить OpenCode MCP");
        else setNotice("MCP подключён. Новые треды OpenCode подхватят настройки.");
      },
      (cause) => setStatusError(errorMessage(cause)),
    ).finally(() => setActionBusy(null));
  };

  const initProfile = () => {
    if (actionBusy || !selectedDir) return;
    setActionBusy("profile");
    setNotice(null);
    setOverviewError(null);
    rpc.call("modesmith_init_profile", { directory: selectedDir }).then(
      (result: any) => {
        if (result?.ok === false) {
          setOverviewError(result.error ?? "Не удалось создать профиль проекта");
          return;
        }
        setNotice("Профиль проекта создан.");
        loadWorkspaces();
        loadOverview(selectedDir);
      },
      (cause) => setOverviewError(errorMessage(cause)),
    ).finally(() => setActionBusy(null));
  };

  const syncSkills = () => {
    if (actionBusy) return;
    setActionBusy("skills");
    setNotice(null);
    rpc.call("modesmith_sync_skills", null).then(
      (result: any) => {
        if (result?.ok === false) {
          setStatusError(result.error ?? "Не все скиллы удалось синхронизировать");
          return;
        }
        setNotice("Скиллы синхронизированы.");
        loadStatus();
      },
      (cause) => setStatusError(errorMessage(cause)),
    ).finally(() => setActionBusy(null));
  };

  const enabled = Boolean(data?.enabled);
  const configured = Boolean(data?.configured);
  const strictSetting = Boolean(data?.strictSetting);
  const status = data?.status ?? {};
  const strictEffective = Boolean(status?.strict?.rulesPresent);
  const skills = status?.skills ?? {};
  const expectedSkills = Array.isArray(skills.expected) ? skills.expected : [];
  const syncedSkills = Array.isArray(skills.synced) ? skills.synced : [];
  const missingSkills = Array.isArray(skills.missing) ? skills.missing : [];
  const heartbeats = Array.isArray(status?.heartbeats) ? status.heartbeats : [];
  const aliveHeartbeats = heartbeats.filter((item: any) => item?.alive).length;
  const warnings = Array.isArray(status?.warnings) ? status.warnings : [];
  const busy = actionBusy !== null;
  const badge = !data
    ? { tone: "muted" as BadgeTone, text: "Загрузка…" }
    : !enabled
      ? { tone: "muted" as BadgeTone, text: "Выключено" }
      : configured
        ? { tone: "ok" as BadgeTone, text: "Активно" }
        : { tone: "warn" as BadgeTone, text: "Не подключено" };
  const doctorErrors = Array.isArray(overview?.doctor?.errors) ? overview.doctor.errors : [];
  const doctorWarnings = Array.isArray(overview?.doctor?.warnings) ? overview.doctor.warnings : [];
  const doctorOk = overview?.doctor ? Boolean(overview.doctor.ok) : true;
  const skillsDetail = expectedSkills.length === 0
    ? "данные недоступны"
    : missingSkills.length > 0
      ? `не хватает ${missingSkills.length} из ${expectedSkills.length}`
      : `${syncedSkills.length} из ${expectedSkills.length} синхронизированы`;
  const mcpDetail = !enabled ? "ModeSmith выключен" : configured ? "подключён" : "не подключён";
  const tabs: Array<{ id: TabId; label: string }> = [
    { id: "project", label: "Проект" },
    { id: "approvals", label: pendingCount > 0 ? `Подтверждения (${pendingCount})` : "Подтверждения" },
    { id: "diagnostics", label: "Диагностика" },
  ];

  return (
    <div
      className="mx-auto flex w-full max-w-4xl flex-col gap-2 overflow-hidden p-3"
      style={{ height: "min(560px, calc(100vh - 150px))", minHeight: "360px" }}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <h1 className="text-base font-semibold leading-none">ModeSmith</h1>
          <Badge tone={badge.tone}>{badge.text}</Badge>
          {enabled && (strictSetting || strictEffective) ? (
            <Badge tone={strictEffective ? "ok" : "warn"}>
              {strictEffective ? "Строгий режим" : "Строгий режим ожидает подключения"}
            </Badge>
          ) : null}
        </div>
        <ActionButton onClick={refreshAll} disabled={busy}>{actionBusy === "status" ? "Обновление…" : "Обновить"}</ActionButton>
      </header>

      {statusError ? <p role="alert" className="text-xs text-destructive">{statusError}</p> : null}
      {notice ? <p role="status" className="text-[11px] text-cyan-200">{notice}</p> : null}

      <section className="space-y-2 rounded border p-2.5">
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <label
            className="flex items-start justify-between gap-2 rounded border px-2 py-1.5"
            title="Агент работает через режимы ModeSmith, планирование и проверки."
          >
            <span className="min-w-0">
              <span className="block text-xs font-medium leading-tight">ModeSmith</span>
              <span className="block text-[11px] leading-tight text-muted-foreground">режимы и проверки агента</span>
            </span>
            <input
              type="checkbox"
              className="mt-0.5 shrink-0"
              checked={enabled}
              disabled={busy || data === null}
              onChange={(event) => update({ enabled: event.target.checked })}
            />
          </label>
          <label
            className="flex items-start justify-between gap-2 rounded border px-2 py-1.5"
            title="Запрещает агенту напрямую запускать shell, редактировать файлы и выходить в сеть в обход ModeSmith."
          >
            <span className="min-w-0">
              <span className="block text-xs font-medium leading-tight">Строгий режим</span>
              <span className="block text-[11px] leading-tight text-muted-foreground">без прямого shell, edit и сети</span>
            </span>
            <input
              type="checkbox"
              className="mt-0.5 shrink-0"
              checked={strictSetting}
              disabled={busy || data === null || !enabled}
              onChange={(event) => update({ strict: event.target.checked })}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>Изменения применяются к новым тредам OpenCode.</span>
          {enabled && !configured ? (
            <ActionButton tone="primary" onClick={connect} disabled={busy}>
              {actionBusy === "connect" ? "Подключение…" : "Подключить MCP"}
            </ActionButton>
          ) : null}
        </div>
      </section>

      <nav className="flex flex-wrap gap-1 rounded border p-1">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`rounded px-2 py-0.5 text-[11px] transition-colors ${tab === item.id ? "bg-muted font-medium text-foreground" : "text-muted-foreground"}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div
        className="min-h-0 flex-1 overflow-y-auto pr-1"
        style={{ scrollbarGutter: "stable" } as any}
      >
      <div className="space-y-2" style={{ display: tab === "project" ? "block" : "none" }}>
        <section className="space-y-2 rounded border p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="shrink-0 text-xs font-medium">Workspace</span>
            {workspaces.length > 0 ? (
              <select
                className="min-w-0 flex-1 rounded border bg-transparent px-1.5 py-0.5 text-xs"
                value={selectedDir}
                onChange={(event) => setSelectedDir(event.target.value)}
              >
                {workspaces.map((workspace: any) => (
                  <option key={String(workspace.directory)} value={String(workspace.directory)}>
                    {`${workspace.projectName || "Без имени"}${workspace.kind === "worktree" ? " (worktree)" : ""} — ${workspace.directory}`}
                  </option>
                ))}
              </select>
            ) : workspacesLoaded ? (
              <span className="text-[11px] text-muted-foreground">Workspace BB не найдены.</span>
            ) : (
              <span className="text-[11px] text-muted-foreground">Загрузка проектов…</span>
            )}
            {overviewLoading ? <span className="text-[11px] text-muted-foreground">Проверяем…</span> : null}
          </div>
          {workspaceErrors.length > 0 ? (
            <details className="text-[11px] text-amber-500">
              <summary className="cursor-pointer select-none">Не удалось проверить проектов: {workspaceErrors.length}</summary>
              <div className="mt-1 space-y-0.5">
                {workspaceErrors.map((item: any) => (
                  <div key={String(item.directory)} className="break-all">{item.directory}: {item.error}</div>
                ))}
              </div>
            </details>
          ) : null}
          {overviewError ? <p role="alert" className="text-xs text-destructive">{overviewError}</p> : null}
          {overview ? (
            <>
              <div className="space-y-1">
                <HealthRow
                  ok={enabled && configured}
                  title="OpenCode MCP"
                  detail={mcpDetail}
                  action={enabled && !configured ? (
                    <ActionButton tone="primary" onClick={connect} disabled={busy}>
                      {actionBusy === "connect" ? "Подключение…" : "Подключить"}
                    </ActionButton>
                  ) : null}
                />
                <HealthRow
                  ok={Boolean(overview.profileExists)}
                  title="Профиль"
                  detail={overview.profileExists ? "создан" : "не найден"}
                  action={!overview.profileExists ? (
                    <ActionButton onClick={initProfile} disabled={busy}>
                      {actionBusy === "profile" ? "Создаём…" : "Создать"}
                    </ActionButton>
                  ) : null}
                />
                <HealthRow
                  ok={missingSkills.length === 0}
                  title="Скиллы"
                  detail={skillsDetail}
                  action={missingSkills.length > 0 ? (
                    <ActionButton onClick={syncSkills} disabled={busy}>
                      {actionBusy === "skills" ? "Синхронизируем…" : "Синхронизировать"}
                    </ActionButton>
                  ) : null}
                />
                {overview.doctor ? (
                  <HealthRow
                    ok={doctorOk}
                    title="Проверка"
                    detail={doctorOk
                      ? (doctorWarnings.length > 0 ? `в порядке, предупреждений: ${doctorWarnings.length}` : "пути и команды в порядке")
                      : `найдено проблем: ${doctorErrors.length + doctorWarnings.length}`}
                    action={!doctorOk ? (
                      <ActionButton onClick={() => loadOverview(selectedDir)} disabled={busy || overviewLoading}>
                        Проверить
                      </ActionButton>
                    ) : null}
                  />
                ) : null}
              </div>
              {overview.doctor && (!doctorOk || doctorErrors.length > 0 || doctorWarnings.length > 0) ? (
                <details className="text-[11px] text-muted-foreground">
                  <summary className="cursor-pointer select-none">Подробности проверки</summary>
                  <div className="mt-1 space-y-0.5">
                    {doctorErrors.map((item: any, index: number) => (
                      <div key={`err-${index}`} className="text-amber-400 break-all">{String(item)}</div>
                    ))}
                    {doctorWarnings.map((item: any, index: number) => (
                      <div key={`warn-${index}`} className="break-all">{String(item)}</div>
                    ))}
                  </div>
                </details>
              ) : null}
              <ProjectTasks overview={overview} />
            </>
          ) : !overviewLoading && workspaces.length > 0 ? (
            <p className="text-[11px] text-muted-foreground">Выберите workspace, чтобы проверить готовность проекта.</p>
          ) : workspacesLoaded && workspaces.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">Откройте проект в BB, чтобы увидеть его готовность.</p>
          ) : null}
        </section>
      </div>

      <div style={{ display: tab === "approvals" ? "block" : "none" }}>
        <ApprovalsPanel
          onCountChange={setPendingCount}
          onChanged={() => { if (selectedDir) loadOverview(selectedDir); }}
        />
      </div>

      <div style={{ display: tab === "diagnostics" ? "block" : "none" }}>
        <section className="space-y-2 rounded border p-2.5 text-[11px] text-muted-foreground">
          <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
            <div>OpenCode MCP: <span className="text-foreground">{configured ? "подключён" : "не подключён"}</span></div>
            <div>
              Строгий режим: <span className="text-foreground">{strictEffective ? "deny-правила активны" : "deny-правила не применены"}</span>
            </div>
            <div>
              Скиллы: <span className="text-foreground">{expectedSkills.length > 0 ? `${syncedSkills.length} из ${expectedSkills.length}` : "нет данных"}</span>
            </div>
            <div>
              MCP-процесс: <span className="text-foreground">{aliveHeartbeats > 0 ? `активен (${aliveHeartbeats})` : "не запущен"}</span>
            </div>
            {overview?.phase ? (
              <div>
                Фаза: <span className="text-foreground">{String(overview.phase.phase ?? "—")}</span>
                {overview.phase.owner ? ` (${String(overview.phase.owner)})` : ""}
              </div>
            ) : null}
            {overview?.sandbox ? (
              <div>
                Sandbox: <span className="text-foreground">{overview.sandbox.backend ? `${overview.sandbox.backend} (${overview.sandbox.isolation})` : "недоступен"}</span>
              </div>
            ) : null}
            {overview?.vault ? (
              <div>
                Vault: <span className="text-foreground">{overview.vault.exists ? "создан" : "не создан"}</span>
              </div>
            ) : null}
            <div className="break-all">Library root: <span className="text-foreground">{String(data?.libraryRoot ?? "—")}</span></div>
          </div>
          {warnings.length > 0 ? (
            <details className="text-amber-400">
              <summary className="cursor-pointer select-none">Предупреждения: {warnings.length}</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {warnings.map((warning: any, index: number) => (
                  <li key={`warning-${index}`} className="break-words">{String(warning)}</li>
                ))}
              </ul>
            </details>
          ) : null}
          <details>
            <summary className="cursor-pointer select-none">Показать JSON для отладки</summary>
            <pre className="mt-1 max-h-64 overflow-auto rounded border p-2 text-[10px]">
              {JSON.stringify({ status: data, project: overview }, null, 2)}
            </pre>
          </details>
        </section>
      </div>
      </div>
    </div>
  );
}

function ComposerToggle() {
  const rpc = useRpc<typeof rpcContract>();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => {
    rpc.call("modesmith_status", null).then(
      (value) => setEnabled(Boolean(value.enabled)),
      () => setEnabled(null),
    );
  }, [rpc]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  const toggle = () => {
    if (busy || enabled === null) return;
    setBusy(true);
    rpc.call("modesmith_update_settings", { enabled: !enabled }).then(
      (value) => setEnabled(Boolean(value.enabled)),
      () => setEnabled(null),
    ).finally(() => setBusy(false));
  };
  const active = enabled === true;
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy || enabled === null}
      aria-pressed={active}
      title={active ? "ModeSmith включён — нажмите, чтобы выключить (новый тред подхватит MCP)" : "ModeSmith выключен — нажмите, чтобы включить"}
      className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors ${active ? "border-cyan-400/50 bg-cyan-400/10 text-cyan-200" : "border-border bg-transparent text-muted-foreground"}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block size-2 rounded-full ${active ? "bg-cyan-300" : "bg-muted-foreground/50"}`}
      />
      <span>ModeSmith</span>
      <span className="tabular-nums">{enabled === null ? "…" : active ? "ON" : "OFF"}</span>
    </button>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "modesmith-status",
    title: "ModeSmith",
    icon: "Route",
    path: "status",
    component: StatusPage,
  });
  app.composer.customize({
    id: "modesmith-toggle",
    actions: [{ id: "toggle", component: ComposerToggle }],
  });
});
