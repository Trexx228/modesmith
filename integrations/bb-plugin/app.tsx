import { useCallback, useEffect, useRef, useState } from "react";
import { definePluginApp, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";

type BadgeTone = "ok" | "warn" | "muted" | "error";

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
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${toneClass}`}>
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
      className={`rounded border px-2.5 py-1 text-xs transition-colors disabled:opacity-50 ${toneClass}`}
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
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2">
        <span
          aria-hidden="true"
          className={`mt-1.5 inline-block size-2 shrink-0 rounded-full ${ok ? "bg-cyan-300" : "bg-amber-400"}`}
        />
        <div className="min-w-0">
          <div className="text-sm font-medium">{title}</div>
          <div className="text-xs text-muted-foreground">{detail}</div>
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

function ProjectTasks({ overview }: { overview: any }) {
  const tasks = Array.isArray(overview?.tasks) ? overview.tasks : [];
  const active = overview?.activeTask;
  return (
    <div className="space-y-2 border-t pt-3">
      <h3 className="text-sm font-medium">Задачи</h3>
      {active ? (
        <div className="space-y-1 rounded border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">{active.route?.modeTitle ?? active.mode ?? "Задача"}</span>
            <Badge tone="ok">{taskStatusLabel(active.status)}</Badge>
          </div>
          <div className="text-xs text-muted-foreground">
            Этап: {active.route?.stageTitle ?? active.stage ?? "—"} · задача {active.id}
          </div>
          {Array.isArray(active.requiredSkills) && active.requiredSkills.length > 0 ? (
            <div className="text-xs text-muted-foreground">
              Скиллы: {Array.isArray(active.loadedSkills) ? active.loadedSkills.length : 0} из {active.requiredSkills.length} загружено
            </div>
          ) : null}
        </div>
      ) : null}
      {tasks.length > 0 ? (
        <div className="space-y-1">
          {tasks.slice(0, 6).map((task: any) => (
            <div key={String(task.id)} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate text-muted-foreground">
                <span className="text-foreground">{task.mode ?? "—"}</span>
                {` · ${task.stage ?? "—"} · ${task.id}`}
              </span>
              <span className="shrink-0 text-muted-foreground">{taskStatusLabel(task.status)}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Задач пока нет.</p>
      )}
    </div>
  );
}

function ApprovalsPanel({ onChanged }: { onChanged?: () => void }) {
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
        setError(response?.ok ? null : response?.error ?? "Не удалось получить список запросов");
      },
      (cause) => {
        if (seq !== refreshing.current) return;
        setError(errorMessage(cause));
      },
    ).finally(() => {
      if (seq === refreshing.current) setBusy(false);
    });
  }, [rpc]);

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
    <section className="space-y-3 rounded border p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Запросы на подтверждение</h2>
        <ActionButton onClick={refresh} disabled={busy}>{busy ? "Обновление…" : "Обновить"}</ActionButton>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {result === null ? <p className="text-xs text-muted-foreground">Загрузка…</p> : null}
      {result?.ok && pending.length === 0 ? (
        <div className="space-y-1">
          <p className="text-sm">Подтверждений не требуется.</p>
          {roots.length > 0 ? (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer select-none">Проверено проектов: {roots.length} · показать проекты</summary>
              <div className="mt-2 space-y-1">
                {roots.map((root: any) => (
                  <div key={String(root.directory)} className="break-all">
                    {root.projectName ? `${root.projectName} · ` : ""}{root.directory}
                  </div>
                ))}
              </div>
            </details>
          ) : (
            <p className="text-xs text-muted-foreground">Проекты с ModeSmith не найдены.</p>
          )}
        </div>
      ) : null}
      {pending.length > 0 ? (
        <div className="space-y-3">
          <p className="text-sm font-medium">Ожидают подтверждения: {pending.length}</p>
          {groups.map((group) => (
            <div key={group.directory} className="space-y-2">
              <div className="text-xs font-medium">{group.projectName || "Проект"}</div>
              {group.projectName ? (
                <div className="text-[11px] text-muted-foreground break-all">{group.directory}</div>
              ) : null}
              {group.items.map((item: any) => {
                const key = `${item.directory}:${item.taskId}:${item.requestId}`;
                const scope = String(item.scope ?? "");
                const meta = [
                  item.project ? `проект ${item.project}` : "",
                  `задача ${item.taskId}`,
                  formatTime(item.requestedAt),
                ].filter(Boolean).join(" · ");
                return (
                  <div key={key} className="space-y-2 rounded border px-3 py-2">
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-medium">{actionLabel(item.action)}</div>
                      <div className="text-xs">
                        <code className="rounded bg-muted px-1 py-0.5 text-xs break-all">{scope}</code>
                      </div>
                      {item.note ? <div className="text-xs text-muted-foreground">{String(item.note)}</div> : null}
                      {meta ? <div className="text-[11px] text-muted-foreground">{meta}</div> : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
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
        <details className="text-xs text-amber-500">
          <summary className="cursor-pointer select-none">Не удалось проверить проектов: {rootErrors.length}</summary>
          <div className="mt-2 space-y-1">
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

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">ModeSmith</h1>
          <p className="text-sm text-muted-foreground">
            Режимы, маршрутизация и контроль действий агента в OpenCode.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={badge.tone}>{badge.text}</Badge>
          {enabled && (strictSetting || strictEffective) ? (
            <Badge tone={strictEffective ? "ok" : "warn"}>
              {strictEffective ? "Строгий режим" : "Строгий режим ожидает подключения"}
            </Badge>
          ) : null}
          <ActionButton onClick={refreshAll} disabled={busy}>{actionBusy === "status" ? "Обновление…" : "Обновить"}</ActionButton>
        </div>
      </header>

      {statusError ? <p role="alert" className="text-sm text-destructive">{statusError}</p> : null}
      {notice ? <p role="status" className="text-xs text-cyan-200">{notice}</p> : null}

      <section className="space-y-3 rounded border p-4">
        <label className="flex items-start justify-between gap-4">
          <span>
            <span className="block text-sm font-medium">ModeSmith</span>
            <span className="block text-xs text-muted-foreground">
              Агент работает через режимы ModeSmith, планирование и проверки.
            </span>
          </span>
          <input
            type="checkbox"
            className="mt-1"
            checked={enabled}
            disabled={busy || data === null}
            onChange={(event) => update({ enabled: event.target.checked })}
          />
        </label>
        <div className="border-t" />
        <label className="flex items-start justify-between gap-4">
          <span>
            <span className="block text-sm font-medium">Строгий режим</span>
            <span className="block text-xs text-muted-foreground">
              Запрещает агенту напрямую запускать shell, редактировать файлы и выходить в сеть в обход ModeSmith.
            </span>
          </span>
          <input
            type="checkbox"
            className="mt-1"
            checked={strictSetting}
            disabled={busy || data === null || !enabled}
            onChange={(event) => update({ strict: event.target.checked })}
          />
        </label>
        <p className="text-xs text-muted-foreground">Изменения применяются к новым тредам OpenCode.</p>
        {enabled && !configured ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-400/40 bg-amber-400/5 px-3 py-2 text-xs">
            <span>OpenCode MCP ещё не подключён.</span>
            <ActionButton tone="primary" onClick={connect} disabled={busy}>
              {actionBusy === "connect" ? "Подключение…" : "Подключить MCP"}
            </ActionButton>
          </div>
        ) : null}
      </section>

      <ApprovalsPanel onChanged={() => { if (selectedDir) loadOverview(selectedDir); }} />

      <section className="space-y-3 rounded border p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium">Проект</h2>
          {overviewLoading ? <span className="text-xs text-muted-foreground">Проверяем…</span> : null}
        </div>
        {workspaces.length > 0 ? (
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">Workspace</span>
            <select
              className="w-full rounded border bg-transparent px-2 py-1 text-sm"
              value={selectedDir}
              onChange={(event) => setSelectedDir(event.target.value)}
            >
              {workspaces.map((workspace: any) => (
                <option key={String(workspace.directory)} value={String(workspace.directory)}>
                  {`${workspace.projectName || "Без имени"}${workspace.kind === "worktree" ? " (worktree)" : ""} — ${workspace.directory}`}
                </option>
              ))}
            </select>
          </label>
        ) : workspacesLoaded ? (
          <p className="text-xs text-muted-foreground">Workspace BB не найдены.</p>
        ) : (
          <p className="text-xs text-muted-foreground">Загрузка проектов…</p>
        )}
        {workspaceErrors.length > 0 ? (
          <details className="text-xs text-amber-500">
            <summary className="cursor-pointer select-none">Не удалось проверить проектов: {workspaceErrors.length}</summary>
            <div className="mt-2 space-y-1">
              {workspaceErrors.map((item: any) => (
                <div key={String(item.directory)} className="break-all">{item.directory}: {item.error}</div>
              ))}
            </div>
          </details>
        ) : null}
        {overviewError ? <p role="alert" className="text-sm text-destructive">{overviewError}</p> : null}
        {overview ? (
          <>
            <div className="space-y-3">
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
                title="Профиль проекта"
                detail={overview.profileExists ? "создан" : "не найден — агент не сможет определить проект"}
                action={!overview.profileExists ? (
                  <ActionButton onClick={initProfile} disabled={busy}>
                    {actionBusy === "profile" ? "Создаём…" : "Создать профиль"}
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
                  title="Проверка проекта"
                  detail={doctorOk
                    ? (doctorWarnings.length > 0 ? `в порядке, предупреждений: ${doctorWarnings.length}` : "пути и команды в порядке")
                    : `найдено проблем: ${doctorErrors.length + doctorWarnings.length}`}
                  action={!doctorOk ? (
                    <ActionButton onClick={() => loadOverview(selectedDir)} disabled={busy || overviewLoading}>
                      Проверить снова
                    </ActionButton>
                  ) : null}
                />
              ) : null}
            </div>
            {overview.doctor && (!doctorOk || doctorErrors.length > 0 || doctorWarnings.length > 0) ? (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer select-none">Подробности проверки проекта</summary>
                <div className="mt-2 space-y-1">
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
        ) : null}
      </section>

      <section className="rounded border p-4">
        <details>
          <summary className="cursor-pointer select-none text-sm font-medium">Диагностика и отладка</summary>
          <div className="mt-3 space-y-1 text-xs text-muted-foreground">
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
                Фаза проекта: <span className="text-foreground">{String(overview.phase.phase ?? "—")}</span>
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
            <div>Library root: <code className="break-all">{String(data?.libraryRoot ?? "—")}</code></div>
            {warnings.length > 0 ? (
              <div className="pt-1">
                <div className="text-amber-400">Предупреждения ({warnings.length})</div>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {warnings.map((warning: any, index: number) => (
                    <li key={`warning-${index}`} className="break-words">{String(warning)}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <details className="pt-2">
              <summary className="cursor-pointer select-none">Показать JSON для отладки</summary>
              <pre className="mt-2 overflow-auto rounded border p-3 text-[11px]">
                {JSON.stringify({ status: data, project: overview }, null, 2)}
              </pre>
            </details>
          </div>
        </details>
      </section>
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
