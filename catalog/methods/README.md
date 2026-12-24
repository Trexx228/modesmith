# Библиотека методов: статусы и высокорисковые методы

В `catalog/methods/<domain>/pack.json` лежат курируемые методы (18 доменов, 114 методов,
110 авторитетных источников в `catalog/authorities/sources.json`). Тексты методов —
самостоятельный пересказ с ссылками на источники; это не экспертная сертификация.

## Статусы

- `active` — метод прошёл ревизию и пригоден как рабочая опора (для high-risk — только после экспертной ревизии).
- `draft` — черновик: использовать можно как подсказку, но не как единственное основание решений.
- `stale` / `deprecated` — устарел / выведен.

## Политика высокорисковых методов (MS-12)

Правило (`src/methods.mjs`, `highRiskPolicy`):

1. Метод с `risk: "high"` может иметь `status: "active"` только с экспертной ревизией:
   `revision.reviewedBy` = `owner-review` или `expert-review*` (ставится `methods review`).
2. Без экспертной ревизии high-risk метод обязан быть `draft` и получает предупреждение
   в `validate`, `methods list/show`, `methods due` (`policyWarnings`) и в маршруте
   (`decision.methods[].warning`, `decision.warnings`).
3. `validate` отклоняет активный high-risk метод без экспертной ревизии (`errors`).
4. `methods due` возвращает `ok: false` и exit code 1 при любых `policyViolations`
   (независимо от `--fail-on-due`); просроченные ревизии дополнительно валят
   `--fail-on-due`.

## Текущее состояние (2026-12-24)

Все 27 методов с `risk: "high"`, которые были `active` с `reviewedBy: "baseline-curation-v0.5"`
или `"instruction-quality-v2"`, переведены в `draft`: медицина, право, финансы, инженерия,
а также high-risk методы безопасности, DevOps, данных и digital-marketing. Baseline-курация
не является экспертной проверкой; формулировки, создающие ложное ощущение сертификации,
не используются.

## Как включить метод обратно в `active`

Пример для медицины/права/финансов/инженерии — только после реальной проверки специалистом
(или владельцем с фиксацией, что именно проверено):

```powershell
node src/cli.mjs methods review <method-id> --note "кто и что проверил, какие источники сверены" --status active
node src/cli.mjs validate
node src/cli.mjs methods due --now 2026-12-24
```

`reviewedBy` станет `owner-review`, ревизия продлится на `--interval-days` (по умолчанию 180 дней).
В публичный репозиторий не попадают персональные данные рецензента — только факт и заметка проверки.
