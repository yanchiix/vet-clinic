import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import { createInvitedClient, startClientSession, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import {
  CHIP,
  OTHER_CHIP,
  getPet,
  patchPet,
  seedConfirmedPet,
  seedUnconfirmedPet,
  submitProposal,
  verifyPet,
} from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, startSession, type StaffUser } from '../support/staff.ts';

const PHONE = '+380671234567';
const OTHER_PHONE = '+380501112233';

// Пакет F03 (#10), тести T02 (#5): редагування, первинна перевірка, підтвердження даних.
describe('F03 редагування й перевірка даних тварини', () => {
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

  describe('REQ-F-022 редагування клієнтом до першого підтвердження', () => {
    it('AC-F-022 / BDD-012: до першої перевірки клієнт напряму змінює основні дані', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { name: 'Мурка' });
      const res = await patchPet(t, owner.token, id, { name: 'Мурзик', species: 'кіт', sex: 'Самець', breed: 'сибірська', birthYear: 2021, passportNumber: 'UA-5', microchip: CHIP });
      expect(res.statusCode).toBe(200);
      assertContractResponse('updateUnconfirmedPet', res);
      expect(res.json()).toMatchObject({ name: 'Мурзик', species: 'кіт', sex: 'Самець', breed: 'сибірська', birthYear: 2021, passportNumber: 'UA-5', microchip: CHIP, dataConfirmed: false });
      expect(res.json()).not.toHaveProperty('breedUnknown');
      expect(res.json()).not.toHaveProperty('birthUnknown');
      expect((await getPet(t, owner.token, id)).json()).toMatchObject({ name: 'Мурзик', microchip: CHIP });
    });

    it('AC-F-022: змінюються лише передані поля; решта лишається', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { name: 'Мурка', species: 'кішка', birthYear: undefined, birthUnknown: undefined, birthDate: '2020-05-05', passportNumber: 'UA-1' });
      const res = await patchPet(t, owner.token, id, { name: 'Мурзик' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ name: 'Мурзик', species: 'кішка', sex: 'Самка', breedUnknown: true, birthDate: '2020-05-05', passportNumber: 'UA-1' });
    });

    it('AC-F-019: нове значення народження замінює попередній спосіб вказання, порода — так само', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { birthUnknown: undefined, birthDate: '2020-05-05' });
      const year = await patchPet(t, owner.token, id, { birthYear: 2019, breed: 'мейн-кун' });
      expect(year.statusCode).toBe(200);
      expect(year.json()).toMatchObject({ birthYear: 2019, breed: 'мейн-кун' });
      for (const gone of ['birthDate', 'birthUnknown', 'breedUnknown']) expect(year.json()).not.toHaveProperty(gone);
      const unknown = await patchPet(t, owner.token, id, { birthUnknown: true, breedUnknown: true });
      expect(unknown.json()).toMatchObject({ birthUnknown: true, breedUnknown: true });
      for (const gone of ['birthDate', 'birthYear', 'breed']) expect(unknown.json()).not.toHaveProperty(gone);
    });

    it('AC-F-019 / AC-F-022: некоректні зміни відхиляються цілком і нічого не змінюють', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { name: 'Мурка' });
      const bad: Record<string, unknown>[] = [
        {},
        { name: '' },
        { species: '' },
        { sex: 'інше' },
        { breed: 'сіамська', breedUnknown: true },
        { birthDate: '2020-01-01', birthYear: 2020 },
        { birthDate: '2026-12-22' },
        { birthYear: 2027 },
        { name: 'Новa', birthDate: '2026-02-30' },
        { microchip: '123' },
      ];
      for (const payload of bad) {
        const res = await patchPet(t, owner.token, id, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        assertContractResponse('updateUnconfirmedPet', res);
      }
      expect((await getPet(t, owner.token, id)).json()).toMatchObject({ name: 'Мурка', breedUnknown: true, birthUnknown: true });
    });

    it('AC-F-019 / REQ-NF-003: найближча доба й рік при зміні рахуються за Europe/Kyiv', async () => {
      const id = await seedUnconfirmedPet(t, owner.token);
      t.clock.set('2026-12-31T21:59:00Z');
      owner.token = await startClientSession(t, owner.phone, owner.password);
      expect((await patchPet(t, owner.token, id, { birthYear: 2027 })).statusCode).toBe(400);
      expect((await patchPet(t, owner.token, id, { birthDate: '2026-12-31' })).statusCode).toBe(200);
      t.clock.set('2026-12-31T22:00:00Z');
      owner.token = await startClientSession(t, owner.phone, owner.password);
      expect((await patchPet(t, owner.token, id, { birthYear: 2027 })).statusCode).toBe(200);
    });

    it('AC-F-020: зміна мікрочипа на чужий відхиляється без розкриття даних іншої картки', async () => {
      const first = await seedConfirmedPet(t, admin.token, other.id, { name: 'УнікальнаКличкаІншого', microchip: CHIP });
      const id = await seedUnconfirmedPet(t, owner.token);
      const res = await patchPet(t, owner.token, id, { microchip: CHIP });
      expect(res.statusCode).toBe(400);
      assertContractResponse('updateUnconfirmedPet', res);
      expect(res.json().message).toMatch(/адміністратор/i);
      for (const leaked of [first, 'УнікальнаКличкаІншого', other.id]) expect(res.body).not.toContain(leaked);
      expect((await getPet(t, owner.token, id)).json()).not.toHaveProperty('microchip');
    });

    it('AC-F-020: власний мікрочип можна повторно вказати без конфлікту із самим собою', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { microchip: CHIP });
      const res = await patchPet(t, owner.token, id, { name: 'Мурзик', microchip: CHIP });
      expect(res.statusCode).toBe(200);
      expect(res.json().microchip).toBe(CHIP);
    });

    it('AC-F-020: змінений мікрочип звільняє попередній номер', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { microchip: CHIP });
      expect((await patchPet(t, owner.token, id, { microchip: OTHER_CHIP })).statusCode).toBe(200);
      const reuse = await seedUnconfirmedPet(t, other.token, { microchip: CHIP });
      expect((await getPet(t, other.token, reuse)).json().microchip).toBe(CHIP);
    });

    it('AC-F-022 / REQ-NF-015: чужий клієнт не змінює картку (403), без сеансу — 401, неіснуюча — 404', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { name: 'Мурка' });
      const foreign = await patchPet(t, other.token, id, { name: 'Чуже' });
      expect(foreign.statusCode).toBe(403);
      assertContractResponse('updateUnconfirmedPet', foreign);
      const anonymous = await patchPet(t, undefined, id, { name: 'Анонім' });
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('updateUnconfirmedPet', anonymous);
      const missing = await patchPet(t, admin.token, '00000000-0000-4000-8000-000000000000', { name: 'Ніхто' });
      expect(missing.statusCode).toBe(404);
      assertContractResponse('updateUnconfirmedPet', missing);
      expect((await getPet(t, owner.token, id)).json().name).toBe('Мурка');
    });

    it('AC-F-022: після підтвердження клієнт не змінює дані напряму (403) — лише пропозицією', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { name: 'Мурка' });
      expect((await verifyPet(t, vet.token, id, { confirmed: true })).statusCode).toBe(200);
      const res = await patchPet(t, owner.token, id, { name: 'Мурзик' });
      expect(res.statusCode).toBe(403);
      assertContractResponse('updateUnconfirmedPet', res);
      expect((await getPet(t, owner.token, id)).json().name).toBe('Мурка');
      expect((await submitProposal(t, owner.token, id, { name: 'Мурзик' })).statusCode).toBe(201);
    });

    it('AC-F-022: створена працівником (підтверджена) картка також не редагується клієнтом напряму', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
      const res = await patchPet(t, owner.token, id, { name: 'Мурзик' });
      expect(res.statusCode).toBe(403);
      expect((await getPet(t, owner.token, id)).json().name).toBe('Мурка');
    });
  });

  describe('REQ-F-024 первинна перевірка даних', () => {
    it('AC-F-024 / BDD-014: ветеринар підтверджує дані без змін', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { name: 'Мурка' });
      const res = await verifyPet(t, vet.token, id, { confirmed: true });
      expect(res.statusCode).toBe(200);
      assertContractResponse('verifyPetData', res);
      expect(res.json()).toMatchObject({ id, name: 'Мурка', dataConfirmed: true });
      expect((await getPet(t, owner.token, id)).json().dataConfirmed).toBe(true);
    });

    it('AC-F-024: адміністратор виправляє дані й підтверджує — виправлений варіант стає підтвердженим', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { name: 'Мурка', species: 'кіт' });
      const res = await verifyPet(t, admin.token, id, { confirmed: true, correctedData: { species: 'кішка', breed: 'британська', passportNumber: 'UA-9' } });
      expect(res.statusCode).toBe(200);
      assertContractResponse('verifyPetData', res);
      expect(res.json()).toMatchObject({ species: 'кішка', breed: 'британська', passportNumber: 'UA-9', dataConfirmed: true });
      expect(res.json()).not.toHaveProperty('breedUnknown');
      expect((await getPet(t, owner.token, id)).json()).toMatchObject({ species: 'кішка', breed: 'британська', dataConfirmed: true });
    });

    it('AC-F-024 / BDD-014: за недостатніх даних картка лишається непідтвердженою, пояснення видно клієнту', async () => {
      const id = await seedUnconfirmedPet(t, owner.token);
      const res = await verifyPet(t, vet.token, id, { confirmed: false, explanation: 'Потрібно уточнити вид і номер паспорта.' });
      expect(res.statusCode).toBe(200);
      assertContractResponse('verifyPetData', res);
      expect(res.json()).toMatchObject({ dataConfirmed: false, verificationExplanation: 'Потрібно уточнити вид і номер паспорта.' });
      const seen = await getPet(t, owner.token, id);
      expect(seen.json()).toMatchObject({ dataConfirmed: false, verificationExplanation: 'Потрібно уточнити вид і номер паспорта.' });
    });

    it('AC-F-024: окремого стану відхиленої картки немає — після пояснення клієнт сам виправляє дані й картка доступна', async () => {
      const id = await seedUnconfirmedPet(t, owner.token);
      await verifyPet(t, vet.token, id, { confirmed: false, explanation: 'Невідомий вид.' });
      const fixed = await patchPet(t, owner.token, id, { species: 'собака' });
      expect(fixed.statusCode).toBe(200);
      expect(fixed.json()).toMatchObject({ species: 'собака', dataConfirmed: false });
      const confirmed = await verifyPet(t, admin.token, id, { confirmed: true });
      expect(confirmed.json()).toMatchObject({ species: 'собака', dataConfirmed: true });
    });

    it('AC-F-024: непідтвердження без пояснення (відсутнього чи порожнього) не зберігається', async () => {
      const id = await seedUnconfirmedPet(t, owner.token);
      for (const payload of [{ confirmed: false }, { confirmed: false, explanation: '' }]) {
        const res = await verifyPet(t, vet.token, id, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        assertContractResponse('verifyPetData', res);
      }
      expect((await getPet(t, owner.token, id)).json()).not.toHaveProperty('verificationExplanation');
    });

    it('AC-F-024: тіло без ознаки confirmed відхиляється', async () => {
      const id = await seedUnconfirmedPet(t, owner.token);
      for (const payload of [{}, { explanation: 'Пояснення' }, { confirmed: 'так' }]) {
        const res = await verifyPet(t, vet.token, id, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      }
    });

    it('AC-F-024: виправлені дані проходять ту саму валідацію; за помилки нічого не змінюється й картка не підтверджується', async () => {
      const first = await seedConfirmedPet(t, admin.token, other.id, { name: 'УнікальнаКличкаІншого', microchip: CHIP });
      const id = await seedUnconfirmedPet(t, owner.token, { name: 'Мурка' });
      for (const correctedData of [{ name: 'Нова', birthDate: '2026-12-22' }, { name: 'Нова', birthYear: 2027 }, { name: 'Нова', microchip: CHIP }, { name: 'Нова', breed: 'x', breedUnknown: true }]) {
        const res = await verifyPet(t, vet.token, id, { confirmed: true, correctedData });
        expect(res.statusCode, JSON.stringify(correctedData)).toBe(400);
        assertContractResponse('verifyPetData', res);
        for (const leaked of [first, 'УнікальнаКличкаІншого', other.id]) expect(res.body).not.toContain(leaked);
      }
      expect((await getPet(t, owner.token, id)).json()).toMatchObject({ name: 'Мурка', dataConfirmed: false });
    });

    it('AC-F-024: перевірка доступна лише працівникам — клієнт (навіть власник) отримує 403, без сеансу — 401, неіснуюча картка — 404', async () => {
      const id = await seedUnconfirmedPet(t, owner.token);
      const byOwner = await verifyPet(t, owner.token, id, { confirmed: true });
      expect(byOwner.statusCode).toBe(403);
      assertContractResponse('verifyPetData', byOwner);
      expect((await verifyPet(t, other.token, id, { confirmed: true })).statusCode).toBe(403);
      const anonymous = await verifyPet(t, undefined, id, { confirmed: true });
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('verifyPetData', anonymous);
      const missing = await verifyPet(t, vet.token, '00000000-0000-4000-8000-000000000000', { confirmed: true });
      expect(missing.statusCode).toBe(404);
      assertContractResponse('verifyPetData', missing);
      expect((await getPet(t, owner.token, id)).json().dataConfirmed).toBe(false);
    });

    it('AC-F-024: прямі виправлення працівника не підтверджують дані — підтвердження лише через перевірку', async () => {
      const id = await seedUnconfirmedPet(t, owner.token, { name: 'Мурка' });
      const res = await patchPet(t, vet.token, id, { name: 'Мурзик' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ name: 'Мурзик', dataConfirmed: false });
    });
  });

  describe('REQ-F-028 безпосереднє виправлення працівником (без пропозицій)', () => {
    it('AC-F-028: адміністратор і ветеринар самостійно виправляють підтверджені дані', async () => {
      const id = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка', species: 'кішка' });
      const byVet = await patchPet(t, vet.token, id, { name: 'Мурзик', passportNumber: 'UA-2' });
      expect(byVet.statusCode).toBe(200);
      assertContractResponse('updateUnconfirmedPet', byVet);
      expect(byVet.json()).toMatchObject({ name: 'Мурзик', passportNumber: 'UA-2', dataConfirmed: true });
      const byAdmin = await patchPet(t, admin.token, id, { species: 'кіт', microchip: CHIP });
      expect(byAdmin.statusCode).toBe(200);
      expect((await getPet(t, owner.token, id)).json()).toMatchObject({ name: 'Мурзик', species: 'кіт', microchip: CHIP, dataConfirmed: true });
    });

    it('AC-F-028: виправлення працівника підпорядковане тим самим правилам валідації й мікрочипа', async () => {
      const other1 = await seedConfirmedPet(t, admin.token, other.id, { microchip: CHIP });
      const id = await seedConfirmedPet(t, admin.token, owner.id);
      for (const payload of [{ birthDate: '2026-12-22' }, { birthYear: 2027 }, { microchip: CHIP }, { name: '' }, { breed: 'x', breedUnknown: true }]) {
        const res = await patchPet(t, vet.token, id, payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        assertContractResponse('updateUnconfirmedPet', res);
        expect(res.body).not.toContain(other1);
      }
    });

    it('AC-F-028 / REQ-NF-015: працівник не змінює неіснуючу картку; для нього немає обмеження за власником', async () => {
      const id = await seedConfirmedPet(t, admin.token, other.id, { name: 'Чужа' });
      expect((await patchPet(t, vet.token, id, { name: 'Виправлена' })).statusCode).toBe(200);
      expect((await patchPet(t, vet.token, 'не-ідентифікатор', { name: 'Ніхто' })).statusCode).toBe(404);
    });
  });
});
