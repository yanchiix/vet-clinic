/**
 * REQ-F-002: перед перевіркою прибираються лише пробіли, дужки й дефіси; після цього
 * має лишитися +380 і рівно дев’ять цифр. Номер без коду країни не доповнюється.
 * Повертає нормалізований номер або `undefined`, якщо формат недопустимий.
 */
export function normalizePhone(value: string): string | undefined {
  const normalized = value.replace(/[ ()-]/g, '');
  return /^\+380[0-9]{9}$/.test(normalized) ? normalized : undefined;
}
