import { REDACTED, SENSITIVE_LOG_KEYS } from '../src/shared/logging.ts';

export interface LogFinding {
  line: number;
  kind: 'forbidden-value' | 'phone' | 'bearer-token' | 'sensitive-key';
  detail: string;
}

export interface LogSummary {
  records: number;
  invalidLines: number;
  byLevel: Record<string, number>;
  serverErrors: number;
  findings: LogFinding[];
}

const PINO_LEVELS: Record<number, string> = { 10: 'trace', 20: 'debug', 30: 'info', 40: 'warn', 50: 'error', 60: 'fatal' };
/**
 * Номер +380XXXXXXXXX: з «+» чи «%2B» — будь-де; без префікса — лише окремим значенням,
 * не як частина ідентифікатора, шістнадцяткового рядка чи числа (наприклад, остання група
 * UUID requestId «…-380642861346» не є номером).
 */
const PHONE = /(?:\+|%2B)380\d{9}(?!\d)|(?<![\w.-])380\d{9}(?!\w)/i;
const BEARER = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/;
const SENSITIVE = new Set(SENSITIVE_LOG_KEYS.map((k) => k.toLowerCase()));

function sensitiveKeys(value: unknown, path = ''): string[] {
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => {
    const here = path ? `${path}.${key}` : key;
    const own = SENSITIVE.has(key.toLowerCase()) && child !== REDACTED ? [here] : [];
    return [...own, ...sensitiveKeys(child, here)];
  });
}

/** Аналіз JSON-журналу після контрольного запуску: рівні, 5xx і можливі витоки секретів. */
export function analyzeLog(text: string, forbiddenValues: string[] = []): LogSummary {
  const summary: LogSummary = { records: 0, invalidLines: 0, byLevel: {}, serverErrors: 0, findings: [] };
  text.split(/\r?\n/).forEach((raw, index) => {
    if (raw.trim() === '') return;
    const line = index + 1;
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(raw);
    } catch {
      summary.invalidLines += 1;
      return;
    }
    summary.records += 1;
    const level = typeof record['level'] === 'number' ? (PINO_LEVELS[record['level']] ?? String(record['level'])) : String(record['level']);
    summary.byLevel[level] = (summary.byLevel[level] ?? 0) + 1;
    if (typeof record['statusCode'] === 'number' && record['statusCode'] >= 500) summary.serverErrors += 1;

    const forbidden = forbiddenValues.find((value) => raw.includes(value));
    if (forbidden) summary.findings.push({ line, kind: 'forbidden-value', detail: 'контрольний секрет у журналі' });
    if (PHONE.test(raw)) summary.findings.push({ line, kind: 'phone', detail: 'номер телефону в журналі' });
    if (BEARER.test(raw)) summary.findings.push({ line, kind: 'bearer-token', detail: 'Bearer-токен у журналі' });
    for (const key of sensitiveKeys(record)) summary.findings.push({ line, kind: 'sensitive-key', detail: `незамасковане поле ${key}` });
  });
  return summary;
}

export function formatSummary(summary: LogSummary): string {
  const levels = Object.entries(summary.byLevel).map(([level, n]) => `${level}=${n}`).join(', ') || '—';
  const lines = [
    `  записів: ${summary.records}; рівні: ${levels}; відповідей 5xx: ${summary.serverErrors}; не-JSON рядків: ${summary.invalidLines}`,
    `  порушень: ${summary.findings.length}`,
    ...summary.findings.slice(0, 20).map((f) => `    рядок ${f.line}: ${f.kind} — ${f.detail}`),
  ];
  return lines.join('\n');
}
