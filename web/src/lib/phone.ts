/** REQ-F-002: перед перевіркою прибираються лише пробіли, дужки й дефіси; потім +380 і дев’ять цифр. */
export function normalizePhone(value: string): string | undefined {
  const normalized = value.replace(/[ ()-]/g, '');
  return /^\+380[0-9]{9}$/.test(normalized) ? normalized : undefined;
}
