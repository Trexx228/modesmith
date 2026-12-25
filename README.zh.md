[Русский](README.ru.md) | [English](README.md) | [हिन्दी](README.hi.md) | [中文](README.zh.md)

# ModeSmith

**ModeSmith** (`modesmith`) — 可移植的智能体模式层，适用于任何 ADE：用户用普通语句表述任务，智能体提取意图槽位，脚本以确定性方式选择模式、阶段、项目领域、质量包和所需文档，校验约束、维护状态，并防止跳过 evidence。

系统不替代语言模型，也不通过正则表达式猜测含义。职责边界如下：

- **智能体（模型）** 理解语句，填写严格的路由卡片，必要时提出一个精确的问题，并执行各阶段。
- **脚本** 依据注册表校验卡片，应用 `action + object` 矩阵，考虑置信度和风险，检查项目守卫，给出澄清或阻断，存储状态、evidence 和 approvals。
- **ADE** 仍是执行的主宰：模型、原生工具、沙箱、Plan/Build、密钥和全局策略。ModeSmith 不会取代它们。
- **项目** 提供自身档案：领域、命令、约束、守卫和确认策略。同一模式可在 Android 应用、Web 门户、桌面端和数据管道中运行。

## 1.0.0 已实现的功能

| 功能 | 状态 |
|---|---|
| 路由 `action + object → 模式` | 已实现：57 个模式、19 个质量包、12 个项目档案；词表 15 个动作 × 62 个对象 |
| 澄清 | 一个问题附带选项，每次尝试最多一轮 |
| 项目守卫 | 已实现：`DEMO-N`、`content_validation`、`scope_check`、`release_gate_checks` |
| Evidence | 已实现：字符串及结构化类型 `command`、`file`、`url`、`text` |
| Approvals | 已实现：`approve` 日志、用于转换的一次性 `grant` |
| Plan / Build 与环境 | 已实现：capability detection——检查 BB/OpenCode 功能（Plan/Build、approvals、权限），`native`/`adapter`/`fallback`/`unavailable` 矩阵；仅在 fallback 时使用自有 `phase.json` |
| Policy engine | 已实现：内置策略 + `.agent/modes/policy.json`（路径、命令、密钥、exec） |
| 读取工具 | 已实现：`list_dir`、`read_file`、`search_files`，遵循策略与 containment |
| 操作网关 | 已实现：`write_file` 与针对档案命名命令的 `exec_command`，包含 `routeId`、权限、policy、approvals 和审计 |
| 命令 | 已实现：`exec_command` 在主机上运行命名档案命令，受 `routeId`、权限、policy、approvals 和审计约束；Docker 沙箱已移除（隔离由 ADE 负责） |
| 密钥 | 可用时使用 OS keychain（Linux `secret-tool` / macOS `security`）；否则为实验性 fallback：本地 AES-256-GCM vault、CLI `secrets`、按名称注入进程、输出脱敏 |
| MCP | 已实现：仅 stdio（HTTP 传输已移除，ADR 0001） |
| 技能目录 | 已实现：114 个内置技能（53 个自有 + 61 个外部），带清单与许可证；路由返回 `decision.skills`（`skillRefs`/`optionalSkillRefs`）；不再按需从 GitHub 加载 |
| 方法库 | 已实现：18 个领域、114 种方法、110 个权威来源、修订记录；路由返回该阶段的 `methods` |
| Eval | 已实现：310 个路由场景和基于 predictions 的分类器 eval |
| 插件与更新 | 已实现：BB 适配器；OpenCode Psychoscript 插件（Desktop GUI 按钮、服务器/Web 插件列表中的 server 部分、TUI `/modesmith`）、审批和「从 GitHub 更新插件」；安装器、runtime 引导和 runtime 更新 |
| ADE 接入、安装器、分层配置 | 部分完成：BB/OpenCode 插件、通用跨平台插件 `integrations/universal-plugin` 以及 `connect claude\|cursor\|codex\|generic` 可将 MCP 和 `modesmith-router` 技能接入任何支持 MCP 的 ADE；分层 policy 与本地项目配置 |

## 快速开始

需要 Node.js 22+（已在 26 上验证；CI 矩阵：22/24/26），无外部依赖。
1.0.0 状态：CI 检查 Ubuntu 和 Windows × Node 22/24/26，包括带 OpenCode 插件 smoke 的 `plugin` job；发布标签 `bb-plugin/v1.0.0` 在 CI 绿色后打到 `HEAD`，检查 — `npm run release:guard`；清单与结果见 [docs/release-1.0.md](docs/release-1.0.md)，CI 历史见 [docs/ci-cd-audit-2026-12-24.md](docs/ci-cd-audit-2026-12-24.md)。

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

文档：

- [ROUTER.md](ROUTER.md) — 面向智能体的协议；
- [catalog/routing/classifier-guide.md](catalog/routing/classifier-guide.md) — 如何填写槽位；
- [docs/integration.md](docs/integration.md) — 连接到工作项目；
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) — MCP、网关和技能目录；
- [docs/architecture.md](docs/architecture.md) — 架构与决策；
- [docs/adding-a-mode.md](docs/adding-a-mode.md) — 添加模式。

## 插件安装指南（用户）

### OpenCode（ModeSmith Psychoscript 插件：GUI、server 和 TUI）

要求：OpenCode 2.6.5（Psychoscript GUI contract 1.22）、Node.js 22+、`PATH` 中有 `git`，首次安装可访问 GitHub（或已有 runtime）。输入框上方的按钮在 Desktop 应用中运行；服务器 Web 版本不会运行来自远程服务器的外部 GUI 插件，因此会在「设置 → 插件」和 `/api/plugin` 中将 ModeSmith 显示为服务器插件，而 TUI 提供显示状态的 `/modesmith` 命令。

1. **从仓库克隆安装：**

```powershell
node integrations/opencode-plugin/install.mjs
opencode reload
```

