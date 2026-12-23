# Площадки, CI и разовая настройка

Справочник к `public-repo-workflow`: как определить площадку и настроить
инфраструктуру репозитория.

## Определение площадки и авторства (read-only)

1. Репозиторий и remote: `git remote -v` или `git config --get remote.origin.url`.
2. Площадка по URL: `github.com` → GitHub; `gitlab.*`/self-hosted → GitLab;
   `bitbucket.org` → Bitbucket; `dev.azure.com`/`visualstudio.com` → Azure
   DevOps; Gitea/Forgejo/Codeberg (`gitea`, `forgejo`, `codeberg.org` или
   self-hosted) → Gitea/Forgejo; иной хостинг → платформенные CLI/API по
   документации.
3. Авторство:
   - GitHub: `gh auth status`, `gh api user` → `id`, `login`; noreply
     `<ID>+<LOGIN>@users.noreply.github.com`;
   - GitLab: `glab auth status`, `glab api user` → `id`, `username`, email или
     noreply `<ID>-<USERNAME>@users.noreply.gitlab.com`;
   - Gitea/Forgejo/Codeberg: `tea login list` или API `/api/v1/user` → `id`,
     `login`, email;
   - Bitbucket: `bb auth status` (если установлен) или API `/2.0/user`; токены
     не печатать;
   - Azure DevOps: `az account show`, `az repos pr list`/Boards/Pipelines с
     PAT/`az login`; автор — профиль `az account show`/API.
4. Проверь: CI, `AGENTS.md`, манифест проекта, `Dockerfile`, тесты,
   `CHANGELOG.md`, лицензию.
5. Возможности: issues, PR/MR, CI checks, releases, labels, project board,
   auto-merge, release-please. Недоступные CLI/API/scope — ограничение
   площадки; не имитируй действие.

## CI по площадкам

- GitHub Actions — `.github/workflows/ci.yml`.
- GitLab CI — `.gitlab-ci.yml`.
- Gitea/Forgejo/Codeberg — `.gitea/workflows/ci.yml` или
  `.forgejo/workflows/ci.yml`.
- Bitbucket Pipelines — `bitbucket-pipelines.yml`.
- Azure DevOps — `azure-pipelines.yml`, запуск по PR/branch policy.
- Иной хостинг — CI из документации площадки; если CI нет, зафиксируй и не
  имитируй зелёный статус.

Команды CI — только реальные скрипты манифеста. Запускай lint/test/build на
PR/MR и в основной ветке.

## Релизы, шаблоны и артефакты

- release-please: `googleapis/release-please-action` (GitHub) или
  эквивалент; `release-type: node` для Node-проектов. Если недоступен —
  нативный механизм релизов/тегов площадки.
- `CHANGELOG` ведёт выбранный инструмент релиза — вручную не правь.
- Шаблоны: issue (bug/feature) и PR/MR с чек-листом и `Closes #N` — в
  принятом на площадке месте.
- Labels: `feat`, `fix`, `docs`, `refactor`, `chore` или сопоставление под
  площадку с фиксацией в `AGENTS.md`.
- README: бейджи CI и последней версии (нативные URL площадки).
- Project board — только при наличии прав/scope; нет прав — сообщи.
- Секреты — через штатный secret store площадки (`gh secret set`, GitLab
  CI/CD variables и т.п.), никогда не коммить.
- Публикация пакета/образа на тег `vX*` — только после явного подтверждения
  владельца.

## Проверка результата

- `gh run list`, `gh pr checks`, `gh pr view`, `gh release list`;
- `glab ci status`, `glab mr view`, `glab release list`;
- API/CLI площадки для issues, checks и релизов.
