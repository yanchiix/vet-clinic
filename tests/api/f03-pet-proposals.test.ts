import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import { createInvitedClient, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import {
  CHIP,
  approveProposal,
  editProposal,
  getPet,
  getProposal,
  listProposals,
  patchPet,
  rejectProposal,
  seedConfirmedPet,
  seedProposal,
  seedUnconfirmedPet,
  submitProposal,
  withdrawProposal,
} from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, type StaffUser } from '../support/staff.ts';

const PHONE = '+380671234567';
const OTHER_PHONE = '+380501112233';
const MISSING = '00000000-0000-4000-8000-000000000000';

// Пакет F03 (#10), тести T02 (#5): пропозиції змін, рішення, виправлення працівником, перше рішення.
describe('F03 пропозиції змін картки', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;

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
    // Підтверджена картка (створена працівником): клієнт змінює дані лише пропозицією.
    petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка', species: 'кішка', breed: 'сіамська', breedUnknown: undefined, birthUnknown: undefined, birthYear: 2020, passportNumber: 'UA-1' });
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-026 пропозиція зміни підтверджених даних', () => {
    it('AC-F-026 / BDD-015: подання не змінює чинних значень; є позначка потреби перевірки', async () => {
      const res = await submitProposal(t, owner.token, petId, { name: 'Мурзик' });
      expect(res.statusCode).toBe(201);
      assertContractResponse('createPetChangeProposal', res);
      expect(res.json()).toMatchObject({ petId, proposedData: { name: 'Мурзик' } });
      expect(res.json().decision ?? null).toBeNull();
      const pet = (await getPet(t, owner.token, petId)).json();
      expect(pet).toMatchObject({ name: 'Мурка', needsChangeReview: true });
      expect(pet.changeProposals).toHaveLength(1);
      expect(pet.changeProposals[0]).toMatchObject({ id: res.json().id, proposedData: { name: 'Мурзик' } });
    });

    it('AC-F-026: пропозиція показується окремо від чинних даних; клієнт, адміністратор і ветеринар бачать відмінність', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик', breed: 'британська' });
      for (const viewer of [owner.token, admin.token, vet.token]) {
        const pet = await getPet(t, viewer, petId);
        assertContractResponse('getPet', pet);
        expect(pet.json()).toMatchObject({ name: 'Мурка', breed: 'сіамська', needsChangeReview: true });
        expect(pet.json().changeProposals[0]).toMatchObject({ id, proposedData: { name: 'Мурзик', breed: 'британська' } });
        const list = await listProposals(t, viewer, petId);
        expect(list.statusCode).toBe(200);
        assertContractResponse('listPetChangeProposals', list);
        expect(list.json().items.map((p: { id: string }) => p.id)).toEqual([id]);
        const one = await getProposal(t, viewer, petId, id);
        expect(one.statusCode).toBe(200);
        assertContractResponse('getPetChangeProposal', one);
        expect(one.json().proposedData).toEqual({ name: 'Мурзик', breed: 'британська' });
      }
    });

    it('AC-F-026 / BDD-015: друга нерозглянута пропозиція недоступна (409), перша не змінюється', async () => {
      const first = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      const second = await submitProposal(t, owner.token, petId, { species: 'кіт' });
      expect(second.statusCode).toBe(409);
      assertContractResponse('createPetChangeProposal', second);
      const list = (await listProposals(t, owner.token, petId)).json().items;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: first, proposedData: { name: 'Мурзик' } });
    });

    it('AC-F-026: одночасні подання двох пропозицій дають одну нерозглянуту', async () => {
      const results = await Promise.all([submitProposal(t, owner.token, petId, { name: 'А' }), submitProposal(t, owner.token, petId, { name: 'Б' })]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
      expect((await listProposals(t, admin.token, petId, true)).json().items).toHaveLength(1);
    });

    it('AC-F-026: порожня пропозиція й недійсні значення відхиляються (400) без збереження', async () => {
      const bad: Record<string, unknown>[] = [{}, { name: '' }, { sex: 'інше' }, { birthDate: '2026-12-22' }, { birthYear: 2027 }, { breed: 'x', breedUnknown: true }, { microchip: '123' }];
      for (const proposedData of bad) {
        const res = await submitProposal(t, owner.token, petId, proposedData);
        expect(res.statusCode, JSON.stringify(proposedData)).toBe(400);
        assertContractResponse('createPetChangeProposal', res);
      }
      expect((await getPet(t, owner.token, petId)).json()).toMatchObject({ needsChangeReview: false, changeProposals: [] });
    });

    it('AC-F-026: подати пропозицію може лише клієнт із правом на картку (чужий — 403, працівник — 403, без сеансу — 401, неіснуюча — 404)', async () => {
      const foreign = await submitProposal(t, other.token, petId, { name: 'Чуже' });
      expect(foreign.statusCode).toBe(403);
      assertContractResponse('createPetChangeProposal', foreign);
      for (const staff of [admin.token, vet.token]) {
        const res = await submitProposal(t, staff, petId, { name: 'Від працівника' });
        expect(res.statusCode).toBe(403);
        assertContractResponse('createPetChangeProposal', res);
      }
      const anonymous = await submitProposal(t, undefined, petId, { name: 'Анонім' });
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('createPetChangeProposal', anonymous);
      const missing = await submitProposal(t, owner.token, MISSING, { name: 'Ніхто' });
      expect(missing.statusCode).toBe(404);
      assertContractResponse('createPetChangeProposal', missing);
      expect((await getPet(t, admin.token, petId)).json().changeProposals).toEqual([]);
    });

    it('AC-F-026: до першого підтвердження пропозиція не подається — дані змінюються напряму (409)', async () => {
      const unconfirmed = await seedUnconfirmedPet(t, owner.token, { name: 'Бобик' });
      const res = await submitProposal(t, owner.token, unconfirmed, { name: 'Бобік' });
      expect(res.statusCode).toBe(409);
      assertContractResponse('createPetChangeProposal', res);
      expect((await getPet(t, owner.token, unconfirmed)).json()).toMatchObject({ needsChangeReview: false, changeProposals: [] });
    });

    it('AC-F-026: фільтр pending залишає лише нерозглянуті; хибне значення — 400', async () => {
      const first = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      await rejectProposal(t, vet.token, petId, first, 'Дані перевірено раніше.');
      const second = await seedProposal(t, owner.token, petId, { name: 'Мурчик' });
      const all = (await listProposals(t, owner.token, petId)).json().items.map((p: { id: string }) => p.id);
      expect(all.sort()).toEqual([first, second].sort());
      const pending = await listProposals(t, owner.token, petId, true);
      assertContractResponse('listPetChangeProposals', pending);
      expect(pending.json().items.map((p: { id: string }) => p.id)).toEqual([second]);
      const bad = await t.app.inject({ method: 'GET', url: `/pets/${petId}/change-proposals?pending=можливо`, headers: { authorization: `Bearer ${owner.token}` } });
      expect(bad.statusCode).toBe(400);
      assertContractResponse('listPetChangeProposals', bad);
    });
  });

  describe('REQ-F-027 рішення щодо пропозиції', () => {
    it('AC-F-027 / BDD-015: схвалення замінює всі запропоновані поля цілком; решта полів лишається', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик', species: 'кіт', sex: 'Самець', breedUnknown: true, birthDate: '2019-04-04', passportNumber: 'UA-2', microchip: CHIP });
      const res = await approveProposal(t, vet.token, petId, id);
      expect(res.statusCode).toBe(200);
      assertContractResponse('decidePetChangeProposal', res);
      expect(res.json()).toMatchObject({ id, decision: 'approved' });
      const pet = (await getPet(t, owner.token, petId)).json();
      expect(pet).toMatchObject({ name: 'Мурзик', species: 'кіт', sex: 'Самець', breedUnknown: true, birthDate: '2019-04-04', passportNumber: 'UA-2', microchip: CHIP, needsChangeReview: false, dataConfirmed: true });
      for (const gone of ['breed', 'birthYear']) expect(pet).not.toHaveProperty(gone);
      expect((await getProposal(t, owner.token, petId, id)).json()).toMatchObject({ decision: 'approved' });
    });

    it('AC-F-027: часткова пропозиція змінює лише вказане', async () => {
      const id = await seedProposal(t, owner.token, petId, { passportNumber: 'UA-3' });
      expect((await approveProposal(t, admin.token, petId, id)).statusCode).toBe(200);
      expect((await getPet(t, owner.token, petId)).json()).toMatchObject({ name: 'Мурка', species: 'кішка', breed: 'сіамська', birthYear: 2020, passportNumber: 'UA-3' });
    });

    it('AC-F-027 / BDD-015: відхилення з причиною залишає чинні дані; причина видима клієнту; можна подати нову', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      const res = await rejectProposal(t, vet.token, petId, id, 'Кличка не збігається з паспортом.');
      expect(res.statusCode).toBe(200);
      assertContractResponse('decidePetChangeProposal', res);
      expect(res.json()).toMatchObject({ decision: 'rejected', rejectionReason: 'Кличка не збігається з паспортом.' });
      const pet = (await getPet(t, owner.token, petId)).json();
      expect(pet).toMatchObject({ name: 'Мурка', needsChangeReview: false });
      for (const viewer of [owner.token, admin.token]) {
        expect((await getProposal(t, viewer, petId, id)).json()).toMatchObject({ decision: 'rejected', rejectionReason: 'Кличка не збігається з паспортом.' });
      }
      expect(pet.changeProposals[0]).toMatchObject({ id, decision: 'rejected', rejectionReason: 'Кличка не збігається з паспортом.' });
      const next = await submitProposal(t, owner.token, petId, { name: 'Мурчик' });
      expect(next.statusCode).toBe(201);
      expect((await getPet(t, owner.token, petId)).json().needsChangeReview).toBe(true);
    });

    it('AC-F-027: відхилення без причини не зберігається; пропозиція лишається нерозглянутою', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      for (const reason of [undefined, '']) {
        const res = await rejectProposal(t, vet.token, petId, id, reason);
        expect(res.statusCode, String(reason)).toBe(400);
        assertContractResponse('decidePetChangeProposal', res);
      }
      const bad = await t.app.inject({ method: 'POST', url: `/pets/${petId}/change-proposals/${id}/decision`, headers: { authorization: `Bearer ${vet.token}` }, payload: { decision: 'maybe' } });
      expect(bad.statusCode).toBe(400);
      expect((await getProposal(t, owner.token, petId, id)).json().decision ?? null).toBeNull();
      expect((await getPet(t, owner.token, petId)).json().needsChangeReview).toBe(true);
      expect((await rejectProposal(t, vet.token, petId, id, 'Уточніть дані.')).statusCode).toBe(200);
    });

    it('AC-F-027: рішення приймають лише працівники; клієнт (власник, чужий) — 403, без сеансу — 401', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      for (const client of [owner.token, other.token]) {
        const res = await approveProposal(t, client, petId, id);
        expect(res.statusCode).toBe(403);
        assertContractResponse('decidePetChangeProposal', res);
      }
      const anonymous = await approveProposal(t, undefined, petId, id);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('decidePetChangeProposal', anonymous);
      expect((await getPet(t, owner.token, petId)).json()).toMatchObject({ name: 'Мурка', needsChangeReview: true });
    });

    it('AC-F-027 / REQ-NF-015: підстановка ідентифікаторів — пропозиція іншої картки або неіснуюча дають 404', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      const otherPet = await seedConfirmedPet(t, admin.token, other.id, { name: 'Бобик' });
      for (const [pet, proposal] of [[otherPet, id], [petId, MISSING], [MISSING, id], ['не-ідентифікатор', id], [petId, 'не-ідентифікатор']] as const) {
        const res = await approveProposal(t, admin.token, pet, proposal);
        expect(res.statusCode, `${pet} / ${proposal}`).toBe(404);
        assertContractResponse('decidePetChangeProposal', res);
      }
      expect((await getProposal(t, admin.token, otherPet, id)).statusCode).toBe(404);
      expect((await getProposal(t, owner.token, petId, id)).json().decision ?? null).toBeNull();
    });

    it('AC-F-020 / AC-F-027 / BDD-013: схвалення з мікрочипом, уже зайнятим іншою карткою, відхиляється без розкриття даних; пропозиція лишається нерозглянутою', async () => {
      const taken = await seedConfirmedPet(t, admin.token, other.id, { name: 'УнікальнаКличкаІншого', microchip: CHIP });
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик', microchip: CHIP });
      const res = await approveProposal(t, vet.token, petId, id);
      expect(res.statusCode).toBe(400);
      assertContractResponse('decidePetChangeProposal', res);
      for (const leaked of [taken, 'УнікальнаКличкаІншого', other.id]) expect(res.body).not.toContain(leaked);
      const pet = (await getPet(t, owner.token, petId)).json();
      expect(pet).toMatchObject({ name: 'Мурка', needsChangeReview: true });
      expect(pet).not.toHaveProperty('microchip');
      expect((await rejectProposal(t, vet.token, petId, id, 'Мікрочип належить іншій картці.')).statusCode).toBe(200);
    });

    it('AC-F-020 / BDD-013: два одночасних схвалення пропозицій з одним мікрочипом — номер отримує лише одна картка', async () => {
      const otherPet = await seedConfirmedPet(t, admin.token, other.id, { name: 'Бобик' });
      const first = await seedProposal(t, owner.token, petId, { microchip: CHIP });
      const second = await seedProposal(t, other.token, otherPet, { microchip: CHIP });
      const results = await Promise.all([approveProposal(t, admin.token, petId, first), approveProposal(t, vet.token, otherPet, second)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
      for (const r of results) assertContractResponse('decidePetChangeProposal', r);
      const holders = [(await getPet(t, admin.token, petId)).json(), (await getPet(t, admin.token, otherPet)).json()].filter((p) => p.microchip === CHIP);
      expect(holders).toHaveLength(1);
    });

    it('AC-F-020 / BDD-013: схвалення та пряме збереження того самого мікрочипа одночасно — успішне лише одне', async () => {
      const otherPet = await seedConfirmedPet(t, admin.token, other.id, { name: 'Бобик' });
      const proposal = await seedProposal(t, owner.token, petId, { microchip: CHIP });
      const [approval, direct] = await Promise.all([approveProposal(t, admin.token, petId, proposal), patchPet(t, vet.token, otherPet, { microchip: CHIP })]);
      expect([approval.statusCode, direct.statusCode].filter((s) => s === 200)).toHaveLength(1);
      expect([approval.statusCode, direct.statusCode].filter((s) => s === 400)).toHaveLength(1);
      const holders = [(await getPet(t, admin.token, petId)).json(), (await getPet(t, admin.token, otherPet)).json()].filter((p) => p.microchip === CHIP);
      expect(holders).toHaveLength(1);
    });
  });

  describe('REQ-F-028 виправлення працівником і пропозиція', () => {
    it('AC-F-028 / BDD-016: виправлення породи відхиляє всю пропозицію (клички й породи) з видимою причиною', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик', breed: 'британська' });
      const fix = await patchPet(t, vet.token, petId, { breed: 'бенгальська' });
      expect(fix.statusCode).toBe(200);
      assertContractResponse('updateUnconfirmedPet', fix);
      const pet = (await getPet(t, owner.token, petId)).json();
      expect(pet).toMatchObject({ name: 'Мурка', breed: 'бенгальська', needsChangeReview: false });
      const proposal = (await getProposal(t, owner.token, petId, id)).json();
      expect(proposal.decision).toBe('rejected');
      expect(String(proposal.rejectionReason).length).toBeGreaterThan(0);
      expect(pet.changeProposals[0]).toMatchObject({ id, decision: 'rejected' });
      expect((await submitProposal(t, owner.token, petId, { name: 'Мурзик' })).statusCode).toBe(201);
    });

    it('AC-F-028 / BDD-016: виправлення лише номера паспорта залишає пропозицію відкритою', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик', breed: 'британська' });
      expect((await patchPet(t, admin.token, petId, { passportNumber: 'UA-777' })).statusCode).toBe(200);
      const pet = (await getPet(t, owner.token, petId)).json();
      expect(pet).toMatchObject({ passportNumber: 'UA-777', needsChangeReview: true });
      expect((await getProposal(t, owner.token, petId, id)).json().decision ?? null).toBeNull();
      expect((await listProposals(t, admin.token, petId, true)).json().items).toHaveLength(1);
    });

    it('AC-F-028: достатньо, щоб одне зі змінених полів входило в пропозицію — відхиляється вся пропозиція', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      expect((await patchPet(t, admin.token, petId, { species: 'кіт', name: 'Мурка-2' })).statusCode).toBe(200);
      expect((await getProposal(t, owner.token, petId, id)).json().decision).toBe('rejected');
      expect((await getPet(t, owner.token, petId)).json().needsChangeReview).toBe(false);
    });

    it('AC-F-028: виправлення ненаявних у пропозиції полів не закриває її (вид, стать, мікрочип)', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      for (const payload of [{ species: 'кіт' }, { sex: 'Самець' }, { microchip: CHIP }]) {
        expect((await patchPet(t, vet.token, petId, payload)).statusCode).toBe(200);
      }
      expect((await getProposal(t, owner.token, petId, id)).json().decision ?? null).toBeNull();
      expect((await getPet(t, owner.token, petId)).json().needsChangeReview).toBe(true);
    });

    it('AC-F-028: відхилена виправленням пропозиція не схвалюється пізніше (409), стан без перезапису', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      await patchPet(t, vet.token, petId, { name: 'Мурка-2' });
      const late = await approveProposal(t, admin.token, petId, id);
      expect(late.statusCode).toBe(409);
      assertContractResponse('decidePetChangeProposal', late);
      expect(late.json().decision).toBe('rejected');
      expect((await getPet(t, owner.token, petId)).json().name).toBe('Мурка-2');
    });
  });

  describe('REQ-F-029 одночасний розгляд пропозиції', () => {
    it('AC-F-029 / BDD-017: після схвалення друге рішення — 409 з актуальним станом, без перезапису', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      expect((await approveProposal(t, admin.token, petId, id)).statusCode).toBe(200);
      const second = await rejectProposal(t, vet.token, petId, id, 'Запізно.');
      expect(second.statusCode).toBe(409);
      assertContractResponse('decidePetChangeProposal', second);
      expect(second.json()).toMatchObject({ id, decision: 'approved' });
      expect(second.json()).not.toHaveProperty('rejectionReason');
      expect((await getPet(t, owner.token, petId)).json().name).toBe('Мурзик');
    });

    it('AC-F-029: після відхилення друге рішення — 409 з відхиленням і причиною першого працівника', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      expect((await rejectProposal(t, vet.token, petId, id, 'Дані перевірено раніше.')).statusCode).toBe(200);
      const second = await approveProposal(t, admin.token, petId, id);
      expect(second.statusCode).toBe(409);
      expect(second.json()).toMatchObject({ id, decision: 'rejected', rejectionReason: 'Дані перевірено раніше.' });
      expect((await getPet(t, owner.token, petId)).json().name).toBe('Мурка');
    });

    it('AC-F-029 / BDD-017: одночасні схвалення й відхилення — рівно одне рішення, другий запит не перезаписує', async () => {
      for (let round = 0; round < 6; round += 1) {
        const pet = await seedConfirmedPet(t, admin.token, owner.id, { name: `Мурка-${round}` });
        const id = await seedProposal(t, owner.token, pet, { name: `Нова-${round}` });
        const [approval, rejection] = await Promise.all([approveProposal(t, admin.token, pet, id), rejectProposal(t, vet.token, pet, id, 'Не підходить.')]);
        expect([approval.statusCode, rejection.statusCode].sort(), `раунд ${round}`).toEqual([200, 409]);
        assertContractResponse('decidePetChangeProposal', approval);
        assertContractResponse('decidePetChangeProposal', rejection);
        const winner = approval.statusCode === 200 ? 'approved' : 'rejected';
        const state = (await getProposal(t, admin.token, pet, id)).json();
        expect(state.decision).toBe(winner);
        // Програв рішення отримує актуальний стан, а не власне.
        expect((approval.statusCode === 409 ? approval : rejection).json().decision).toBe(winner);
        const current = (await getPet(t, admin.token, pet)).json();
        expect(current.name).toBe(winner === 'approved' ? `Нова-${round}` : `Мурка-${round}`);
        expect(current.needsChangeReview).toBe(false);
        if (winner === 'approved') expect(state).not.toHaveProperty('rejectionReason');
      }
    });

    it('AC-F-029: два одночасних схвалення дають одне рішення', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      const results = await Promise.all([approveProposal(t, admin.token, petId, id), approveProposal(t, vet.token, petId, id)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      expect(results.every((r) => r.json().decision === 'approved')).toBe(true);
    });
  });

  describe('REQ-F-080 перегляд, зміна та відкликання пропозиції', () => {
    it('AC-F-080: автор змінює нерозглянуту пропозицію; чинні дані не змінюються', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      const res = await editProposal(t, owner.token, petId, id, { name: 'Мурчик', passportNumber: 'UA-4' });
      expect(res.statusCode).toBe(200);
      assertContractResponse('updatePetChangeProposal', res);
      expect(res.json()).toMatchObject({ id, proposedData: { name: 'Мурчик', passportNumber: 'UA-4' } });
      expect(res.json().proposedData).not.toHaveProperty('breed');
      const pet = (await getPet(t, owner.token, petId)).json();
      expect(pet).toMatchObject({ name: 'Мурка', needsChangeReview: true });
      expect((await listProposals(t, admin.token, petId)).json().items).toHaveLength(1);
    });

    it('AC-F-080: змінена пропозиція проходить валідацію; некоректна (порожня, майбутня дата) відхиляється й не міняє попередню', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      for (const proposedData of [{}, { name: '' }, { birthDate: '2026-12-22' }, { breed: 'x', breedUnknown: true }]) {
        const res = await editProposal(t, owner.token, petId, id, proposedData);
        expect(res.statusCode, JSON.stringify(proposedData)).toBe(400);
        assertContractResponse('updatePetChangeProposal', res);
      }
      expect((await getProposal(t, owner.token, petId, id)).json().proposedData).toEqual({ name: 'Мурзик' });
    });

    it('AC-F-080: інший клієнт і працівник не змінюють і не відкликають чужу пропозицію (403); без сеансу — 401', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      for (const actor of [other.token, admin.token, vet.token]) {
        const edit = await editProposal(t, actor, petId, id, { name: 'Чуже' });
        expect(edit.statusCode).toBe(403);
        assertContractResponse('updatePetChangeProposal', edit);
        const drop = await withdrawProposal(t, actor, petId, id);
        expect(drop.statusCode).toBe(403);
        assertContractResponse('withdrawPetChangeProposal', drop);
      }
      expect((await editProposal(t, undefined, petId, id, { name: 'Анонім' })).statusCode).toBe(401);
      expect((await withdrawProposal(t, undefined, petId, id)).statusCode).toBe(401);
      expect((await getProposal(t, owner.token, petId, id)).json().proposedData).toEqual({ name: 'Мурзик' });
    });

    it('AC-F-080 / BDD-057: відкликання видаляє пропозицію й знімає позначку потреби перевірки; можна подати нову', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      const res = await withdrawProposal(t, owner.token, petId, id);
      expect(res.statusCode).toBe(204);
      assertContractResponse('withdrawPetChangeProposal', res);
      const pet = (await getPet(t, owner.token, petId)).json();
      expect(pet).toMatchObject({ name: 'Мурка', needsChangeReview: false, changeProposals: [] });
      expect((await getProposal(t, owner.token, petId, id)).statusCode).toBe(404);
      expect((await listProposals(t, admin.token, petId)).json().items).toEqual([]);
      expect((await submitProposal(t, owner.token, petId, { name: 'Мурчик' })).statusCode).toBe(201);
    });

    it('AC-F-080 / BDD-057: після рішення працівника зміна й відкликання — 409 з актуальним станом; пропозиція не змінюється', async () => {
      const approvedId = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      expect((await approveProposal(t, vet.token, petId, approvedId)).statusCode).toBe(200);
      const edit = await editProposal(t, owner.token, petId, approvedId, { name: 'Інше' });
      expect(edit.statusCode).toBe(409);
      assertContractResponse('updatePetChangeProposal', edit);
      expect(edit.json()).toMatchObject({ id: approvedId, decision: 'approved', proposedData: { name: 'Мурзик' } });
      const drop = await withdrawProposal(t, owner.token, petId, approvedId);
      expect(drop.statusCode).toBe(409);
      assertContractResponse('withdrawPetChangeProposal', drop);
      expect(drop.json()).toMatchObject({ decision: 'approved' });
      const rejectedId = await seedProposal(t, owner.token, petId, { species: 'кіт' });
      await rejectProposal(t, admin.token, petId, rejectedId, 'Не підтверджено.');
      const dropRejected = await withdrawProposal(t, owner.token, petId, rejectedId);
      expect(dropRejected.statusCode).toBe(409);
      expect(dropRejected.json()).toMatchObject({ decision: 'rejected', rejectionReason: 'Не підтверджено.' });
      expect((await getProposal(t, owner.token, petId, rejectedId)).statusCode).toBe(200);
    });

    it('AC-F-080: перегляд — для автора й працівників; чужий клієнт — 403, без сеансу — 401, неіснуючі — 404', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      for (const call of [() => listProposals(t, other.token, petId), () => getProposal(t, other.token, petId, id)]) {
        expect((await call()).statusCode).toBe(403);
      }
      assertContractResponse('listPetChangeProposals', await listProposals(t, other.token, petId));
      assertContractResponse('getPetChangeProposal', await getProposal(t, other.token, petId, id));
      const anonymous = await listProposals(t, undefined, petId);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('listPetChangeProposals', anonymous);
      expect((await getProposal(t, undefined, petId, id)).statusCode).toBe(401);
      for (const missing of [await listProposals(t, admin.token, MISSING), await getProposal(t, admin.token, petId, MISSING), await editProposal(t, owner.token, petId, MISSING, { name: 'x' }), await withdrawProposal(t, owner.token, petId, MISSING)]) {
        expect(missing.statusCode).toBe(404);
      }
      assertContractResponse('getPetChangeProposal', await getProposal(t, admin.token, petId, MISSING));
    });

    it('AC-F-080 / REQ-NF-015: підстановка — пропозиція іншої картки недоступна ні автору, ні працівнику (404)', async () => {
      const id = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      const otherPet = await seedConfirmedPet(t, admin.token, other.id, { name: 'Бобик' });
      expect((await getProposal(t, other.token, otherPet, id)).statusCode).toBe(404);
      expect((await getProposal(t, admin.token, otherPet, id)).statusCode).toBe(404);
      expect((await editProposal(t, owner.token, otherPet, id, { name: 'x' })).statusCode).toBe(403);
      expect((await withdrawProposal(t, owner.token, otherPet, id)).statusCode).toBe(403);
      expect((await getProposal(t, owner.token, petId, id)).json().proposedData).toEqual({ name: 'Мурзик' });
    });

    it('AC-F-080 / AC-F-029: одночасні відкликання автором і рішення працівника — зберігається лише перша дія', async () => {
      for (let round = 0; round < 6; round += 1) {
        const pet = await seedConfirmedPet(t, admin.token, owner.id, { name: `Мурка-${round}` });
        const id = await seedProposal(t, owner.token, pet, { name: `Нова-${round}` });
        const [drop, decision] = await Promise.all([withdrawProposal(t, owner.token, pet, id), rejectProposal(t, vet.token, pet, id, 'Не підходить.')]);
        const winner = drop.statusCode === 204 ? 'withdrawn' : 'decided';
        expect([drop.statusCode, decision.statusCode].filter((s) => s === 204 || s === 200), `раунд ${round}`).toHaveLength(1);
        const list = (await listProposals(t, admin.token, pet)).json().items;
        if (winner === 'withdrawn') {
          expect([404, 409]).toContain(decision.statusCode);
          expect(list).toEqual([]);
        } else {
          expect(drop.statusCode).toBe(409);
          expect(drop.json().decision).toBe('rejected');
          expect(list).toHaveLength(1);
        }
        expect((await getPet(t, admin.token, pet)).json().needsChangeReview).toBe(false);
      }
    });
  });
});
