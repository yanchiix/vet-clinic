import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import { assertContractResponse, contractOperations } from '../support/contract.ts';
import { CANARY } from '../support/secrets.ts';

// TEST-INFRA: каркас застосунку, згенерований з api/openapi.yaml 0.2.0.
describe('TEST-INFRA каркас застосунку', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({
      handlers: {
        // Тестова підміна: обробник із внутрішньою помилкою для перевірки відповіді 500.
        createClientSession: async () => {
          throw new Error('внутрішня деталь: з’єднання з БД втрачено');
        },
      },
    });
  });
  afterAll(() => t.app.close());

  it('реєструє всі операції контракту як маршрути', () => {
    const missing = contractOperations().filter(
      (op) => !t.app.hasRoute({ method: op.method as 'GET', url: op.path.replace(/\{(\w+)\}/g, ':$1') }),
    );
    expect(contractOperations()).toHaveLength(75);
    expect(missing.map((op) => `${op.method} ${op.path}`)).toEqual([]);
  });

  it('операція без обробника відповідає 501 not_implemented у форматі ApiError', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/auth/client-registrations',
      payload: { firstName: 'Олена', lastName: 'Коваль', phone: '+380671234567' },
    });
    expect(res.statusCode).toBe(501);
    expect(res.json()).toEqual({ code: 'not_implemented', message: expect.any(String) });
  });

  it('тіло, що порушує схему запиту, дає 400 invalid_request, задекларований в операції', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/auth/client-sessions', payload: {} });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('invalid_request');
    assertContractResponse('createClientSession', res);
  });

  it('помилка валідації не повертає значень із запиту', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/auth/client-sessions',
      // Пароль коротший за 15 символів порушує схему Password.
      payload: { phone: '+380671234567', password: 'короткий пароль'.slice(0, 14) },
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('короткий');
    expect(res.body).not.toContain('380671234567');
  });

  it('захищена операція без токена відповідає 401 unauthorized (доступ закритий до F01)', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/pets?namePart=мур' });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('unauthorized');
    assertContractResponse('searchPets', res);
  });

  it('захищена операція з довільним токеном також відповідає 401', async () => {
    const res = await t.app.inject({
      method: 'GET',
      url: '/pets?namePart=мур',
      headers: { authorization: `Bearer ${CANARY.token}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('невідомий маршрут відповідає 404 not_found у форматі ApiError', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/no-such-resource' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ code: 'not_found', message: expect.any(String) });
  });

  it('внутрішня помилка дає 500 без розкриття деталей', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/auth/client-sessions',
      payload: { phone: '+380671234567', password: CANARY.password },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ code: 'internal_error', message: expect.any(String) });
    expect(res.body).not.toContain('внутрішня деталь');
    assertContractResponse('createClientSession', res);
  });
});
