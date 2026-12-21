import { describe, expect, it } from 'vitest';
import { analyzeLog } from '../../scripts/log-analysis.ts';

const line = (record: object) => JSON.stringify(record);

// TEST-INFRA: аналізатор журналів після контрольних запусків.
describe('TEST-INFRA аналіз журналу', () => {
  it('рахує записи за рівнями та відповіді 5xx', () => {
    const text = [
      line({ level: 'info', msg: 'request', statusCode: 200 }),
      line({ level: 'info', msg: 'request', statusCode: 503 }),
      line({ level: 'error', msg: 'збій' }),
    ].join('\n');
    const summary = analyzeLog(text);
    expect(summary).toMatchObject({ records: 3, invalidLines: 0, serverErrors: 1, findings: [] });
    expect(summary.byLevel).toEqual({ info: 2, error: 1 });
  });

  it('виявляє контрольний секрет', () => {
    const summary = analyzeLog(line({ level: 'info', msg: 'x', note: 'abc canary-secret-1 def' }), ['canary-secret-1']);
    expect(summary.findings).toEqual([expect.objectContaining({ line: 1, kind: 'forbidden-value' })]);
  });

  it('виявляє український телефон і Bearer-токен', () => {
    const text = [line({ level: 'info', msg: '+380671234567' }), line({ level: 'info', msg: 'Bearer abc.DEF-123' })].join('\n');
    expect(analyzeLog(text).findings.map((f) => f.kind)).toEqual(['phone', 'bearer-token']);
  });

  it('REQ-NF-014: виявляє номер телефону в будь-якому записі — з +, %2B і без префікса', () => {
    const phones = [
      line({ level: 'info', msg: '+380671234567' }),
      line({ level: 'info', msg: 'request', phone: '380671234567' }),
      line({ level: 'info', msg: 'номер 380671234567 у тексті' }),
      line({ level: 'info', msg: 'request', url: '/auth/client-sessions?phone=%2B380671234567' }),
      line({ level: 'info', msg: 'request', note: 'tel-+380671234567' }),
      line({ level: 'info', msg: 'request', note: 'id:380671234567;' }),
    ];
    const findings = analyzeLog(phones.join('\n')).findings;
    expect(findings.map((f) => [f.line, f.kind])).toEqual(phones.map((_, i) => [i + 1, 'phone']));
  });

  it('REQ-NF-014: фрагмент UUID чи шістнадцяткового значення не вважається номером телефону', () => {
    const text = [
      // requestId із фактичного прогону: остання група UUID — «380» і дев’ять цифр.
      line({ level: 'info', msg: 'request', requestId: 'd2644136-8da4-4b95-af82-380642861346', statusCode: 204 }),
      line({ level: 'info', msg: 'request', actor: { type: 'client', id: '00000000-0000-4000-8000-380671234567' } }),
      line({ level: 'info', msg: 'request', hash: 'ab380671234567cd', digest: 'f0380671234567' }),
      line({ level: 'info', msg: 'request', durationMs: 12.380671234567 }),
    ].join('\n');
    expect(analyzeLog(text).findings).toEqual([]);
  });

  it('виявляє незамасковане чутливе поле, але приймає замасковане', () => {
    const text = [
      line({ level: 'info', msg: 'a', body: { password: 'x' } }),
      line({ level: 'info', msg: 'b', password: '[REDACTED]' }),
    ].join('\n');
    expect(analyzeLog(text).findings).toEqual([expect.objectContaining({ line: 1, kind: 'sensitive-key' })]);
  });

  it('рахує рядки, що не є JSON', () => {
    expect(analyzeLog('not json\n').invalidLines).toBe(1);
  });
});
