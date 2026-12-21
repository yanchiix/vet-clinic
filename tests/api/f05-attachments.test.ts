import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import { createInvitedClient, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { FakeFileStorage } from '../support/fakes.ts';
import {
  ANALYSIS,
  MAX_FILE_BYTES,
  createRecordWithFiles,
  disguisedFile,
  getAttachment,
  getRecord,
  listRecords,
  sampleFile,
  seedWithFiles,
} from '../support/medical.ts';
import { seedConfirmedPet } from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, type StaffUser } from '../support/staff.ts';

const MISSING = '00000000-0000-4000-8000-000000000000';

// Пакет F05 (#12), тести T04 (#7): вкладення результатів — формат, кількість, розмір, узгоджене збереження, прямий доступ.
describe('F05 вкладення медичних записів', () => {
  let t: TestApp;
  const storage = new FakeFileStorage();
  let admin: StaffUser;
  let vet: StaffUser;
  let vet2: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;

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
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  const savedRecords = async () => (await listRecords(t, vet.token, petId)).json().items as unknown[];

  describe('REQ-F-057 формат, кількість і розмір', () => {
    it('AC-F-057 / BDD-040: п’ять дозволених файлів (PDF, JPEG, PNG, один — рівно 10 000 000 байтів) зберігаються й відкриваються без змін', async () => {
      const uploads = [sampleFile('pdf', 2048, 1), sampleFile('jpeg', 4096, 2), sampleFile('png', 1024, 3), sampleFile('pdf', MAX_FILE_BYTES, 4, 'big'), sampleFile('png', 777, 5)];
      const res = await createRecordWithFiles(t, vet.token, petId, ANALYSIS, uploads);
      expect(res.statusCode).toBe(201);
      assertContractResponse('createMedicalRecordWithAttachments', res);
      const record = res.json();
      const version = record.versions[0];
      expect(version.attachmentIds).toHaveLength(5);
      expect(new Set(version.attachmentIds).size).toBe(5);
      for (const [index, attachmentId] of (version.attachmentIds as string[]).entries()) {
        const file = await getAttachment(t, owner.token, record.id, version.versionId, attachmentId);
        expect(file.statusCode, `файл ${index}`).toBe(200);
        expect(file.headers['content-type']).toContain(uploads[index]?.contentType);
        expect(Buffer.compare(file.rawPayload, uploads[index]?.data as Buffer)).toBe(0);
      }
    });

    it('AC-F-057 / BDD-040: шостий файл відхиляється (400), результат не зберігається', async () => {
      const six = Array.from({ length: 6 }, (_, i) => sampleFile('png', 256, i + 1));
      const res = await createRecordWithFiles(t, vet.token, petId, ANALYSIS, six);
      expect(res.statusCode).toBe(400);
      assertContractResponse('createMedicalRecordWithAttachments', res);
      expect(await savedRecords()).toEqual([]);
    });

    it('AC-F-057 / BDD-040: файл у 10 000 001 байт відхиляється (413), результат не зберігається', async () => {
      const res = await createRecordWithFiles(t, vet.token, petId, ANALYSIS, [sampleFile('pdf', 512, 1), sampleFile('pdf', MAX_FILE_BYTES + 1, 2, 'over')]);
      expect(res.statusCode).toBe(413);
      assertContractResponse('createMedicalRecordWithAttachments', res);
      expect(await savedRecords()).toEqual([]);
    });

    it('AC-F-057 / BDD-040: файл іншого формату, перейменований на .pdf, відхиляється (400) з поясненням', async () => {
      for (const kind of ['gif', 'zip', 'text'] as const) {
        const res = await createRecordWithFiles(t, vet.token, petId, ANALYSIS, [disguisedFile(kind)]);
        expect(res.statusCode, kind).toBe(400);
        assertContractResponse('createMedicalRecordWithAttachments', res);
        expect(res.json().message).toBeTruthy();
      }
      expect(await savedRecords()).toEqual([]);
    });

    it('AC-F-057: порожній файл не є дозволеним форматом (400)', async () => {
      const empty = { filename: 'empty.pdf', contentType: 'application/pdf', data: Buffer.alloc(0) };
      const res = await createRecordWithFiles(t, vet.token, petId, ANALYSIS, [empty]);
      expect(res.statusCode).toBe(400);
      expect(await savedRecords()).toEqual([]);
    });

    it('AC-F-057: розпізнається фактичний формат — PNG під назвою .pdf приймається й віддається як image/png', async () => {
      const png = { ...sampleFile('png', 300, 9), filename: 'photo.pdf', contentType: 'application/pdf' };
      const record = await seedWithFiles(t, vet.token, petId, [png]);
      const version = record.versions[0];
      const file = await getAttachment(t, owner.token, record.id, version?.versionId as string, version?.attachmentIds[0] as string);
      expect(file.statusCode).toBe(200);
      expect(file.headers['content-type']).toContain('image/png');
    });

    it('AC-F-057: один допустимий і один підроблений файл — відхиляється весь результат', async () => {
      const res = await createRecordWithFiles(t, vet.token, petId, ANALYSIS, [sampleFile('pdf'), disguisedFile('zip')]);
      expect(res.statusCode).toBe(400);
      expect(await savedRecords()).toEqual([]);
    });

    it('AC-F-057: результат без файлів зберігається з порожнім переліком вкладень', async () => {
      const res = await createRecordWithFiles(t, vet.token, petId, ANALYSIS, []);
      expect(res.statusCode).toBe(201);
      expect(res.json().versions[0].attachmentIds ?? []).toEqual([]);
    });

    it('AC-F-056: частина `record` відсутня, не є JSON або не відповідає правилам запису — 400, нічого не зберігається', async () => {
      const files = [sampleFile('pdf')];
      const missing = await createRecordWithFiles(t, vet.token, petId, undefined, files);
      expect(missing.statusCode).toBe(400);
      assertContractResponse('createMedicalRecordWithAttachments', missing);
      const notJson = await createRecordWithFiles(t, vet.token, petId, {}, files, '{не json');
      expect(notJson.statusCode).toBe(400);
      const noName = await createRecordWithFiles(t, vet.token, petId, { recordType: 'аналіз', performedDate: '2026-12-10' }, files);
      expect(noName.statusCode).toBe(400);
      assertContractResponse('createMedicalRecordWithAttachments', noName);
      expect(await savedRecords()).toEqual([]);
    });

    it('AC-F-056 / BDD-039: результат із файлом без прийому й висновку додає інший ветеринар; клієнт бачить і відкриває файл', async () => {
      const upload = sampleFile('pdf', 900, 6);
      const record = await seedWithFiles(t, vet2.token, petId, [upload]);
      const seen = await getRecord(t, owner.token, record.id);
      expect(seen.statusCode).toBe(200);
      expect(seen.json().authorId).toBe(vet2.id);
      const version = seen.json().versions[0];
      const file = await getAttachment(t, owner.token, record.id, version.versionId, version.attachmentIds[0]);
      expect(Buffer.compare(file.rawPayload, upload.data)).toBe(0);
    });

    it('AC-F-056: вкладення додає лише ветеринар — адміністратор і клієнт (403); без сеансу — 401; невідома тварина — 404', async () => {
      for (const actor of [admin.token, owner.token]) {
        const res = await createRecordWithFiles(t, actor, petId, ANALYSIS, [sampleFile('pdf')]);
        expect(res.statusCode).toBe(403);
        assertContractResponse('createMedicalRecordWithAttachments', res);
      }
      expect((await createRecordWithFiles(t, undefined, petId, ANALYSIS, [sampleFile('pdf')])).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await createRecordWithFiles(t, vet.token, id, ANALYSIS, [sampleFile('pdf')]);
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('createMedicalRecordWithAttachments', res);
      }
      expect(await savedRecords()).toEqual([]);
    });
  });

  describe('REQ-F-058 узгоджене збереження результату й файлів', () => {
    it('AC-F-058 / BDD-040: помилка завантаження другого файла — результат не публікується; повтор успішний', async () => {
      const uploads = [sampleFile('pdf', 500, 1), sampleFile('png', 500, 2), sampleFile('jpeg', 500, 3)];
      storage.failOnPut = 2;
      const failed = await createRecordWithFiles(t, vet.token, petId, ANALYSIS, uploads);
      expect(failed.statusCode).toBe(502);
      assertContractResponse('createMedicalRecordWithAttachments', failed);
      expect(await savedRecords()).toEqual([]);
      expect((await listRecords(t, owner.token, petId)).json().items).toEqual([]);

      storage.failOnPut = undefined;
      const retry = await createRecordWithFiles(t, vet.token, petId, ANALYSIS, uploads);
      expect(retry.statusCode).toBe(201);
      expect(retry.json().versions[0].attachmentIds).toHaveLength(3);
      expect(await savedRecords()).toHaveLength(1);
    });

    it('AC-F-058: помилка завантаження першого файла теж не залишає запису', async () => {
      storage.failOnPut = 1;
      const res = await createRecordWithFiles(t, vet.token, petId, ANALYSIS, [sampleFile('pdf')]);
      expect(res.statusCode).toBe(502);
      expect(await savedRecords()).toEqual([]);
    });

    it('AC-F-058 / BDD-040: після явного вилучення проблемного файла результат зберігається з рештою', async () => {
      const good = [sampleFile('pdf', 400, 1), sampleFile('png', 400, 2)];
      storage.failOnPut = 3;
      expect((await createRecordWithFiles(t, vet.token, petId, ANALYSIS, [...good, sampleFile('jpeg', 400, 3)])).statusCode).toBe(502);
      storage.failOnPut = undefined;
      const record = await seedWithFiles(t, vet.token, petId, good);
      expect(record.versions[0]?.attachmentIds).toHaveLength(2);
      expect(await savedRecords()).toHaveLength(1);
    });
  });

  describe('REQ-F-054, REQ-F-057 прямий доступ до файлів', () => {
    let record: { id: string; versions: { versionId: string; attachmentIds: string[] }[] };
    let versionId: string;
    let attachmentId: string;

    beforeEach(async () => {
      record = await seedWithFiles(t, vet.token, petId, [sampleFile('pdf', 600, 4)]);
      versionId = record.versions[0]?.versionId as string;
      attachmentId = record.versions[0]?.attachmentIds[0] as string;
    });

    it('AC-F-054 / BDD-038: власник, автор і інший ветеринар відкривають файл за прямою адресою', async () => {
      for (const viewer of [owner.token, vet.token, vet2.token]) {
        const res = await getAttachment(t, viewer, record.id, versionId, attachmentId);
        expect(res.statusCode).toBe(200);
        expect(res.headers['content-type']).toContain('application/pdf');
      }
    });

    it('AC-F-054 / BDD-038: сторонній клієнт і адміністратор отримують відмову без вмісту (403); без сеансу — 401', async () => {
      const original = sampleFile('pdf', 600, 4).data;
      for (const actor of [other.token, admin.token]) {
        const res = await getAttachment(t, actor, record.id, versionId, attachmentId);
        expect(res.statusCode).toBe(403);
        assertContractResponse('getMedicalAttachment', res);
        expect(Buffer.compare(res.rawPayload, original)).not.toBe(0);
      }
      const anonymous = await getAttachment(t, undefined, record.id, versionId, attachmentId);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('getMedicalAttachment', anonymous);
    });

    it('AC-F-054: невідомі або не пов’язані між собою ідентифікатори запису, версії й вкладення — 404', async () => {
      const second = await seedWithFiles(t, vet.token, petId, [sampleFile('png', 300, 8)]);
      const secondVersion = second.versions[0]?.versionId as string;
      const secondAttachment = second.versions[0]?.attachmentIds[0] as string;
      const combos: [string, string, string][] = [
        [MISSING, versionId, attachmentId],
        [record.id, MISSING, attachmentId],
        [record.id, versionId, MISSING],
        [record.id, versionId, 'не-ідентифікатор'],
        ['не-ідентифікатор', versionId, attachmentId],
        [record.id, secondVersion, attachmentId],
        [record.id, versionId, secondAttachment],
        [second.id, versionId, secondAttachment],
      ];
      for (const [r, v, a] of combos) {
        const res = await getAttachment(t, owner.token, r, v, a);
        expect(res.statusCode, `${r}/${v}/${a}`).toBe(404);
        assertContractResponse('getMedicalAttachment', res);
      }
    });

    it('AC-F-054: відмова для сторонніх діє й за невідповідних ідентифікаторів без розкриття існування файла', async () => {
      const res = await getAttachment(t, other.token, record.id, MISSING, attachmentId);
      expect([403, 404]).toContain(res.statusCode);
      expect(res.rawPayload.length).toBeLessThan(2000);
    });
  });
});
