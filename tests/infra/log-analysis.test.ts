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
