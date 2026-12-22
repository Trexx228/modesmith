import { useCallback, useEffect, useState } from "react";
import { definePluginApp, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";

function StatusPage() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    rpc.call("modesmith_status", null).then((value) => {
      setData(value);
      setError(null);
    }, (cause) => setError(cause instanceof Error ? cause.message : String(cause)));
  }, [rpc]);
  useEffect(() => {
    load();
  }, [load]);
  return (
    <div className="mx-auto max-w-3xl p-6">
      <h1 className="mb-2 text-xl font-semibold">ModeSmith</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Тонкий BB-адаптер: настраивает MCP OpenCode и показывает статус. Включение и strict-режим — в настройках плагина; после изменения настроек перезагрузите плагин и начните новый тред.
      </p>
      <div className="mb-4 flex gap-2">
        <button className="rounded border px-3 py-1 text-sm" onClick={() => rpc.call("modesmith_connect", null).then(setData, (cause) => setError(String(cause)))}>
          Подключить MCP
        </button>
        <button className="rounded border px-3 py-1 text-sm" onClick={() => rpc.call("modesmith_disconnect", null).then(load, (cause) => setError(String(cause)))}>
          Отключить MCP
        </button>
        <button className="rounded border px-3 py-1 text-sm" onClick={load}>Обновить</button>
      </div>
      {error ? <p role="alert" className="mb-3 text-sm text-destructive">{error}</p> : null}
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
