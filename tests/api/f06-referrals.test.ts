import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, seedAppointment, seedSchedule } from '../support/appointments.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import {
  REFERRAL,
  annulReferral,
  createReferral,
  getReferral,
  listPetRecommendations,
  listReferrals,
  reviseReferral,
  seedReferral,
  waitingList,
} from '../support/care.ts';
import { createInvitedClient, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { seedConfirmedPet } from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, type StaffUser } from '../support/staff.ts';

const D = '2026-09-28';
const MISSING = '00000000-0000-4000-8000-000000000000';

type ReferralView = {
  id: string;
  petId: string;
  veterinarianId: string;
  issuedDate: string;
  prescribed: string;
  direction: string;
  institution?: string;
  appointmentId?: string;
  annulled: boolean;
  annulmentReason?: string;
  revisions?: { reason: string; changedAt: string; changedBy: string; previousValues: Record<string, unknown> }[];
};

// Пакет F06 (#13), тести T03 (#6): направлення — створення, перегляд, виправлення й анулювання.
describe('F06 направлення', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let vet2: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;
  let otherPetId: string;

  const seen = async (token: string, id: string): Promise<ReferralView> => (await getReferral(t, token, id)).json();

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    t.clock.set('2026-09-20T08:00:00Z');
    t.sms.reset();
    admin = await seedAdministrator(t);
    vet = await createActiveStaff(t, admin.token, 'vet.one', 'veterinarian');
    vet2 = await createActiveStaff(t, admin.token, 'vet.two', 'veterinarian');
    owner = await createInvitedClient(t, admin.token, '+380671234567');
    other = await createInvitedClient(t, admin.token, '+380501112233');
    petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
    otherPetId = await seedConfirmedPet(t, admin.token, other.id, { name: 'Бобик' });
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-065 створення направлення', () => {
    it('AC-F-065 / BDD-044: направлення до спеціаліста без установи й без прийому зберігається; автор і стан збережені', async () => {
      const res = await createReferral(t, vet.token, petId, { issuedDate: '2026-09-20', prescribed: 'Консультація кардіолога', direction: 'спеціаліст' });
      expect(res.statusCode).toBe(201);
      assertContractResponse('createReferral', res);
      expect(res.json()).toMatchObject({ petId, veterinarianId: vet.id, issuedDate: '2026-09-20', prescribed: 'Консультація кардіолога', direction: 'спеціаліст', annulled: false });
      for (const key of ['institution', 'appointmentId', 'annulmentReason']) expect(res.json()).not.toHaveProperty(key);
    });

    it('AC-F-065: усі чотири напрямки звернення приймаються; установа й зв’язок із прийомом зберігаються, якщо задані', async () => {
      await seedSchedule(t, admin.token, vet.id, D);
      const appointmentId = await seedAppointment(t, owner.token, { clientId: owner.id, petId, veterinarianId: vet.id, startsAt: at(D, '10:00') });
      for (const direction of ['аналіз', 'обстеження', 'спеціаліст', 'зовнішня установа']) {
        const res = await createReferral(t, vet2.token, petId, { ...REFERRAL, direction, institution: 'Клініка «Вітал»', appointmentId });
        expect(res.statusCode, direction).toBe(201);
        assertContractResponse('createReferral', res);
        expect(res.json()).toMatchObject({ direction, institution: 'Клініка «Вітал»', appointmentId, veterinarianId: vet2.id });
      }
    });

    it('AC-F-065 / BDD-044: направлення не створює рекомендацію й не потрапляє до списку очікування адміністратора', async () => {
      await seedReferral(t, vet.token, petId);
      const recs = await listPetRecommendations(t, vet.token, petId);
      expect(recs.json()).toEqual({ items: [] });
      const waiting = await waitingList(t, admin.token);
      expect(waiting.statusCode).toBe(200);
      expect(waiting.json()).toEqual({ items: [] });
    });

    it.each([
      ['без дати видачі', { issuedDate: undefined }],
      ['без призначеного', { prescribed: undefined }],
      ['з порожнім призначеним', { prescribed: '' }],
      ['без напрямку', { direction: undefined }],
      ['з невідомим напрямком', { direction: 'консиліум' }],
      ['з недійсною датою видачі', { issuedDate: '2026-02-30' }],
      ['з датою не у форматі РРРР-ММ-ДД', { issuedDate: '20.09.2026' }],
    ])('AC-F-065: направлення %s відхиляється (400), нічого не зберігається', async (_name, patch) => {
      const body: Record<string, unknown> = { ...REFERRAL, ...patch };
      for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
      const res = await createReferral(t, vet.token, petId, body);
      expect(res.statusCode).toBe(400);
      assertContractResponse('createReferral', res);
      expect((await listReferrals(t, vet.token, petId)).json()).toEqual({ items: [] });
    });

    it('AC-F-065: прийом іншої тварини чи невідомий прийом у зв’язку відхиляється (400)', async () => {
      await seedSchedule(t, admin.token, vet.id, D);
      const foreign = await seedAppointment(t, other.token, { clientId: other.id, petId: otherPetId, veterinarianId: vet.id, startsAt: at(D, '10:00') });
      for (const appointmentId of [foreign, MISSING, 'не-ідентифікатор']) {
        const res = await createReferral(t, vet.token, petId, { ...REFERRAL, appointmentId });
        expect(res.statusCode, appointmentId).toBe(400);
        assertContractResponse('createReferral', res);
      }
      expect((await listReferrals(t, vet.token, petId)).json()).toEqual({ items: [] });
    });

    it('AC-F-065: направлення створює лише ветеринар — адміністратор і клієнт (403), без сеансу (401); невідома тварина — 404', async () => {
      for (const token of [admin.token, owner.token]) {
        const res = await createReferral(t, token, petId, REFERRAL);
        expect(res.statusCode).toBe(403);
        assertContractResponse('createReferral', res);
      }
      const anonymous = await createReferral(t, undefined, petId, REFERRAL);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('createReferral', anonymous);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await createReferral(t, vet.token, id, REFERRAL);
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('createReferral', res);
      }
    });
  });

  describe('REQ-F-084, REQ-F-054 перегляд направлень', () => {
    it('AC-F-084: власник і всі ветеринари бачать перелік і окреме направлення; адміністратор — ні (403)', async () => {
      const referral = await seedReferral(t, vet.token, petId);
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const list = await listReferrals(t, viewer, petId);
        expect(list.statusCode).toBe(200);
        assertContractResponse('listPetReferrals', list);
        expect((list.json().items as ReferralView[]).map((r) => r.id)).toEqual([referral.id]);
        const one = await getReferral(t, viewer, referral.id);
        expect(one.statusCode).toBe(200);
        assertContractResponse('getReferral', one);
        expect(one.json()).toMatchObject({ id: referral.id, ...REFERRAL });
      }
      const adminList = await listReferrals(t, admin.token, petId);
      expect(adminList.statusCode).toBe(403);
      assertContractResponse('listPetReferrals', adminList);
      const adminOne = await getReferral(t, admin.token, referral.id);
      expect(adminOne.statusCode).toBe(403);
      assertContractResponse('getReferral', adminOne);
    });

    it('REQ-NF-015: чужий клієнт не бачить направлень (403); без сеансу — 401; невідомі тварина й направлення — 404; підстановка ідентифікатора не допомагає', async () => {
      const referral = await seedReferral(t, vet.token, petId);
      expect((await listReferrals(t, other.token, petId)).statusCode).toBe(403);
      expect((await getReferral(t, other.token, referral.id)).statusCode).toBe(403);
      expect((await listReferrals(t, undefined, petId)).statusCode).toBe(401);
      expect((await getReferral(t, undefined, referral.id)).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const list = await listReferrals(t, vet.token, id);
        expect(list.statusCode, id).toBe(404);
        assertContractResponse('listPetReferrals', list);
        const one = await getReferral(t, vet.token, id);
        expect(one.statusCode, id).toBe(404);
        assertContractResponse('getReferral', one);
      }
      expect((await listReferrals(t, owner.token, otherPetId)).statusCode).toBe(403);
    });

    it('AC-F-084: перелік містить лише направлення цієї тварини; порожній перелік — 200', async () => {
      expect((await listReferrals(t, owner.token, petId)).json()).toEqual({ items: [] });
      const mine = await seedReferral(t, vet.token, petId);
      await seedReferral(t, vet.token, otherPetId, { ...REFERRAL, prescribed: 'Рентген' });
      expect(((await listReferrals(t, owner.token, petId)).json().items as ReferralView[]).map((r) => r.id)).toEqual([mine.id]);
    });
  });

  describe('REQ-F-084 виправлення направлення', () => {
    let referral: { id: string };
    beforeEach(async () => {
      referral = await seedReferral(t, vet.token, petId, { ...REFERRAL, institution: 'Клініка «Вітал»' });
    });

    it('AC-F-084: автор виправляє направлення з причиною; попередні значення, причина, автор і час зберігаються в історії виправлень', async () => {
      t.clock.advance({ minutes: 5 });
      const res = await reviseReferral(t, vet.token, referral.id, { reason: 'Уточнено обстеження', prescribed: 'Рентген грудної клітки', direction: 'аналіз' });
      expect(res.statusCode).toBe(200);
      assertContractResponse('reviseReferral', res);
      expect(res.json()).toMatchObject({ id: referral.id, prescribed: 'Рентген грудної клітки', direction: 'аналіз', institution: 'Клініка «Вітал»', issuedDate: REFERRAL.issuedDate, annulled: false });
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const { revisions } = await seen(viewer, referral.id);
        expect(revisions).toHaveLength(1);
        expect(revisions?.[0]).toMatchObject({ reason: 'Уточнено обстеження', changedBy: vet.id, previousValues: { prescribed: REFERRAL.prescribed, direction: 'обстеження', institution: 'Клініка «Вітал»', issuedDate: REFERRAL.issuedDate } });
        expect(new Date(revisions?.[0]?.changedAt as string).toISOString()).toBe('2026-09-20T08:05:00.000Z');
      }
    });

    it('AC-F-084: кілька виправлень дають кілька записів історії, кожен із власними попередніми значеннями', async () => {
      await reviseReferral(t, vet.token, referral.id, { reason: 'Перше', prescribed: 'А' });
      const second = await reviseReferral(t, vet.token, referral.id, { reason: 'Друге', prescribed: 'Б' });
      expect(second.statusCode).toBe(200);
      const { revisions } = second.json() as ReferralView;
      expect(revisions).toHaveLength(2);
      expect(revisions?.find((r) => r.reason === 'Перше')?.previousValues).toMatchObject({ prescribed: REFERRAL.prescribed });
      expect(revisions?.find((r) => r.reason === 'Друге')?.previousValues).toMatchObject({ prescribed: 'А' });
    });

    it('AC-F-084: null скидає необов’язкові установу й зв’язок із прийомом', async () => {
      const res = await reviseReferral(t, vet.token, referral.id, { reason: 'Установа не потрібна', institution: null });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).not.toHaveProperty('institution');
      expect((await seen(owner.token, referral.id)).revisions?.[0]?.previousValues).toMatchObject({ institution: 'Клініка «Вітал»' });
    });

    it('AC-F-084: інший ветеринар, адміністратор і клієнт направлення не виправляють (403); без сеансу — 401; невідоме — 404', async () => {
      for (const token of [vet2.token, admin.token, owner.token]) {
        const res = await reviseReferral(t, token, referral.id, { reason: 'Спроба', prescribed: 'Інше' });
        expect(res.statusCode).toBe(403);
        assertContractResponse('reviseReferral', res);
      }
      expect((await reviseReferral(t, undefined, referral.id, { reason: 'Спроба', prescribed: 'Інше' })).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await reviseReferral(t, vet.token, id, { reason: 'Спроба', prescribed: 'Інше' });
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('reviseReferral', res);
      }
      const unchanged = await seen(vet.token, referral.id);
      expect(unchanged.prescribed).toBe(REFERRAL.prescribed);
      expect(unchanged.revisions ?? []).toEqual([]);
    });

    it.each([
      ['без причини', { prescribed: 'Інше' }],
      ['з порожньою причиною', { reason: '', prescribed: 'Інше' }],
      ['лише з причиною, без змінених полів', { reason: 'Нічого' }],
      ['з невідомим напрямком', { reason: 'Спроба', direction: 'консиліум' }],
      ['з порожнім призначеним', { reason: 'Спроба', prescribed: '' }],
      ['з недійсною датою видачі', { reason: 'Спроба', issuedDate: '2026-13-01' }],
    ])('AC-F-084: виправлення %s відхиляється (400); направлення не змінюється', async (_name, body) => {
      const res = await reviseReferral(t, vet.token, referral.id, body);
      expect(res.statusCode).toBe(400);
      assertContractResponse('reviseReferral', res);
      const unchanged = await seen(vet.token, referral.id);
      expect(unchanged).toMatchObject({ ...REFERRAL });
      expect(unchanged.revisions ?? []).toEqual([]);
    });

    it('AC-F-084: прийом іншої тварини у виправленому зв’язку відхиляється (400)', async () => {
      await seedSchedule(t, admin.token, vet.id, D);
      const foreign = await seedAppointment(t, other.token, { clientId: other.id, petId: otherPetId, veterinarianId: vet.id, startsAt: at(D, '10:00') });
      const res = await reviseReferral(t, vet.token, referral.id, { reason: 'Спроба', appointmentId: foreign });
      expect(res.statusCode).toBe(400);
      expect(await seen(vet.token, referral.id)).not.toHaveProperty('appointmentId');
    });
  });

  describe('REQ-F-084 анулювання направлення', () => {
    let referral: { id: string };
    beforeEach(async () => {
      referral = await seedReferral(t, vet.token, petId);
    });

    it('AC-F-084: автор анулює з причиною; направлення лишається в переліку й окремо з позначкою та причиною для власника й лікарів', async () => {
      const res = await annulReferral(t, vet.token, referral.id, 'Видано помилково');
      expect(res.statusCode).toBe(204);
      assertContractResponse('annulReferral', res);
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const one = await getReferral(t, viewer, referral.id);
        expect(one.statusCode).toBe(200);
        assertContractResponse('getReferral', one);
        expect(one.json()).toMatchObject({ id: referral.id, annulled: true, annulmentReason: 'Видано помилково', ...REFERRAL });
        const list = (await listReferrals(t, viewer, petId)).json().items as ReferralView[];
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ id: referral.id, annulled: true, annulmentReason: 'Видано помилково' });
      }
    });

    it('AC-F-084: анульоване направлення більше не змінюється (409); історія виправлень зберігається', async () => {
      await reviseReferral(t, vet.token, referral.id, { reason: 'Уточнення', prescribed: 'Інше' });
      expect((await annulReferral(t, vet.token, referral.id, 'Помилка')).statusCode).toBe(204);
      const res = await reviseReferral(t, vet.token, referral.id, { reason: 'Спроба', prescribed: 'Ще інше' });
      expect(res.statusCode).toBe(409);
      assertContractResponse('reviseReferral', res);
      const after = await seen(vet.token, referral.id);
      expect(after).toMatchObject({ prescribed: 'Інше', annulled: true });
      expect(after.revisions).toHaveLength(1);
    });

    it('AC-F-084: повторне анулювання — 409; причина першого анулювання зберігається', async () => {
      expect((await annulReferral(t, vet.token, referral.id, 'Перша причина')).statusCode).toBe(204);
      const again = await annulReferral(t, vet.token, referral.id, 'Друга причина');
      expect(again.statusCode).toBe(409);
      assertContractResponse('annulReferral', again);
      expect((await seen(vet.token, referral.id)).annulmentReason).toBe('Перша причина');
    });

    it('AC-F-084: без причини (відсутня, порожня) анулювання відхиляється (400); направлення чинне', async () => {
      for (const reason of [undefined, '']) {
        const res = await annulReferral(t, vet.token, referral.id, reason);
        expect(res.statusCode, String(reason)).toBe(400);
        assertContractResponse('annulReferral', res);
      }
      expect((await seen(vet.token, referral.id)).annulled).toBe(false);
    });

    it('AC-F-084: анулює лише автор — інший ветеринар, адміністратор, клієнт (403); без сеансу — 401; невідоме — 404', async () => {
      for (const token of [vet2.token, admin.token, owner.token]) {
        const res = await annulReferral(t, token, referral.id, 'Спроба');
        expect(res.statusCode).toBe(403);
        assertContractResponse('annulReferral', res);
      }
      expect((await annulReferral(t, undefined, referral.id, 'Спроба')).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await annulReferral(t, vet.token, id, 'Спроба');
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('annulReferral', res);
      }
      expect((await seen(vet.token, referral.id)).annulled).toBe(false);
    });
  });
});
