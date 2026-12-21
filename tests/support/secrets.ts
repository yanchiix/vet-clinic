/**
 * Контрольні секрети: тести передають їх у запити, а аналіз журналу після прогону
 * перевіряє, що жодне значення не потрапило до var/log (AC-NF-014).
 */
export const CANARY = {
  password: 'canary-пароль Ab12 дуже довгий',
  token: 'canary-token-7f3a9c1e5b',
  smsCode: '731946',
} as const;

export const TEST_CANARIES: string[] = Object.values(CANARY);
