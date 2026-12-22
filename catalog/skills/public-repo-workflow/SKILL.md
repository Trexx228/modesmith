---
name: public-repo-workflow
description: Public repository delivery workflow for GitHub, GitLab, Gitea/Forgejo and Bitbucket: audit, one-time setup, issue -> branch -> atomic commits -> PR/MR with green CI -> merge -> release, weekly report and hard safeguards. Project-agnostic; detects platform, repo and account from git/CLI/API.
---

# Публичный рабочий цикл репозитория (мультиплатформенный)

Скилл описывает, как вести **любой** репозиторий так, чтобы каждая реальная задача оставляла публичный след:
`issue → ветка → атомарные коммиты → PR/MR с зелёным CI → merge → релиз → артефакты`.
Скилл охватывает GitHub, GitLab, Gitea/Forgejo (включая Codeberg), Bitbucket, Azure DevOps и любые другие git-хостинги через определяемые площадкой эквиваленты и API; не привязан к проекту, аккаунту или хостингу.

## 0. Определение площадки и контекста (read-only)

3. Репозиторий и remote: `git remote -v` (или `git config --get remote.origin.url`).
4. Пользователь и авторство:
   - определи площадку по URL remote: `github.com` → GitHub; `gitlab.*`/self-hosted GitLab → GitLab; `bitbucket.org` → Bitbucket; `dev.azure.com`/`visualstudio.com` → Azure DevOps; Gitea/Forgejo/Codeberg (`gitea`, `forgejo`, `codeberg.org` или self-hosted) → Gitea/Forgejo; иной хостинг → платформенные CLI/API по документации хостинга;
   - GitHub: `gh auth status`, `gh api user` → `id`, `login`; noreply-email `<ID>+<LOGIN>@users.noreply.github.com`;
   - GitLab: `glab auth status`, `glab api user` → `id`, `username`, email из профиля или noreply вида `<ID>-<USERNAME>@users.noreply.gitlab.com`;
   - Gitea/Forgejo/Codeberg: `tea login list` / API `/api/v1/user` → `id`, `login`, email;
   - Bitbucket: `bb auth status` (если установлен) или API `/2.0/user` с токеном из окружения; не печатай токены;
   - Azure DevOps: `az account show`, `az repos pr list`/Boards/Pipelines с PAT/`az login` из окружения; author определяется из профиля `az account show`/API.
5. Проверь наличие: CI-конфигурации площадки, `AGENTS.md`, `package.json` (или манифеста проекта), `Dockerfile`, тестов, `CHANGELOG.md`.
6. Определи возможности площадки и CLI: issues (GitHub Issues, GitLab Issues, Gitea Issues, Azure Boards, Bitbucket Issues или согласованная замена), PR/MR, CI checks, releases, labels/теги, project board, auto-merge, release-please. Если CLI/API/scope недоступны — зафиксируй это как ограничение площадки и не имитируй действие.

## Фаза 0 — Аудит (ничего не менять)

1. Собери read-only отчёт: remote, владелец/автор, статус авторизации CLI, CI, `AGENTS.md`, манифест, Dockerfile, тесты, лицензия, шаблоны, labels, релизы.
2. Покажи отчёт: что есть, чего нет, что площадка умеет, план настройки.
3. **Остановись и дождись явного подтверждения владельца.** Без подтверждения не меняй файлы и настройки репозитория.

## Фаза 1 — Разовая настройка (после подтверждения)

1. Настрой локальное авторство в этом репозитории (`git config --local user.name` / `user.email`) на владельца; агент указывается только trailer'ом `Co-Authored-By: <агент> <noreply>`. Не используй email бота как автора коммитов.
2. Создай/дополни `AGENTS.md` правилами Фазы 2 и краткими правилами площадки — это главный артефакт настройки. Следующие сессии должны следовать правилам без повторения промпта.
3. CI: создай конфигурацию для площадки из **реальных** скриптов манифеста (`package.json` или аналога), не выдумывай команды:
   - GitHub Actions — `.github/workflows/ci.yml`;
   - GitLab CI — `.gitlab-ci.yml`;
   - Gitea/Forgejo/Codeberg Actions — `.gitea/workflows/ci.yml` или `.forgejo/workflows/ci.yml` (совместимый синтаксис Actions);
   - Bitbucket Pipelines — `bitbucket-pipelines.yml`;
   - Azure DevOps Pipelines — `azure-pipelines.yml`, запуск по PR/branch policy;
   - другой хостинг — CI-конфигурация площадки из её документации; если CI отсутствует, зафиксируй это и не имитируй зелёный статус.
   Запускай lint/test/build на PR/MR и в основной ветке.
