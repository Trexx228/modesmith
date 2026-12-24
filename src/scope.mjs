/**
 * Продуктовый scope после проверки ценности (MS-14, ADR 0002).
 * Клин — контур доказуемой работы; всё остальное явно отнесено к supporting,
 * experimental или заморожено, чтобы не разрастаться за пределы клина.
 */
export const PRODUCT_SCOPE = Object.freeze({
  version: 1,
  adr: 'docs/adr/0002-value-wedge-and-scope.md',
  report: 'docs/value-report.md',
  primaryUser: 'Владелец/техлид, который ведёт кодового агента в BB/OpenCode на локальном репозитории и отвечает за изменения.',
  wedge: 'proof-of-work',
  wedgeTitle: 'Контур доказуемой работы: routeId → gateway (write_file/exec_command) → approvals → evidence → stage advance → hash-chain audit',
  rejectedWedge: 'lightweight-skill-router',
  nonGoals: [
    'Не заменять ADE, его транспорт, секреты и изоляцию исполнения.',
    'Не быть универсальным справочником-энциклопедией методов и скиллов ради охвата каталога.',
    'Не оптимизировать интерфейс под несколько ADE одновременно в ущерб контуру approvals/evidence/audit.',
  ],
  features: Object.freeze({
    core: Object.freeze([
      'plan_task / route_task / routeId',
      'write_file / exec_command через шлюз',
      'request_approval / approve / reject (пользовательский секрет)',
      'advance_task / evidence / get_stage_briefing',
      'audit verify / insights / report',
      'BB и OpenCode интеграции (MCP + approvals UI)',
    ]),
    supporting: Object.freeze([
      'каталог режимов, методов и встроенных скиллов (контекст для маршрута)',
      'connect/doctor/onboarding (Claude Code, Cursor, Codex, OpenCode, generic/universal plugin)',
      'interface i18n (--lang ru|en) и явная пометка русского каталога',
      'локальный store скиллов и офлайн skills export/import',
    ]),
    experimental: Object.freeze([
      'secrets: экспериментальный локальный AES-256-GCM vault (fallback, ADR 0001)',
      'OpenCode Psychoscript GUI API (integrations/opencode-plugin/plugin.toml)',
      'исследовательский eval-инструментарий (extract-phrases, calibrate) — вне продукта',
    ]),
    frozen: Object.freeze([
      'методы вне инженерных/рабочих доменов не расширяются без запроса владельца',
      'каталог высокорисковых методов в draft до экспертной ревизии (MS-12)',
      'внешние скиллы заморожены на commit SHA (MS-13)',
    ]),
  }),
});

export function featureScope(feature) {
  const entries = Object.entries(PRODUCT_SCOPE.features);
  for (const [group, items] of entries) {
    if (items.some((item) => item === feature || item.startsWith(`${feature} `) || item.startsWith(`${feature}:`))) {
      return group;
    }
  }
  return 'unspecified';
}
