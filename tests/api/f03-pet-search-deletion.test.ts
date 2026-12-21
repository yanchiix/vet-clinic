import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import { createClientProfile, createInvitedClient, createPendingClient, getProfile, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import {
  CHIP,
  OTHER_CHIP,
  approveProposal,
  createPetAsStaff,
  deletePet,
  getPet,
  getProposal,
  rejectProposal,
  searchClients,
  searchPets,
  seedConfirmedPet,
  seedProposal,
  seedUnconfirmedPet,
  withdrawProposal,
} from '../support/pets.ts';
import { bearer, createActiveStaff, seedAdministrator, type StaffUser } from '../support/staff.ts';

const PHONE = '+380671234567';
const OTHER_PHONE = '+380501112233';
const THIRD_PHONE = '+380931112244';

// Пакет F03 (#10), тести T02 (#5): пошук клієнтів і тварин, видалення помилкової картки, слід видалення.
describe('F03 пошук і видалення картки', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;

  const trail = async () => (await sql<Record<string, unknown>>`SELECT * FROM deletion_trail`.execute(testDb())).rows;

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    t.clock.set('2026-12-21T08:00:00Z');
    t.sms.reset();
    admin = await seedAdministrator(t);
    vet = await createActiveStaff(t, admin.token, 'vet.one', 'veterinarian');
    owner = await createInvitedClient(t, admin.token, PHONE);
    other = await createInvitedClient(t, admin.token, OTHER_PHONE);
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-034 пошук клієнтів', () => {
    const idsOf = (res: { json(): any }) => (res.json().items as { id: string }[]).map((c) => c.id);

    beforeEach(async () => {
      // Однойменні клієнти: різняться телефонами.
      await createClientProfile(t, admin.token, { firstName: 'Ірина', lastName: 'Мельник', phone: THIRD_PHONE });
    });

    it('AC-F-034 / BDD-021: частина прізвища знаходить профілі незалежно від регістру; результат містить ім’я, прізвище, телефон', async () => {
      // owner і other створені з іменами «Петро Шевченко»; «Ірина Мельник» — третій профіль.
      for (const part of ['шевч', 'ШЕВЧ', 'ШевЧенко', 'енко']) {
        const res = await searchClients(t, vet.token, `namePart=${encodeURIComponent(part)}`);
        expect(res.statusCode, part).toBe(200);
        assertContractResponse('searchClients', res);
        expect(idsOf(res).sort(), part).toEqual([owner.id, other.id].sort());
      }
      const res = await searchClients(t, admin.token, `namePart=${encodeURIComponent('мельн')}`);
      expect(res.json().items).toHaveLength(1);
      expect(res.json().items[0]).toMatchObject({ firstName: 'Ірина', lastName: 'Мельник', phone: THIRD_PHONE });
    });

    it('AC-F-034: частина імені знаходить профілі; ім’я й прізвище шукаються за одним параметром', async () => {
      const byFirst = await searchClients(t, admin.token, `namePart=${encodeURIComponent('ІРИН')}`);
      expect(byFirst.json().items).toHaveLength(1);
      const byFirstOfTwo = await searchClients(t, admin.token, `namePart=${encodeURIComponent('петр')}`);
      expect(idsOf(byFirstOfTwo).sort()).toEqual([owner.id, other.id].sort());
    });

    it('AC-F-034 / BDD-021: однойменних клієнтів можна розрізнити за телефоном', async () => {
      const res = await searchClients(t, vet.token, `namePart=${encodeURIComponent('Шевченко')}`);
      const phones = (res.json().items as { phone: string }[]).map((c) => c.phone).sort();
      expect(phones).toEqual([PHONE, OTHER_PHONE].sort());
    });

    it('AC-F-034: повний нормалізований телефон знаходить один профіль', async () => {
      const res = await searchClients(t, admin.token, `phone=${encodeURIComponent(PHONE)}`);
      expect(res.statusCode).toBe(200);
      assertContractResponse('searchClients', res);
      expect(res.json().items).toEqual([{ id: owner.id, firstName: 'Петро', lastName: 'Шевченко', phone: PHONE }]);
      const none = await searchClients(t, admin.token, `phone=${encodeURIComponent('+380000000000')}`);
      expect(none.json().items).toEqual([]);
    });

    it('AC-F-034 / BDD-021: частина телефону не є точним збігом', async () => {
      const partial = await searchClients(t, admin.token, `phone=${encodeURIComponent('+3806712')}`);
      expect(partial.statusCode).toBe(400);
      assertContractResponse('searchClients', partial);
      for (const part of ['1234567', '380671', '+38067']) {
        const byName = await searchClients(t, admin.token, `namePart=${encodeURIComponent(part)}`);
        expect(byName.json().items, part).toEqual([]);
      }
    });

    it('AC-F-034: символи шаблонів пошуку шукаються буквально', async () => {
      for (const part of ['%', '_', 'Ш%о', 'Ш_вченко', '\\']) {
        const res = await searchClients(t, admin.token, `namePart=${encodeURIComponent(part)}`);
        expect(res.statusCode, part).toBe(200);
        expect(res.json().items, part).toEqual([]);
      }
    });

    it('AC-F-034: без критеріїв пошук не виконується (400); невдалий пошук дає порожній перелік', async () => {
      const none = await searchClients(t, admin.token, '');
      expect(none.statusCode).toBe(400);
      assertContractResponse('searchClients', none);
      const miss = await searchClients(t, admin.token, `namePart=${encodeURIComponent('Немаєтакого')}`);
      expect(miss.statusCode).toBe(200);
      expect(miss.json()).toEqual({ items: [] });
    });

    it('AC-F-034: пошук доступний лише працівникам; клієнт — 403, без сеансу — 401', async () => {
      const client = await searchClients(t, owner.token, 'namePart=Шевченко');
      expect(client.statusCode).toBe(403);
      assertContractResponse('searchClients', client);
      expect(client.body).not.toContain(OTHER_PHONE);
      const anonymous = await searchClients(t, undefined, 'namePart=Шевченко');
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('searchClients', anonymous);
    });

    it('AC-F-034: знайдений профіль відкриває перелік пов’язаних тварин і не розширює прав ролі', async () => {
      const petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
      const found = await searchClients(t, vet.token, `phone=${encodeURIComponent(PHONE)}`);
      const profile = await getProfile(t, vet.token, found.json().items[0].id);
      expect(profile.statusCode).toBe(200);
      expect(profile.json().pets.map((p: { id: string }) => p.id)).toEqual([petId]);
      // Клієнт не отримує чужий профіль, навіть знаючи ідентифікатор із пошуку.
      expect((await getProfile(t, other.token, owner.id)).statusCode).toBe(403);
      // Ветеринар не редагує профіль через пошук (REQ-F-011).
      const edit = await t.app.inject({ method: 'PATCH', url: `/clients/${owner.id}`, headers: bearer(vet.token), payload: { firstName: 'Зміна' } });
      expect(edit.statusCode).toBe(403);
    });
  });

  describe('REQ-F-035 пошук тварин', () => {
    let murka: string;
    let murchyk: string;
    let bobyk: string;

    beforeEach(async () => {
      murka = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка', microchip: CHIP });
      murchyk = await seedConfirmedPet(t, admin.token, other.id, { name: 'БаламурЧик', species: 'пес' });
      bobyk = await seedUnconfirmedPet(t, owner.token, { name: 'Бобик', species: 'пес', sex: 'Самець' });
    });

    it('AC-F-035 / BDD-021: «мур» знаходить «Мурка» й інші клички з цією частиною незалежно від регістру', async () => {
      for (const part of ['мур', 'МУР', 'Мур']) {
        const res = await searchPets(t, vet.token, `namePart=${encodeURIComponent(part)}`);
        expect(res.statusCode, part).toBe(200);
        assertContractResponse('searchPets', res);
        expect((res.json().items as { id: string }[]).map((p) => p.id).sort(), part).toEqual([murka, murchyk].sort());
      }
    });

    it('AC-F-035: результат містить кличку, вид і поточного власника', async () => {
      const res = await searchPets(t, admin.token, `namePart=${encodeURIComponent('Бобик')}`);
      expect(res.json().items).toHaveLength(1);
      const item = res.json().items[0];
      expect(item).toMatchObject({ id: bobyk, name: 'Бобик', species: 'пес', deceased: false, ownershipClosed: false });
      expect(item.currentOwnerLabel).toContain('Шевченко');
      expect(item.currentOwnerLabel).toContain('Петро');
    });

    it('AC-F-035: пошук повертає лише передбачені поля — без паспорта, мікрочипа й даних про прийоми', async () => {
      const res = await searchPets(t, admin.token, `namePart=${encodeURIComponent('Мурка')}`);
      const item = res.json().items[0];
      for (const key of ['passportNumber', 'microchip', 'birthDate', 'birthYear', 'changeProposals', 'dataConfirmed', 'medicalRecords']) expect(item).not.toHaveProperty(key);
    });

    it('AC-F-035 / BDD-021: унікальний мікрочип знаходить одну картку; частина номера не є точним збігом', async () => {
      const res = await searchPets(t, vet.token, `microchip=${CHIP}`);
      expect(res.statusCode).toBe(200);
      assertContractResponse('searchPets', res);
      expect(res.json().items.map((p: { id: string }) => p.id)).toEqual([murka]);
      const none = await searchPets(t, vet.token, `microchip=${OTHER_CHIP}`);
      expect(none.json().items).toEqual([]);
      for (const part of ['0012345678901', '123456789', '0012345678901234']) {
        const partial = await searchPets(t, vet.token, `microchip=${part}`);
        expect(partial.statusCode, part).toBe(400);
        assertContractResponse('searchPets', partial);
      }
    });

    it('AC-F-035: потрібен принаймні один критерій; невдалий пошук дає порожній перелік', async () => {
      const none = await searchPets(t, admin.token, '');
      expect(none.statusCode).toBe(400);
      assertContractResponse('searchPets', none);
      const miss = await searchPets(t, admin.token, `namePart=${encodeURIComponent('Немаєтакого')}`);
      expect(miss.statusCode).toBe(200);
      expect(miss.json()).toEqual({ items: [] });
    });

    it('AC-F-035: символи шаблонів пошуку шукаються буквально', async () => {
      for (const part of ['%', '_', 'М%а', 'М_рка']) {
        const res = await searchPets(t, admin.token, `namePart=${encodeURIComponent(part)}`);
        expect(res.statusCode, part).toBe(200);
        expect(res.json().items, part).toEqual([]);
      }
    });

    it('AC-F-035: пошук тварин — лише для працівників (клієнт — 403, без сеансу — 401)', async () => {
      const client = await searchPets(t, owner.token, 'namePart=мур');
      expect(client.statusCode).toBe(403);
      assertContractResponse('searchPets', client);
      expect(client.body).not.toContain('БаламурЧик');
      const anonymous = await searchPets(t, undefined, 'namePart=мур');
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('searchPets', anonymous);
    });

    it('AC-F-035: після зміни клички пошук знаходить нову й не знаходить стару', async () => {
      await t.app.inject({ method: 'PATCH', url: `/pets/${murka}`, headers: bearer(vet.token), payload: { name: 'Зірка' } });
      expect((await searchPets(t, vet.token, `namePart=${encodeURIComponent('зір')}`)).json().items.map((p: { id: string }) => p.id)).toEqual([murka]);
      expect((await searchPets(t, vet.token, `namePart=${encodeURIComponent('Мурка')}`)).json().items).toEqual([]);
    });
  });

  describe('REQ-F-079 видалення помилково створеної картки', () => {
    it('AC-F-079 / BDD-056: картка без історії видаляється, мікрочип стає вільним, слід збережено', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Помилкова', microchip: CHIP });
      const res = await deletePet(t, admin.token, id, 'Створено помилково');
      expect(res.statusCode).toBe(204);
      assertContractResponse('deletePet', res);
      const seen = await getPet(t, admin.token, id);
      expect(seen.statusCode).toBe(404);
      assertContractResponse('getPet', seen);
      expect((await getProfile(t, owner.token, owner.id)).json().pets).toEqual([]);
      expect((await searchPets(t, admin.token, `microchip=${CHIP}`)).json().items).toEqual([]);
      const reused = await createPetAsStaff(t, admin.token, other.id, { microchip: CHIP });
      expect(reused.statusCode).toBe(201);
    });

    it('AC-F-079 / BDD-056: нерозглянута пропозиція видаляється разом із карткою', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Помилкова', microchip: CHIP });
      const proposal = await seedProposal(t, owner.token, id, { name: 'Інша' });
      expect((await deletePet(t, admin.token, id, 'Створено помилково')).statusCode).toBe(204);
      expect((await getProposal(t, admin.token, id, proposal)).statusCode).toBe(404);
      expect((await searchPets(t, admin.token, `microchip=${CHIP}`)).json().items).toEqual([]);
    });

    it('AC-F-079: відкликана пропозиція не є перешкодою', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id);
      const proposal = await seedProposal(t, owner.token, id, { name: 'Інша' });
      expect((await withdrawProposal(t, owner.token, id, proposal)).statusCode).toBe(204);
      expect((await deletePet(t, admin.token, id, 'Помилка')).statusCode).toBe(204);
    });

    it('AC-F-079: розглянута пропозиція (схвалена чи відхилена) блокує видалення (409); картка й пропозиція без змін', async () => {
      for (const decide of ['approve', 'reject'] as const) {
        const id = await seedConfirmedPet(t, admin.token, owner.id, { name: `Картка-${decide}` });
        const proposal = await seedProposal(t, owner.token, id, { passportNumber: `UA-${decide}` });
        const decided = decide === 'approve' ? await approveProposal(t, vet.token, id, proposal) : await rejectProposal(t, vet.token, id, proposal, 'Не підтверджено.');
        expect(decided.statusCode).toBe(200);
        const res = await deletePet(t, admin.token, id, 'Помилка');
        expect(res.statusCode, decide).toBe(409);
        assertContractResponse('deletePet', res);
        expect(res.json().code).toBe('deletion_blocked');
        expect(res.json().details.blockingRelations.length).toBeGreaterThan(0);
        expect((await getPet(t, admin.token, id)).statusCode).toBe(200);
        expect((await getProposal(t, admin.token, id, proposal)).statusCode).toBe(200);
      }
      expect(await trail()).toEqual([]);
    });

    it('AC-F-079: виправлення працівником, що відхилило пропозицію, також робить її розглянутою (409)', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
      await seedProposal(t, owner.token, id, { name: 'Інша' });
      await t.app.inject({ method: 'PATCH', url: `/pets/${id}`, headers: bearer(vet.token), payload: { name: 'Мурка-2' } });
      const res = await deletePet(t, admin.token, id, 'Помилка');
      expect(res.statusCode).toBe(409);
      assertContractResponse('deletePet', res);
    });

    it('AC-F-079: видаляє лише адміністратор (ветеринар, власник, чужий клієнт — 403; без сеансу — 401); причина обов’язкова (400)', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id);
      for (const actor of [vet.token, owner.token, other.token]) {
        const res = await deletePet(t, actor, id, 'Помилка');
        expect(res.statusCode).toBe(403);
        assertContractResponse('deletePet', res);
      }
      const anonymous = await deletePet(t, undefined, id, 'Помилка');
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('deletePet', anonymous);
      for (const reason of [undefined, '']) {
        const res = await deletePet(t, admin.token, id, reason);
        expect(res.statusCode, String(reason)).toBe(400);
        assertContractResponse('deletePet', res);
      }
      expect((await getPet(t, admin.token, id)).statusCode).toBe(200);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-079: неіснуюча картка — 404', async () => {
      for (const id of ['00000000-0000-4000-8000-000000000000', 'не-ідентифікатор']) {
        const res = await deletePet(t, admin.token, id, 'Помилка');
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('deletePet', res);
      }
    });

    it('AC-F-079: повторне видалення тієї самої картки — 404, слід один', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id);
      expect((await deletePet(t, admin.token, id, 'Помилка')).statusCode).toBe(204);
      expect((await deletePet(t, admin.token, id, 'Помилка')).statusCode).toBe(404);
      expect(await trail()).toHaveLength(1);
    });

    it('AC-F-079: видалення однієї картки не торкається інших карток клієнта', async () => {
      const wrong = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Помилкова' });
      const right = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка', microchip: CHIP });
      await deletePet(t, admin.token, wrong, 'Помилка');
      expect((await getProfile(t, owner.token, owner.id)).json().pets.map((p: { id: string }) => p.id)).toEqual([right]);
      expect((await getPet(t, owner.token, right)).json().microchip).toBe(CHIP);
    });

    it('AC-F-079 / AC-F-020: мікрочип звільняється одночасно з видаленням — наступне створення того самого номера успішне', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id, { microchip: CHIP });
      expect((await deletePet(t, admin.token, id, 'Помилка')).statusCode).toBe(204);
      const results = await Promise.all([createPetAsStaff(t, admin.token, owner.id, { microchip: CHIP }), createPetAsStaff(t, vet.token, other.id, { microchip: CHIP })]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    });
  });

  describe('REQ-F-086 слід видалення картки', () => {
    it('AC-F-086 / BDD-056: слід містить тип, ідентифікатор, автора, час і причину без даних клієнта й секретів', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Помилкова', microchip: CHIP });
      expect((await deletePet(t, admin.token, id, 'Створено помилково')).statusCode).toBe(204);
      const rows = await trail();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ object_type: 'pet', object_id: id, author_id: admin.id, reason: 'Створено помилково' });
      expect(new Date(rows[0]?.['deleted_at'] as string).toISOString()).toBe('2026-12-21T08:00:00.000Z');
      const text = JSON.stringify(rows);
      for (const value of ['Петро', 'Шевченко', PHONE, '671234567']) expect(text).not.toContain(value);
    });

    it('AC-F-086: відмовлене видалення сліду не залишає', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id);
      expect((await deletePet(t, vet.token, id, 'Помилка')).statusCode).toBe(403);
      expect((await deletePet(t, admin.token, id)).statusCode).toBe(400);
      expect(await trail()).toEqual([]);
    });
  });

  describe('REQ-F-076 перешкода «тварини» при видаленні профілю клієнта', () => {
    it('AC-F-076 / BDD-054: профіль із карткою тварини не видаляється (409 з перешкодою «pets»); профіль і картка без змін', async () => {
      const profileId = await createPendingClient(t, admin.token, THIRD_PHONE);
      const petId = await seedConfirmedPet(t, admin.token, profileId, { name: 'Мурка' });
      const res = await t.app.inject({ method: 'DELETE', url: `/clients/${profileId}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(admin.token) });
      expect(res.statusCode).toBe(409);
      assertContractResponse('deleteClientProfile', res);
      expect(res.json().details.blockingRelations).toContain('pets');
      expect((await getProfile(t, admin.token, profileId)).statusCode).toBe(200);
      expect((await getPet(t, admin.token, petId)).statusCode).toBe(200);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-076 / AC-F-079: після видалення помилкової картки профіль без пароля видаляється', async () => {
      const profileId = await createPendingClient(t, admin.token, THIRD_PHONE);
      const petId = await seedConfirmedPet(t, admin.token, profileId, { name: 'Помилкова' });
      expect((await deletePet(t, admin.token, petId, 'Помилкова картка')).statusCode).toBe(204);
      const res = await t.app.inject({ method: 'DELETE', url: `/clients/${profileId}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(admin.token) });
      expect(res.statusCode).toBe(204);
      expect(await trail()).toHaveLength(2);
    });
  });
});
