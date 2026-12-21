import { describe, expect, it } from 'vitest';
import { assertContractResponse } from '../support/contract.ts';

const pet = {
  id: 'pet-41', name: 'Мурка', species: 'кішка', sex: 'Самка', breedUnknown: true, birthYear: 2020,
  currentOwnerId: null, dataConfirmed: true, deceased: false, ownershipClosed: false,
  needsChangeReview: false, changeProposals: [],
};
const json = (statusCode: number, body: unknown) => ({ statusCode, body: body === undefined ? '' : JSON.stringify(body) });

// TEST-INFRA: самоперевірка валідатора відповідей за контрактом.
describe('TEST-INFRA валідатор відповідей за контрактом', () => {
  it('приймає відповідь, що відповідає схемі', () => {
    expect(() => assertContractResponse('getPet', json(200, pet))).not.toThrow();
  });

  it('відхиляє незадекларований код', () => {
    expect(() => assertContractResponse('getPet', json(422, { code: 'x', message: 'y' }))).toThrow(/не задекларовано/);
  });

  it('приймає 5xx через відповідь default і перевіряє її схему', () => {
    expect(() => assertContractResponse('getPet', json(500, { code: 'internal_error', message: 'x' }))).not.toThrow();
    expect(() => assertContractResponse('getPet', json(500, { error: 'x' }))).toThrow(/не відповідає схемі/);
  });

  it('відхиляє тіло, що порушує схему', () => {
    expect(() => assertContractResponse('getPet', json(200, { id: 'pet-41' }))).toThrow(/не відповідає схемі/);
  });

  it('відхиляє порушення oneOf (порода і «порода невідома» одночасно)', () => {
    expect(() => assertContractResponse('getPet', json(200, { ...pet, breed: 'сіамська' }))).toThrow(/не відповідає схемі/);
  });

  it('перевіряє відповіді, задані посиланням на components/responses', () => {
    expect(() => assertContractResponse('getPet', json(404, { code: 'not_found', message: 'Ресурс не знайдено.' }))).not.toThrow();
    expect(() => assertContractResponse('getPet', json(404, { message: 'без коду' }))).toThrow(/не відповідає схемі/);
  });

  it('вимагає порожнього тіла для 204', () => {
    expect(() => assertContractResponse('deleteCurrentSession', json(204, undefined))).not.toThrow();
    expect(() => assertContractResponse('deleteCurrentSession', json(204, { ok: true }))).toThrow(/тіла/);
  });
});
