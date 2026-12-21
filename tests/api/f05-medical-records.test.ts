import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, getAppointment, seedAppointment, seedSchedule } from '../support/appointments.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import { createInvitedClient, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { FakeFileStorage } from '../support/fakes.ts';
import {
  ANALYSIS,
  DESCRIPTION,
  createAppointmentRecord,
  createPetRecord,
  deleteRecord,
  getRecord,
  listRecords,
  seedAnalysis,
  seedDescription,
} from '../support/medical.ts';
import { seedConfirmedPet, seedUnconfirmedPet } from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, type StaffUser } from '../support/staff.ts';

const D1 = '2026-12-22';
const MISSING = '00000000-0000-4000-8000-000000000000';

// Пакет F05 (#12), тести T04 (#7): доступ до медичної частини, опис прийому, результати, процедури, заборона видалення.
describe('F05 медичні записи', () => {
  let t: TestApp;
  const files = new FakeFileStorage();
  let admin: StaffUser;
  let vet: StaffUser;
  let vet2: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;
  let appointmentId: string;

  beforeAll(async () => {
    t = await createTestApp({ db: testDb(), files });
  });
  beforeEach(async () => {
    await resetDatabase();
    files.reset();
    t.clock.set('2026-12-21T08:00:00Z');
    t.sms.reset();
    admin = await seedAdministrator(t);
    vet = await createActiveStaff(t, admin.token, 'vet.one', 'veterinarian');
    vet2 = await createActiveStaff(t, admin.token, 'vet.two', 'veterinarian');
    owner = await createInvitedClient(t, admin.token, '+380671234567');
    other = await createInvitedClient(t, admin.token, '+380501112233');
    petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
    await seedSchedule(t, admin.token, vet.id, D1);
    appointmentId = await seedAppointment(t, owner.token, { clientId: owner.id, petId, veterinarianId: vet.id, startsAt: at(D1, '10:00') });
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-055, REQ-F-063 опис огляду й лікування прийому', () => {
    it('AC-F-055 / BDD-031: призначений лікар зберігає опис без діагнозу й призначень; прийом лишається «Підтверджено»', async () => {
      const res = await createAppointmentRecord(t, vet.token, appointmentId, DESCRIPTION);
      expect(res.statusCode).toBe(201);
      assertContractResponse('createAppointmentMedicalRecord', res);
      expect(res.json()).toMatchObject({ petId, appointmentId, authorId: vet.id, ...DESCRIPTION });
      expect(res.json().diagnosis ?? '').toBe('');
      expect(new Date(res.json().createdAt).toISOString()).toBe('2026-12-21T08:00:00.000Z');
      expect((await getAppointment(t, admin.token, appointmentId)).json().status).toBe('Підтверджено');
    });

    it('AC-F-055: без причини звернення або результатів огляду (відсутні чи порожні) опис не зберігається (400)', async () => {
      const bad = [
        { examinationResults: DESCRIPTION.examinationResults },
        { reasonForVisit: DESCRIPTION.reasonForVisit },
        { ...DESCRIPTION, reasonForVisit: '' },
        { ...DESCRIPTION, examinationResults: '' },
        {},
      ];
      for (const payload of bad) {
        const res = await createAppointmentRecord(t, vet.token, appointmentId, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        assertContractResponse('createAppointmentMedicalRecord', res);
      }
      expect((await listRecords(t, vet.token, petId)).json().items).toEqual([]);
    });

    it('AC-F-055: опис створює лише призначений лікар — інший лікар, адміністратор, клієнт (403); без сеансу — 401; невідомий прийом — 404', async () => {
      for (const actor of [vet2.token, admin.token, owner.token]) {
        const res = await createAppointmentRecord(t, actor, appointmentId, DESCRIPTION);
        expect(res.statusCode).toBe(403);
        assertContractResponse('createAppointmentMedicalRecord', res);
      }
      const anonymous = await createAppointmentRecord(t, undefined, appointmentId, DESCRIPTION);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('createAppointmentMedicalRecord', anonymous);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await createAppointmentRecord(t, vet.token, id, DESCRIPTION);
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('createAppointmentMedicalRecord', res);
      }
      expect((await listRecords(t, vet.token, petId)).json().items).toEqual([]);
    });

    it('AC-F-063 / BDD-037: текст діагнозу, лікування й дієти зберігається без довідника; клієнт бачить його одразу', async () => {
      const text = { diagnosis: 'Гастрит', treatment: 'Омепразол 5 мг двічі на день, 7 днів', diet: 'Дієтичний корм, дрібні порції' };
      const record = await seedDescription(t, vet.token, appointmentId, text);
      const seen = await getRecord(t, owner.token, record.id);
      expect(seen.statusCode).toBe(200);
      assertContractResponse('getMedicalRecord', seen);
      expect(seen.json()).toMatchObject({ id: record.id, ...DESCRIPTION, ...text });
    });

    it('AC-F-063: відсутність діагнозу, лікування й дієти не блокує збереження профілактичного прийому', async () => {
      const res = await createAppointmentRecord(t, vet.token, appointmentId, { ...DESCRIPTION, diagnosis: '', treatment: '', diet: '' });
      expect(res.statusCode).toBe(201);
    });

    it('AC-F-055: для прийому дозволено кілька описів — новий зберігається поруч із попереднім', async () => {
      const first = await seedDescription(t, vet.token, appointmentId);
      const second = await seedDescription(t, vet.token, appointmentId, { reasonForVisit: 'Повторний огляд' });
      expect(second.id).not.toBe(first.id);
      expect((await listRecords(t, vet.token, petId)).json().items).toHaveLength(2);
    });
  });

  describe('REQ-F-054 доступ до медичної частини', () => {
    it('AC-F-054 / BDD-037: збережений запис одразу доступний власнику, призначеному й іншому лікарю', async () => {
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит' });
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const res = await getRecord(t, viewer, record.id);
        expect(res.statusCode).toBe(200);
        assertContractResponse('getMedicalRecord', res);
        expect(res.json()).toMatchObject({ id: record.id, petId, diagnosis: 'Гастрит', ...DESCRIPTION });
        expect(res.json().versions).toHaveLength(1);
      }
    });

    it('AC-F-054 / BDD-037: сторонній клієнт і адміністратор не отримують запис, версії й діагноз (403); без сеансу — 401', async () => {
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит' });
      for (const actor of [other.token, admin.token]) {
        const res = await getRecord(t, actor, record.id);
        expect(res.statusCode).toBe(403);
        assertContractResponse('getMedicalRecord', res);
        expect(res.body).not.toContain('Гастрит');
      }
      const anonymous = await getRecord(t, undefined, record.id);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('getMedicalRecord', anonymous);
    });

    it('AC-F-054: невідомий і недійсний ідентифікатор запису — 404', async () => {
      for (const id of [MISSING, 'не-ідентифікатор']) {
        for (const viewer of [owner.token, vet.token, admin.token]) {
          const res = await getRecord(t, viewer, id);
          expect(res.statusCode, id).toBe(404);
          assertContractResponse('getMedicalRecord', res);
        }
      }
    });

    it('AC-F-054: медична історія тварини — власнику й ветеринарам; чужому клієнту й адміністратору (403); невідома тварина — 404', async () => {
      const description = await seedDescription(t, vet.token, appointmentId);
      const analysis = await seedAnalysis(t, vet2.token, petId);
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const res = await listRecords(t, viewer, petId);
        expect(res.statusCode).toBe(200);
        assertContractResponse('listPetMedicalRecords', res);
        expect(res.json().items.map((r: { id: string }) => r.id).sort()).toEqual([description.id, analysis.id].sort());
      }
      for (const actor of [other.token, admin.token]) {
        const res = await listRecords(t, actor, petId);
        expect(res.statusCode).toBe(403);
        assertContractResponse('listPetMedicalRecords', res);
      }
      expect((await listRecords(t, undefined, petId)).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await listRecords(t, vet.token, id);
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('listPetMedicalRecords', res);
      }
    });

    it('AC-F-054: історія тварини без записів — порожній перелік; записи іншої тварини не потрапляють до переліку', async () => {
      const second = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Рекс' });
      await seedAnalysis(t, vet.token, second);
      const res = await listRecords(t, owner.token, petId);
      expect(res.statusCode).toBe(200);
      expect(res.json().items).toEqual([]);
    });

    it('AC-F-054 / AC-F-025: медичні записи непідтвердженої тварини доступні її власнику', async () => {
      const unconfirmed = await seedUnconfirmedPet(t, owner.token, { name: 'Новачок' });
      const record = await seedAnalysis(t, vet.token, unconfirmed);
      const res = await getRecord(t, owner.token, record.id);
      expect(res.statusCode).toBe(200);
      expect((await listRecords(t, other.token, unconfirmed)).statusCode).toBe(403);
    });

    it('AC-NF-014: медичний зміст не потрапляє до журналу дій', async () => {
      const marker = 'УНІКАЛЬНИЙ-ДІАГНОЗ-7731';
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: marker, diet: 'УНІКАЛЬНА-ДІЄТА-5512' });
      await getRecord(t, owner.token, record.id);
      await listRecords(t, owner.token, petId);
      const logged = JSON.stringify(t.logRecords());
      expect(logged).not.toContain(marker);
      expect(logged).not.toContain('УНІКАЛЬНА-ДІЄТА-5512');
      expect(logged).not.toContain(DESCRIPTION.reasonForVisit);
    });
  });

  describe('REQ-F-056 результати аналізів та обстежень', () => {
    it('AC-F-056 / BDD-039: інший ветеринар додає результат без прийому й без висновку; власник бачить його', async () => {
      const res = await createPetRecord(t, vet2.token, petId, ANALYSIS);
      expect(res.statusCode).toBe(201);
      assertContractResponse('createPetMedicalRecord', res);
      expect(res.json()).toMatchObject({ petId, authorId: vet2.id, recordType: 'аналіз', name: ANALYSIS.name, performedDate: ANALYSIS.performedDate });
      expect(res.json().appointmentId ?? null).toBeNull();
      expect(res.json().conclusion ?? '').toBe('');
      const seen = await getRecord(t, owner.token, res.json().id);
      expect(seen.statusCode).toBe(200);
    });

    it('AC-F-056: обстеження з висновком зберігається; результат додається й після завершення прийому', async () => {
      await seedDescription(t, vet.token, appointmentId);
      const res = await createPetRecord(t, vet2.token, petId, { recordType: 'обстеження', name: 'УЗД черевної порожнини', performedDate: '2026-12-11', conclusion: 'Без патологій' });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ recordType: 'обстеження', conclusion: 'Без патологій' });
    });

    it('AC-F-056: без назви чи дати проведення (відсутні, порожні, недійсні) результат не зберігається (400)', async () => {
      const bad = [
        { recordType: 'аналіз', performedDate: '2026-12-10' },
        { recordType: 'аналіз', name: ANALYSIS.name },
        { ...ANALYSIS, name: '' },
        { ...ANALYSIS, name: null },
        { ...ANALYSIS, performedDate: null },
        { ...ANALYSIS, performedDate: '2026-02-30' },
        { ...ANALYSIS, performedDate: '10.12.2026' },
        { ...ANALYSIS, recordType: 'обстеження', name: undefined },
      ];
      for (const payload of bad) {
        const res = await createPetRecord(t, vet.token, petId, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        assertContractResponse('createPetMedicalRecord', res);
      }
      expect((await listRecords(t, vet.token, petId)).json().items).toEqual([]);
    });

    it('AC-F-056: аналіз із джерелом чи препаратом, невідомий тип запису й порожнє тіло відхиляються (400)', async () => {
      const bad = [{ ...ANALYSIS, source: 'паспорт' }, { ...ANALYSIS, productName: 'Нобівак' }, { ...ANALYSIS, recordType: 'операція' }, { name: ANALYSIS.name, performedDate: ANALYSIS.performedDate }, {}];
      for (const payload of bad) {
        const res = await createPetRecord(t, vet.token, petId, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      }
    });

    it('AC-F-056: результат можна пов’язати з прийомом цієї тварини; прийом іншої тварини чи невідомий — 400', async () => {
      const linked = await createPetRecord(t, vet2.token, petId, { ...ANALYSIS, appointmentId });
      expect(linked.statusCode).toBe(201);
      expect(linked.json().appointmentId).toBe(appointmentId);
      const otherPet = await seedConfirmedPet(t, admin.token, other.id, { name: 'Бобик' });
      for (const id of [appointmentId, MISSING]) {
        const res = await createPetRecord(t, vet2.token, otherPet, { ...ANALYSIS, appointmentId: id });
        expect(res.statusCode, id).toBe(400);
        assertContractResponse('createPetMedicalRecord', res);
      }
    });

    it('AC-F-056: результат додає лише ветеринар — адміністратор і клієнт (403); без сеансу — 401; невідома тварина — 404', async () => {
      for (const actor of [admin.token, owner.token]) {
        const res = await createPetRecord(t, actor, petId, ANALYSIS);
        expect(res.statusCode).toBe(403);
        assertContractResponse('createPetMedicalRecord', res);
      }
      expect((await createPetRecord(t, undefined, petId, ANALYSIS)).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await createPetRecord(t, vet.token, id, ANALYSIS);
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('createPetMedicalRecord', res);
      }
    });
  });

  describe('REQ-F-061, REQ-F-062 процедури', () => {
    const vaccination = { recordType: 'щеплення', name: 'Сказ', performedDate: '2026-12-15', productName: 'Нобівак Rabies' };
    const historical = { recordType: 'історична процедура', name: 'Комплексна вакцина', performedDate: '2025-05-20', source: 'ветеринарний паспорт', productName: 'Еурикан DHPPi' };

    it('AC-F-061 / BDD-043: щеплення клініки з видом, датою й препаратом зберігається; наступна дата не обчислюється', async () => {
      const res = await createPetRecord(t, vet.token, petId, vaccination);
      expect(res.statusCode).toBe(201);
      assertContractResponse('createPetMedicalRecord', res);
      expect(res.json()).toMatchObject({ recordType: 'щеплення', name: 'Сказ', performedDate: '2026-12-15', productName: 'Нобівак Rabies' });
      expect(Object.keys(res.json()).filter((k) => /next|наступ|dose|serial|series/i.test(k))).toEqual([]);
    });

    it('AC-F-061: обробка клініки зберігається так само', async () => {
      const res = await createPetRecord(t, vet.token, petId, { recordType: 'обробка', name: 'Від бліх і кліщів', performedDate: '2026-12-15', productName: 'Бравекто' });
      expect(res.statusCode).toBe(201);
      expect(res.json().recordType).toBe('обробка');
    });

    it('AC-F-061 / BDD-043: без виду, дати чи препарату процедура клініки не зберігається; «невідомо» (null) не підміняє обов’язкові поля', async () => {
      const bad = [
        { ...vaccination, name: undefined },
        { ...vaccination, performedDate: undefined },
        { ...vaccination, productName: undefined },
        { ...vaccination, name: '' },
        { ...vaccination, productName: '' },
        { ...vaccination, name: null },
        { ...vaccination, performedDate: null },
        { ...vaccination, productName: null },
        { ...vaccination, source: 'паспорт' },
        { ...vaccination, recordType: 'обробка', productName: undefined },
      ];
      for (const payload of bad) {
        const res = await createPetRecord(t, vet.token, petId, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        assertContractResponse('createPetMedicalRecord', res);
      }
      expect((await listRecords(t, vet.token, petId)).json().items).toEqual([]);
    });

    it('AC-F-062 / BDD-043: історичне щеплення з джерелом і явно невідомими препаратом та точною датою зберігається', async () => {
      const res = await createPetRecord(t, vet.token, petId, { ...historical, performedDate: null, productName: null });
      expect(res.statusCode).toBe(201);
      assertContractResponse('createPetMedicalRecord', res);
      expect(res.json()).toMatchObject({ recordType: 'історична процедура', source: 'ветеринарний паспорт', performedDate: null, productName: null });
    });

    it('AC-F-062: повністю відома історична процедура зберігається; запис не потребує прийому', async () => {
      const res = await createPetRecord(t, vet2.token, petId, historical);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ name: 'Комплексна вакцина', performedDate: '2025-05-20', productName: 'Еурикан DHPPi', authorId: vet2.id });
      expect(res.json().appointmentId ?? null).toBeNull();
    });

    it('AC-F-062: без джерела (відсутнє чи порожнє) історична процедура не зберігається (400)', async () => {
      for (const payload of [{ ...historical, source: undefined }, { ...historical, source: '' }]) {
        const res = await createPetRecord(t, vet.token, petId, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        assertContractResponse('createPetMedicalRecord', res);
      }
    });

    it('AC-F-062: невідомі дані мають бути позначені явно — відсутні ключі name, дати чи препарату відхиляються (400)', async () => {
      for (const key of ['name', 'performedDate', 'productName']) {
        const res = await createPetRecord(t, vet.token, petId, { ...historical, [key]: undefined });
        expect(res.statusCode, key).toBe(400);
      }
      expect((await listRecords(t, vet.token, petId)).json().items).toEqual([]);
    });

    // API-GATE 0.2.1: джерело обов’язкове й не може бути невідомим (REQ-F-062); невідомими можуть бути препарат і дата.
    it('AC-F-062: невідоме джерело (null) і порожнє джерело відхиляються (400), нічого не зберігається', async () => {
      for (const source of [null, '']) {
        const res = await createPetRecord(t, vet.token, petId, { ...historical, source });
        expect(res.statusCode).toBe(400);
      }
      expect((await listRecords(t, vet.token, petId)).json().items).toHaveLength(0);
    });

    it('AC-F-061 / AC-F-062: процедури додає лише ветеринар (адміністратор, клієнт — 403)', async () => {
      for (const actor of [admin.token, owner.token]) {
        for (const payload of [vaccination, historical]) {
          const res = await createPetRecord(t, actor, petId, payload);
          expect(res.statusCode).toBe(403);
        }
      }
    });

    it('AC-F-054 / AC-F-061: процедура видима власнику й ветеринарам, а адміністратору — ні', async () => {
      const id = (await createPetRecord(t, vet.token, petId, vaccination)).json().id as string;
      expect((await getRecord(t, owner.token, id)).statusCode).toBe(200);
      expect((await getRecord(t, vet2.token, id)).statusCode).toBe(200);
      expect((await getRecord(t, admin.token, id)).statusCode).toBe(403);
    });
  });

  describe('REQ-F-083, REQ-F-060 заборона видалення медичного запису', () => {
    it('AC-F-083 / BDD-060: видалення відхиляється (409) для автора, іншого лікаря й власника; запис і версії не змінюються', async () => {
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит' });
      for (const actor of [vet.token, vet2.token, owner.token]) {
        const res = await deleteRecord(t, actor, record.id);
        expect(res.statusCode).toBe(409);
        assertContractResponse('deleteMedicalRecord', res);
        expect(res.json().code).toBe('medical_record_deletion_forbidden');
      }
      const kept = await getRecord(t, vet.token, record.id);
      expect(kept.statusCode).toBe(200);
      expect(kept.json()).toMatchObject({ diagnosis: 'Гастрит' });
      expect(kept.json().versions).toHaveLength(1);
      expect((await listRecords(t, owner.token, petId)).json().items).toHaveLength(1);
    });

    it('AC-F-083: стороннім клієнту й адміністратору — 403; без сеансу — 401; невідомий запис — 404', async () => {
      const record = await seedAnalysis(t, vet.token, petId);
      for (const actor of [other.token, admin.token]) {
        const res = await deleteRecord(t, actor, record.id);
        expect(res.statusCode).toBe(403);
        assertContractResponse('deleteMedicalRecord', res);
      }
      expect((await deleteRecord(t, undefined, record.id)).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await deleteRecord(t, vet.token, id);
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('deleteMedicalRecord', res);
      }
      expect((await getRecord(t, vet.token, record.id)).statusCode).toBe(200);
    });
  });
});
