/**
 * REQ-F-002: перед перевіркою прибираються лише пробіли, дужки й дефіси; після цього
 * має лишитися +380 і рівно дев’ять цифр. Номер без коду країни не доповнюється.
 * @param value - номер, як його ввели.
 * @returns нормалізований номер або `undefined`, якщо формат недопустимий.
 * @example
 * ```ts
 * normalizePhone('+380 (67) 123-45-67'); // '+380671234567'
 * normalizePhone('0671234567'); // undefined
 * ```
 */
export function normalizePhone(value: string): string | undefined {
  const normalized = value.replace(/[ ()-]/g, '');
  return /^\+380[0-9]{9}$/.test(normalized) ? normalized : undefined;
}
