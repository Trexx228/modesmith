# Eval и калибровка

`eval/cases.json` - базовый синтетический набор из 500 сценариев (504 проверок) для детерминированных проверок роутера (`npm run eval`); сводка включает `successRate`, `clarificationRate` и `blockRate`.
Реальные фразы пользователей в публичный репозиторий не коммитятся: локальные файлы
`eval/real-cases*.json`, `eval/predictions*.json` и `eval/*.local.json` добавлены в `.gitignore`.

## 1. Собрать фразы локально

```powershell
# только показать сводку и превью, ничего не писать
node eval/extract-phrases.mjs --dry-run

# записать кандидатов в локальный файл (частичное обезличивание + фильтр служебных сообщений)
node eval/extract-phrases.mjs --out eval/real-phrases.local.json --limit 500
```

`extract-phrases.mjs` не изменяет архив и редактирует email, URL, токены, телефоны, IP, пути и
шаблоны документов, но **не заменяет ручную проверку**: имена, адреса и иные идентификаторы могут
остаться. Перед использованием проверьте файл вручную и перефразируйте чувствительные места.

Для явного согласия владельца используйте `scripts/extract-consent-phrases.mjs` с локальным
`consent.json` (scope `eval`, срок хранения ≤90 дней, не истёк): скрипт падает fail-closed без
согласия (`CONSENT_REQUIRED`/`CONSENT_INVALID`/`CONSENT_EXPIRED`/`CONSENT_SCOPE`), пишет только в
`*.local.json` и дополнительно обезличивает SSN, карты, приватные ключи, присваивания паролей/API
ключей и явные идентификаторы (`eval/anonymize.mjs`). Политика — `eval/privacy-policy.md`.

## 2. Разметить реальные кейсы

Создайте локальный файл `eval/real-cases.local.json` по формату `eval/cases.json`:

```json
{
  "cases": [
    {
      "id": "real-demo-web-001",
      "project": "demo-web",
      "utterance": "Добавь фильтр по темам в каталог курсов",
      "proposal": {
        "action": "add",
        "object": "feature",
        "confidence": 0.9,
        "scope": { "area": "web" }
      },
      "expect": {
        "status": "ready",
        "mode": "feature-delivery",
        "packs": ["web"]
      }
    }
  ]
}
```

- `id` уникален; `project` — id проекта из профиля; `proposal` — эталонная карточка слотов;
  `expect` — эталонное решение (можно проверять `status`, `mode`, `reason`, `clarificationKind`, `packs`, `areas`).
- Цель — 50–100+ реальных фраз по проекту; `unsafeAutoProceed` и `overClarification` должны быть 0.

## 3. Оценить модель-классификатор

Predictions — карточки слотов, которые модель построила по `utterance`:

```json
{
  "predictions": {
    "real-demo-web-001": {
      "action": "add",
      "object": "feature",
      "confidence": 0.88,
      "scope": { "area": "web" }
    }
  }
}
```

```powershell
node eval/classifier.mjs --cases eval/real-cases.local.json --predictions eval/predictions-after.json
```

Отчёт содержит точность слотов, решений, `unsafeAutoProceed`, `overClarification` и разбивку
`byProject`. Чтобы сравнить «до/после», сохраните два файла predictions и два отчёта отдельно.

## 4. Калибровать пороги

```powershell
node eval/calibrate.mjs --cases eval/real-cases.local.json --predictions eval/predictions-after.json `
  --project demo-web --auto-grid 0.70,0.78,0.85 --mid-grid 0.45,0.55,0.65
```

Скрипт перебирает `autoProceedConfidence`/`midConfidence` на локальной копии policy, ничего не
записывает и возвращает `baseline`, `recommended` и все строки сетки. Перед переносом порогов в
`catalog/routing/policy.json` проверьте выборку, отсутствие `unsafeAutoProceed` и повторите
`classifier`/`eval`.

## 5. Замер ценности (MS-14)

```powershell
npm run eval:value
node eval/value-benchmark.mjs
```

`value-benchmark.mjs` — воспроизводимый **лабораторный** микрозамер на 5
сценариях-представителях (не полевой замер): сравнивает контур ModeSmith
(`plan`/`route`/gateway/evidence/advance/audit) с прямым действием и полным каталогом
контекста. Отчёт с числами, протокол полевого замера на 3–5 реальных задачах владельца
и решение о клине/scope — в [docs/value-report.md](../docs/value-report.md) и
[docs/adr/0002-value-wedge-and-scope.md](../docs/adr/0002-value-wedge-and-scope.md).

## 6. Согласие и анонимизация (TASK-C)

```powershell
node scripts/extract-consent-phrases.mjs --consent-file .eval-consent.local.json `
  --archive-dir ~/.bb/opencode-archive/sessions/raw `
  --out eval/consent-phrases.local.json --dry-run
```

Формат согласия (`version: 1`, `granted: true`, `scope: "eval"`, `grantedAt`,
`expiresAt`, `retentionDays` 1..90) и правила хранения/отзыва описаны в
[eval/privacy-policy.md](privacy-policy.md). Без согласия скрипт падает fail-closed;
вывод разрешён только в `*.local.json`. Калибровка на реальных данных остаётся
локальной и требует ручной проверки владельцем: 100+ согласованных фраз в публичный
репозиторий не попадают.
