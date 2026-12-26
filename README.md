[Русский](README.ru.md) | [English](README.md) | [हिन्दी](README.hi.md) | [中文](README.zh.md)

# ModeSmith

**Deterministic routing + enforced evidence, approvals, and hash-chain audit for coding agents.**

ModeSmith adds a deterministic control layer to Claude Code, OpenCode, BB, Cursor, Codex, and any other MCP-capable agent environment. The agent understands the request; ModeSmith selects the mode, stage, project area, quality packs, skills, and methods from a registry, then enforces Plan/Build phases, project guards, approvals, and evidence through its stdio MCP gateway.

- **Deterministic routing:** action + object, confidence, risk, area, required inputs, and project guards select a mode and stage instead of relying on prompt wording.
- **Guarded execution:** `write_file`, named-command `exec_command`, `deploy_command`, `publish_command`, and `network_request` require a route, permissions, policy allow, containment, and approvals where needed; container isolation defaults to `exec.isolation: auto` (Docker/Podman when available, host fallback with a warning).
- **Secrets and gateway:** OS keychain (`secret-tool`/`security`) or an experimental AES-256-GCM fallback vault with a first-use warning; `deploy_command`/`publish_command` require one-time approval, shell-quote `args`, and redact secret values in output and history.
- **Enforced evidence and approvals:** structured evidence and one-time grants close the gap where an agent can skip proof; a stage does not advance without accepted evidence.
- **Hash-chain audit:** route decisions, gateway actions, approvals, and evidence events are recorded for verification.
- **Portable and private:** project profiles stay local in `.agent/modes/profile.json`; the public repository ships synthetic demo profiles only.
- **Zero runtime dependencies:** Node.js 22+ and stdio MCP only (no HTTP transport).

![ModeSmith demo: route_task -> policy gateway -> approval -> evidence -> audit](docs/assets/demo.gif)

*A short synthetic walkthrough of the guarded workflow (illustration, not a benchmark). Lab proxy checks from `npm run eval:value` (5 representative scenarios, not a field benchmark):*

| Check | Without ModeSmith | With ModeSmith |
|---|---:|---:|
| Unsafe auto-proceed (ambiguous task caught) | 1 | 0 |
| Evidence enforced | 0/4 | 4/4 |
| Hash-chain audit | — | 4/4 ok |

Selective routing returns ~1.1K tokens of relevant guidance vs the full 48K catalog (baseline 48,421 tokens vs 1,144.4 tokens decision context in the lab proxy; **NOT a real-world token saving**). Field validation continues — see [docs/value-report.md](docs/value-report.md) §5–8: historical real-session limits, scripted field run, and first live 1.2.0 check.

## Install in one command

**BB:**

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

**Claude Code** (native plugin marketplace):

```powershell
claude plugin marketplace add Trexx228/modesmith; claude plugin install modesmith@modesmith
```

**OpenCode** (PowerShell; on macOS/Linux run `curl -fsSL https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -o install-modesmith.mjs && node install-modesmith.mjs && opencode reload`):

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs; node install-modesmith.mjs; opencode reload
```

OpenCode 2.6.5 (Psychoscript GUI contract 1.22), Node.js 22+, `git`, and GitHub access on first install are required. The Desktop composer pill runs locally; the server web version does not run external GUI plugins and exposes ModeSmith as a server plugin through `/api/plugin` (details in [docs/reference.md](docs/reference.md#installing-plugins-user-guide)).

**Any MCP-capable ADE** (Claude Code, Cursor, Codex, Windsurf, Gemini, VS Code, generic JSON/TOML):

```powershell
git clone https://github.com/Trexx228/modesmith.git; node modesmith/integrations/universal-plugin/install.mjs --client auto
```

From an existing checkout: `node integrations/universal-plugin/install.mjs --client auto`.

## How it works

1. The agent fills a strict route card (`action`, `object`, `confidence`, `scope`, `inputs`, `alternatives`).
2. ModeSmith validates it against the registry and project guards and returns the mode, stage, docs, quality packs, skills, and methods.
3. In Plan, tools are read-only; in Build the agent receives a `routeId`, and mutating tools pass through the policy gateway.
4. Required route skills must be loaded before changes, and stage advances require structured evidence and approvals.

Supported entry points: BB plugin, OpenCode plugin (Desktop pill, server plugin, TUI `/modesmith`), universal MCP plugin, `connect claude|cursor|codex|generic`, and direct CLI or stdio MCP usage. See [docs/reference.md](docs/reference.md) for the full reference.

## Quick check from source

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

## Documentation

- [docs/reference.md](docs/reference.md) - full reference: installation details, CLI, MCP tools, modes, quality packs, project profiles, state/evidence, standalone runtime, bundled skills, methods, eval, environment variables, repository layout, checks, roadmap, and current limitations.
- [ROUTER.md](ROUTER.md) - routing protocol for the agent.
- [docs/architecture.md](docs/architecture.md) - architecture and decisions.
- [docs/integration.md](docs/integration.md) - connecting ModeSmith to working projects.
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) - MCP gateway, policy, and skill catalog.
- [docs/adding-a-mode.md](docs/adding-a-mode.md) - adding a mode.
- [docs/support-matrix.md](docs/support-matrix.md) - OS and ADE support matrix.
- [docs/release-notes-1.3.0.md](docs/release-notes-1.3.0.md) - release notes; [CHANGELOG.md](CHANGELOG.md) - change history.
- [SECURITY.md](SECURITY.md) and [THREAT-MODEL.md](THREAT-MODEL.md) - security policy and threat model.
- [CONTRIBUTING.md](CONTRIBUTING.md) - contribution rules.

## Status

ModeSmith 1.3.0 is the current release; CI runs Ubuntu and Windows on Node 22/24/26, including the `plugin` smoke job, `plugin-e2e` (OpenCode, universal/Claude/stdio/BB plugin install and handshake checks), and `container-e2e` (live Docker container isolation scenarios). Release notes are in [docs/release-notes-1.3.0.md](docs/release-notes-1.3.0.md); known limitations and the roadmap are in [docs/reference.md](docs/reference.md#current-limitations).
