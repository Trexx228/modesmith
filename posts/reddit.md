# Reddit r/LocalLLaMA: ModeSmith

Площадка: Reddit, сообщество r/LocalLLaMA.

## Заголовок

```text
ModeSmith – deterministic routing + enforced evidence and hash-chain audit for MCP coding agents
```

## Основной текст

**Deterministic routing + enforced evidence, approvals, and hash-chain audit for coding agents.**

Hey r/LocalLLaMA — I built ModeSmith, a local-first stdio MCP control layer for coding agents. It does not run models itself; it sits between an MCP-capable agent/client and the filesystem/shell, routes work by an explicit `action + object + confidence + scope` card, and enforces a `routeId`, skills, approvals, and evidence before changes can happen. Works with Claude Code, OpenCode, BB, Cursor, Codex, and other MCP-capable ADEs; Node.js 22+, no runtime dependencies, no HTTP transport, profiles stay local.

**What it does:**
- **Deterministic routing:** action + object → mode/stage instead of guessing from prompt wording
- **Guarded execution:** `write_file` and named `exec_command` need a `routeId` + permissions + policy + approvals
- **Enforced evidence:** a stage won't advance without accepted structured evidence
- **Hash-chain audit:** route decisions, gateway actions, approvals, and evidence events go into a verifiable route log

**Lab proxy results (5 scenarios, NOT a field benchmark):**

| Check | Without ModeSmith | With ModeSmith |
|---|---:|---:|
| Unsafe auto-proceed (ambiguous task caught) | 1 | 0 |
| Evidence enforced | 0/4 | 4/4 |
| Hash-chain audit | — | 4/4 ok |

**Install:**

```bash
claude plugin marketplace add Trexx228/modesmith
claude plugin install modesmith@modesmith
```

GitHub: https://github.com/Trexx228/modesmith
Demo: https://github.com/Trexx228/modesmith/raw/main/docs/assets/demo.gif
Value report: https://github.com/Trexx228/modesmith/blob/main/docs/value-report.md

**Honest disclosure:**
- Those numbers are lab-proxy checks from `npm run eval:value` (5 representative scenarios), **NOT a field benchmark**.
- Real-session telemetry shows 45% (9/20) ModeSmith MCP call errors, mainly invalid proposal format or wrong phase, and 0 completed `routeId → gateway → evidence → advance` contours (§5 of the value report).
- A controlled scripted field run (§6) completed 5/5 tasks with 21/21 accepted evidence and 5/5 audit ok, but it used a scripted runner, not a live LLM. Live-agent validation is still in progress; the Claude Code plugin has passed manifest/protocol smoke, not a real-model end-to-end run yet.
- Context reduction is measured against the full catalog in the lab proxy, not against real-world alternatives; it is **NOT a real-world token saving**.

Looking for feedback on:
1. Does enforced evidence actually help in real coding-agent workflows, or just add friction?
2. How do you balance routing precision against over-clarification?
3. Would you use a hash-chain audit layer with local models/MCP agents, or is CI/review enough?

## Первый комментарий (после публикации)

Thanks for taking a look. I built this because a lot of agent reliability problems I hit were less about the model and more about the execution path: the agent decides what to do, skips a step, writes a file, and later there is no proof of what happened. ModeSmith is my attempt to make that path explicit with a local MCP gateway and a small registry, without turning the whole thing into a hosted service.

The numbers in the post are deliberately split between lab proxy and real-session data. The lab proxy looks clean; the real sessions do not yet — 45% of ModeSmith MCP calls failed and no real task completed the full evidence loop. A controlled scripted run got 5/5 tasks and 21/21 evidence, but that was not a live model, so I am not claiming the live-agent problem is solved. If you run local models or MCP coding agents, I would especially like to hear whether the route card / evidence model fits your workflow and where it feels like unnecessary ceremony.

## Инструкции по публикации

1. Войти в аккаунт Reddit вручную; проверить правила r/LocalLLaMA по self-promotion и выбрать подходящий flair (например, Discussion/Show and Tell, если доступно).
2. Создать новый пост (текстовый) в r/LocalLLaMA: вставить заголовок из раздела «Заголовок» и основной текст из раздела «Основной текст».
3. Убедиться, что в тексте остались оговорки `NOT a field benchmark`, ссылка на `docs/value-report.md` §5–6 и честные цифры §5/§6; не заменять их рекламными формулировками.
4. Сразу после публикации добавить «Первый комментарий» отдельным комментарием от того же аккаунта.
5. Первые 2–3 часа отвечать на комментарии по существу; технические замечания и найденные баги фиксировать в репозитории, а не терять в треде.
6. Не публиковать кросс-посты в другие сабреддиты в тот же день; не использовать сравнение сокращения контекста как главный крючок и не просить звёзд.
7. После публикации записать URL треда и время в отчёт владельца.
