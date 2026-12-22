# CI workflow

Активный workflow — `.github/workflows/ci.yml`; его копия лежит в `ci/github-actions.yml` и проверяется на синхронность `npm run release:check`.

- `check`: Node **22/24/26** × Ubuntu/Windows — `validate`, `npm test`, `eval`, `check:cjs`.
- `plugin`: Ubuntu + Node 24 — `npm --prefix integrations/bb-plugin ci --ignore-scripts`, `npm run typecheck`, `npm run release:check`.
- `live`: scheduled smoke (GitHub + Docker) на Node 24.

OAuth-токен без scope `workflow` не может пушить изменения `.github/workflows/`; для таких коммитов используется SSH-remote (`git@github.com:Trexx228/modesmith.git`). После изменения workflow обновляйте обе копии; `npm run release:check` упадёт при расхождении.

Секреты (если понадобятся) добавляются только через `gh secret set`, не в файлы репозитория.
