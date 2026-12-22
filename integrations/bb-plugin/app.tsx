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
      {error ? <p role="alert" className="mb-3 text-sm text-destructive">{error}</p> : null}
      <h2 className="mb-2 text-sm font-medium">Диагностика</h2>
      <pre className="overflow-auto rounded border p-3 text-xs">{data === null ? "Загрузка…" : JSON.stringify(data, null, 2)}</pre>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "modesmith-status",
    title: "ModeSmith",
    icon: "ListTodo",
    path: "status",
    component: StatusPage,
  });
});
