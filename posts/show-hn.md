# Show HN: ModeSmith – deterministic routing and proof-of-work for coding agents

Площадка: Hacker News, раздел Show HN.

## Заголовок

```text
Show HN: ModeSmith – deterministic routing and proof-of-work for coding agents
```

Длина заголовка: 78 символов (лимит HN — 80).

## Основной текст

**Deterministic routing + enforced evidence, approvals, and hash-chain audit for coding agents.**

ModeSmith is a deterministic control layer for MCP-capable coding agents. The agent fills a strict route card; ModeSmith selects the mode, stage, project area, quality packs, skills, and methods from a registry, then enforces Plan/Build phases, project guards, approvals, and structured evidence through a stdio MCP gateway. It is MIT-licensed, has no runtime dependencies beyond Node.js 22+, and works with Claude Code, OpenCode, BB, Cursor, Codex, or any other MCP-capable ADE.

**What it does:**
- **Deterministic routing:** action + object → mode/stage (no guessing)
- **Guarded execution:** `write_file` and named `exec_command` require `routeId` + permissions + policy + approvals
- **Enforced evidence:** a stage won't advance without accepted structured evidence
- **Hash-chain audit:** route decisions, gateway actions, approvals, and evidence events are recorded in a verifiable route log

**Lab proxy results (5 scenarios, honest limitations in docs):**

| Check | Without ModeSmith | With ModeSmith |
|---|---:|---:|
| Unsafe auto-proceed (ambiguous task caught) | 1 | 0 |
| Evidence enforced | 0/4 | 4/4 |
| Hash-chain audit | — | 4/4 ok |

**Install (one command):**

```bash
claude plugin marketplace add Trexx228/modesmith
claude plugin install modesmith@modesmith
```

GitHub: https://github.com/Trexx228/modesmith
Demo: https://github.com/Trexx228/modesmith/raw/main/docs/assets/demo.gif
Value report: https://github.com/Trexx228/modesmith/blob/main/docs/value-report.md

**Honest disclosure:**
- Lab proxy (5 scenarios) is **NOT a field benchmark**.
- Real-session data shows 45% (9/20) ModeSmith MCP call errors and 0 completed proof-of-work contours — see [docs/value-report.md §5–6](https://github.com/Trexx228/modesmith/blob/main/docs/value-report.md). A controlled scripted run in §6 closed 5/5 tasks with 21/21 accepted evidence and 5/5 audit ok, but it used a scripted runner, not a live LLM.
- The context reduction is measured against the full catalog (the lab proxy compares ~1.1K tokens of relevant guidance with the 48K catalog), not real-world alternatives; it is **NOT a real-world token saving**.
- The Claude Code plugin has passed manifest and MCP-protocol smoke with CLI 2.1.358; a real-model end-to-end run is still in progress.

Looking for feedback on:
1. Does enforced evidence actually improve code quality in real agent workflows?
2. How do you balance routing precision against over-clarification?
3. Should hash-chain audit become a standard for AI-generated code?

## Первый комментарий (после публикации)

I started ModeSmith after running coding agents through a few real repositories and noticing that "done" usually means a text summary, not a verifiable path. The agent could skip a stage, guess the wrong workflow, or write a file before any route existed, and there was no consistent audit trail afterwards. Deterministic routing was the easiest part to reason about: map `action + object + confidence + scope` to a mode and stage from a registry instead of relying on whatever the prompt happens to say.

What works in the lab is the proof-of-work side: the gateway refuses an un-routed write, evidence is enforced before a stage advances, and the route log is hash-chained. What does not work well yet is real-session adoption: 45% of real ModeSmith MCP calls failed, mostly because agents produced invalid proposal shapes or called `route_task` in the wrong phase, and no real task completed the full contour. The controlled field run fixed the barrier errors and closed 5/5 tasks, but it was a scripted runner rather than a live LLM, so I do not treat it as proof that live agents will use it reliably. I am sharing the raw numbers and limits in the value report rather than hiding them.

A question for the community: should hash-chain audit become a standard part of AI-generated code workflows, or is it better kept as an optional layer on top of existing CI and review? I am especially interested in feedback from people who run coding agents against real repositories, and in where enforced evidence helps versus where it just adds friction.

## Инструкции по публикации

1. Войти в аккаунт Hacker News вручную; ничего не публиковать из агента/скрипта.
2. Открыть https://news.ycombinator.com/submit и выбрать текстовый пост (`text`): вставить заголовок из раздела «Заголовок» и основной текст из раздела «Основной текст». Ссылки уже внутри текста; отдельное поле URL можно оставить пустым.
3. Проверить, что заголовок начинается с `Show HN:` и не превышает 80 символов; не менять цифры и оговорку `NOT a field benchmark`.
4. Сразу после публикации добавить «Первый комментарий» отдельным комментарием от того же аккаунта.
5. Первые 2–3 часа следить за комментариями и отвечать по существу, ссылаясь на https://github.com/Trexx228/modesmith/blob/main/docs/value-report.md при вопросах об ограничениях.
6. Не просить звёзд и не использовать маркетинговые CTA; не удалять критику и не спорить с ней — фиксировать реальные замечания в репозитории.
7. После публикации записать URL треда и время в отчёт владельца.
