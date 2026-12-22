import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeApi, ids, sessionRoutes } from '../support/fake-api.ts';
import { renderAs } from '../support/render.tsx';

const pet = { id: 'pet-1', name: 'Мурка', species: 'кішка', sex: 'Самка', breedUnknown: true, dataConfirmed: true, currentOwnerId: ids.client, deceased: false, ownershipClosed: false, needsChangeReview: false, changeProposals: [] };
const base = { petId: 'pet-1', authorId: ids.vet, createdAt: '2027-02-03T10:00:00Z', versions: [] };

/** Відповіді за схемами `Recommendation` і `Referral` контракту. */
const api = () =>
  createFakeApi({
    ...sessionRoutes('client'),
    'GET /pets/pet-1': { body: pet },
    'GET /pets/pet-1/medical-records': { body: { items: [] } },
    'GET /pets/pet-1/recommendations': {
      body: {
        items: [
          { ...base, id: 'rec-1', format: 'Вдома', recommendationText: 'Спостерігати за апетитом', homeInstruction: 'Давати воду у вільному доступі', recommendedDate: '2027-02-10', canceled: false },
          { ...base, id: 'rec-2', format: 'У клініці', recommendationText: 'Повторний огляд', bookingGuidance: 'Записатися зранку', recommendedDate: '2027-03-01', canceled: true, cancellationReason: 'Вже не потрібно' },
        ],
      },
    },
    'GET /pets/pet-1/referrals': {
      body: { items: [{ id: 'ref-1', petId: 'pet-1', veterinarianId: ids.vet, issuedDate: '2027-02-03', prescribed: 'УЗД черевної порожнини', direction: 'обстеження', institution: 'Центр діагностики', annulled: false }] },
    },
  });

describe('F10 REQ-F-064, REQ-F-065, REQ-F-071, REQ-F-072: рекомендації й направлення в картці клієнта', () => {
  it('REQ-F-072 AC-F-072: клієнт бачить текст, інструкцію й дату домашньої рекомендації', async () => {
    renderAs('client', api(), '/cabinet/pets/pet-1');
    expect(await screen.findByText(/Спостерігати за апетитом/)).toBeInTheDocument();
    expect(screen.getByText(/Давати воду у вільному доступі/)).toBeInTheDocument();
    expect(screen.getByText(/10\.02\.2027/)).toBeInTheDocument();
  });

  it('REQ-F-064 AC-F-064, REQ-F-071 AC-F-071: видно «Рекомендацію щодо запису» й позначку скасування', async () => {
    renderAs('client', api(), '/cabinet/pets/pet-1');
    expect(await screen.findByText(/Записатися зранку/)).toBeInTheDocument();
    expect(screen.getByText(/Скасована/)).toBeInTheDocument();
  });

  it('REQ-F-065 AC-F-065: клієнт бачить, що призначено, напрямок, установу й дату направлення', async () => {
    renderAs('client', api(), '/cabinet/pets/pet-1');
    expect(await screen.findByText(/УЗД черевної порожнини/)).toBeInTheDocument();
    expect(screen.getByText(/Центр діагностики/)).toBeInTheDocument();
    expect(screen.getByText(/03\.02\.2027/)).toBeInTheDocument();
  });
});
