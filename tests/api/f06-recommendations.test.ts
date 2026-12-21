import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, cancel, deleteAppointment, seedAppointment, seedSchedule } from '../support/appointments.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import {
  CLINICAL,
  HOME,
  cancelRecommendation,
  clinicalOn,
  clinicalRelative,
  createRecommendation,
  deleteRecommendation,
  getRecommendation,
  homeOn,
  listPetRecommendations,
  plusDays,
  reviseRecommendation,
  seedRecommendation,
  seedReferral,
  setAppointmentStatus,
  type RecommendationView,
} from '../support/care.ts';
import { createInvitedClient, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { createPetRecord, reviseRecord, seedDescription } from '../support/medical.ts';
import { deletePet, seedConfirmedPet } from '../support/pets.ts';
import { bearer, createActiveStaff, seedAdministrator, startSession, type StaffUser } from '../support/staff.ts';

const D = '2026-09-28';
const MISSING = '00000000-0000-4000-8000-000000000000';

// Пакет F06 (#13), тести T03 (#6): рекомендації — створення, дати, виправлення, скасування, видалення, доступ.
describe('F06 рекомендації', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let vet2: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;
  let otherPetId: string;
  let apptId: string;

  const trail = async () => (await sql<Record<string, unknown>>`SELECT * FROM deletion_trail`.execute(testDb())).rows;
  const petList = async (token: string, pet = petId): Promise<RecommendationView[]> => (await listPetRecommendations(t, token, pet)).json().items;
  const book = (token: string, hm: string, date = D, extra: Record<string, unknown> = {}) =>
    seedAppointment(t, token, { clientId: owner.id, petId, veterinarianId: vet.id, startsAt: at(date, hm), extra });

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
    await seedSchedule(t, admin.token, vet.id, D);
    await seedSchedule(t, admin.token, vet.id, '2026-09-30');
    apptId = await book(owner.token, '10:00');
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-066, REQ-F-072 створення рекомендації', () => {
    it('AC-F-066: будь-який ветеринар створює клінічну рекомендацію з конкретною датою; автор і час зберігаються, версій немає', async () => {
      for (const author of [vet, vet2]) {
        const res = await createRecommendation(t, author.token, clinicalOn(petId, '2026-10-08'));
        expect(res.statusCode).toBe(201);
        assertContractResponse('createRecommendation', res);
        expect(res.json()).toMatchObject({ petId, authorId: author.id, ...CLINICAL, recommendedDate: '2026-10-08', canceled: false, versions: [] });
        expect(new Date(res.json().createdAt).toISOString()).toBe('2026-09-20T08:00:00.000Z');
        expect(res.json().id).toEqual(expect.any(String));
      }
    });

    it('AC-F-072 / BDD-047: домашня рекомендація зберігає інструкцію й дату без полів запису та відмітки виконання', async () => {
      const rec = await seedRecommendation(t, vet.token, homeOn(petId, '2026-10-12'));
      expect(rec).toMatchObject({ ...HOME, recommendedDate: '2026-10-12', canceled: false });
      for (const key of ['bookingGuidance', 'dateBasis', 'relativeDays', 'completed', 'done', 'performed', 'bookingUrl']) expect(rec).not.toHaveProperty(key);
      const seen = (await getRecommendation(t, owner.token, rec.id)).json();
      for (const key of ['bookingGuidance', 'completed', 'done', 'performed', 'bookingUrl']) expect(seen).not.toHaveProperty(key);
    });

    it('AC-F-066: адміністратор і клієнт рекомендацій не створюють (403), без сеансу — 401', async () => {
      for (const token of [admin.token, owner.token]) {
        const res = await createRecommendation(t, token, clinicalOn(petId, '2026-10-08'));
        expect(res.statusCode).toBe(403);
        assertContractResponse('createRecommendation', res);
      }
      const anonymous = await createRecommendation(t, undefined, clinicalOn(petId, '2026-10-08'));
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('createRecommendation', anonymous);
      expect(await petList(vet.token)).toEqual([]);
    });

    it.each([
      ['без тексту рекомендації', { recommendationText: undefined }],
      ['клінічна без «Рекомендації щодо запису»', { bookingGuidance: undefined }],
      ['клінічна без дати й строку', { recommendedDate: undefined }],
      ['клінічна з датою й строком одночасно', { relativeDays: 5, dateBasis: { type: 'appointment', id: 'x' } }],
      ['клінічна з домашньою інструкцією', { homeInstruction: 'Давати воду' }],
      ['недійсна календарна дата', { recommendedDate: '2026-02-30' }],
      ['дата не у форматі РРРР-ММ-ДД', { recommendedDate: '08.10.2026' }],
      ['невідомий формат', { format: 'Онлайн' }],
    ])('AC-F-066: %s відхиляється (400), нічого не зберігається', async (_name, patch) => {
      const body: Record<string, unknown> = { ...clinicalOn(petId, '2026-10-08'), ...patch };
      for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
      const res = await createRecommendation(t, vet.token, body);
      expect(res.statusCode).toBe(400);
      assertContractResponse('createRecommendation', res);
      expect(await petList(vet.token)).toEqual([]);
    });

    it.each([
      ['без інструкції', { homeInstruction: undefined }],
      ['без дати', { recommendedDate: undefined }],
      ['з «Рекомендацією щодо запису»', { bookingGuidance: 'Записатися' }],
      ['зі строком від прийому', { relativeDays: 5 }],
      ['з підставою дати', { dateBasis: { type: 'appointment', id: 'x' } }],
    ])('AC-F-072: домашня %s відхиляється (400)', async (_name, patch) => {
      const body: Record<string, unknown> = { ...homeOn(petId, '2026-10-12'), ...patch };
      for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
      const res = await createRecommendation(t, vet.token, body);
      expect(res.statusCode).toBe(400);
      assertContractResponse('createRecommendation', res);
      expect(await petList(vet.token)).toEqual([]);
    });

    it('AC-F-066: невідома тварина й некоректний ідентифікатор тварини — 400', async () => {
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await createRecommendation(t, vet.token, clinicalOn(id, '2026-10-08'));
        expect(res.statusCode, id).toBe(400);
        assertContractResponse('createRecommendation', res);
      }
    });
  });

  describe('REQ-F-067 дата і строк рекомендації (ADD-001)', () => {
    it('AC-F-067 / BDD-046: строк 10 днів від прийому 28.09.2026 дає 08.10.2026 і зберігає значення 10, підставу й клінічні поля', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id: apptId }, 10));
      expect(rec).toMatchObject({ recommendedDate: '2026-10-08', relativeDays: 10, dateBasis: { type: 'appointment', id: apptId }, ...CLINICAL });
      const stored = (await getRecommendation(t, vet.token, rec.id)).json();
      expect(stored).toMatchObject({ recommendedDate: '2026-10-08', relativeDays: 10 });
    });

    it('AC-F-067: строк 1 день дає 29.09.2026', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id: apptId }, 1));
      expect(rec).toMatchObject({ recommendedDate: '2026-09-29', relativeDays: 1 });
    });

    it('AC-F-067: верхньої межі строку немає — 365 і 100000 днів приймаються', async () => {
      for (const days of [365, 100_000]) {
        const rec = await seedRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id: apptId }, days));
        expect(rec.recommendedDate, String(days)).toBe(plusDays(D, days));
        expect(rec.relativeDays).toBe(days);
      }
    });

    it('AC-F-067: підстава — місцева дата прийому за Europe/Kyiv, а не дата в UTC (00:20 за Києвом = 21:20 UTC попереднього дня)', async () => {
      await seedSchedule(t, admin.token, vet.id, '2026-09-29', [['00:00', '02:00']]);
      const early = await book(owner.token, '00:20', '2026-09-29');
      expect(at('2026-09-29', '00:20')).toBe('2026-09-28T21:20:00Z');
      const rec = await seedRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id: early }, 10));
      expect(rec.recommendedDate).toBe('2026-10-09');
    });

    it.each([[0], [-1], [1.5], ['10'], [null]])('AC-F-067: строк %j відхиляється (400)', async (days) => {
      const res = await createRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id: apptId }, days));
      expect(res.statusCode).toBe(400);
      assertContractResponse('createRecommendation', res);
      expect(await petList(vet.token)).toEqual([]);
    });

    it('AC-F-067: без підстави відносний строк недоступний; підстава без строку й підстава з конкретною датою — 400', async () => {
      const cases: Record<string, unknown>[] = [
        { petId, ...CLINICAL, relativeDays: 10 },
        { petId, ...CLINICAL, dateBasis: { type: 'appointment', id: apptId } },
        clinicalOn(petId, '2026-10-08', { dateBasis: { type: 'appointment', id: apptId } }),
        clinicalRelative(petId, { type: 'visit' as 'appointment', id: apptId }, 10),
      ];
      for (const body of cases) {
        const res = await createRecommendation(t, vet.token, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        assertContractResponse('createRecommendation', res);
      }
      expect(await petList(vet.token)).toEqual([]);
    });

    it('AC-F-067: підставою може бути лише прийом цієї тварини — чужий і невідомий прийоми відхиляються (400)', async () => {
      await seedSchedule(t, admin.token, vet.id, '2026-09-30');
      const foreign = await seedAppointment(t, other.token, { clientId: other.id, petId: otherPetId, veterinarianId: vet.id, startsAt: at('2026-09-30', '10:00') });
      for (const id of [foreign, MISSING, 'не-ідентифікатор']) {
        const res = await createRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id }, 10));
        expect(res.statusCode, id).toBe(400);
        assertContractResponse('createRecommendation', res);
      }
    });

    it('AC-F-067 / BDD-046: прийом 01.10.2026, процедура 03.10.2026, строк 10: вибір процедури — 13.10.2026, вибір прийому — 11.10.2026; виправлення дати процедури на 04.10.2026 рекомендацію не змінює', async () => {
      await seedSchedule(t, admin.token, vet.id, '2026-10-01');
      const appt = await book(owner.token, '10:00', '2026-10-01');
      t.clock.set('2026-10-04T08:00:00Z');
      const vetToken = await startSession(t, vet.login, vet.password);
      const procedure = await createPetRecord(t, vetToken, petId, { recordType: 'щеплення', name: 'Вакцинація', performedDate: '2026-10-03', productName: 'Нобівак' });
      expect(procedure.statusCode, procedure.body).toBe(201);
      const procedureId = procedure.json().id as string;

      const byProcedure = await seedRecommendation(t, vetToken, clinicalRelative(petId, { type: 'performedProcedure', id: procedureId }, 10));
      const byAppointment = await seedRecommendation(t, vetToken, clinicalRelative(petId, { type: 'appointment', id: appt }, 10));
      expect(byProcedure.recommendedDate).toBe('2026-10-13');
      expect(byAppointment.recommendedDate).toBe('2026-10-11');

      const corrected = await reviseRecord(t, vetToken, procedureId, { reason: 'Уточнено дату', performedDate: '2026-10-04' });
      expect(corrected.statusCode, corrected.body).toBe(200);
      const after = (await getRecommendation(t, vetToken, byProcedure.id)).json();
      expect(after).toMatchObject({ recommendedDate: '2026-10-13', relativeDays: 10, versions: [] });
      expect(await petList(vetToken)).toHaveLength(2);
    });

    it('AC-F-067: автор може явно виправити рекомендацію, пов’язану з процедурою, із причиною й попередньою версією', async () => {
      t.clock.set('2026-10-04T08:00:00Z');
      const vetToken = await startSession(t, vet.login, vet.password);
      const procedure = await createPetRecord(t, vetToken, petId, { recordType: 'обробка', name: 'Від бліх', performedDate: '2026-10-03', productName: 'Фронтлайн' });
      const rec = await seedRecommendation(t, vetToken, clinicalRelative(petId, { type: 'performedProcedure', id: procedure.json().id }, 10));
      const res = await reviseRecommendation(t, vetToken, rec.id, { reason: 'Дата процедури уточнена', recommendedDate: '2026-10-14' });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().recommendedDate).toBe('2026-10-14');
      expect(res.json().versions).toHaveLength(1);
      expect(res.json().versions[0]).toMatchObject({ recommendedDate: '2026-10-13', reason: 'Дата процедури уточнена' });
    });

    it('ADD-001: процедура з невідомою точною датою не може бути базою строку (400) і нічого не зберігається', async () => {
      const unknownDate = await createPetRecord(t, vet.token, petId, {
        recordType: 'історична процедура',
        name: 'Стерилізація',
        performedDate: null,
        source: 'Довідка колишнього власника',
        productName: null,
      });
      expect(unknownDate.statusCode, unknownDate.body).toBe(201);
      const res = await createRecommendation(t, vet.token, clinicalRelative(petId, { type: 'performedProcedure', id: unknownDate.json().id }, 10));
      expect(res.statusCode).toBe(400);
      assertContractResponse('createRecommendation', res);
      expect(await petList(vet.token)).toEqual([]);
    });

    it('ADD-001: за невідомої дати процедури дозволені конкретна дата рекомендації й інша підстава з відомою датою (прийом)', async () => {
      const unknownDate = await createPetRecord(t, vet.token, petId, {
        recordType: 'історична процедура',
        name: 'Стерилізація',
        performedDate: null,
        source: 'Довідка колишнього власника',
        productName: null,
      });
      expect(unknownDate.statusCode).toBe(201);
      const concrete = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-11-01'));
      const byAppointment = await seedRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id: apptId }, 10));
      expect(concrete.recommendedDate).toBe('2026-11-01');
      expect(byAppointment.recommendedDate).toBe('2026-10-08');
    });

    it('ADD-001: історична процедура з відомою датою — допустима база строку', async () => {
      const known = await createPetRecord(t, vet.token, petId, {
        recordType: 'історична процедура',
        name: 'Щеплення від сказу',
        performedDate: '2026-09-01',
        source: 'Ветеринарний паспорт',
        productName: null,
      });
      expect(known.statusCode, known.body).toBe(201);
      const rec = await seedRecommendation(t, vet.token, clinicalRelative(petId, { type: 'performedProcedure', id: known.json().id }, 30));
      expect(rec.recommendedDate).toBe('2026-10-01');
    });

    it('REQ-F-067: підставою процедури не є результат аналізу, опис прийому, запис іншої тварини чи невідомий запис (400)', async () => {
      const analysis = await createPetRecord(t, vet.token, petId, { recordType: 'аналіз', name: 'Загальний аналіз крові', performedDate: '2026-09-19' });
      const description = await seedDescription(t, vet.token, apptId);
      const foreign = await createPetRecord(t, vet.token, otherPetId, { recordType: 'щеплення', name: 'Вакцинація', performedDate: '2026-09-19', productName: 'Нобівак' });
      for (const id of [analysis.json().id, description.id, foreign.json().id, MISSING]) {
        const res = await createRecommendation(t, vet.token, clinicalRelative(petId, { type: 'performedProcedure', id }, 10));
        expect(res.statusCode, id).toBe(400);
        assertContractResponse('createRecommendation', res);
      }
    });

    it('AC-F-067: конкретна дата у минулому приймається (орієнтир, а не обмеження)', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-09-01'));
      expect(rec.recommendedDate).toBe('2026-09-01');
    });
  });

  describe('REQ-F-066 виправлення автором', () => {
    let rec: RecommendationView;
    beforeEach(async () => {
      rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
    });

    it('AC-F-066: зміна дати автором із причиною створює нову версію; попередня дата, причина й час доступні власнику й лікарям', async () => {
      t.clock.advance({ minutes: 5 });
      const res = await reviseRecommendation(t, vet.token, rec.id, { reason: 'Узгоджено з власником', recommendedDate: '2026-10-15' });
      expect(res.statusCode).toBe(200);
      assertContractResponse('reviseRecommendation', res);
      expect(res.json()).toMatchObject({ id: rec.id, recommendedDate: '2026-10-15', ...CLINICAL, canceled: false });
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const { versions } = (await getRecommendation(t, viewer, rec.id)).json() as RecommendationView;
        expect(versions).toHaveLength(1);
        expect(versions[0]).toMatchObject({ reason: 'Узгоджено з власником', format: 'У клініці', recommendationText: 'Повторний огляд', recommendedDate: '2026-10-08', bookingGuidance: CLINICAL.bookingGuidance });
        expect(new Date(versions[0]?.createdAt as string).toISOString()).toBe('2026-09-20T08:05:00.000Z');
      }
    });

    it('AC-F-066: кожне наступне виправлення додає версію; попередні значення не змінюються', async () => {
      await reviseRecommendation(t, vet.token, rec.id, { reason: 'Перше', recommendedDate: '2026-10-10' });
      const second = await reviseRecommendation(t, vet.token, rec.id, { reason: 'Друге', recommendationText: 'Контрольний огляд' });
      expect(second.statusCode).toBe(200);
      const { versions } = second.json() as RecommendationView;
      expect(versions.map((v) => v.reason)).toEqual(expect.arrayContaining(['Перше', 'Друге']));
      expect(versions).toHaveLength(2);
      expect(versions.find((v) => v.reason === 'Перше')).toMatchObject({ recommendedDate: '2026-10-08', recommendationText: 'Повторний огляд' });
      expect(versions.find((v) => v.reason === 'Друге')).toMatchObject({ recommendedDate: '2026-10-10', recommendationText: 'Повторний огляд' });
    });

    it('AC-F-066: інший ветеринар, адміністратор і клієнт рекомендацію не редагують (403); без сеансу — 401; невідома — 404', async () => {
      for (const token of [vet2.token, admin.token, owner.token]) {
        const res = await reviseRecommendation(t, token, rec.id, { reason: 'Спроба', recommendedDate: '2026-10-20' });
        expect(res.statusCode).toBe(403);
        assertContractResponse('reviseRecommendation', res);
      }
      const anonymous = await reviseRecommendation(t, undefined, rec.id, { reason: 'Спроба', recommendedDate: '2026-10-20' });
      expect(anonymous.statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await reviseRecommendation(t, vet.token, id, { reason: 'Спроба' });
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('reviseRecommendation', res);
      }
      const seen = (await getRecommendation(t, vet.token, rec.id)).json() as RecommendationView;
      expect(seen.recommendedDate).toBe('2026-10-08');
      expect(seen.versions).toEqual([]);
    });

    it('AC-F-066: без причини (відсутня, порожня) виправлення відхиляється (400), версія не створюється', async () => {
      for (const body of [{ recommendedDate: '2026-10-20' }, { reason: '', recommendedDate: '2026-10-20' }]) {
        const res = await reviseRecommendation(t, vet.token, rec.id, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        assertContractResponse('reviseRecommendation', res);
      }
      expect(((await getRecommendation(t, vet.token, rec.id)).json() as RecommendationView).versions).toEqual([]);
    });

    it('REQ-F-067: зміна строку перераховує дату від збереженої підстави: від прийому 28.09.2026 строк 3 дає 01.10.2026', async () => {
      const relative = await seedRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id: apptId }, 10));
      const res = await reviseRecommendation(t, vet.token, relative.id, { reason: 'Скорочено строк', relativeDays: 3 });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ relativeDays: 3, recommendedDate: '2026-10-01', dateBasis: { type: 'appointment', id: apptId } });
      expect(res.json().versions[0]).toMatchObject({ relativeDays: 10, recommendedDate: '2026-10-08' });
    });

    it.each([[0], [-1], [1.5]])('AC-F-067: виправлений строк %j відхиляється (400)', async (days) => {
      const relative = await seedRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id: apptId }, 10));
      const res = await reviseRecommendation(t, vet.token, relative.id, { reason: 'Спроба', relativeDays: days });
      expect(res.statusCode).toBe(400);
      expect(((await getRecommendation(t, vet.token, relative.id)).json() as RecommendationView).relativeDays).toBe(10);
    });

    it('REQ-F-066: до підтвердженого прийому формат можна змінити: «У клініці» → «Вдома» і назад; поля чужого формату не зберігаються', async () => {
      const toHome = await reviseRecommendation(t, vet.token, rec.id, { reason: 'Достатньо домашнього догляду', format: 'Вдома', homeInstruction: HOME.homeInstruction });
      expect(toHome.statusCode, toHome.body).toBe(200);
      assertContractResponse('reviseRecommendation', toHome);
      expect(toHome.json()).toMatchObject({ format: 'Вдома', homeInstruction: HOME.homeInstruction, recommendedDate: '2026-10-08' });
      for (const key of ['bookingGuidance', 'dateBasis', 'relativeDays']) expect(toHome.json()).not.toHaveProperty(key);
      const toClinic = await reviseRecommendation(t, vet.token, rec.id, { reason: 'Потрібен огляд', format: 'У клініці', bookingGuidance: 'Записатися наступного тижня' });
      expect(toClinic.statusCode, toClinic.body).toBe(200);
      expect(toClinic.json()).toMatchObject({ format: 'У клініці', bookingGuidance: 'Записатися наступного тижня' });
      expect(toClinic.json()).not.toHaveProperty('homeInstruction');
      expect(toClinic.json().versions).toHaveLength(2);
    });

    it('REQ-F-066: зміна формату без полів нового формату відхиляється (400): у «Вдома» без інструкції, у «У клініці» без «Рекомендації щодо запису»', async () => {
      const noInstruction = await reviseRecommendation(t, vet.token, rec.id, { reason: 'Спроба', format: 'Вдома' });
      expect(noInstruction.statusCode).toBe(400);
      const home = await seedRecommendation(t, vet.token, homeOn(petId, '2026-10-12'));
      const noGuidance = await reviseRecommendation(t, vet.token, home.id, { reason: 'Спроба', format: 'У клініці' });
      expect(noGuidance.statusCode).toBe(400);
      const mixed = await reviseRecommendation(t, vet.token, home.id, { reason: 'Спроба', bookingGuidance: 'Записатися' });
      expect(mixed.statusCode).toBe(400);
      expect(((await getRecommendation(t, vet.token, rec.id)).json() as RecommendationView).format).toBe('У клініці');
    });

    it('AC-F-066 / BDD-045: за підтвердженого прийому зміна формату на «Вдома» відхиляється (409); інші зміни дозволені, прийом не змінюється', async () => {
      const linked = await book(owner.token, '11:00', '2026-09-30', { recommendationId: rec.id });
      const before = (await t.app.inject({ method: 'GET', url: `/appointments/${linked}`, headers: bearer(owner.token) })).json();
      const toHome = await reviseRecommendation(t, vet.token, rec.id, { reason: 'Спроба', format: 'Вдома', homeInstruction: HOME.homeInstruction });
      expect(toHome.statusCode).toBe(409);
      assertContractResponse('reviseRecommendation', toHome);
      const sameFormat = await reviseRecommendation(t, vet.token, rec.id, { reason: 'Нова дата', recommendedDate: '2026-10-20' });
      expect(sameFormat.statusCode).toBe(200);
      const seen = (await getRecommendation(t, vet.token, rec.id)).json() as RecommendationView;
      expect(seen).toMatchObject({ format: 'У клініці', recommendedDate: '2026-10-20' });
      expect(seen.versions).toHaveLength(1);
      const after = (await t.app.inject({ method: 'GET', url: `/appointments/${linked}`, headers: bearer(owner.token) })).json();
      expect(after).toEqual(before);
    });

    it('AC-F-066: за проведеного пов’язаного прийому зміна формату також відхиляється (409)', async () => {
      const linked = await book(owner.token, '11:00', '2026-09-30', { recommendationId: rec.id });
      await setAppointmentStatus(linked, 'Проведений');
      const res = await reviseRecommendation(t, vet.token, rec.id, { reason: 'Спроба', format: 'Вдома', homeInstruction: HOME.homeInstruction });
      expect(res.statusCode).toBe(409);
      expect(((await getRecommendation(t, vet.token, rec.id)).json() as RecommendationView).format).toBe('У клініці');
    });

    it('AC-F-066: пов’язаний прийом скасовано — зміна формату дозволена (підтвердженого чи проведеного прийому немає)', async () => {
      const linked = await book(owner.token, '11:00', '2026-09-30', { recommendationId: rec.id });
      expect((await cancel(t, owner.token, linked)).statusCode).toBe(200);
      const res = await reviseRecommendation(t, vet.token, rec.id, { reason: 'Домашній догляд', format: 'Вдома', homeInstruction: HOME.homeInstruction });
      expect(res.statusCode, res.body).toBe(200);
    });
  });

  describe('REQ-F-071 скасування рекомендації', () => {
    let rec: RecommendationView;
    beforeEach(async () => {
      rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
    });

    it('AC-F-071: автор скасовує з причиною; рекомендація лишається в історії зі станом і причиною для власника й лікарів', async () => {
      const res = await cancelRecommendation(t, vet.token, rec.id, { reason: 'Тварина одужала' });
      expect(res.statusCode).toBe(200);
      assertContractResponse('cancelRecommendation', res);
      expect(res.json()).toMatchObject({ id: rec.id, canceled: true, cancellationReason: 'Тварина одужала', recommendedDate: '2026-10-08', ...CLINICAL });
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const listed = await petList(viewer);
        expect(listed.find((r) => r.id === rec.id)).toMatchObject({ canceled: true, cancellationReason: 'Тварина одужала' });
      }
    });

    it('AC-F-071: без причини (відсутня, порожня) скасування відхиляється (400); рекомендація лишається чинною', async () => {
      for (const body of [{}, { reason: '' }]) {
        const res = await cancelRecommendation(t, vet.token, rec.id, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        assertContractResponse('cancelRecommendation', res);
      }
      expect(((await getRecommendation(t, vet.token, rec.id)).json() as RecommendationView).canceled).toBe(false);
    });

    it('AC-F-071: скасовує лише автор — інший ветеринар, адміністратор, клієнт (403); без сеансу — 401; невідома — 404', async () => {
      for (const token of [vet2.token, admin.token, owner.token]) {
        const res = await cancelRecommendation(t, token, rec.id);
        expect(res.statusCode).toBe(403);
        assertContractResponse('cancelRecommendation', res);
      }
      expect((await cancelRecommendation(t, undefined, rec.id)).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await cancelRecommendation(t, vet.token, id);
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('cancelRecommendation', res);
      }
      expect(((await getRecommendation(t, vet.token, rec.id)).json() as RecommendationView).canceled).toBe(false);
    });

    it('BDD-045: скасування не змінює вже створений прийом — час, лікар і статус лишаються, зв’язок зберігається', async () => {
      const linked = await book(owner.token, '11:00', '2026-09-30', { recommendationId: rec.id });
      const before = (await t.app.inject({ method: 'GET', url: `/appointments/${linked}`, headers: bearer(admin.token) })).json();
      expect((await cancelRecommendation(t, vet.token, rec.id)).statusCode).toBe(200);
      const after = (await t.app.inject({ method: 'GET', url: `/appointments/${linked}`, headers: bearer(admin.token) })).json();
      expect(after).toEqual(before);
      expect(after).toMatchObject({ status: 'Підтверджено', recommendationId: rec.id, veterinarianId: vet.id });
    });
  });

  describe('REQ-F-085, REQ-F-086 видалення помилково створеної рекомендації', () => {
    it('AC-F-085: автор видаляє нескасовану рекомендацію без версій і прийомів із причиною; вона зникає, слід видалення без медичного змісту', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08', { recommendationText: 'Секретний-зміст-рекомендації' }));
      const res = await deleteRecommendation(t, vet.token, rec.id, 'Створено помилково');
      expect(res.statusCode).toBe(204);
      assertContractResponse('deleteRecommendation', res);
      const gone = await getRecommendation(t, vet.token, rec.id);
      expect(gone.statusCode).toBe(404);
      expect(await petList(vet.token)).toEqual([]);
      const rows = await trail();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ object_type: 'recommendation', object_id: rec.id, author_id: vet.id, reason: 'Створено помилково' });
      expect(new Date(rows[0]?.['deleted_at'] as string).toISOString()).toBe('2026-09-20T08:00:00.000Z');
      expect(JSON.stringify(rows)).not.toContain('Секретний-зміст-рекомендації');
    });

    it('AC-F-085: без причини (відсутня, порожня) видалення відхиляється (400); рекомендація й слід не змінюються', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
      for (const reason of [undefined, '']) {
        const res = await deleteRecommendation(t, vet.token, rec.id, reason);
        expect(res.statusCode, String(reason)).toBe(400);
        assertContractResponse('deleteRecommendation', res);
      }
      expect((await getRecommendation(t, vet.token, rec.id)).statusCode).toBe(200);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-085: видаляє лише автор — інший ветеринар, адміністратор, клієнт (403); без сеансу — 401; невідома — 404', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
      for (const token of [vet2.token, admin.token, owner.token]) {
        const res = await deleteRecommendation(t, token, rec.id, 'Помилка');
        expect(res.statusCode).toBe(403);
        assertContractResponse('deleteRecommendation', res);
      }
      expect((await deleteRecommendation(t, undefined, rec.id, 'Помилка')).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await deleteRecommendation(t, vet.token, id, 'Помилка');
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('deleteRecommendation', res);
      }
      expect((await getRecommendation(t, vet.token, rec.id)).statusCode).toBe(200);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-085: скасована рекомендація не видаляється (409, перешкода «canceled»); використовується скасування', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
      await cancelRecommendation(t, vet.token, rec.id);
      const res = await deleteRecommendation(t, vet.token, rec.id, 'Помилка');
      expect(res.statusCode).toBe(409);
      assertContractResponse('deleteRecommendation', res);
      expect(res.json().details.blockingRelations).toContain('canceled');
      expect((await getRecommendation(t, vet.token, rec.id)).statusCode).toBe(200);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-085: рекомендація з виправленою версією не видаляється (409, перешкода «revisions»)', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
      await reviseRecommendation(t, vet.token, rec.id, { reason: 'Нова дата', recommendedDate: '2026-10-09' });
      const res = await deleteRecommendation(t, vet.token, rec.id, 'Помилка');
      expect(res.statusCode).toBe(409);
      expect(res.json().details.blockingRelations).toContain('revisions');
      expect(((await getRecommendation(t, vet.token, rec.id)).json() as RecommendationView).versions).toHaveLength(1);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-085: рекомендація з пов’язаним прийомом будь-якого статусу не видаляється (409, перешкода «appointments»)', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
      const linked = await book(owner.token, '11:00', '2026-09-30', { recommendationId: rec.id });
      expect((await deleteRecommendation(t, vet.token, rec.id, 'Помилка')).json().details.blockingRelations).toContain('appointments');
      expect((await cancel(t, owner.token, linked)).statusCode).toBe(200);
      const afterCancel = await deleteRecommendation(t, vet.token, rec.id, 'Помилка');
      expect(afterCancel.statusCode).toBe(409);
      expect(afterCancel.json().details.blockingRelations).toContain('appointments');
      expect(await trail()).toEqual([]);
    });

    it('AC-F-085: після видалення прийому, створеного адміністратором (REQ-F-082), рекомендацію без інших зв’язків можна видалити', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
      const linked = await seedAppointment(t, admin.token, { clientId: owner.id, petId, veterinarianId: vet.id, startsAt: at('2026-09-30', '11:00'), extra: { recommendationId: rec.id } });
      expect((await deleteRecommendation(t, vet.token, rec.id, 'Помилка')).statusCode).toBe(409);
      expect((await deleteAppointment(t, admin.token, linked, 'Помилковий запис')).statusCode).toBe(204);
      expect((await deleteRecommendation(t, vet.token, rec.id, 'Помилка')).statusCode).toBe(204);
    });
  });

  describe('REQ-F-064, REQ-F-054, REQ-F-072 доступ до рекомендацій', () => {
    it('AC-F-064 / BDD-037: власник і ветеринари бачать клінічні й домашні рекомендації тварини з історією версій; адміністратор — ні (403)', async () => {
      const clinical = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
      const home = await seedRecommendation(t, vet2.token, homeOn(petId, '2026-10-12'));
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const res = await listPetRecommendations(t, viewer, petId);
        expect(res.statusCode).toBe(200);
        assertContractResponse('listPetRecommendations', res);
        expect((res.json().items as RecommendationView[]).map((r) => r.id).sort()).toEqual([clinical.id, home.id].sort());
        for (const id of [clinical.id, home.id]) {
          const one = await getRecommendation(t, viewer, id);
          expect(one.statusCode).toBe(200);
          assertContractResponse('getRecommendation', one);
        }
      }
      const adminList = await listPetRecommendations(t, admin.token, petId);
      expect(adminList.statusCode).toBe(403);
      assertContractResponse('listPetRecommendations', adminList);
      for (const id of [clinical.id, home.id]) {
        const res = await getRecommendation(t, admin.token, id);
        expect(res.statusCode).toBe(403);
        assertContractResponse('getRecommendation', res);
      }
    });

    it('REQ-NF-015: чужий клієнт не бачить рекомендацій чужої тварини (403); без сеансу — 401; невідомі тварина й рекомендація — 404', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
      expect((await listPetRecommendations(t, other.token, petId)).statusCode).toBe(403);
      expect((await getRecommendation(t, other.token, rec.id)).statusCode).toBe(403);
      expect((await listPetRecommendations(t, undefined, petId)).statusCode).toBe(401);
      expect((await getRecommendation(t, undefined, rec.id)).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const list = await listPetRecommendations(t, vet.token, id);
        expect(list.statusCode, id).toBe(404);
        assertContractResponse('listPetRecommendations', list);
        const one = await getRecommendation(t, vet.token, id);
        expect(one.statusCode, id).toBe(404);
        assertContractResponse('getRecommendation', one);
      }
    });

    it('REQ-NF-015: підстановка ідентифікатора — чужа рекомендація через власну тварину не відкривається', async () => {
      const foreign = await seedRecommendation(t, vet.token, clinicalOn(otherPetId, '2026-10-08'));
      expect((await getRecommendation(t, owner.token, foreign.id)).statusCode).toBe(403);
      expect(await petList(owner.token)).toEqual([]);
      expect((await petList(other.token, otherPetId)).map((r) => r.id)).toEqual([foreign.id]);
    });

    it('REQ-F-064: тварина без рекомендацій — порожній перелік (200)', async () => {
      const res = await listPetRecommendations(t, owner.token, petId);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ items: [] });
    });

    it('REQ-NF-014: діагноз, лікування й дієта з медичного запису не потрапляють у рекомендацію; медичний запис і рекомендація — окремі об’єкти', async () => {
      await seedDescription(t, vet.token, apptId, { diagnosis: 'Гастрит-маркер', treatment: 'Омепразол-маркер', diet: 'Дієта-маркер' });
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
      const text = JSON.stringify(rec);
      for (const marker of ['Гастрит-маркер', 'Омепразол-маркер', 'Дієта-маркер']) expect(text).not.toContain(marker);
    });
  });

  describe('REQ-F-078, REQ-F-079 перешкоди видалення через рекомендації й направлення', () => {
    it('AC-F-079: картка з рекомендацією не видаляється (409, перешкода «recommendations»); після видалення помилкової рекомендації видаляється', async () => {
      const pet = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Рекс' });
      const rec = await seedRecommendation(t, vet.token, clinicalOn(pet, '2026-10-08'));
      const blocked = await deletePet(t, admin.token, pet, 'Помилка');
      expect(blocked.statusCode).toBe(409);
      assertContractResponse('deletePet', blocked);
      expect(blocked.json().details.blockingRelations).toEqual(['recommendations']);
      expect((await deleteRecommendation(t, vet.token, rec.id, 'Помилка')).statusCode).toBe(204);
      expect((await deletePet(t, admin.token, pet, 'Помилка')).statusCode).toBe(204);
    });

    it('AC-F-079: картка з направленням не видаляється (409, перешкода «referrals»), навіть анульованим', async () => {
      const pet = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Рекс' });
      const referral = await seedReferral(t, vet.token, pet);
      const blocked = await deletePet(t, admin.token, pet, 'Помилка');
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().details.blockingRelations).toEqual(['referrals']);
      expect((await t.app.inject({ method: 'DELETE', url: `/referrals/${referral.id}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(vet.token) })).statusCode).toBe(204);
      expect((await deletePet(t, admin.token, pet, 'Помилка')).json().details.blockingRelations).toEqual(['referrals']);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-078: обліковий запис автора рекомендації чи направлення не видаляється (перешкоди «recommendations» і «referrals»)', async () => {
      const author = await createActiveStaff(t, admin.token, 'vet.author', 'veterinarian');
      await seedRecommendation(t, author.token, clinicalOn(petId, '2026-10-08'));
      await seedReferral(t, author.token, petId);
      const res = await t.app.inject({ method: 'DELETE', url: `/staff-accounts/${author.id}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(admin.token) });
      expect(res.statusCode).toBe(409);
      assertContractResponse('deleteStaffAccount', res);
      expect(res.json().details.blockingRelations).toEqual(expect.arrayContaining(['recommendations', 'referrals']));
    });
  });
});