没有克隆时，下载独立安装脚本即可从 GitHub 获取插件文件和 runtime：

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs
node install-modesmith.mjs
opencode reload
```

2. **安装脚本做什么：** 将 `plugin.toml`、`init.js`、`helper.js`、`server.mjs`、`tui.mjs` 和 `package.json` 复制到 `~/.config/opencode/plugins/modesmith`（旧版导出 `./gui-experimental.cjs` 的安装会自动迁移并删除旧的 `gui-experimental*.cjs`）；写入 `~/.modesmith/opencode-plugin.json`（`root`、`target`、`skillsDir`）；安装 `modesmith-router` 到 `~/.config/opencode/skills/modesmith-router/SKILL.md`；默认保持原生 `modesmith/` 目录最小化（路由技能通过 MCP `get_skill` 按需加载），`--all-skills` 开启完整同步；没有 runtime 时从固定 commit（标签 `bb-plugin/v1.0.0` 是发布标记）克隆 `~/.modesmith/runtime`（需要 `node` 和 `git`；可用 `MODESMITH_NODE`、`MODESMITH_GIT`、`MODESMITH_RUNTIME_DIR`、`MODESMITH_REPO_URL`、`MODESMITH_REPO_COMMIT`（别名 `MODESMITH_REPO_REF`）、`MODESMITH_RAW_BASE`、`MODESMITH_UPDATE_REF`（插件更新源覆盖仅在 `MODESMITH_TRUST_UPDATE_OVERRIDE=1` 时生效；默认使用固定发布标签与 `checksums.json` 的 SHA-256）、`OPENCODE_CONFIG`、`OPENCODE_SKILLS_DIR`）。

3. **首次启动与验证：** 完全关闭并重新打开 OpenCode Desktop（或在「扩展 → 插件」点击 `modesmith` 的 Reload），然后执行 `opencode reload`。首次启动或插件文件更新后，OpenCode 会按 SHA 重置信任并显示 **Enable plugin "ModeSmith"?** — 点击 **Enable**（或在「设置 → 扩展 → 插件」启用 ModeSmith），否则按钮不会出现。启用后，Desktop 输入框上方会出现 `ModeSmith ON`/`OFF` 按钮，菜单包含 MCP 开关、待处理审批、**「从 GitHub 更新插件」** 和状态；同时提供命令面板与 slash `/modesmith on|off|update|status|pending`。服务器/Web 版本没有按钮（OpenCode web 不加载外部 GUI 插件），但会在「设置 → 插件」、`opencode plugin list` 和 `/api/plugin` 中列出插件，`features: { server: true, tui: true, gui: true }`；终端 TUI 中 `/modesmith` 显示状态。显示 `ModeSmith !` 时检查 `~/.modesmith/opencode-plugin-health.json`、`~/.local/share/opencode/log/opencode.log` 和 `node src/cli.mjs doctor --client opencode`。

4. **从 GitHub 更新：** 在按钮菜单中选择 **「从 GitHub 更新插件」**（或重复运行 `install.mjs`，安装是幂等的）。Helper 从 `raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin` 下载 `plugin.toml`、`init.js`、`helper.js`、`server.mjs`、`tui.mjs`、`package.json` 和 `SKILL.md`，校验 manifest 与 exports、`init.js`/`helper.js` 的 CommonJS 语法及 `server.mjs`/`tui.mjs` 的 ESM 语法，通过临时文件原子替换并在失败时回滚，删除旧 `gui-experimental*.cjs` 并同步技能。更新后重启 OpenCode 或执行 Reload；如果 OpenCode 再次请求信任，点击 **Enable** 确认（文件哈希已变化）。离线时安装脚本保留已安装的有效版本，不会安装不兼容的 legacy 包。参数：`--dry-run`、`--root <root>`、`--target <dir>`、`--skills-dir <dir>`、`--all-skills`、`--no-bootstrap`；卸载时删除插件目录和 `modesmith-router`，然后 `opencode reload`（需要时运行 `node src/cli.mjs disconnect opencode`）。

### BB（ModeSmith 适配器）

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

或从本地克隆：`bb plugin install path:<modesmith-root> --plugin modesmith`。在 BB 侧边栏打开 **ModeSmith** 页面：Project 显示 MCP/配置/技能就绪情况，Approvals 列出待处理请求，Diagnostics 显示 runtime 版本和 **「Update runtime」** 按钮（从固定的 `RUNTIME_UPDATE_TAG`/`RUNTIME_UPDATE_COMMIT` 更新 `~/.modesmith/runtime`，校验 commit 并在不匹配时回滚；缺失时从固定标签 `bb-plugin/v1.0.0` 克隆（2026-12-24 已发布；见 [docs/ci-cd-audit-2026-12-24.md](docs/ci-cd-audit-2026-12-24.md)）。

### 任意 ADE（通用跨平台插件）

`integrations/universal-plugin/`（Windows、macOS、Linux；Node.js 22+）可将 ModeSmith 接入任何支持 MCP 的 ADE：

```powershell
node integrations/universal-plugin/install.mjs                         # auto: BB/OpenCode/Claude/Cursor/Codex/Windsurf/Gemini/VS Code
node integrations/universal-plugin/install.mjs --client cursor --root <项目>
node integrations/universal-plugin/install.mjs --client generic --config <文件> --format json --top-key mcpServers
node integrations/universal-plugin/install.mjs status --root <项目>
node integrations/universal-plugin/install.mjs uninstall --root <项目>
```

插件以幂等方式写入 MCP 配置（通过 `--top-key` 的 JSON `mcpServers`/`servers`，或托管的 TOML 块）和 `modesmith-router` 技能，创建备份，支持 `--dry-run`、`--skill <文件>`、`--no-bootstrap`；没有本地 runtime 时从固定标签 `bb-plugin/v1.0.0` 克隆 `~/.modesmith/runtime`（2026-12-24 已发布）。详情见 [integrations/universal-plugin/README.md](integrations/universal-plugin/README.md)。

## 当前使用方法

### CLI

```text
node src/cli.mjs validate
node src/cli.mjs projects
node src/cli.mjs doctor [--root <dir>] [--project <id>] [--client <claude|cursor|codex|opencode>]
node src/cli.mjs init-project --project <id> --root <path> [--dry-run]
node src/cli.mjs plan --proposal <file|-> [--project <id>]
node src/cli.mjs route --proposal <file|-> [--project <id>] [--task <id>] [--save]
node src/cli.mjs capabilities [--root <dir>]
node src/cli.mjs phase show [--root <dir>]
node src/cli.mjs phase set <plan|build> [--root <dir>]
node src/cli.mjs status [--root <dir>] [--skills-dir <dir>] [--project <id>]
node src/cli.mjs advance --task <id> --evidence key=value|json [--evidence-file <json>] [--note "..."] [--root <path>]
node src/cli.mjs approve --task <id> --action <action> --scope "<scope>" [--note "..."]
node src/cli.mjs approval init|status [--file <path>]
node src/cli.mjs transition --task <id> --to <mode> --reason "<原因>" [--approved] [--grant <approval-id>] [--area <id>] [--input key=value ...]
node src/cli.mjs secrets init|set <name>|list|remove <name> [--vault <file>]   # OS keychain 或 experimental fallback, ADR 0001
node src/cli.mjs task list
node src/cli.mjs task show --task <id>
node src/cli.mjs task pending
node src/cli.mjs task prune --older-than-days 30 [--apply]
node src/cli.mjs task cancel --task <id> [--reason "<原因>"]
node src/cli.mjs rollback --task <id> [--write-id <id>] [--root <dir>]
node src/cli.mjs preferences show
node src/cli.mjs setup plan --root <path>
node src/cli.mjs setup apply --root <path> [--apply] [--connect]
node src/cli.mjs skills list
node src/cli.mjs skills sync opencode [--root <dir>] [--dry-run] [--all]
node src/cli.mjs skills search --query "<text>"
node src/cli.mjs mcp-config --client <claude|cursor|codex|generic> [--root <dir>] [--library <dir>]
node src/cli.mjs connect <claude|cursor|codex|generic> [--root <dir>] [--library <dir>] [--dry-run]
node src/cli.mjs mcp [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
node integrations/universal-plugin/install.mjs [--client auto|bb|opencode|claude|cursor|codex|generic] [--root <项目>] [--dry-run]
```

`plan` — 用于 Plan mode 的只读模式：返回路由、文档和问题，但不写入任何内容，也不发放 `routeId`。`route --save`/`route_task` — Build：创建任务并发放操作网关所需的 `routeId`。

所有命令均输出 JSON。错误也以 JSON 输出（`{ "ok": false, "error": { "code", "message" } }`）。

界面语言：`--lang en` 或 `MODESMITH_LANG=en` 使 CLI/MCP 的帮助、错误和消息为英文。模式/方法/技能目录保持俄文；英文界面下每个响应都带有 `language` 块（`ui`、`catalog`、`mixed`、`note`）。详见 [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md#язык-интерфейса-и-каталога-i18n)。

路由卡片示例：

```json
{
  "project": "demo-android",
  "action": "add",
  "object": "feature",
  "confidence": 0.92,
  "scope": { "area": "app" },
  "alternatives": [],
  "assumptions": [],
  "inputs": {}
}
```

```powershell
node src/cli.mjs route --proposal proposal.json --save
```

首次带 `--save` 调用时会创建任务，其 id 在 `decision.taskId` 中返回，`routeId` 在 `decision.routeId` 中返回。后续澄清、继续和转换使用 `--task <id>`。默认状态位于当前目录的 `.agent/modes/tasks`（或 `--tasks-dir` / `AGENT_MODES_TASKS_DIR`）。

### MCP

- stdio：`node src/cli.mjs mcp --root <project> --project <id>`；
- 工具：`get_phase`、`get_capabilities`、`list_dir`、`read_file`、`search_files`、`list_methods`、`search_methods`、`get_method`、`methods_due`、`plan_task`、`route_task`、`get_task`、`list_tasks`、`advance_task`、`request_approval`、`transition_task`、`write_file`、`exec_command`、`search_skills`、`list_skills`、`get_skill`、`get_stage_briefing`。

详情见 [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md)。

**BB 与 OpenCode 插件。** BB：`bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith`（或 `bb plugin install path:<repo> --plugin modesmith`）——配置 MCP，添加 ModeSmith 开关和 `modesmith-router` 技能；没有本地检出时，runtime 会自动克隆到 `~/.modesmith/runtime`。OpenCode：`node integrations/opencode-plugin/install.mjs` 安装 Psychoscript 插件（`plugin.toml`、`init.js`、`helper.js`、`server.mjs`、`tui.mjs`、`package.json`）：Desktop 中的 GUI 按钮、用于服务器/Web 插件列表和 `/api/plugin` 的 server 部分，以及 TUI 的 `/modesmith` 命令；同时安装 `modesmith-router` 技能并在需要时自动拉取 runtime；默认保持原生 `modesmith` 目录最小化（技能按路由通过 MCP `get_skill` 加载），`--all-skills` 或 `skills sync opencode --all` 开启完整原生同步；`disconnect opencode` 只删除这个托管目录。`plan_task`/`route_task` 返回 `decision.skills`：模式自带技能以及按任务上下文匹配的用户本地技能（`~/.modesmith/skills`）；修改前代理必须通过 `get_skill({ id, routeId })` 加载必填技能：在路由技能全部加载前，`write_file`/`exec_command` 网关会返回 `SKILL_NOT_LOADED`。不再按需从 GitHub 加载；若方向超出 57 个模式，路由返回 `methodSuggestions`。详情见 [integrations/bb-plugin/README.md](integrations/bb-plugin/README.md) 和 [integrations/opencode-plugin/README.md](integrations/opencode-plugin/README.md)。

**其他 MCP 客户端。** 为 Claude Code、Codex 和 Cursor 提供 `connect claude|cursor|codex` 生成器（或不写入的 `mcp-config --client ...`）：它会生成项目 MCP 配置（`.mcp.json`、`.cursor/mcp.json`、托管的 `.codex/config.toml` 块）和 `modesmith-router` 技能，带备份且不丢失其他键；`disconnect` 只删除自己的条目。任何其他支持 MCP 的 ADE 可通过 `connect generic --config <文件>`（`--format json|toml`、`--top-key`、`--type stdio`、`--skill`）或通用插件 `integrations/universal-plugin/install.mjs --client auto`（Windsurf、Gemini、VS Code、BB/OpenCode 等）接入。`doctor [--client <id>]` 会检查 OS/Node、项目、阶段、环境能力以及每个 MCP 客户端，每条警告都附带精确修复命令。OS/ADE 支持矩阵见 [docs/support-matrix.md](docs/support-matrix.md)。

## 项目识别

`detectProject` 支持 worktree 和嵌套目录：

1. 环境变量 `AGENT_MODES_PROJECT`；
2. 向上查找 `.agent/modes/project.json` 标记；
3. git remote `origin`（与档案的 `gitRemoteNames` 比较）；
4. 根目录/当前目录名作为后备方案。

在项目中创建标记：`node src/cli.mjs init-project --project <id> --root <path>`（有 `--dry-run`；不会覆盖他人的标记）。

## 路由器的决策

| 状态 | 何时出现 | 智能体做什么 |
|---|---|---|
| `ready` | 存在唯一允许的模式，置信度不低于阈值，必填输入和项目守卫均通过 | 阅读 `docs`，按阶段执行 |
| `ready_with_assumption` | 以中等置信度或在有假设的情况下选中模式 | 执行；若假设重大则予以说明 |
| `needs_clarification` | 路由有歧义、置信度低、缺少领域、必填输入或项目输入（例如 `DEMO-N`） | 提出一个带选项的问题，并将回答返回路由器 |
| `blocked` | 澄清次数耗尽、不受支持且无替代方案的组合、已完成的任务 | 不开始工作，解释原因 |

默认策略（`catalog/routing/policy.json`）：

- `autoProceedConfidence: 0.78`，`midConfidence: 0.55`；
- 对于“受保护”模式（`risk: "guarded"`），中等置信度不够——需要高阈值或澄清；
- 每次路由尝试最多一个澄清轮次：若回答后路由仍有歧义，任务被阻断；
- 澄清中最多四个选项；若候选更多，多余项被丢弃并标记 `truncated`。

## 模式

| 模式 | 用途 | 风险 | 领域策略 | 包 |
|---|---|---|---|---|
| `bug-fix` | 复现缺陷、定位原因、修复、以测试确认 | reversible | required | 来自领域/项目 |
| `feature-delivery` | 计划、垂直切片、验证、评审 | reversible | required | 来自领域/项目 |
| `security-review` | 只读审计：攻击面、baseline、人工分析、验证 | guarded | project | 项目的全部包 |
| `security-fix` | 漏洞补丁、验证、复审 | guarded | required | 来自领域/项目 |
| `code-review` | diff 评审：缺陷、契约、测试、结论 | reversible | optional | 来自领域/项目 |
| `data-pipeline` | 变更数据采集/处理，包含质量检查和回滚 | guarded | optional | `data` |
| `data-incident` | 数据故障分析与恢复 | guarded | optional | `data` |
| `course-production` | 从来源到教材、改写与打包 | guarded | project | `content` |
| `content-edit` | 现有教材的定点修改，不重写课程 | reversible | project | `content` |
| `data-quality-review` | 数据质量、来源与时效审计，不修改管道 | reversible | optional | `data` |
| `ui-prototype` | 从场景到交互式原型并移交实现 | reversible | required | 来自领域/项目 |
| `research-and-verify` | 问题、来源、证据表、报告 | reversible | project | 项目的全部包 |
| `docs-update` | 文档与代码核对及更新 | reversible | optional | 来自领域/项目 |
| `release-gate` | 发布检查与 go/no-go 结论 | guarded | project | 项目的全部包 |
| `communication-materials` | 商务文本与沟通：信函、文章、演示、报告、摘要 | reversible | optional | `office` |
| `text-editing` | 现有文本的编辑、校对与压缩 | reversible | optional | `office` |
| `translation-localization` | 带术语表和 QA 的翻译与本地化 | reversible | optional | `office` |
| `meeting-and-protocol` | 会议、议程、纪要、决策与跟进 | reversible | optional | `office` |
| `planning-and-okr` | 计划、OKR、日程、路线图与检查点 | reversible | optional | `office` |
| `comparison-and-decision` | 按标准比较选项并给出有依据的建议 | reversible | optional | `office` |
| `book-package` | 图书包：导入、目录、脚注、完整性、打包 | guarded | optional | `publishing` |
| `content-review` | 内容评审、事实核查、逻辑与分级修改清单 | reversible | project | `content` |
| `assessment-design` | 测试、作业、考试、答案与评分量规 | reversible | optional | `content` |
| `engineering-standards-check` | 按 GOST/ESKD/ESTD/DIN 检查命名与标识 | guarded | optional | `engineering` |
| `finance-review` | 预算、估算、单位经济、计划与实际及敏感性 | guarded | project | `finance` |
| `refactor` | 不改变行为的重构：baseline、步骤、验证 | reversible | optional | 来自领域/项目 |
| `dependency-upgrade` | 依赖升级：changelog、兼容性、lockfile、回滚 | guarded | optional | 来自领域/项目 |
| `performance-improvement` | 性能改进：baseline、瓶颈、前后指标 | reversible | optional | 来自领域/项目 |
| `migration` | 数据或平台迁移：计划、dry-run、完整性、回滚 | guarded | optional | 来自领域/项目 |
| `config-and-ci` | 配置、CI 与基础设施：diff、验证、回滚、密钥 | guarded | optional | 来自领域/项目 |
| `test-authoring` | 设计与添加测试：风险、数据、失败证明 | reversible | optional | 来自领域/项目 |
| `root-cause-analysis` | 事件复盘：时间线、根因、行动、验证 | guarded | optional | 来自领域/项目 |
| `contract-risk-review` | 合同风险评审：条款、缺口、给律师的问题 | guarded | project | `legal` |
| `compliance-and-privacy-review` | 合规与隐私：数据地图、要求、缺口、计划 | guarded | project | `legal` |
| `requirements-and-specification` | 需求与规格：范围、场景、验收标准、可追溯性 | guarded | optional | `engineering` |
| `process-quality-review` | 流程与质量审计：地图、风险、发现、纠正措施 | guarded | project | `management` |
| `marketing-and-brand` | 营销与品牌：受众、定位、报价、命名 | reversible | optional | `marketing` |
| `health-information-review` | 健康信息：证据、清晰度、安全性 | guarded | project | `health` |
| `creative-brief` | 创意简报与媒体：创意、结构、脚本、版权与无障碍 | reversible | optional | `creative` |
| `article-writing` | 文章写作：角度与利害、素材、结构、草稿、评审、语气、量规、事实核查、打包 | reversible | optional | `editorial` |
| `academic-research` | 学术研究：科研、课程作业、毕业论文——要求、来源、方法、草稿、检查、格式与答辩 | guarded | optional | `academic` |
| `academic-practice` | 实习与实践报告：任务、日志、报告、附录、检查与答辩 | guarded | optional | `academic` |
| `academic-written-work` | 学业书面作业：摘要、论文、报告与演讲——来源、提纲、作者稿件、检查与提交 | reversible | optional | `academic` |
| `academic-session` | 考试周：考试地图、复习计划、材料、自测、准备度与诚信 | reversible | optional | `academic` |
| `academic-defense` | 作业答辩：演讲、幻灯片、问答、排练与材料包 | reversible | optional | `academic` |
| `b2b-demand-gen` | B2B demand generation：ICP 与客户账户、ABM、MQL/SQL、线索评分、外联、网络研讨会、合作伙伴 | reversible | optional | `digital-marketing` |
| `content-marketing` | 内容营销：内容漏斗、编辑计划、简报、生产、分发、内容再利用 | reversible | optional | `digital-marketing` |
| `email-lifecycle` | Email 与生命周期：分群、触发流程、onboarding、win-back、送达率、同意 | reversible | optional | `digital-marketing` |
| `landing-cro` | 落地页转化与 CRO：审计、报价、证据、表单、速度、假设、A/B 测试 | reversible | optional | `digital-marketing` |
| `marketing-analytics` | 营销分析：KPI 树、UTM/事件、归因、数据质量、报表、仪表盘 | reversible | optional | `digital-marketing` |
| `marketing-strategy` | 营销策略：市场与 ICP、报价、渠道、媒体计划、漏斗、KPI | reversible | project | `digital-marketing` |
| `marketplace-growth` | 市场平台与 e-commerce：商品卡片、关键词、价格与促销、广告、评价、销售 | reversible | optional | `digital-marketing`, `ecommerce` |
| `paid-acquisition` | 付费流量：单位经济、活动结构、受众、创意、预算、跟踪 | guarded | optional | `digital-marketing` |
| `product-marketing` | Product marketing 与发布：定位、信息架构、竞争卡片、发布计划、销售赋能 | reversible | optional | `digital-marketing` |
| `retention-loyalty` | 留存与忠诚度：队列与流失、onboarding、win-back、忠诚度、推荐、NPS | reversible | optional | `digital-marketing`, `ecommerce` |
| `seo-growth` | SEO 与自然增长：技术 SEO、关键词与意图、内容计划、迁移、度量 | reversible | optional | `digital-marketing` |
| `social-media-pr` | 社交媒体、PR 与声誉：策略、内容、社区、影响者、PR、监测、危机沟通 | reversible | optional | `digital-marketing` |

各模式的完整方法见 `catalog/modes/<id>/MODE.md`；内置技能补充执行清单，网关要求变更前加载路由技能。

## 质量包

`academic`、`android`、`web`、`desktop`、`data`、`content`、`digital-marketing`、`ecommerce`、`editorial`、`node-cli`、`office`、`publishing`、`engineering`、`finance`、`legal`、`health`、`marketing`、`management`、`creative` — 位于 `catalog/packs/<id>/PACK.md`。质量包按项目领域选择（`areas[].qualityPacks`），若领域未定义则按项目的 `qualityPacks` 选择；对于具有 `relevantPacks` 的模式（例如 `course-production` → `content`），选择范围缩小到对应的包。

## 项目档案与隐私

公共仓库仅包含合成演示档案 `catalog/projects/demo-*.json`。真实项目将档案保存在 `<project>/.agent/modes/profile.json`；在该项目中运行 CLI/MCP 时，它会自动合并到库中并绑定其根目录（及嵌套目录）。标记 `.agent/modes/project.json` 包含 `{"project":"<id>"}`，用于显式选择项目，例如配合外部 `AGENT_MODES_PROFILE` 使用时。这样公共仓库不依赖于具体的工作项目。

| 演示档案 | 领域 | 质量包 | Owner gate | 项目守卫 |
|---|---|---|---|---|
| `demo-android` | `app`（Android）、`content`（内容与图书流水线） | `android`、`content`、`data` | 是 | `release-gate/checks` 额外要求 `release_gate_checks` |
| `demo-web` | `web`、`content`、`data` | `web`、`content`、`data` | 是 | `course-production/package` 额外要求 `content_validation` |
| `demo-desktop` | `app`、`content`、`harness` | `desktop`、`content` | 是 | 代码变更最终阶段的 `scope_check`；`release-gate/checks` 上的 `scope_check`、`port_check`、`verify` |
| `demo-data` | `data`、`web` | `data`、`web` | 否；对生产数据、backfill、部署、人工验证需要确认 | 任何路由都要求 `inputs.ticket`，格式为 `DEMO-N` |
| `demo-office` | `documents`、`books`、`learning` | `office`、`publishing`、`content` | 是 | — |
| `demo-publishing` | `books`、`courses` | `publishing`、`content` | 是 | — |
| `demo-engineering` | `standards`、`docs` | `engineering`、`office` | 是 | — |
| `demo-finance` | `finance`、`reports` | `finance`、`office` | 是 | — |
| `demo-editorial` | `articles` | `editorial`、`office` | 是 | — |
| `demo-marketing` | `strategy`、`seo`、`ads`、`email`、`analytics`、`social` | `digital-marketing`、`marketing`、`web`、`content`、`data` | 是 | — |
| `demo-ecommerce` | `storefront`、`marketplace`、`promo`、`retention`、`analytics` | `ecommerce`、`digital-marketing`、`marketing`、`web`、`data` | 是 | — |
| `demo-university` | `assignments`、`research`、`practice`、`session`、`defense` | `academic`、`content`、`office` | 是 | — |

守卫定义在 `project.guards` 中并由脚本检查：输入守卫在路由时检查（否则 `project_guard_input`），证据守卫在 `advance` 时检查（添加到该阶段的 `requiredEvidence`）。接入真实项目的说明见 [docs/integration.md](docs/integration.md)。

## 状态、evidence 与批准

文件 `.agent/modes/tasks/<id>.json` 存储状态、模式、阶段、领域、包、权限、approvals、输入、假设、decisions、evidence、历史、`routeId` 和澄清计数。

**Evidence。** `advance` 不仅检查键是否存在，还检查内容：

- 字符串——不短于 8 个字符，且不是「ок/готово/сделано」这类词；
- `{ "type": "command", "command": "...", "exitCode": 0, "output": "..." }`；
- `{ "type": "file", "path": "..." }` — 位于 `--root` 内的文件，保存大小和 SHA-256；
- `{ "type": "url", "url": "https://..." }`，`{ "type": "text", "text": "..." }`。

**批准。** `approve` 将授权写入任务日志。对于具有 `requiresApproval: true` 的转换，需要 `--approved` 和一次性 `--grant <approval.id>`。对于在具有 owner gate 或 `write` 批准要求的项目中的 `write_file`，需要带 `action: "write"` 且覆盖相应 `scope` 的 `approve`。

**转换。** 仅允许按 `catalog/routing/transitions.json` 进行；检查确认和 grant、目标模式的必填输入（`MISSING_REQUIRED_INPUT`）、领域（`AREA_REQUIRED`）和项目守卫。缺失的输入通过 `--input key=value` 传入。

**决策日志。** 保存任务时写入 `route-log.jsonl`：时间、taskId、项目、状态、模式、原因、澄清类型、置信度。语句文本和密钥不会写入其中。

## 自主 runtime：阶段、策略与密钥

这些功能使 ModeSmith 可用于没有自有 Plan/Build、密钥和策略的 ADE。保障仅对通过 ModeSmith MCP 工具执行的操作有效。

### Plan / Build 阶段与环境检测

- 首先运行 `node src/cli.mjs capabilities --root <project>`：检查 BB（thread、permissionMode、interactions、provider capabilities）、OpenCode 和 vault。结果为 `owner` + `mode`（`native` / `adapter` / `fallback` / `unavailable`）矩阵。
- 若阶段由 BB/OpenCode 管理，`phase show` 返回 `external: true` 和所有者，`phase set` 以 `PHASE_MANAGED_EXTERNALLY` 被拒绝；Plan/Build 通过环境手段切换。外部阶段可以通过 `AGENT_MODES_PHASE=plan|build` 告知；阶段未知时 ModeSmith 默认采用 fail-closed 行为。如果环境本身保证 Plan/Build 且需要委托，请在 `.agent/modes/policy.json` 中设置 `"phase": { "unknownExternal": "allow" }`（默认为 `block`；显式外部 `plan` 始终被阻断）。
- 内置 fallback：阶段存储在 `.agent/modes/phase.json`，默认为 `plan`；由用户通过命令 `phase set build` / `phase set plan` 切换。没有切换阶段的 MCP 工具，策略禁止写入 `.agent/modes/**`。
- 在 **Plan** 中允许只读工具：`plan_task`、`get_task`、`list_tasks`、`search_skills`、`get_phase`、`get_capabilities`、`list_dir`、`read_file`、`search_files`、`list_methods`、`search_methods`、`get_method`、`methods_due`。
- 在 **Build** 中额外可用 `route_task`、`advance_task`、`request_approval`、`transition_task`、`write_file`、`exec_command`。每个变更调用仍然需要有效的 `routeId` 和该模式的权限。
- 限制：如果环境未报告当前阶段（例如没有可观察信号的 OpenCode），请为 Build 会话设置 `AGENT_MODES_PHASE=build`；没有显式 build 时，变更类 MCP 工具会被阻断，即使环境已经允许更改。

### 项目策略

内置策略由文件 `.agent/modes/policy.json` 补充：

```json
{
  "read": { "allow": ["**"], "deny": ["**/.env", "**/*.key"] },
  "write": { "allow": ["**"], "deny": [".git/**", ".agent/modes/**", "**/.env"] },
  "exec": {
    "timeoutMs": 120000,
    "maxOutputBytes": 200000,
    "allow": ["*"],
    "deny": []
  },
  "secrets": { "allow": ["*"] }
}
```

- 策略按路径检查读取和写入、检查 `exec` 命令与密钥名称。
- `list_dir` 和 `search_files` 不显示也不索引被禁止读取的文件。
- 默认禁止读取 `.env`、密钥和 `.ssh`，禁止写入 `.git/**` 和 `.agent/modes/**`。

### 工具网关与 `exec_command`

- `write_file` 需要 Build、`routeId`、`write` 权限、策略允许、位于根目录内的路径，以及项目要求时的写入批准。
- `exec_command` **只启动 `project.commands[commandId]` 中命名的命令**——智能体不能传入任意 shell 字符串。
- 要求：Build、`routeId`、`local-exec` 权限、策略允许。在具有 owner gate 或对 `local-exec`/`test`/`build` 有批准要求的项目中，需要带 `action: "local-exec"` 且 `scope: "<commandId>"` 或 `"*"` 的 `approve`。
- 密钥通过 `secrets: ["NAME"]` 传递，从 vault 读取并注入进程环境；在输出和任务历史中，其值会被替换为 `***`。
- `exec_command` 在主机上运行命令；执行隔离（容器/沙箱）由 ADE 负责。
- 返回 `exitCode`、`timedOut`、`stdout`、`stderr`、`truncated`；`gateway_exec` 事件写入任务历史（记录密钥名称，不记录值）。

### 密钥

### 密钥

- 有 OS keychain（Linux `secret-tool`/libsecret 或 macOS `security`）时密钥存于其中；可用 `MODESMITH_SECRETS_BACKEND=keychain|vault` 固定后端，`MODESMITH_KEYCHAIN_BACKEND=none` 禁用 keychain。Fallback vault：`~/.modesmith/vault.json`（`MODESMITH_VAULT_FILE`），AES-256-GCM 加密，密钥通过 scrypt 从 `MODESMITH_VAULT_PASSPHRASE` 派生。
- CLI：`node src/cli.mjs secrets init`、`secrets set NAME`（值从 stdin 读取且不打印）、`secrets list`（仅名称）、`secrets remove NAME`。
- 没有读取密钥值的 MCP 工具：智能体只操作名称，值被注入到子进程。
- 限制：没有 OS keychain 的 fallback vault 会把主口令保存在进程环境中；Windows 仍使用 fallback vault；严格保护需要在不给智能体原生 shell 的情况下运行 MCP。

## MCP、Plan/Build 与操作网关

- **阶段与 Build：** `plan_task` 不写磁盘、不创建任务、不发放 `routeId`；`route_task` 和其他变更工具仅在 `build` 阶段可用（否则 `BUILD_PHASE_REQUIRED`）。`routeId` 在转换到其他模式时改变，并在澄清/阻断时清零。
- **写入网关：** `write_file` 需要 Build、有效的 `routeId`、该模式的 `write` 权限、policy allow、位于项目根目录内的路径（不含 `..` 和符号链接），以及项目要求时的写入 approval。错误：`BUILD_PHASE_REQUIRED`、`ROUTE_REQUIRED`、`PERMISSION_DENIED`、`POLICY_DENIED`、`APPROVAL_REQUIRED`、`PATH_OUTSIDE_ROOT`。
- **命令网关：** `exec_command` 仅在主机上启动命名的 `project.commands[commandId]`；需要 Build、`routeId`、`local-exec` 权限、policy allow，以及在 owner gate 时的 `local-exec` approval。Vault 密钥按名称注入并在输出中脱敏。
- **项目绑定：** MCP 上下文在创建时固定项目；具有其他值的 `project`/`proposal.project` 会以 `PROJECT_MISMATCH` 被拒绝，未绑定时返回 `PROJECT_REQUIRED`。`write_file` 还检查任务是否属于已绑定的项目。
- **保证边界：** “智能体无法忘记”只对通过网关执行的操作有效。ADE 的原生 write/shell 工具应被禁用或同样经过网关。目前网关覆盖文件、读取和命名命令；网络、部署和任意 shell 在路线图中。

## 内置技能目录

`catalog/skills/` 包含 114 个已验证技能：53 个自有（34 个 `internal` 和 19 个 MIT 营销技能）与 61 个外部技能，均带固定清单和许可证；归属信息见 `catalog/skills/README.md`。不再按需从 GitHub 下载：任何项目均可离线通过 `search_skills`/`list_skills`/`get_skill` 访问该目录。

- `plan_task` 和 `route_task` 在 `decision.skills` 中返回模式自带技能（`skillRefs`/`optionalSkillRefs`）以及从 store（`skillsDir` / `~/.modesmith/skills`，`contextMatch: true`）匹配的本地技能。
- 内置技能标记 `bundled: true`、只读，且不会被同 `id` 的本地记录覆盖。
- `get_skill({ id, routeId })` 校验清单完整性并记录加载；在路由必填技能全部加载前，`write_file`/`exec_command` 返回 `SKILL_NOT_LOADED`；`transition_task` 重置已加载列表。`get_skill({ id, file })` 读取清单中的文件（`references/*.md`）而无需加载整个参考。
- `skills sync opencode` 默认最小化（技能按路由通过 `get_skill` 读取）；`--all`（`skills sync opencode --all`、`connect opencode` 的 `nativeSkills: "all"`、`install.mjs --all-skills`、`MODESMITH_NATIVE_SKILLS=all`）将已验证的内置与本地技能复制到 `~/.config/opencode/skills/modesmith/<id>/SKILL.md`；`disconnect opencode` 删除托管目录。
- 本地 store 与离线交换：`skills list/search/verify` 无网络可用；`skills export/import` 以 bundle 形式转移已验证技能，并校验清单、重新扫描；HTTP 同步已移除（ADR 0001）。

## 方法库与修订

`catalog/methods/` 包含完整地图：**18 个领域**、**114 种策展方法**，`catalog/authorities/sources.json` — **110 个权威来源与学派**（人物、组织、标准）。方法文本是带来源引用的独立转述；不是书籍的复制，也不表示作者认可。

```powershell
node src/cli.mjs methods domains
node src/cli.mjs methods list --domain security-privacy
node src/cli.mjs methods search --query "threat model"
node src/cli.mjs methods show threat-modeling
node src/cli.mjs methods due --now 2027-07-01
node src/cli.mjs methods review threat-modeling --note "已核验来源与步骤" --interval-days 180
```

每种方法包含：用途、何时适用与何时不适用、步骤、反模式、质量标准、`authorityIds`、风险、状态和修订日期（`addedAt`、`reviewedAt`、`reviewDueAt`、`reviewedBy`、`notes` 历史）。`methods due` 显示过期的修订；`methods review` 更新检查日期、下次日期和状态。MCP 工具 `list_methods`、`search_methods`、`get_method`、`methods_due` 在 Plan 和 Build 中作为只读工具可用。

模式通过 `methodRefs` 与方法关联：`plan`、`route`、`task advance`、`transition` 和任务续接返回 `decision.methods` / `methods` — 当前阶段的紧凑步骤、反模式和质量标准集合。`validate` 检查所有模式引用是否指向现有方法。完整方法卡片可通过 `get_method` 或 `methods show` 获取。

状态：`active`、`stale`、`deprecated`、`draft`。初始策展标记为 `reviewedBy: "baseline-curation-v0.5"`。未经专家审查的高风险方法（`risk: "high"`，包括医疗、法律、金融、工程、安全）会转为 `draft`：`validate` 拒绝没有 `reviewedBy: "owner-review"`/`expert-review*` 的 `active`，`methods due` 返回 `policyViolations` 并以退出码 1 结束，路由中显示 `status`/`warning`。专家审查：`methods review <id> --note "..." --status active`（见 `catalog/methods/README.md`）。

## 分类器 Eval

- `eval/cases.json` — 310 条标注语句（初始合成集合；需要以真实请求扩充）。
- `npm run eval` — 在基准卡片上检查路由器的决策，包括对澄清的后续回答。
- `npm run eval:value` — ModeSmith 流程与直接操作的实验室微基准（时间、令牌、澄清、evidence、audit）；报告与现场测量协议见 [docs/value-report.md](docs/value-report.md)，楔子决策见 [ADR 0002](docs/adr/0002-value-wedge-and-scope.md)。
- `npm run eval:classifier -- --predictions predictions.json` — 评估模型根据语句构建的卡片：`action`/`object`/`area` 准确率、决策、`unsafeAutoProceed`、`overClarification`、缺失的预测。
- 文件格式：`{ "predictions": { "<case-id>": { "action": "...", "object": "...", "confidence": 0.9, ... } } }` 或数组 `[{ "id": "...", "proposal": {...} }]`。
- `catalog/routing/classifier-guide.md` — 示例、反例和置信度校准。

## 环境变量

- `AGENT_MODES_HOME` — 库的根目录；
- `AGENT_MODES_PROJECT` — 项目 id；
- `AGENT_MODES_TASKS_DIR` — 状态目录；
- `AGENT_MODES_SKILLS_DIR` — 本地技能 store 目录；
- `MODESMITH_VAULT_FILE` — 加密 vault 的路径（默认 `~/.modesmith/vault.json`）；
- `MODESMITH_SECRETS_BACKEND` — `auto`（默认，有 keychain 时使用）、`keychain` 或 `vault`；
- `MODESMITH_KEYCHAIN_BACKEND` — `auto`/`macos`/`secret-tool`/`none`；
- `MODESMITH_VAULT_PASSPHRASE` — vault 主口令（至少 8 个字符）。

## 仓库结构

```text
ROUTER.md                     代理协议
catalog/routing/              词汇表、矩阵、策略、澄清、转换、分类指南
catalog/flows/<id>/           flow.json + FLOW.md + templates（21 个流程）
catalog/rulesets/<id>/        ruleset.json + RULESET.md（18 个版本化规则集）
src/
  cli.mjs                     CLI
  registry.mjs                注册表校验、detectProject、doctor、init-project
  router.mjs                  纯路由逻辑
  evidence.mjs                evidence 校验与规范化
  gateway.mjs                 routeId、requireActiveRoute、write_file 网关 + policy 检查
  capabilities.mjs            环境能力检测（BB/OpenCode）与 native/adapter/fallback 矩阵
  phase.mjs                   Plan/Build：外部所有者或 fallback phase.json
  policy.mjs                  路径、命令与密钥策略
  exec.mjs                    主机上运行命名命令、密钥脱敏
  secrets.mjs                 OS keychain（secret-tool/security）+ 实验性 AES-256-GCM vault（ADR 0001）
  skills.mjs                  内置技能目录、搜索、完整性、同步
  mcp.mjs                     MCP JSON-RPC（stdio）与工具：plan/route/tools/exec/secrets
  tasks.mjs                   状态、planTask、阶段、转换、approvals、route-log
  methods.mjs                 方法库、搜索、修订报告、review
  util.mjs                    错误与工具函数
catalog/
  methods/taxonomy.json       18 个领域的地图
  methods/<domain>/pack.json  领域方法（共 114）
  authorities/sources.json    110 个权威来源与学派的登记表
  modes/<id>/                 mode.json + MODE.md（57 个模式）
  packs/<id>/                 pack.json + PACK.md（19 个包）
  projects/demo-*.json        用于示例与测试的合成演示档案
tests/*.test.mjs           分领域 unit/CLI 测试（routing、onboarding、ops、catalog、mcp-stdio、engineering）
eval/cases.json               标注短语与参考决策
eval/run.mjs                  路由决策 eval
eval/classifier.mjs           基于 predictions 的 classifier eval
docs/                         架构、添加模式、集成、MCP/网关/技能
```

## 检查

- `npm test` — 完整测试套件：矩阵、置信度与风险、澄清和轮次限制、领域、必填输入、项目守卫、状态、结构化 evidence、转换和 grant 日志、detectProject/init-project、doctor、分类器 eval、CLI、Plan/routeId、写入网关和 policy、项目绑定和 AGENT_MODES_PROFILE、MCP JSON-RPC（stdio）、state v1→v2 迁移、task cancel、write_file 备份/回滚、route-log 轮转、阶段/policy 和外部阶段、capability detection 和 BB 适配器、路由 fuzz、密钥 vault、host runner 和 MCP `exec_command`、内置技能目录、route --explain、audit insights、eval calibration、catalog audit、方法库和修订。
- `npm run eval` — 310 个场景（314 项检查）；`unsafeAutoProceed` 和 `overClarification` 必须为 0。
- `node src/cli.mjs validate` — 注册表完整性。
- `node src/cli.mjs doctor [--root <path>] [--project <id>] [--client <claude|cursor|codex|opencode>]` — 环境检查：OS/Node、库、项目、阶段、ADE 能力与 MCP 客户端；警告会说明未配置的内容并给出修复命令。支持矩阵见 [docs/support-matrix.md](docs/support-matrix.md)。
- `npm run check` — validate + test + eval + `check:cjs`。
- `npm run lint` — JS 语法（`node --check`）、JSON、行尾空格/制表符/换行/冲突标记；`npm run format:check` / `npm run format` — 无依赖检查/格式化（`scripts/format.mjs`）；`npm run coverage` — Node.js 内置测试覆盖率。
- `node src/cli.mjs validate` 校验 mode/profile/policy/proposal/flow/ruleset 的 JSON Schema（`catalog/schemas/*.schema.json`）并输出 `schemas`。
- `npm run typecheck` — BB 插件的 TypeScript 检查（先执行 `npm --prefix integrations/bb-plugin ci --ignore-scripts`）；`npm run release:check` — 根目录 zero-deps、workflow 同步、runtime pin、BB 插件 manifest，以及（有 `bb` 时）build/publish-check。

## 目标架构与路线图

下文的路线图讨论是 2026-12-23 的历史快照（见 [docs/release-review.md](docs/release-review.md)），不代表当前 0.17.3 的行为。当前行为见 [CHANGELOG.md](CHANGELOG.md) 和 [docs/support-matrix.md](docs/support-matrix.md)。

### 1. 可移植软件与自动发现

目标：软件可以位于任意位置，而智能体通过一个轻量锚点找到它。

- **Bootstrap 安装器/启动器**：PATH 中的一个轻量常驻命令 `modesmith` 或 MCP 连接；库本身可位于任意目录。
- **安装注册表**（`~/.modesmith/...`）：启动器知道活动版本所在位置，并能够切换/固定版本。
- **项目内查找**：标记 `.agent/modes/project.json` 存储别名/版本，而不是绝对路径；项目保持可移植。
- **`locate`/`status` 命令**：显示实际使用的安装、库、项目、档案和配置。
- **信任检查**：按路径找到的软件在运行前依据清单/版本/来源进行检查。

### 2. 智能体引导的初始设置与后续调整

目标：用户无需手工编辑配置；智能体通过对话引导设置，但由确定性引擎应用变更。

- **Setup plan**：智能体收集意图，提出结构化计划（库路径、项目档案、状态目录、技能目录、MCP 连接），展示后经确认再应用。
- **幂等 apply**：`--dry-run`、备份、回滚、应用后检查。
- **持续调整**：智能体注意到新的领域/命令/术语时，提出档案或词汇表补丁并展示 diff；不做静默自改。
- **Setup 检查**：通过 `plan_task`/`list_tasks`/`get_task` 做只读 smoke；`route_task` 仅在临时项目和单独的临时任务目录中运行，随后清理，以免在工作项目中留下测试任务和 `route-log.jsonl`。

### 3. 分层配置

领域顺序：**会话 → 环境 → 项目 → 用户 → 服务器**。

| 领域 | 决定什么 | 示例 |
|---|---|---|
| 会话 | 一次性覆盖 | 临时项目/领域、Plan/Build |
| 环境 | 具体工作环境 | 绑定的项目、状态目录、offline 缓存、MCP URL |
| 项目 | 项目规则 | 档案、领域、命令、守卫、owner gate、库版本 |
| 用户 | 个人偏好 | 语言、状态详细程度、本地技能 store 目录 |
| 服务器 | 通用策略与目录 | 共享规则、审计、retention |

规则：**偏好**由更近的层级覆盖，**策略和禁止项**由更严格/更高的层级决定；用户和会话不能放宽服务器或项目的禁止。`status` 显示每个参数的有效值及其来源。

### 4. 用户友好的界面

- 聊天替代 CLI：智能体自行调用工具，用户用普通语言描述任务。
- 简短状态行：项目、模式、阶段、检查。
- 澄清——一个带 2–4 个清晰选项的问题，不暴露内部名称。
- 确认——卡片附带对后果的清晰说明；approvals 日志自动维护。
- 面向用户的清晰错误与下一步操作，而不是 JSON 代码。

### 5. 服务器、离线与同步

- 本地模式是主要模式：stdio MCP/CLI、文件/SQLite、内置技能目录。
- 服务器是可选的：经审核技能的公共目录、团队策略、审计、approvals 同步、集中式 MCP。
- 离线：内置技能和策略缓存可用；本地技能通过 bundle（`skills export/import`）交换。

### 6. 网关扩展与组合

- 网关已覆盖 `write_file` 和针对档案命名命令的 `exec_command`；还需将统一原则 `routeId + permission + approval` 扩展到网络、部署、发布和生产数据。
- ADE 中的严格模式：原生变更工具被禁用，或通过网关代理。
- 完整周期配方：模式组合（`webapp-fullcycle`：discovery → feature-delivery → security-review → release-gate；`content-from-books`；`security-audit-and-fix`）。
- 根据重复出现的请求新增原子模式：例如 `refactor`、`dependency-upgrade`。
- 扩展 eval：来自项目历史的 50–100+ 条真实语句、影子运行、基于 `route-log` 的指标。

### 7. 状态与本地技能的可靠性

- 并发调用时的锁定、状态版本迁移、已完成任务的归档和 retention。
- 密钥已在 `exec_command` 输出中脱敏且不进入历史；已添加 OS keychain 适配器（`secret-tool`/`security`，vault fallback）；evidence/任务中的密钥检查仍待完善。
- 本地技能：清单完整性校验、离线 bundle 交换与 OpenCode 原生同步。

## 当前限制

- **方法库是初始策展而非专家认证**：18 个领域、114 种方法、110 个来源；高风险领域需要额外专家确认，修订仍为手动（`methods review`/`due`）。
- **公开仓库仅含 demo 档案**：真实项目在本地保存档案（`.agent/modes/profile.json`）；写入他人仓库需要所有者许可。
- **审批**：智能体通过 `request_approval` 创建 pending 请求，用户在 CLI 运行 `approve --task <id> --request <req-id> ...` 或使用 BB 面板/OpenCode 菜单按钮确认。若未启用 strict 且智能体可访问原生 shell，审批保证不成立。
- **网关**仅覆盖 `write_file`、只读文件工具以及档案命名命令的 `exec_command`；绕过网关的网络、部署、发布、生产数据和 ADE 原生工具不受控制。
- **命令**：`exec_command` 在主机上运行，无容器隔离；Docker 沙箱已移除，隔离由 ADE 负责。长度 ≥4 的 vault/keychain 密钥会在 evidence/note/approvals/`write_file` 中检查；有 `secret-tool`/`security` 时使用 OS keychain，Windows 仍为实验性 fallback vault。
- **技能目录**完全内置（114 个技能、清单与许可证）；不再按需从 GitHub 下载。61 个外部技能固定在 commit SHA，不自动更新；许可证有明确的 `licenseStatus`（MIT/Apache-2.0/internal — `allowed`，`NOASSERTION` `doc-coauthoring` — `unverified`），provenance 与目录预算（12 MiB，当前约 10.2 MiB；为离线保留字体与 XSD）记录在 [catalog/skills/README.md](catalog/skills/README.md)。本地 store 用于手动/离线技能。
- **Eval**：310 个场景（314 项检查），部分为模板生成；仍需真实用户语句、阈值校准，以及对缺失 `security-fix` 这类空白的守卫。
- **插件**：BB 通过 git/path 安装（`bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith`），OpenCode 通过 `integrations/opencode-plugin/install.mjs`；runtime bootstrap 固定到已发布标签 `bb-plugin/v1.0.0`（2026-12-24），首次运行需要 git/网络。没有 CD/自动发布：标签、版本和 `bb plugin publish` 均为在 CI 绿色并通过 `npm run release:guard` 后由所有者手动执行。OpenCode Psychoscript 插件已在 2.6.5 验证（GUI contract 1.22；Desktop 按钮、服务器/Web 插件列表与 `/api/plugin` 的 `server: true`、TUI `/modesmith`；自更新校验 manifest、exports 与 CommonJS/ESM 语法，经临时文件原子替换并在失败时回滚；OpenCode 2.6.5 已不支持 legacy `.cjs`）；BB marketplace：`bb-plugin` topic 与 `bb-plugin/v1.0.0` 标签已发布（`bb plugin publish --check` 返回 `tagPushed: true`；crawler 约 30 分钟内收录；上次 crawl 看到 `0.1.20`）；CI/CD 状态见 [docs/ci-cd-audit-2026-12-24.md](docs/ci-cd-audit-2026-12-24.md)。
- **1.0 契约**：23 个 MCP 工具及其 JSON 模式（快照 `tests/fixtures/contracts/mcp-tools.v1.json`）、CLI JSON 顶层键、`opencode-state`（`schemaVersion: 1`）、`plugin.toml`（面向 OpenCode 2.6.5 的 contract 1.22）以及带 0.17.x 迁移的任务状态 v2 已冻结；fallback secrets vault（当无 OS keychain 时）、OpenCode GUI 部分和研究性 eval 仍为实验性——决定与后果见 [ADR 0003](docs/adr/0003-1.0-contracts-and-scope.md)。
- **仍待解决**：CI 插件 e2e（live 为 scheduled）。已实现：按 `MODESMITH_ROUTE_LOG_MAX_BYTES`/`MODESMITH_ROUTE_LOG_MAX_ENTRIES` 将 route-log 自动轮转到 `archive/`，并按 `MODESMITH_ROUTE_LOG_ARCHIVE_MAX_AGE_DAYS`（180）/ `MODESMITH_ROUTE_LOG_ARCHIVE_KEEP`（50）保留归档、任务取消（`task cancel`）与 `write_file` 回滚（`rollback`）、档案自动 bootstrap（`AGENT_MODES_AUTO_PROFILE` / `autoProfile`）、分层偏好（`preferences show`）、`setup plan/apply`、`audit archive`、OpenCode/BB 的 approval UI（BB 面板自动发现所有带 `.agent/modes` 的项目/workspace/worktree，并按项目与路径分组 pending）。完整报告见 [docs/release-review.md](docs/release-review.md)。
