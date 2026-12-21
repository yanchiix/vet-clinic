import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import { createInvitedClient, getProfile, startClientSession, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import {
  CHIP,
  OTHER_CHIP,
  createPetAsClient,
  createPetAsStaff,
  getPet,
  seedConfirmedPet,
  seedUnconfirmedPet,
} from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, startSession, type StaffUser } from '../support/staff.ts';

const PHONE = '+380671234567';
const OTHER_PHONE = '+380501112233';

// Пакет F03 (#10), тести T02 (#5): картка тварини, створення, перевірка даних, мікрочип, доступ.
describe('F03 картка тварини та створення', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;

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

  /** Після зміни годинника сеанси застарівають (REQ-NF-012): нові входи з тими самими обліковими даними. */
  async function relogin(): Promise<void> {
    admin.token = await startSession(t, admin.login, admin.password);
    vet.token = await startSession(t, vet.login, vet.password);
    owner.token = await startClientSession(t, owner.phone, owner.password);
  }

  describe('REQ-F-019 основні дані тварини', () => {
    it('AC-F-019 / BDD-012: без клички, виду або статі картка не зберігається', async () => {
      for (const missing of ['name', 'species', 'sex']) {
        const body: Record<string, unknown> = { name: 'Мурка', species: 'кішка', sex: 'Самка', breedUnknown: true, birthUnknown: true, passportAvailableConfirmed: true };
        delete body[missing];
        const res = await t.app.inject({ method: 'POST', url: '/pets', headers: { authorization: `Bearer ${owner.token}` }, payload: body });
        expect(res.statusCode, missing).toBe(400);
        assertContractResponse('createPet', res);
      }
    });

    it('AC-F-019: порожня кличка, порожній вид і стать поза переліком відхиляються', async () => {
      for (const bad of [{ name: '' }, { species: '' }, { sex: 'самець' }, { sex: 'Інше' }]) {
        const res = await createPetAsClient(t, owner.token, bad);
        expect(res.statusCode, JSON.stringify(bad)).toBe(400);
        assertContractResponse('createPet', res);
      }
    });

    it('AC-F-019: стать «Самець», «Самка» і «Невідомо» приймаються', async () => {
      for (const sex of ['Самець', 'Самка', 'Невідомо']) {
        const res = await createPetAsClient(t, owner.token, { sex });
        expect(res.statusCode, sex).toBe(201);
        expect(res.json().sex).toBe(sex);
        assertContractResponse('createPet', res);
      }
    });

    it('AC-F-019 / BDD-012: невідомі порода й народження приймаються без підстановки значень', async () => {
      const res = await createPetAsClient(t, owner.token, { species: 'щур', sex: 'Невідомо' });
      expect(res.statusCode).toBe(201);
      assertContractResponse('createPet', res);
      const pet = res.json();
      expect(pet).toMatchObject({ breedUnknown: true, birthUnknown: true });
      expect(pet).not.toHaveProperty('breed');
      expect(pet).not.toHaveProperty('birthDate');
      expect(pet).not.toHaveProperty('birthYear');
    });

    it('AC-F-019 / BDD-012: лише рік народження зберігається без дня й місяця', async () => {
      const res = await createPetAsClient(t, owner.token, { birthUnknown: undefined, birthYear: 2020, breedUnknown: undefined, breed: 'британська' });
      expect(res.statusCode).toBe(201);
      assertContractResponse('createPet', res);
      const pet = (await getPet(t, owner.token, res.json().id)).json();
      expect(pet).toMatchObject({ birthYear: 2020, breed: 'британська' });
      expect(pet).not.toHaveProperty('birthDate');
      expect(pet).not.toHaveProperty('birthUnknown');
      expect(pet).not.toHaveProperty('breedUnknown');
    });

    it('AC-F-019: точна дата народження зберігається як є', async () => {
      const res = await createPetAsClient(t, owner.token, { birthUnknown: undefined, birthDate: '2019-03-05' });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ birthDate: '2019-03-05' });
      expect(res.json()).not.toHaveProperty('birthYear');
    });

    it('AC-F-019: порода й «порода невідома», а також кілька способів вказати народження взаємовиключні', async () => {
      const conflicting: Record<string, unknown>[] = [
        { breed: 'сіамська' },
        { birthYear: 2020 },
        { birthDate: '2020-01-01' },
        { birthUnknown: undefined, birthDate: '2020-01-01', birthYear: 2020 },
        { breedUnknown: undefined },
        { birthUnknown: undefined },
        { breedUnknown: false },
        { birthUnknown: false },
      ];
      for (const extra of conflicting) {
        const res = await createPetAsClient(t, owner.token, extra);
        expect(res.statusCode, JSON.stringify(extra)).toBe(400);
        assertContractResponse('createPet', res);
      }
    });

    it('AC-F-019: довільні вид і порода без довідників; номер паспорта необов’язковий і зберігається', async () => {
      const res = await createPetAsClient(t, owner.token, { species: 'аксолотль', breedUnknown: undefined, breed: 'лейцистичний', passportNumber: 'UA-0001234' });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ species: 'аксолотль', breed: 'лейцистичний', passportNumber: 'UA-0001234' });
      const without = await createPetAsClient(t, owner.token, {});
      expect(without.statusCode).toBe(201);
      expect(without.json()).not.toHaveProperty('passportNumber');
    });

    it('AC-F-019: поточна дата Europe/Kyiv і поточний рік приймаються, майбутня дата й наступний рік — ні', async () => {
      const ok = await createPetAsStaff(t, admin.token, owner.id, { birthUnknown: undefined, birthDate: '2026-12-21' });
      expect(ok.statusCode).toBe(201);
      const okYear = await createPetAsStaff(t, admin.token, owner.id, { birthUnknown: undefined, birthYear: 2026 });
      expect(okYear.statusCode).toBe(201);
      for (const bad of [{ birthDate: '2026-12-22' }, { birthYear: 2027 }]) {
        const res = await createPetAsStaff(t, admin.token, owner.id, { birthUnknown: undefined, ...bad });
        expect(res.statusCode, JSON.stringify(bad)).toBe(400);
        assertContractResponse('createPet', res);
      }
    });

    it('AC-F-019 / REQ-NF-003: межа доби й року визначається за Europe/Kyiv, а не за UTC', async () => {
      // 21:59 UTC 31.12.2026 = 23:59 за Києвом: 2027 рік ще не настав.
      t.clock.set('2026-12-31T21:59:00Z');
      await relogin();
      for (const bad of [{ birthDate: '2027-01-01' }, { birthYear: 2027 }]) {
        const res = await createPetAsStaff(t, admin.token, owner.id, { birthUnknown: undefined, ...bad });
        expect(res.statusCode, `до півночі: ${JSON.stringify(bad)}`).toBe(400);
      }
      // 22:00 UTC = 00:00 за Києвом 01.01.2027.
      t.clock.set('2026-12-31T22:00:00Z');
      await relogin();
      for (const good of [{ birthDate: '2027-01-01' }, { birthYear: 2027 }]) {
        const res = await createPetAsStaff(t, admin.token, owner.id, { birthUnknown: undefined, ...good });
        expect(res.statusCode, `після півночі: ${JSON.stringify(good)}`).toBe(201);
      }
      const tomorrow = await createPetAsStaff(t, admin.token, owner.id, { birthUnknown: undefined, birthDate: '2027-01-02' });
      expect(tomorrow.statusCode).toBe(400);
    });

    it('AC-F-019: давнини немає обмежень; неіснуюча календарна дата й нецілий рік відхиляються', async () => {
      expect((await createPetAsStaff(t, admin.token, owner.id, { birthUnknown: undefined, birthYear: 1950 })).statusCode).toBe(201);
      expect((await createPetAsStaff(t, admin.token, owner.id, { birthUnknown: undefined, birthDate: '1999-12-31' })).statusCode).toBe(201);
      for (const bad of [{ birthDate: '2026-02-30' }, { birthDate: '2025-02-29' }, { birthDate: '21.12.2020' }, { birthYear: 2020.5 }, { birthYear: '2020' }]) {
        const res = await createPetAsStaff(t, admin.token, owner.id, { birthUnknown: undefined, ...bad });
        expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      }
    });

    it('AC-F-019: фото чи скан паспорта у запиті не приймаються й не зберігаються', async () => {
      const res = await createPetAsClient(t, owner.token, { passportPhoto: 'AAAA', passportScan: 'BBBB' });
      expect([201, 400]).toContain(res.statusCode);
      if (res.statusCode === 201) {
        const pet = (await getPet(t, owner.token, res.json().id)).json();
        expect(pet).not.toHaveProperty('passportPhoto');
        expect(pet).not.toHaveProperty('passportScan');
      }
    });
  });

  describe('REQ-F-020 номер мікрочипа', () => {
    it('AC-F-020: 001234567890123 зберігається з початковими нулями', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id, { microchip: CHIP });
      const pet = (await getPet(t, owner.token, id)).json();
      expect(pet.microchip).toBe(CHIP);
      assertContractResponse('getPet', await getPet(t, owner.token, id));
    });

    it('AC-F-020: мікрочип необов’язковий', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id);
      expect((await getPet(t, owner.token, id)).json()).not.toHaveProperty('microchip');
    });

    it('AC-F-020: 14 і 16 цифр, літери та пробіли відхиляються', async () => {
      for (const microchip of ['00123456789012', '0012345678901234', '00123456789012A', '001234 67890123', '', '+01234567890123']) {
        const res = await createPetAsStaff(t, admin.token, owner.id, { microchip });
        expect(res.statusCode, microchip).toBe(400);
        assertContractResponse('createPet', res);
      }
    });

    it('AC-F-020: дубль мікрочипа відхиляється (409) без даних іншої картки', async () => {
      const first = await seedConfirmedPet(t, admin.token, other.id, { name: 'УнікальнаКличкаІншого', microchip: CHIP, passportNumber: 'СЕКРЕТ-777' });
      const res = await createPetAsStaff(t, admin.token, owner.id, { microchip: CHIP });
      expect(res.statusCode).toBe(409);
      assertContractResponse('createPet', res);
      const text = res.body;
      for (const leaked of [first, 'УнікальнаКличкаІншого', 'СЕКРЕТ-777', other.id, OTHER_PHONE, '671234567']) expect(text).not.toContain(leaked);
    });

    it('AC-F-020: клієнт отримує пораду звернутися до адміністратора й не бачить даних чужої картки', async () => {
      const first = await seedConfirmedPet(t, admin.token, other.id, { name: 'УнікальнаКличкаІншого', microchip: CHIP });
      const res = await createPetAsClient(t, owner.token, { microchip: CHIP });
      expect(res.statusCode).toBe(409);
      assertContractResponse('createPet', res);
      expect(res.json().message).toMatch(/адміністратор/i);
      for (const leaked of [first, 'УнікальнаКличкаІншого', other.id]) expect(res.body).not.toContain(leaked);
    });

    it('AC-F-020 / BDD-013: з двох одночасних спроб зберегти один номер успішна лише одна', async () => {
      const results = await Promise.all([
        createPetAsStaff(t, admin.token, owner.id, { name: 'Перша', microchip: CHIP }),
        createPetAsStaff(t, vet.token, other.id, { name: 'Друга', microchip: CHIP }),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
      for (const r of results) assertContractResponse('createPet', r);
      const found = await t.app.inject({ method: 'GET', url: `/pets?microchip=${CHIP}`, headers: { authorization: `Bearer ${admin.token}` } });
      expect(found.json().items).toHaveLength(1);
    });

    it('AC-F-020 / BDD-013: з десяти паралельних спроб клієнтів і працівників зберігається один номер', async () => {
      const attempts = Array.from({ length: 10 }, (_, i) =>
        i % 2 === 0 ? createPetAsClient(t, i % 4 === 0 ? owner.token : other.token, { microchip: CHIP }) : createPetAsStaff(t, admin.token, owner.id, { microchip: CHIP }),
      );
      const results = await Promise.all(attempts);
      expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
      expect(results.filter((r) => r.statusCode === 409)).toHaveLength(9);
    });

    it('AC-F-020: різні номери не конфліктують', async () => {
      await seedConfirmedPet(t, admin.token, owner.id, { microchip: CHIP });
      expect((await createPetAsStaff(t, admin.token, owner.id, { microchip: OTHER_CHIP })).statusCode).toBe(201);
    });
  });

  describe('REQ-F-021 зв’язок тварини з клієнтом', () => {
    it('AC-F-021 / BDD-001: профіль без тварин допустимий; до клієнта додаються дві тварини', async () => {
      const empty = await getProfile(t, owner.token, owner.id);
      expect(empty.statusCode).toBe(200);
      expect(empty.json().pets).toEqual([]);
      const first = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
      const second = await seedUnconfirmedPet(t, owner.token, { name: 'Бобик', species: 'пес', sex: 'Самець' });
      for (const viewer of [owner.token, admin.token, vet.token]) {
        const profile = await getProfile(t, viewer, owner.id);
        expect(profile.statusCode).toBe(200);
        assertContractResponse('getClientProfile', profile);
        const pets = profile.json().pets as { id: string; name: string; species: string }[];
        expect(pets.map((p) => p.id).sort()).toEqual([first, second].sort());
        expect(pets.find((p) => p.id === second)).toMatchObject({ name: 'Бобик', species: 'пес' });
      }
    });

    it('AC-F-021: картка має одного поточного власника — клієнта, на якого створена', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id);
      const pet = (await getPet(t, admin.token, id)).json();
      expect(pet.currentOwnerId).toBe(owner.id);
      expect((await getProfile(t, other.token, other.id)).json().pets).toEqual([]);
    });

    it('AC-F-021: передавання картки й спільний доступ не підтримуються — власник не змінюється', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id);
      for (const payload of [{ currentOwnerId: other.id }, { clientId: other.id }, { owners: [owner.id, other.id] }]) {
        const res = await t.app.inject({ method: 'PATCH', url: `/pets/${id}`, headers: { authorization: `Bearer ${admin.token}` }, payload: { name: 'Мурка', ...payload } });
        expect([200, 400], JSON.stringify(payload)).toContain(res.statusCode);
      }
      const pet = (await getPet(t, admin.token, id)).json();
      expect(pet.currentOwnerId).toBe(owner.id);
      expect((await getPet(t, other.token, id)).statusCode).toBe(403);
      expect((await getProfile(t, other.token, other.id)).json().pets).toEqual([]);
    });

    it('AC-F-021: автоматичного створення дубля немає — нова картка з’являється лише за явним запитом', async () => {
      const a = await seedConfirmedPet(t, admin.token, owner.id);
      const profile = await getProfile(t, admin.token, owner.id);
      expect(profile.json().pets).toHaveLength(1);
      const b = await seedConfirmedPet(t, admin.token, owner.id);
      expect(b).not.toBe(a);
      expect((await getProfile(t, admin.token, owner.id)).json().pets).toHaveLength(2);
    });
  });

  describe('REQ-F-022 самостійне додавання тварини клієнтом', () => {
    it('AC-F-022 / BDD-012: без підтвердження наявності паспорта додавання не завершується', async () => {
      for (const extra of [{ passportAvailableConfirmed: undefined }, { passportAvailableConfirmed: false }]) {
        const res = await createPetAsClient(t, owner.token, extra);
        expect(res.statusCode, JSON.stringify(extra)).toBe(400);
        assertContractResponse('createPet', res);
      }
      expect((await getProfile(t, owner.token, owner.id)).json().pets).toEqual([]);
    });

    it('AC-F-022 / BDD-012: за підтвердженої наявності й невідомого номера картка непідтверджена, видима клієнту й власна', async () => {
      const res = await createPetAsClient(t, owner.token, {});
      expect(res.statusCode).toBe(201);
      assertContractResponse('createPet', res);
      expect(res.json()).toMatchObject({ dataConfirmed: false, currentOwnerId: owner.id, deceased: false, ownershipClosed: false, needsChangeReview: false });
      expect(res.json()).not.toHaveProperty('passportNumber');
      const seen = await getPet(t, owner.token, res.json().id);
      expect(seen.statusCode).toBe(200);
      assertContractResponse('getPet', seen);
      expect((await getProfile(t, owner.token, owner.id)).json().pets.map((p: { id: string }) => p.id)).toContain(res.json().id);
    });

    it('AC-F-022: номер паспорта вводиться, якщо відомий', async () => {
      const res = await createPetAsClient(t, owner.token, { passportNumber: 'UA-777' });
      expect(res.statusCode).toBe(201);
      expect(res.json().passportNumber).toBe('UA-777');
    });

    it('AC-F-022: клієнт не створює картку для іншого клієнта (clientId у клієнтському запиті)', async () => {
      const res = await createPetAsClient(t, owner.token, { clientId: other.id });
      expect(res.statusCode).toBe(400);
      assertContractResponse('createPet', res);
      expect((await getProfile(t, admin.token, other.id)).json().pets).toEqual([]);
    });

    it('AC-F-022: без сеансу — 401', async () => {
      const res = await t.app.inject({ method: 'POST', url: '/pets', payload: { name: 'Мурка', species: 'кішка', sex: 'Самка', breedUnknown: true, birthUnknown: true, passportAvailableConfirmed: true } });
      expect(res.statusCode).toBe(401);
      assertContractResponse('createPet', res);
    });
  });

  describe('REQ-F-023 додавання тварини працівником', () => {
    it('AC-F-023 / BDD-014: адміністратор і ветеринар створюють картку без паспорта; дані одразу підтверджені', async () => {
      for (const staff of [admin, vet]) {
        const res = await createPetAsStaff(t, staff.token, owner.id, { name: `Від ${staff.login}` });
        expect(res.statusCode, staff.login).toBe(201);
        assertContractResponse('createPet', res);
        expect(res.json()).toMatchObject({ dataConfirmed: true, currentOwnerId: owner.id, needsChangeReview: false });
        expect(res.json()).not.toHaveProperty('passportNumber');
      }
      expect((await getProfile(t, owner.token, owner.id)).json().pets).toHaveLength(2);
    });

    it('AC-F-023: обов’язкові поля REQ-F-019 зберігають силу й для працівника', async () => {
      for (const bad of [{ name: '' }, { species: '' }, { sex: 'інше' }]) {
        const res = await createPetAsStaff(t, admin.token, owner.id, bad);
        expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      }
      const noName = { species: 'кішка', sex: 'Самка', breedUnknown: true, birthUnknown: true, clientId: owner.id };
      const res = await t.app.inject({ method: 'POST', url: '/pets', headers: { authorization: `Bearer ${admin.token}` }, payload: noName });
      expect(res.statusCode).toBe(400);
    });

    it('AC-F-023: працівник без clientId отримує 400; неіснуючий і недійсний clientId — 400, картка не створюється', async () => {
      const missing = await t.app.inject({ method: 'POST', url: '/pets', headers: { authorization: `Bearer ${admin.token}` }, payload: { name: 'Мурка', species: 'кішка', sex: 'Самка', breedUnknown: true, birthUnknown: true } });
      expect(missing.statusCode).toBe(400);
      for (const clientId of ['00000000-0000-4000-8000-000000000000', 'не-ідентифікатор']) {
        const res = await createPetAsStaff(t, admin.token, clientId);
        expect(res.statusCode, clientId).toBe(400);
        assertContractResponse('createPet', res);
      }
    });
  });

  describe('REQ-F-021, REQ-NF-015 доступ до картки на сервері', () => {
    it('AC-F-021: власник, адміністратор і ветеринар бачать картку; відповідь відповідає контракту', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id, { microchip: CHIP, passportNumber: 'UA-1' });
      for (const viewer of [owner.token, admin.token, vet.token]) {
        const res = await getPet(t, viewer, id);
        expect(res.statusCode).toBe(200);
        assertContractResponse('getPet', res);
        expect(res.json()).toMatchObject({ id, name: 'Мурка', dataConfirmed: true, changeProposals: [] });
      }
    });

    it('AC-F-021 / REQ-NF-015: чужий клієнт отримує 403, без сеансу — 401, неіснуюча й недійсна картка — 404', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id);
      const foreign = await getPet(t, other.token, id);
      expect(foreign.statusCode).toBe(403);
      assertContractResponse('getPet', foreign);
      expect(foreign.body).not.toContain('Мурка');
      const anonymous = await getPet(t, undefined, id);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('getPet', anonymous);
      for (const missing of ['00000000-0000-4000-8000-000000000000', 'не-ідентифікатор']) {
        const res = await getPet(t, admin.token, missing);
        expect(res.statusCode, missing).toBe(404);
        assertContractResponse('getPet', res);
      }
    });

    it('AC-F-021 / REQ-F-054: картка не містить медичного змісту', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id);
      const pet = (await getPet(t, admin.token, id)).json();
      for (const key of ['medicalRecords', 'recommendations', 'referrals', 'appointments', 'diagnosis']) expect(pet).not.toHaveProperty(key);
    });

    it('AC-F-021: клієнт із чинним сеансом бачить свою картку після нового входу; дані не залежать від сеансу', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { name: 'Бобик' });
      owner.token = await startClientSession(t, owner.phone, owner.password);
      expect((await getPet(t, owner.token, id)).json().name).toBe('Бобик');
    });
  });
});
