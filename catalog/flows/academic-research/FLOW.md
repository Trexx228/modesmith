# Академическое исследование: НИР, курсовая, ВКР

Флоу для курсовой, ВКР, НИР и исследовательской работы. Опирается на режимы
`academic-research`, `research-and-verify`, `content-review`, `text-editing`,
`academic-defense` и правила `catalog/rulesets/academic-work`.

## Этапы

1. **brief.** Требования методички, тема, объём, сроки, критерии, шаблон,
   правила ИИ/антиплагиата; цель, вопрос и ограничения.
   Evidence: `assignment_brief`, `success_criteria`.
2. **sources.** Реестр первичных источников, тезисы и пробелы.
   Evidence: `sources_register`, `literature_review`.
3. **method.** Методология, данные/выборка, этапы и риски.
   Evidence: `research_plan`, `methodology`.
4. **data.** Сбор/обработка данных с этикой и обезличиванием, расчёты и
   ограничения. Evidence: `data_ethics_check`, `analysis_results`.
5. **draft.** Авторский текст; лог допустимого вклада ИИ; без выдачи
   сгенерированного за собственное. Evidence: `authorship_ai_log`, `draft`.
6. **verify.** Сверка фактов, чисел, цитат, ссылок и логики.
   Evidence: `verification_report`, `citation_check`.
7. **format.** Оформление по шаблону/ГОСТ и комплект файлов.
   Evidence: `format_check`, `submission_bundle`. Approval: `submit`.
8. **defense.** Доклад, слайды, ответы и тайминг.
   Evidence: `defense_brief`. Approval: `publish`.

## Границы

- Студент отвечает за содержание и умеет объяснить каждый раздел.
- Не помогать обходить антиплагиат и детекторы ИИ; требования вуза по ИИ
  уточняются на `brief`.
- Отправка/публикация — только после approval владельца.

## Связь с evidence

`assignment_brief`, `success_criteria`, `sources_register`, `literature_review`,
`research_plan`, `methodology`, `data_ethics_check`, `analysis_results`,
`authorship_ai_log`, `draft`, `verification_report`, `citation_check`,
`format_check`, `submission_bundle`, `defense_brief`.
