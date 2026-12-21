import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import { createInvitedClient, type ClientUser } from '../support/clients.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { FakeFileStorage } from '../support/fakes.ts';
import { reviseRecord, sampleFile, seedWithFiles } from '../support/medical.ts';
import { seedConfirmedPet } from '../support/pets.ts';
import { createActiveStaff, createPendingStaff, seedAdministrator, bearer, type StaffUser } from '../support/staff.ts';

// Пакет F05 (#12): медична історія не знищується навіть прямими змінами БД (REQ-F-060, REQ-F-083, REQ-F-078/079).
describe('F05 цілісність медичної історії', () => {
  let t: TestApp;
  const storage = new FakeFileStorage();
  let admin: StaffUser;
  let vet: StaffUser;
  let owner: ClientUser;
  let petId: string;
  let recordId: string;

  beforeAll(async () => {
    t = await createTestApp({ db: testDb(), files: storage });
  });
  beforeEach(async () => {
    await resetDatabase();
    storage.reset();
    t.clock.set('2026-12-21T08:00:00Z');
    admin = await seedAdministrator(t);
    vet = await createActiveStaff(t, admin.token, 'vet.one', 'veterinarian');
    owner = await createInvitedClient(t, admin.token, '+380671234567');
    petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
    recordId = (await seedWithFiles(t, vet.token, petId, [sampleFile('pdf', 300, 1)])).id;
    expect((await reviseRecord(t, vet.token, recordId, { reason: 'Додано висновок', conclusion: 'Норма' })).statusCode).toBe(200);
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  const run = (statement: ReturnType<typeof sql>) => statement.execute(testDb());

  it('REQ-F-060 / REQ-F-083: версії, вкладення й записи не змінюються й не видаляються навіть прямими командами БД', async () => {
    const statements = [
      sql`UPDATE medical_record_version SET reason = 'підміна'`,
      sql`DELETE FROM medical_record_version`,
      sql`UPDATE medical_attachment SET content_type = 'image/png'`,
      sql`DELETE FROM medical_attachment`,
      sql`DELETE FROM medical_version_attachment`,
      sql`UPDATE medical_record SET author_id = author_id`,
      sql`DELETE FROM medical_record`,
    ];
    for (const statement of statements) await expect(run(statement)).rejects.toThrow();
    const { rows } = await run(sql`SELECT count(*)::int AS n FROM medical_record_version`);
    expect((rows[0] as { n: number }).n).toBe(2);
  });

  it('AC-F-078 / AC-F-079 / AC-F-082: картка, обліковий запис автора й прийом із медичним записом не видаляються (409)', async () => {
    const pet = await t.app.inject({ method: 'DELETE', url: `/pets/${petId}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(admin.token) });
    expect(pet.statusCode).toBe(409);
    expect(pet.json().details.blockingRelations).toContain('medical_records');
    const staff = await t.app.inject({ method: 'DELETE', url: `/staff-accounts/${vet.id}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(admin.token) });
    expect(staff.statusCode).toBe(409);
    const clean = await createPendingStaff(t, admin.token, 'vet.clean', 'veterinarian');
    const ok = await t.app.inject({ method: 'DELETE', url: `/staff-accounts/${clean}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(admin.token) });
    expect(ok.statusCode).toBe(204);
  });
});
