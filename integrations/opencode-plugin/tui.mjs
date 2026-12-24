// ModeSmith TUI part: /modesmith and palette command for server/terminal sessions.
import { Plugin } from "@opencode/plugin/tui";

export default Plugin.define({
  id: "modesmith.cli",
  async setup(context) {
    const showStatus = async () => {
      try {
        const location = context.location ?? context.data.location.default();
        const response = await context.client.plugin.list({ location });
        const plugins = Array.isArray(response?.data) ? response.data : [];
        const entry = plugins.find((item) => item && item.id === "modesmith");
        if (entry) {
          const status = entry.state?.status || "unknown";
          context.ui.toast.show({
            message: `ModeSmith: ${status}; режимы и MCP доступны через сервер.`,
            variant: status === "active" ? "success" : "warning",
          });
        } else {
          context.ui.toast.show({
            message: "ModeSmith: плагин не найден на сервере.",
            variant: "warning",
          });
        }
      } catch (error) {
        context.ui.toast.show({
          message: `ModeSmith: не удалось получить статус (${error instanceof Error ? error.message : String(error)}).`,
          variant: "error",
        });
      }
    };

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "modesmith.status",
          title: "ModeSmith: статус",
          group: "ModeSmith",
          palette: true,
          slash: { name: "modesmith", arguments: false },
          run: showStatus,
        },
      ],
    }));
  },
});