4. Релизы и CHANGELOG:
   - если площадка/репозиторий поддерживает release-please — настрой `googleapis/release-please-action` (GitHub) или эквивалентный release-please/GitLab release workflow; `release-type: node` для Node-проектов;
   - если release-please недоступен на площадке — используй нативный механизм релизов/тегов площадки и не имитируй release-please;
   - `CHANGELOG` ведёт выбранный инструмент релиза — вручную не правь.
5. Шаблоны:
   - issue (bug/feature) в принятом на площадке месте;
   - PR/MR-шаблон с чек-листом и полем `Closes #N`.
6. Labels/метки: `feat`, `fix`, `docs`, `refactor`, `chore` (если площадка требует другой набор — сопоставь и зафиксируй в `AGENTS.md`).
7. README: бейджи CI и последней версии (используй нативные URL площадки). Лицензию **спроси у владельца**; не выбирай сам.
8. Спроси владельца: нужен ли публикуемый артефакт (Docker-образ в ghcr.io/registry площадки или пакет npm/аналог). Если да — настрой workflow публикации на тег `vX*`; публикация только после явного подтверждения.
9. Project board/доска: только если у CLI/API есть нужные scopes/права. Нет прав — сообщи, не обходи ограничение.
10. Каждый шаг проверяй командой площадки (`gh run list`, `gh pr checks`, `glab ci status`, `glab mr view`, API-запрос) и показывай результат. Секреты добавляй только через штатный secret store площадки (`gh secret set`, GitLab CI/CD variables, и т.п.), никогда не коммить.

## Фаза 2 — Рабочий цикл (для каждой задачи, всегда)

1. **Issue**: создай issue с описанием и labels (GitHub/GitLab/Gitea `issue create`; Azure Boards work item; Bitbucket — issue tracker или согласованная замена). Без issue задача не начинается.
2. **Ветка** от свежего main/default branch: `feat/...`, `fix/...`, `docs/...` по имени задачи.
3. **Коммиты**: атомарные, Conventional Commits, заголовок на английском в императиве до ~72 символов. Trailer: `Co-Authored-By: <агент> <noreply>`. Язык коммитов — английский.
4. **Перед PR/MR**: локально пройдены lint + test + build (команды из манифеста/`AGENTS.md`).
5. **PR/MR**: осмысленные заголовок и описание (что / зачем / как проверено), `Closes #N` (или ключевое слово площадки). Дождись результата CI и покажи его.
6. **Merge**: стратегию (squash или merge-commit) спроси у владельца **один раз** и зафиксируй в `AGENTS.md`. После merge удали ветку и проверь закрытие issue. Прямые коммиты в main запрещены.
7. **Release-please PR/MR** не мержь без явного подтверждения владельца.
8. **Отчёт по задаче**: ссылки на issue, PR/MR, коммиты; что попадёт в changelog.
9. **Язык коммуникации**: issues, PR/MR и отчёты — на языке владельца (по умолчанию русский; можно переопределить в `AGENTS.md` проекта).

## Отчётность по требованию

По команде «отчёт за неделю» собери:
- коммиты, смерженные PR/MR, закрытые issues, релизы;
- статус release-please PR/MR (если используется);
- traffic/просмотры через доступный API площадки (GitHub `repos/.../traffic/views`, GitLab analytics API, и т.п.); если API недоступен — скажи об этом.
Формат: короткая сводка + ссылки.

## Жёсткие запреты

- Прямые коммиты в main/default branch и force-push в main.
- Пустые и мусорные коммиты ради графа активности; имитация работы и релизов.
- Email бота как author коммитов.
- Секреты, токены, `.env` в коде, логах и отчётах.
- Публичные релизы, пакеты и артефакты без явного подтверждения владельца.
- Обход отсутствующих прав/scopes: при блокере остановись, покажи ошибку и варианты.

## Режим работы

- Иди по фазам. После каждой фазы — короткий отчёт и пауза до явного «ок».
- Блокер (нет прав, падает CI, нет CLI/сети) — остановись, покажи ошибку и варианты решения. Молча не обходи.
- Команда «стоп» — немедленно остановись, скажи, что нарушено, вернись на шаг назад.
