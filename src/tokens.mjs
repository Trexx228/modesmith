/**
 * Оценка токенов без внешнего токенизатора: консервативная эвристика
 * (в среднем 3 символа на токен для смешанного русского/английского текста).
 * Используется только для бюджетов и регрессионных проверок, не для биллинга.
 */
export function estimateTokens(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return Math.ceil(text.length / 3);
}
