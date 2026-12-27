[Русский](README.ru.md) | [English](README.md) | [हिन्दी](README.hi.md) | [中文](README.zh.md)

# ModeSmith

> [!NOTE]
> 本页首屏与安装说明已与英文 [README.md](README.md) 和俄语 [README.ru.md](README.ru.md) 同步；完整参考资料目前为英文 [docs/reference.md](docs/reference.md)。中文完整参考翻译与校对仍在 [issue #12](https://github.com/Trexx228/modesmith/issues/12) 跟踪。

**面向编码智能体的确定性路由 + 强制 evidence、批准与哈希链审计。**

ModeSmith 为 Claude Code、OpenCode、BB、Cursor、Codex 以及其他具备 MCP 能力的智能体环境增加一层确定性控制层。智能体负责理解请求；ModeSmith 从注册表中选择模式、阶段、项目区域、质量包、技能和方法，并通过 stdio MCP 网关强制执行 Plan/Build 阶段、项目守卫、批准与 evidence 要求。

- **确定性路由：** 动作 + 对象、置信度、风险、区域、必需输入和项目守卫共同决定模式与阶段，而不是依赖提示词措辞。
- **受控执行：** `write_file`、命名命令 `exec_command`、`deploy_command`、`publish_command` 与 `network_request` 需要路由、权限、策略允许、路径约束以及必要的批准；容器隔离默认 `exec.isolation: auto`（有 Docker/Podman 时使用容器，否则回退到主机并给出警告）。
- **密钥与网关：** 使用 OS keychain（`secret-tool`/`security`）或首次使用时给出警告的实验性 AES-256-GCM fallback vault；`deploy_command`/`publish_command` 需要一次性批准、对 `args` 进行 shell 转义，并在输出和历史记录中隐藏密钥值。
- **强制 evidence 与批准：** 结构化 evidence 和一次性 grant 防止智能体跳过证明；没有通过校验的 evidence 就不能推进阶段。
- **哈希链审计：** 路由决策、网关操作、批准与 evidence 事件都会被记录并可供校验。
- **可移植且保护隐私：** 项目档案保存在本地 `.agent/modes/profile.json`；公开仓库只包含合成的演示档案。
- **零运行时依赖：** Node.js 22+，仅使用 stdio MCP（无 HTTP 传输）。

![ModeSmith 演示：route_task -> 策略网关 -> 批准 -> evidence -> 审计](docs/assets/demo.gif)

*受控流程的简短合成演示（仅作示意，不是基准测试）。`npm run eval:value` 实验室代理检查（5 个代表性场景，不是现场基准测试）：*

| 检查 | 无 ModeSmith | 使用 ModeSmith |
|---|---:|---:|
| Unsafe auto-proceed（歧义任务） | 1 | 0 |
| Evidence 强制执行 | 0/4 | 4/4 |
| 哈希链审计 | — | 4/4 通过 |

选择性路由返回约 1.1K tokens 的相关指引，而完整目录为 48K（该 lab proxy 中 baseline 为 48,421 tokens，ModeSmith 决策上下文为 1,144.4 tokens；**不是真实场景的 token 节省**）。现场验证仍在进行——历史真实会话限制、脚本化运行与首次 1.2.0 实机检查见 [docs/value-report.md](docs/value-report.md) §5–8。

## 一条命令安装

**BB：**

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

**Claude Code**（原生插件市场）：

```powershell
claude plugin marketplace add Trexx228/modesmith; claude plugin install modesmith@modesmith
```

**OpenCode**（PowerShell；macOS/Linux 请运行 `curl -fsSL https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -o install-modesmith.mjs && node install-modesmith.mjs && opencode reload`）：

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs; node install-modesmith.mjs; opencode reload
```

需要 OpenCode 2.6.5（Psychoscript GUI contract 1.22）、Node.js 22+、`git`，首次安装需要访问 GitHub。Desktop 输入框上方的胶囊在本地运行；服务器 Web 版本不会运行外部 GUI 插件，而是通过 `/api/plugin` 将 ModeSmith 显示为服务器插件（详见 [docs/reference.md](docs/reference.md#installing-plugins-user-guide)）。

**任意具备 MCP 能力的 ADE**（Claude Code、Cursor、Codex、Windsurf、Gemini、VS Code、通用 JSON/TOML）：

```powershell
git clone https://github.com/Trexx228/modesmith.git; node modesmith/integrations/universal-plugin/install.mjs --client auto
```

已有本地检出时：`node integrations/universal-plugin/install.mjs --client auto`。

## 工作流程

1. 智能体填写严格的路由卡（`action`、`object`、`confidence`、`scope`、`inputs`、`alternatives`）。
2. ModeSmith 按注册表和项目守卫校验，并返回模式、阶段、文档、质量包、技能和方法。
3. 在 Plan 阶段工具只读；进入 Build 后智能体获得 `routeId`，所有变更操作都必须经过策略网关。
4. 修改前必须加载路由要求的技能；推进阶段前必须提交结构化 evidence 并获得必要批准。

支持的入口：BB 插件、OpenCode 插件（Desktop 胶囊、服务器插件、TUI `/modesmith`）、通用 MCP 插件、`connect claude|cursor|codex|generic`，以及直接使用 CLI 或 stdio MCP。完整参考见 [docs/reference.md](docs/reference.md)。

## 从源码快速检查

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

## 文档

- [docs/reference.md](docs/reference.md) — 完整英文参考：安装细节、CLI、MCP 工具、模式、质量包、项目档案、状态与 evidence、独立 runtime、内置技能、方法库、eval、环境变量、仓库结构、检查、路线图与当前限制。
- [ROUTER.md](ROUTER.md) — 智能体路由协议。
- [docs/architecture.md](docs/architecture.md) — 架构与决策。
- [docs/integration.md](docs/integration.md) — 连接到实际项目。
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) — MCP 网关、策略与技能目录。
- [docs/adding-a-mode.md](docs/adding-a-mode.md) — 添加模式。
- [docs/support-matrix.md](docs/support-matrix.md) — 操作系统与 ADE 支持矩阵。
- [docs/release-notes-1.4.2.md](docs/release-notes-1.4.2.md) — 发布说明；[CHANGELOG.md](CHANGELOG.md) — 变更历史。
- [SECURITY.md](SECURITY.md) 与 [THREAT-MODEL.md](THREAT-MODEL.md) — 安全策略与威胁模型。
- [CONTRIBUTING.md](CONTRIBUTING.md) — 贡献规则。

## 状态

当前版本为 ModeSmith 1.4.2；CI 在 Ubuntu 与 Windows 的 Node 22/24/26 上运行，并包含 `plugin` smoke job、`plugin-e2e`（OpenCode、universal/Claude/BB 插件安装与 MCP handshake）以及 `container-e2e`（实时 Docker 隔离测试）。发布说明见 [docs/release-notes-1.4.2.md](docs/release-notes-1.4.2.md)；已知限制与路线图见 [docs/reference.md](docs/reference.md#current-limitations)。
