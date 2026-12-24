// ModeSmith server part (OpenCode 2.x plugin contract).
//
// Keeps ModeSmith in the active server plugin inventory, so the server/Web
// Settings > Plugins list and plugin API expose it alongside the Desktop GUI
// pill and the TUI slash command.
import { Plugin } from "@opencode/plugin";

export default Plugin.define({
  id: "modesmith",
  async setup() {},
});
