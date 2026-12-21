import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import { CANARY } from '../support/secrets.ts';

// TEST-INFRA: журнал дій системи (docs/architecture.md, розділ 6).
describe('TEST-INFRA журнал дій системи', () => {
  let t: TestApp;
  const requests = () => t.logRecords().filter((r) => r.msg === 'request');

  beforeAll(async () => {
    t = await createTestApp({
      handlers: {
        createClientSession: async () => {
          throw new Error('збій для перевірки журналу');
        },
      },
    });
  });
  afterAll(() => t.app.close());

  it('кожен запит створює рівно один запис дії з обов’язковими полями', async () => {
    const before = requests().length;
    const res = await t.app.inject({ method: 'GET', url: '/pets?namePart=мур' });
    const added = requests().slice(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      level: 'info',
      requestId: expect.any(String),
      operationId: 'searchPets',
      method: 'GET',
      route: '/pets',
      statusCode: res.statusCode,
      durationMs: expect.any(Number),
      actor: { type: 'anonymous' },
      errorCode: 'unauthorized',
    });
  });

  it('ідентифікатори запитів унікальні', async () => {
    await t.app.inject({ method: 'GET', url: '/no-such-resource' });
    await t.app.inject({ method: 'GET', url: '/no-such-resource' });
    const ids = requests().map((r) => r.requestId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('журнал не містить тіл, query-рядків і заголовків запиту', async () => {
    await t.app.inject({
      method: 'POST',
      url: '/auth/client-sessions',
      payload: { phone: '+380671234567', password: CANARY.password },
    });
    await t.app.inject({
      method: 'GET',
      url: '/clients/search?phone=%2B380501112233',
      headers: { authorization: `Bearer ${CANARY.token}` },
    });
    const text = JSON.stringify(t.logRecords());
    expect(text).not.toContain(CANARY.password);
    expect(text).not.toContain(CANARY.token);
    expect(text).not.toContain('380671234567');
    expect(text).not.toContain('380501112233');
  });

  it('секретні поля маскуються, навіть якщо їх передано в журнал помилково', () => {
    t.logger.info({ password: CANARY.password, data: { token: CANARY.token, smsCode: CANARY.smsCode } }, 'probe');
    const probe = t.logRecords().find((r) => r.msg === 'probe');
    expect(probe).toMatchObject({ password: '[REDACTED]', data: { token: '[REDACTED]', smsCode: '[REDACTED]' } });
  });

  it('501 not_implemented не записується як помилка сервера', async () => {
    const before = t.logRecords().length;
    await t.app.inject({
      method: 'POST',
      url: '/auth/client-registrations',
      payload: { firstName: 'Олена', lastName: 'Коваль', phone: '+380671234567' },
    });
    const added = t.logRecords().slice(before);
    expect(added.filter((r) => r.level === 'error')).toEqual([]);
    expect(added.find((r) => r.msg === 'request')).toMatchObject({ statusCode: 501, errorCode: 'not_implemented' });
  });

  it('5xx записується як помилка зі стеком і кодом internal_error', async () => {
    await t.app.inject({
      method: 'POST',
      url: '/auth/client-sessions',
      payload: { phone: '+380671234567', password: CANARY.password },
    });
    const error = t.logRecords().find((r) => r.level === 'error' && r.err?.message === 'збій для перевірки журналу');
    expect(error?.err?.stack).toEqual(expect.any(String));
    const request = requests().at(-1);
    expect(request).toMatchObject({ statusCode: 500, errorCode: 'internal_error', operationId: 'createClientSession' });
  });
});
