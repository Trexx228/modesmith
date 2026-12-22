import { useCallback, useEffect, useState } from "react";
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
  const [directory, setDirectory] = useState(() => {
    try {
      return window.localStorage.getItem("modesmith.approvals.directory") ?? "";
    } catch {
      return "";
    }
  });
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const persistDirectory = (value: string) => {
    try {
      window.localStorage.setItem("modesmith.approvals.directory", value);
    } catch {
      // localStorage is optional.
    }
  };

  const refresh = useCallback(() => {
    const value = directory.trim();
    if (!value) {
      setResult(null);
      return;
    }
    setBusy(true);
    rpc.call("modesmith_pending", { directory: value }).then(
      (response) => {
        setResult(response);
        setError(response?.ok ? null : response?.error ?? "Не удалось получить список");
        persistDirectory(value);
      },
      (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
    ).finally(() => setBusy(false));
  }, [rpc, directory]);

  useEffect(() => {
    if (directory.trim()) refresh();
  }, [directory, refresh]);

  const approve = (item: any) => {
    setBusy(true);
    rpc.call("modesmith_approve", {
      directory: directory.trim(),
      taskId: String(item.taskId),
      requestId: String(item.requestId),
    }).then(
      (response) => {
        setResult(response);
        setError(response?.ok ? null : response?.error ?? "Не удалось подтвердить запрос");
      },
      (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
    ).finally(() => setBusy(false));
  };

  const pending = Array.isArray(result?.pending) ? result.pending : [];

  return (
    <div className="mb-4 space-y-3 rounded border p-4">
      <h2 className="text-sm font-medium">Подтверждения approvals</h2>
      <p className="text-xs text-muted-foreground">
        Укажите корень проекта (где лежит .agent/modes/tasks). Кнопка подтверждает pending-запрос
        как пользовательский approve; агент не может сделать это через MCP.
      </p>
      <div className="flex gap-2">
        <input
          value={directory}
          placeholder="C:\path\to\project"
          className="min-w-0 flex-1 rounded border bg-transparent px-2 py-1 text-sm"
          onChange={(event) => setDirectory(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") refresh();
          }}
        />
        <button className="rounded border px-3 py-1 text-sm" disabled={busy || !directory.trim()} onClick={refresh}>
          Показать
        </button>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {result?.ok && pending.length === 0 ? (
        <p className="text-xs text-muted-foreground">Ожидающих подтверждений нет.</p>
      ) : null}
      {pending.map((item: any) => (
        <div key={`${item.taskId}:${item.requestId}`} className="flex items-center justify-between gap-3 rounded border px-3 py-2 text-sm">
          <div className="min-w-0">
            <div className="font-medium break-all">{item.action} {item.scope}</div>
            <div className="text-xs text-muted-foreground break-all">
              task {item.taskId}{item.note ? ` · ${item.note}` : ""}
            </div>
          </div>
          <button className="rounded border px-3 py-1 text-sm" disabled={busy} onClick={() => approve(item)}>
            Подтвердить
          </button>
        </div>
      ))}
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
