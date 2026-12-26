[Русский](README.ru.md) | [English](README.md) | [हिन्दी](README.hi.md) | [中文](README.zh.md)

# ModeSmith

> [!NOTE]
> 本页已同步新 README 的首屏与安装说明；完整参考资料目前为英文 [docs/reference.md](docs/reference.md)，俄语规范版为 [README.ru.md](README.ru.md)。中文完整翻译的同步与校对见 [issue #12](https://github.com/Trexx228/modesmith/issues/12)。

**面向编码智能体的确定性路由 + 强制 evidence、批准与哈希链审计。**

ModeSmith 为 Claude Code、OpenCode、BB、Cursor、Codex 以及其他 MCP 兼容的智能体环境增加一层确定性的控制层。智能体负责理解请求；ModeSmith 从注册表中选择模式、阶段、项目区域、质量包、技能和方法，并通过 stdio MCP 网关强制执行 Plan/Build 阶段、项目守卫、批准与证据要求。

- **确定性路由：** 动作 + 对象、置信度、风险、区域、必需输入和项目守卫共同决定模式与阶段，而不是依赖提示词措辞。
- **受控执行：** `write_file`、命名命令 `exec_command`/`deploy_command`/`publish_command` 与 `network_request` 需要路由、权限、策略允许、路径约束以及必要的批准；容器隔离默认 `exec.isolation: auto`（有 Docker/Podman 时使用容器，否则回退到主机并给出警告）。
- **强制 evidence 与批准：** 结构化 evidence 和一次性 grant 防止智能体跳过证明；没有接受的 evidence 就无法推进阶段。
- **哈希链审计：** 路由决策、网关操作、批准与 evidence 事件都会被记录以便验证。
- **可移植且保护隐私：** 项目档案保存在本地 `.agent/modes/profile.json`；公开仓库只包含合成的演示档案。
- **零运行时依赖：** Node.js 22+，仅使用 stdio MCP（无 HTTP 传输）。

![ModeSmith 演示：route_task -> 策略网关 -> 批准 -> evidence -> 审计](docs/assets/demo.gif)

*受控流程的简短合成演示（仅作示意，不是基准测试）。`npm run eval:value` 实验室代理检查（5 个代表性场景，不是现场基准测试）：*

| 检查 | 无 ModeSmith | 使用 ModeSmith |
|---|---:|---:|
| Unsafe auto-proceed（歧义任务） | 1 | 0 |
| Evidence 强制接受 | 0/4 | 4/4 |
| 哈希链审计 | — | 4/4 通过 |

选择性路由返回约 1.1K tokens 的相关指引，而完整目录为 48K（该 lab proxy 中 baseline 为 48,421 tokens，ModeSmith 决策上下文为 1,144.4 tokens；**不是真实场景的 token 节省**）。现场验证仍在进行——历史真实会话限制、脚本化运行与首次 1.2.0 实机检查见 [docs/value-report.md](docs/value-report.md) §5–8。

## 一条命令安装

**BB：**

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

**Claude Code（原生插件市场）：**

```powershell
claude plugin marketplace add Trexx228/modesmith; claude plugin install modesmith@modesmith
```

**OpenCode**（PowerShell；macOS/Linux 请运行 `curl -fsSL https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -o install-modesmith.mjs && node install-modesmith.mjs && opencode reload`）：

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs; node install-modesmith.mjs; opencode reload
```

需要 OpenCode 2.6.5（Psychoscript GUI contract 1.22）、Node.js 22+、`git`，首次安装需要访问 GitHub。Desktop 输入框上方的胶囊在本地运行；服务器 Web 版本不会运行外部 GUI 插件，而是通过 `/api/plugin` 将 ModeSmith 显示为服务器插件（详见 [docs/reference.md](docs/reference.md#installing-plugins-user-guide)）。

**任意 MCP 兼容 ADE**（Claude Code、Cursor、Codex、Windsurf、Gemini、VS Code、通用 JSON/TOML）：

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

## 安全与边界

- 公开仓库只包含合成演示档案；真实项目档案保存在本地，不会被提交。
- 写文件、读取文件和命名命令都经过路由、权限、策略与路径约束检查。
- 密钥只按名称注入子进程，输出和历史记录中会脱敏为 `***`。
- 审批需要一次性 grant；ModeSmith 不替代 ADE 自身的沙箱、模型或全局策略。
- MCP 仅支持 stdio；没有 HTTP 传输，也不会在运行时按需从 GitHub 拉取技能。
- 本地技能与服务端策略仍由用户和 ADE 控制；ModeSmith 只保证经过其 MCP 工具的操作受控。
- 所有命令输出 JSON，错误也以 JSON 返回，便于智能体和脚本稳定解析。

## 核心能力

- **模式与质量包：** 路由覆盖软件、数据、内容、办公、工程、财务、法律、健康、营销、学术和出版等场景；每个模式定义阶段、风险、区域策略、权限和证据要求。
- **项目守卫与状态：** 支持 `DEMO-N` 等项目输入守卫、`scope_check`、`content_validation`、`release_gate_checks` 以及结构化 evidence（`command`、`file`、`url`、`text`）。
- **Plan/Build 与策略：** 检测 BB/OpenCode 的原生能力；回退阶段文件为 `.agent/modes/phase.json`；`.agent/modes/policy.json` 控制读写路径、命令和密钥。
- **密钥与网关：** 支持 OS keychain（`secret-tool`/`security`）和首次使用会警告的实验性 AES-256-GCM fallback vault；`exec_command`/`deploy_command`/`publish_command` 只执行项目档案中的命名命令，对 `args` 进行 shell 转义并隐藏密钥值，其中 `deploy`/`publish` 必须一次性批准。
- **内置技能与方法：** 离线技能目录、`get_skill` 按需读取、方法库及修订检查；MCP 仅使用 stdio，且不会按需从 GitHub 下载技能。
- **插件与更新：** BB 适配器、OpenCode Psychoscript 插件（Desktop 胶囊、server 部分、TUI `/modesmith`）以及通用跨平台插件。

## 设计原则

- **模型负责理解，脚本负责约束：** 不让正则猜测语义；智能体填写结构化卡片，由确定性代码校验路由、权限和证据。
- **先计划再执行：** Plan 阶段只读，Build 阶段才发放 `routeId`；高风险模式在置信度不足时要求澄清或阻断。
- **最小权限：** 读写路径、命名命令和密钥都受项目策略限制；工作区外的路径和受保护文件默认拒绝。
- **可审计：** 每个任务保留决策、证据、批准、转换和调用历史，route-log 不保存原始措辞和密钥。
- **可移植：** 同一个模式和项目档案可跨 Android、Web、桌面、数据和内容流程复用，不绑定具体仓库。

## 兼容的 ADE 与扩展

- **Claude Code / Cursor / Codex：** 通过 `connect claude|cursor|codex` 或通用插件写入项目 MCP 配置和 `modesmith-router` 技能。
- **BB / OpenCode：** 原生适配器提供侧边栏页面或 GUI 胶囊、批准列表、运行时更新和技能路由。
- **其他 MCP 客户端：** 支持 generic JSON/TOML 配置；也可以直接运行 `node src/cli.mjs mcp` 通过 stdio 接入。

## 社区与反馈

- 问题与缺陷：[Issues](https://github.com/Trexx228/modesmith/issues)
- 使用交流与公告：[Discussions](https://github.com/Trexx228/modesmith/discussions)
- 安全漏洞报告：[SECURITY.md](SECURITY.md)

## 从源码快速检查

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

## 文档

- [docs/reference.md](docs/reference.md) — 完整英文参考：安装细节、CLI、MCP 工具、模式、质量包、项目档案、状态与证据、独立 runtime、内置技能、方法库、eval、环境变量、仓库结构、检查、路线图与当前限制。
- [ROUTER.md](ROUTER.md) — 智能体路由协议。
- [docs/architecture.md](docs/architecture.md) — 架构与决策。
- [docs/integration.md](docs/integration.md) — 连接到实际项目。
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) — MCP 网关、策略与技能目录。
- [docs/adding-a-mode.md](docs/adding-a-mode.md) — 添加模式。
- [docs/support-matrix.md](docs/support-matrix.md) — 操作系统与 ADE 支持矩阵。
- [docs/release-notes-1.2.0.md](docs/release-notes-1.2.0.md) — 发布说明；[CHANGELOG.md](CHANGELOG.md) — 变更历史。
- [SECURITY.md](SECURITY.md) 与 [THREAT-MODEL.md](THREAT-MODEL.md) — 安全策略与威胁模型。
- [CONTRIBUTING.md](CONTRIBUTING.md) — 贡献规则。

## 状态

当前版本为 ModeSmith 1.2.0；CI 在 Ubuntu 与 Windows 的 Node 22/24/26 上运行，并包含 `plugin` smoke job、`plugin-e2e`（OpenCode、universal/Claude/BB 插件安装与 MCP handshake）以及 `container-e2e`（实时 Docker 隔离测试）。发布说明见 [docs/release-notes-1.2.0.md](docs/release-notes-1.2.0.md)；已知限制与路线图见 [docs/reference.md](docs/reference.md#current-limitations)。
