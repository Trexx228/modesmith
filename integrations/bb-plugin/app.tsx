import { useCallback, useEffect, useRef, useState } from "react";
import { definePluginApp, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";

function StatusPage() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    rpc.call("modesmith_status", null).then((value) => {
      setData(value);
      setError(null);
    }, (cause) => setError(cause instanceof Error ? cause.message : String(cause)));
  }, [rpc]);
  useEffect(() => {
    load();
  }, [load]);
  const update = (patch: { enabled?: boolean; strict?: boolean }) => {
    setBusy(true);
    rpc.call("modesmith_update_settings", patch).then((value) => {
      setData(value);
      setError(null);
    }, (cause) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(false));
  };
  const enabled = Boolean(data?.enabled);
  const strict = Boolean(data?.strictSetting);
  return (
    <div className="mx-auto max-w-3xl p-6">
      <h1 className="mb-2 text-xl font-semibold">ModeSmith</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Тонкий BB-адаптер: фича-тумблер и strict-режим применяются сразу к конфигу OpenCode; чтобы OpenCode подхватил MCP, начните новый тред.
      </p>
      <div className="mb-4 space-y-3 rounded border p-4">
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>ModeSmith включён (master feature toggle)</span>
          <input
            type="checkbox"
            checked={enabled}
            disabled={busy}
            onChange={(event) => update({ enabled: event.target.checked })}
          />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Strict mode — блокировать нативные shell/edit/web-инструменты</span>
          <input
            type="checkbox"
            checked={strict}
            disabled={busy || !enabled}
            onChange={(event) => update({ strict: event.target.checked })}
          />
        </label>
        <div className="flex gap-2 pt-1">
          <button className="rounded border px-3 py-1 text-sm" disabled={busy} onClick={load}>Обновить статус</button>
          <span className="text-xs text-muted-foreground self-center">
            {enabled ? (strict ? "строгий режим включён" : "обычный режим") : "фича выключена"}
          </span>
        </div>
      </div>
      <ApprovalsPanel />
      {error ? <p role="alert" className="mb-3 text-sm text-destructive">{error}</p> : null}
      <h2 className="mb-2 text-sm font-medium">Диагностика</h2>
      <pre className="overflow-auto rounded border p-3 text-xs">{data === null ? "Загрузка…" : JSON.stringify(data, null, 2)}</pre>
    </div>
  );
}

function ApprovalsPanel() {
  const rpc = useRpc<typeof rpcContract>();
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [approvingKey, setApprovingKey] = useState<string | null>(null);
  const refreshing = useRef(0);
  const approving = useRef(false);

  const refresh = useCallback(() => {
    const seq = ++refreshing.current;
    setBusy(true);
    return rpc.call("modesmith_pending", null).then(
      (response) => {
        if (seq !== refreshing.current) return;
        setResult(response);
        setError(response?.ok ? null : response?.error ?? "Не удалось получить список");
      },
      (cause) => {
        if (seq !== refreshing.current) return;
        setError(cause instanceof Error ? cause.message : String(cause));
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

  const approve = (item: any) => {
    if (approving.current) return;
    approving.current = true;
    setApprovingKey(`${item.directory}:${item.taskId}:${item.requestId}`);
    rpc.call("modesmith_approve", {
      directory: String(item.directory),
      taskId: String(item.taskId),
      requestId: String(item.requestId),
    }).then(
      (response) => {
        if (!response?.ok) setError(response?.error ?? "Не удалось подтвердить запрос");
        refresh();
      },
      (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
    ).finally(() => {
      approving.current = false;
      setApprovingKey(null);
    });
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
    <div className="mb-4 space-y-3 rounded border p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Подтверждения approvals</h2>
        <button className="rounded border px-2 py-1 text-xs" disabled={busy} onClick={refresh}>
          Обновить
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        Pending-запросы по всем проектам и workspace BB, где включён ModeSmith (.agent/modes).
        Подтверждение выполняется как пользовательский approve; агент не может сделать это через MCP.
      </p>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {result?.ok && roots.length === 0 ? (
        <p className="text-xs text-muted-foreground">Проекты/workspace с ModeSmith (.agent/modes) не найдены.</p>
      ) : null}
      {result?.ok && roots.length > 0 && pending.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Ожидающих подтверждений нет в {roots.length} проектах/workspace.
        </p>
      ) : null}
      {roots.length > 0 ? (
        <div className="space-y-1 rounded border px-3 py-2">
          <div className="text-xs font-medium">Пути с ModeSmith ({roots.length})</div>
          {roots.map((root: any) => (
            <div key={String(root.directory)} className="text-xs text-muted-foreground break-all">
              {root.projectName ? `${root.projectName} · ` : ""}{root.directory}
              {root.pendingCount ? ` · ожидает ${root.pendingCount}` : ""}
            </div>
          ))}
        </div>
      ) : null}
      {groups.map((group) => (
        <div key={group.directory} className="space-y-2">
          <div className="text-xs font-medium">{group.projectName || "Проект"}</div>
          <div className="text-xs text-muted-foreground break-all">{group.directory}</div>
          {group.items.map((item: any) => {
            const key = `${item.directory}:${item.taskId}:${item.requestId}`;
            return (
              <div key={key} className="flex items-center justify-between gap-3 rounded border px-3 py-2 text-sm">
                <div className="min-w-0">
                  <div className="font-medium break-all">{item.action} {item.scope}</div>
                  <div className="text-xs text-muted-foreground break-all">
                    task {item.taskId}{item.project ? ` · ${item.project}` : ""}{item.note ? ` · ${item.note}` : ""}
                  </div>
                </div>
                <button
                  className="rounded border px-3 py-1 text-sm"
                  disabled={approvingKey !== null}
                  onClick={() => approve(item)}
                >
                  {approvingKey === key ? "Подтверждаю…" : "Подтвердить"}
                </button>
              </div>
            );
          })}
        </div>
      ))}
      {rootErrors.length > 0 ? (
        <div className="space-y-1">
          {rootErrors.map((item: any) => (
            <p key={String(item.directory)} className="text-xs text-amber-500 break-all">
              {item.directory}: {item.error}
            </p>
          ))}
        </div>
      ) : null}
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
