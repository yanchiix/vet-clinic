import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, seedAppointment, seedSchedule } from '../support/appointments.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import { createInvitedClient, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { FakeFileStorage } from '../support/fakes.ts';
import {
  DESCRIPTION,
  getAttachment,
  getRecord,
  listRecords,
  markConducted,
  reviseRecord,
  sampleFile,
  seedAnalysis,
  seedDescription,
  seedWithFiles,
} from '../support/medical.ts';
import { seedConfirmedPet } from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, setBlocked, type StaffUser } from '../support/staff.ts';

const D1 = '2026-12-22';
const MISSING = '00000000-0000-4000-8000-000000000000';

type Version = { versionId: string; reason: string; createdAt: string; recordData?: Record<string, unknown>; attachmentIds?: string[] };

// Пакет F05 (#12), тести T04 (#7): редагування з причиною й версіями, помилкові записи, вкладення у версіях.
describe('F05 редагування, версії й помилкові записи', () => {
  let t: TestApp;
  const storage = new FakeFileStorage();
  let admin: StaffUser;
  let vet: StaffUser;
  let vet2: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;
  let appointmentId: string;

  beforeAll(async () => {
    t = await createTestApp({ db: testDb(), files: storage });
  });
  beforeEach(async () => {
    await resetDatabase();
    storage.reset();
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

  const versionsOf = async (token: string, recordId: string): Promise<Version[]> => (await getRecord(t, token, recordId)).json().versions;

  describe('REQ-F-059 редагування автором з причиною', () => {
    it('AC-F-059 / BDD-041: автор змінює діагноз із причиною; поточна версія оновлена, попередня й причина видимі власнику та лікарям', async () => {
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит' });
      t.clock.advance({ minutes: 5 });
      const res = await reviseRecord(t, vet.token, record.id, { reason: 'Уточнено після аналізів', diagnosis: 'Панкреатит' });
      expect(res.statusCode).toBe(200);
      assertContractResponse('reviseMedicalRecord', res);
      expect(res.json()).toMatchObject({ id: record.id, diagnosis: 'Панкреатит', ...DESCRIPTION });
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const versions = await versionsOf(viewer, record.id);
        expect(versions).toHaveLength(2);
        const revised = versions.find((v) => v.reason === 'Уточнено після аналізів');
        const previous = versions.find((v) => v.recordData?.['diagnosis'] === 'Гастрит');
        expect(revised?.recordData?.['diagnosis']).toBe('Панкреатит');
        expect(previous).toBeDefined();
        expect(previous?.versionId).not.toBe(revised?.versionId);
        expect(new Date(revised?.createdAt as string).toISOString()).toBe('2026-12-21T08:05:00.000Z');
        expect(new Date(previous?.createdAt as string).toISOString()).toBe('2026-12-21T08:00:00.000Z');
      }
    });

    it('AC-F-059: незазначені поля зберігають попередні значення; записи прийому лишаються пов’язаними з прийомом', async () => {
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит', diet: 'Дієта 1' });
      const res = await reviseRecord(t, vet.token, record.id, { reason: 'Нове лікування', treatment: 'Омепразол' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ appointmentId, diagnosis: 'Гастрит', diet: 'Дієта 1', treatment: 'Омепразол', ...DESCRIPTION });
    });

    it('AC-F-059: редагується й результат без прийому (назва, дата, висновок)', async () => {
      const record = await seedAnalysis(t, vet2.token, petId);
      const res = await reviseRecord(t, vet2.token, record.id, { reason: 'Додано висновок', conclusion: 'У межах норми', performedDate: '2026-12-11' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ conclusion: 'У межах норми', performedDate: '2026-12-11', name: 'Загальний аналіз крові' });
    });

    it('AC-F-059: без причини (відсутня чи порожня) зміна не зберігається (400)', async () => {
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит' });
      for (const payload of [{ diagnosis: 'Інше' }, { reason: '', diagnosis: 'Інше' }]) {
        const res = await reviseRecord(t, vet.token, record.id, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        assertContractResponse('reviseMedicalRecord', res);
      }
      const seen = (await getRecord(t, vet.token, record.id)).json();
      expect(seen.diagnosis).toBe('Гастрит');
      expect(seen.versions).toHaveLength(1);
    });

    it('AC-F-059: чужий запис не редагується — інший лікар, адміністратор, клієнт (403); без сеансу — 401; невідомий — 404', async () => {
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит' });
      for (const actor of [vet2.token, admin.token, owner.token]) {
        const res = await reviseRecord(t, actor, record.id, { reason: 'Спроба', diagnosis: 'Інше' });
        expect(res.statusCode).toBe(403);
        assertContractResponse('reviseMedicalRecord', res);
      }
      const anonymous = await reviseRecord(t, undefined, record.id, { reason: 'Спроба', diagnosis: 'Інше' });
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('reviseMedicalRecord', anonymous);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await reviseRecord(t, vet.token, id, { reason: 'Спроба' });
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('reviseMedicalRecord', res);
      }
      const seen = (await getRecord(t, vet.token, record.id)).json();
      expect(seen.diagnosis).toBe('Гастрит');
      expect(seen.versions).toHaveLength(1);
    });

    it('AC-F-059: блокування автора не передає права іншим — автор без сеансу (401), інший лікар за запис далі відмовлено (403)', async () => {
      const record = await seedDescription(t, vet.token, appointmentId);
      expect((await setBlocked(t, admin.token, vet.id, true)).statusCode).toBe(200);
      const byAuthor = await reviseRecord(t, vet.token, record.id, { reason: 'Спроба', diagnosis: 'Інше' });
      expect(byAuthor.statusCode).toBe(401);
      const byOther = await reviseRecord(t, vet2.token, record.id, { reason: 'Спроба', diagnosis: 'Інше' });
      expect(byOther.statusCode).toBe(403);
      expect((await versionsOf(vet2.token, record.id))).toHaveLength(1);
    });

    it('AC-F-059 / AC-F-054: попередні версії підлягають тим самим обмеженням — стороннім клієнту й адміністратору відмовлено', async () => {
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит' });
      await reviseRecord(t, vet.token, record.id, { reason: 'Уточнення', diagnosis: 'Панкреатит' });
      for (const actor of [other.token, admin.token]) {
        const res = await getRecord(t, actor, record.id);
        expect(res.statusCode).toBe(403);
        expect(res.body).not.toContain('Гастрит');
        expect(res.body).not.toContain('Уточнення');
      }
    });

    it('AC-F-059: одночасні виправлення автора дають окремі версії без втрати жодної', async () => {
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит' });
      const results = await Promise.all([
        reviseRecord(t, vet.token, record.id, { reason: 'Перша', treatment: 'Лікування А' }),
        reviseRecord(t, vet.token, record.id, { reason: 'Друга', diet: 'Дієта Б' }),
      ]);
      expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
      const versions = await versionsOf(vet.token, record.id);
      expect(versions).toHaveLength(3);
      expect(new Set(versions.map((v) => v.versionId)).size).toBe(3);
      expect(versions.map((v) => v.reason)).toEqual(expect.arrayContaining(['Перша', 'Друга']));
    });

    it('AC-F-059: для проведеного прийому редагування не може спорожнити причину звернення чи результати огляду (400)', async () => {
      const record = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит' });
      await markConducted(appointmentId);
      for (const payload of [{ reasonForVisit: '' }, { examinationResults: '' }, { reasonForVisit: '', examinationResults: '' }]) {
        const res = await reviseRecord(t, vet.token, record.id, { reason: 'Спроба очистити', ...payload });
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        assertContractResponse('reviseMedicalRecord', res);
      }
      const seen = (await getRecord(t, vet.token, record.id)).json();
      expect(seen).toMatchObject(DESCRIPTION);
      expect(seen.versions).toHaveLength(1);
    });

    it('AC-F-059: для проведеного прийому змінити зміст (не спорожнюючи) дозволено', async () => {
      const record = await seedDescription(t, vet.token, appointmentId);
      await markConducted(appointmentId);
      const res = await reviseRecord(t, vet.token, record.id, { reason: 'Уточнено огляд', examinationResults: 'Температура 38,6' });
      expect(res.statusCode).toBe(200);
      expect(res.json().examinationResults).toBe('Температура 38,6');
    });
  });

  describe('REQ-F-060 помилково внесений запис', () => {
    it('AC-F-060: автор позначає запис помилковим із причиною; запис лишається в історії з позначкою й версіями', async () => {
      const record = await seedAnalysis(t, vet.token, petId);
      const res = await reviseRecord(t, vet.token, record.id, { reason: 'Внесено не тій тварині', erroneous: true });
      expect(res.statusCode).toBe(200);
      assertContractResponse('reviseMedicalRecord', res);
      expect(res.json()).toMatchObject({ id: record.id, erroneous: true });
      const listed = (await listRecords(t, owner.token, petId)).json().items as { id: string; erroneous?: boolean }[];
      expect(listed.find((r) => r.id === record.id)?.erroneous).toBe(true);
      const versions = await versionsOf(vet2.token, record.id);
      expect(versions).toHaveLength(2);
      expect(versions.map((v) => v.reason)).toContain('Внесено не тій тварині');
    });

    it('AC-F-060: без причини (відсутня чи порожня) позначка помилковим не зберігається (400)', async () => {
      const record = await seedAnalysis(t, vet.token, petId);
      for (const payload of [{ erroneous: true }, { reason: '', erroneous: true }]) {
        const res = await reviseRecord(t, vet.token, record.id, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        assertContractResponse('reviseMedicalRecord', res);
      }
      expect((await getRecord(t, vet.token, record.id)).json().erroneous ?? false).toBe(false);
    });

    it('AC-F-060: позначає помилковим лише автор (інший лікар, адміністратор, клієнт — 403)', async () => {
      const record = await seedAnalysis(t, vet.token, petId);
      for (const actor of [vet2.token, admin.token, owner.token]) {
        const res = await reviseRecord(t, actor, record.id, { reason: 'Помилка', erroneous: true });
        expect(res.statusCode).toBe(403);
      }
      expect((await getRecord(t, vet.token, record.id)).json().erroneous ?? false).toBe(false);
    });

    it('AC-F-060 / BDD-042: єдиний коректний опис проведеного прийому не стає помилковим без заміни (400)', async () => {
      const record = await seedDescription(t, vet.token, appointmentId);
      await markConducted(appointmentId);
      const res = await reviseRecord(t, vet.token, record.id, { reason: 'Помилковий опис', erroneous: true });
      expect(res.statusCode).toBe(400);
      assertContractResponse('reviseMedicalRecord', res);
      expect((await getRecord(t, vet.token, record.id)).json().erroneous ?? false).toBe(false);
    });

    it('AC-F-060 / BDD-042: після збереження коректного нового опису старий можна позначити помилковим; новий уже єдиний — ні', async () => {
      const first = await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Хибний діагноз' });
      await markConducted(appointmentId);
      const second = await seedDescription(t, vet.token, appointmentId, { reasonForVisit: 'Коректний опис', diagnosis: 'Гастрит' });
      const marked = await reviseRecord(t, vet.token, first.id, { reason: 'Замінено коректним описом', erroneous: true });
      expect(marked.statusCode).toBe(200);
      expect(marked.json().erroneous).toBe(true);
      const versions = await versionsOf(owner.token, first.id);
      expect(versions.some((v) => v.recordData?.['diagnosis'] === 'Хибний діагноз')).toBe(true);
      const sole = await reviseRecord(t, vet.token, second.id, { reason: 'Спроба', erroneous: true });
      expect(sole.statusCode).toBe(400);
      expect((await getRecord(t, vet.token, second.id)).json().erroneous ?? false).toBe(false);
    });

    it('AC-F-060: помилковий опис не зараховується як коректний — після позначки першого другий стає єдиним коректним', async () => {
      const first = await seedDescription(t, vet.token, appointmentId);
      const second = await seedDescription(t, vet.token, appointmentId, { reasonForVisit: 'Повторний опис' });
      expect((await reviseRecord(t, vet.token, first.id, { reason: 'Дубль', erroneous: true })).statusCode).toBe(200);
      await markConducted(appointmentId);
      const res = await reviseRecord(t, vet.token, second.id, { reason: 'Дубль', erroneous: true });
      expect(res.statusCode).toBe(400);
    });

    it('AC-F-060: результат без прийому й опис непроведеного прийому позначаються помилковими без додаткових умов', async () => {
      const description = await seedDescription(t, vet.token, appointmentId);
      const res = await reviseRecord(t, vet.token, description.id, { reason: 'Внесено помилково', erroneous: true });
      expect(res.statusCode).toBe(200);
    });
  });

  describe('REQ-F-058, REQ-F-059 вкладення у версіях', () => {
    const attachmentOf = (version: Version | undefined, index = 0) => version?.attachmentIds?.[index] as string;

    it('AC-F-058 / BDD-041: заміна файла створює нову версію; попередня версія зберігає старий файл, нова — новий', async () => {
      const oldFile = sampleFile('pdf', 700, 1, 'old');
      const newFile = sampleFile('png', 800, 2, 'new');
      const record = await seedWithFiles(t, vet.token, petId, [oldFile]);
      const oldVersionId = record.versions[0]?.versionId as string;
      const oldAttachment = record.versions[0]?.attachmentIds[0] as string;
      const res = await reviseRecord(t, vet.token, record.id, { reason: 'Замінено файл і висновок', conclusion: 'Норма' }, [newFile], [oldAttachment]);
      expect(res.statusCode).toBe(200);
      assertContractResponse('reviseMedicalRecord', res);
      const versions = await versionsOf(owner.token, record.id);
      expect(versions).toHaveLength(2);
      const current = versions.find((v) => v.versionId !== oldVersionId);
      expect(current?.attachmentIds).toHaveLength(1);
      expect(current?.attachmentIds).not.toContain(oldAttachment);
      const fresh = await getAttachment(t, owner.token, record.id, current?.versionId as string, attachmentOf(current));
      expect(fresh.statusCode).toBe(200);
      expect(Buffer.compare(fresh.rawPayload, newFile.data)).toBe(0);
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const old = await getAttachment(t, viewer, record.id, oldVersionId, oldAttachment);
        expect(old.statusCode).toBe(200);
        expect(Buffer.compare(old.rawPayload, oldFile.data)).toBe(0);
      }
    });

    it('AC-F-058: файли, які не вилучено, переходять до нової версії; вилучений лишається лише в попередній', async () => {
      const record = await seedWithFiles(t, vet.token, petId, [sampleFile('pdf', 300, 1), sampleFile('png', 300, 2)]);
      const [keep, drop] = record.versions[0]?.attachmentIds as [string, string];
      const res = await reviseRecord(t, vet.token, record.id, { reason: 'Прибрано зайвий файл' }, [], [drop]);
      expect(res.statusCode).toBe(200);
      const versions = await versionsOf(vet.token, record.id);
      const current = versions.find((v) => v.versionId !== record.versions[0]?.versionId);
      expect(current?.attachmentIds).toHaveLength(1);
      const kept = await getAttachment(t, vet.token, record.id, current?.versionId as string, attachmentOf(current));
      expect(kept.statusCode).toBe(200);
      expect(Buffer.compare(kept.rawPayload, sampleFile('pdf', 300, 1).data)).toBe(0);
      expect((await getAttachment(t, vet.token, record.id, record.versions[0]?.versionId as string, drop)).statusCode).toBe(200);
      expect(keep).toBeTruthy();
    });

    it('AC-F-058: редагування тексту без змін файлів зберігає вкладення в новій версії', async () => {
      const record = await seedWithFiles(t, vet.token, petId, [sampleFile('jpeg', 300, 3)]);
      await reviseRecord(t, vet.token, record.id, { reason: 'Додано висновок', conclusion: 'Норма' });
      const versions = await versionsOf(owner.token, record.id);
      expect(versions.map((v) => v.attachmentIds?.length)).toEqual([1, 1]);
    });

    it('AC-F-057 / AC-F-058: нова версія не може містити понад 5 файлів; перевищення відхиляється (400) без змін', async () => {
      const record = await seedWithFiles(t, vet.token, petId, Array.from({ length: 4 }, (_, i) => sampleFile('png', 200, i + 1)));
      const res = await reviseRecord(t, vet.token, record.id, { reason: 'Додано файли' }, [sampleFile('pdf', 200, 8), sampleFile('pdf', 200, 9)]);
      expect(res.statusCode).toBe(400);
      assertContractResponse('reviseMedicalRecord', res);
      expect(await versionsOf(vet.token, record.id)).toHaveLength(1);
    });

    it('AC-F-057: файл невідповідного формату чи завеликий не додається до нової версії (400 / 413)', async () => {
      const record = await seedWithFiles(t, vet.token, petId, [sampleFile('pdf', 200, 1)]);
      const fake = await reviseRecord(t, vet.token, record.id, { reason: 'Додано файл' }, [{ filename: 'x.pdf', contentType: 'application/pdf', data: Buffer.from('не pdf, просто текст') }]);
      expect(fake.statusCode).toBe(400);
      const huge = await reviseRecord(t, vet.token, record.id, { reason: 'Додано файл' }, [sampleFile('pdf', 10_000_001, 2, 'huge')]);
      expect(huge.statusCode).toBe(413);
      assertContractResponse('reviseMedicalRecord', huge);
      expect(await versionsOf(vet.token, record.id)).toHaveLength(1);
    });

    it('AC-F-058 / BDD-041: невдале завантаження файла не змінює чинної версії; повтор зберігає нову версію', async () => {
      const oldFile = sampleFile('pdf', 400, 1);
      const record = await seedWithFiles(t, vet.token, petId, [oldFile], { recordType: 'аналіз', name: 'Аналіз', performedDate: '2026-12-10', conclusion: 'Початковий' });
      storage.putCalls = 0;
      storage.failOnPut = 2;
      const failed = await reviseRecord(t, vet.token, record.id, { reason: 'Заміна', conclusion: 'Новий' }, [sampleFile('png', 400, 2), sampleFile('jpeg', 400, 3)]);
      expect(failed.statusCode).toBe(502);
      assertContractResponse('reviseMedicalRecord', failed);
      const unchanged = (await getRecord(t, owner.token, record.id)).json();
      expect(unchanged.conclusion).toBe('Початковий');
      expect(unchanged.versions).toHaveLength(1);
      expect(unchanged.versions[0].attachmentIds).toEqual(record.versions[0]?.attachmentIds);

      storage.failOnPut = undefined;
      const retry = await reviseRecord(t, vet.token, record.id, { reason: 'Заміна', conclusion: 'Новий' }, [sampleFile('png', 400, 2), sampleFile('jpeg', 400, 3)]);
      expect(retry.statusCode).toBe(200);
      expect((await versionsOf(vet.token, record.id))).toHaveLength(2);
    });

    it('AC-F-058: вилучення вкладення, якого немає в поточній версії запису, відхиляється (400)', async () => {
      const first = await seedWithFiles(t, vet.token, petId, [sampleFile('pdf', 200, 1)]);
      const second = await seedWithFiles(t, vet.token, petId, [sampleFile('png', 200, 2)]);
      const foreign = second.versions[0]?.attachmentIds[0] as string;
      for (const id of [foreign, MISSING]) {
        const res = await reviseRecord(t, vet.token, first.id, { reason: 'Вилучення' }, [], [id]);
        expect(res.statusCode, id).toBe(400);
      }
      expect(await versionsOf(vet.token, first.id)).toHaveLength(1);
    });

    it('AC-F-058 / AC-F-054: вкладення нової версії недоступні сторонньому клієнту й адміністратору', async () => {
      const record = await seedWithFiles(t, vet.token, petId, [sampleFile('pdf', 200, 1)]);
      await reviseRecord(t, vet.token, record.id, { reason: 'Додано файл' }, [sampleFile('png', 200, 2)]);
      const versions = await versionsOf(vet.token, record.id);
      for (const version of versions) {
        for (const attachmentId of version.attachmentIds ?? []) {
          for (const actor of [other.token, admin.token]) {
            const res = await getAttachment(t, actor, record.id, version.versionId, attachmentId);
            expect(res.statusCode).toBe(403);
          }
        }
      }
    });
  });
});
