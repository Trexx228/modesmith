# CI workflow activation

`github-actions.yml` — готовый workflow (matrix Node 20/22 × Ubuntu/Windows + scheduled live smoke), но он лежит в `ci/`, а не в `.github/workflows/ci.yml`:

- OAuth-токен, которым выполнялся push, не имеет scope `workflow`, поэтому GitHub отклоняет добавление файлов в `.github/workflows/`.
- Чтобы активировать CI:
  1. выдать токену/приложению scope `workflow` (или использовать классический PAT с `workflow`), затем:
     ```powershell
     Copy-Item ci/github-actions.yml .github/workflows/ci.yml
     git add .github/workflows/ci.yml
     git commit -m "ci: enable GitHub Actions workflow"
     git push
     ```
  2. либо создать `.github/workflows/ci.yml` через веб-интерфейс GitHub, вставив содержимое `ci/github-actions.yml`.
- Проверка после активации: `gh run list` / вкладка Actions в репозитории.
- Секреты (если понадобятся) добавляются только через `gh secret set`, не в файлы репозитория.
