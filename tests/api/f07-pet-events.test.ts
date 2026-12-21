import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, book, getAppointment, listAppointments, seedAppointment, seedSchedule } from '../support/appointments.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import { cancelRecommendation, clinicalOn, listPetRecommendations, seedRecommendation, setAppointmentStatus, waitingList } from '../support/care.ts';
import { createInvitedClient, getProfile, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { EVENTS, correctClosure, correctDeath, recordClosure, recordDeath, relogin, seedEvent, type EventKind } from '../support/events.ts';
import { listRecords, seedAnalysis } from '../support/medical.ts';
import { getPet, listProposals, patchPet, searchPets, seedConfirmedPet, seedProposal, seedUnconfirmedPet, submitProposal } from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, type StaffUser } from '../support/staff.ts';

const D0 = '2026-12-21';
const D1 = '2026-12-22';
const MISSING = '00000000-0000-4000-8000-000000000000';
// Місцевий час клініки взимку — UTC+2: 06:00Z = 08:00, 08:00Z = 10:00.
const BEFORE = '2026-12-21T06:00:00Z';
const NOW = '2026-12-21T08:00:00Z';
const KINDS: EventKind[] = ['death', 'closure'];

// Пакет F07 (#14), тести T02 (#5): смерть, припинення опіки, наслідки й виправлення.
describe('F07 позначки смерті та припинення опіки', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;
  let otherPetId: string;

  const pet = async (token: string, id = petId) => (await getPet(t, token, id)).json();
  const mine = (hm: string, over: Record<string, unknown> = {}, date = D0, forPet = petId) => ({ clientId: owner.id, petId: forPet, veterinarianId: vet.id, startsAt: at(date, hm), ...over });
  /** Переходить до 10:00 за Києвом і відновлює сеанси працівників. */
  const jumpToNow = async () => {
    t.clock.set(NOW);
    await relogin(t, admin, vet);
  };
  const waitingIds = async (): Promise<string[]> => ((await waitingList(t, admin.token)).json().items as { recommendationId: string }[]).map((r) => r.recommendationId);

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    t.clock.set(BEFORE);
    t.sms.reset();
    admin = await seedAdministrator(t);
    vet = await createActiveStaff(t, admin.token, 'vet.one', 'veterinarian');
    owner = await createInvitedClient(t, admin.token, '+380671234567');
    other = await createInvitedClient(t, admin.token, '+380501112233');
    petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
    otherPetId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Рекс' });
    await seedSchedule(t, admin.token, vet.id, D0);
    await seedSchedule(t, admin.token, vet.id, D1);
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-030 повноваження, дати й незалежність позначок', () => {
    it.each(KINDS)('AC-F-030: адміністратор і ветеринар фіксують подію (%s) з датою й часом; зберігаються дата, час, момент внесення й автор; позначка діє одразу', async (kind) => {
      await jumpToNow();
      for (const [actor, index] of [[admin, 0], [vet, 1]] as const) {
        const id = index === 0 ? petId : otherPetId;
        const res = await EVENTS[kind].record(t, actor.token, id, { eventDate: D0, eventTime: '09:00' });
        expect(res.statusCode).toBe(201);
        assertContractResponse(EVENTS[kind].operation, res);
        expect(res.json()).toMatchObject({ eventDate: D0, eventTime: '09:00', recordedBy: actor.id });
        expect(new Date(res.json().recordedAt).toISOString()).toBe('2026-12-21T08:00:00.000Z');
        expect(await pet(owner.token, id)).toMatchObject({ [EVENTS[kind].flag]: true });
      }
    });

    it.each(KINDS)('AC-F-030: за невідомого часу (%s) зберігається лише дата — час не вигадується', async (kind) => {
      const res = await EVENTS[kind].record(t, admin.token, petId, { eventDate: '2026-12-01' });
      expect(res.statusCode).toBe(201);
      assertContractResponse(EVENTS[kind].operation, res);
      expect(res.json().eventDate).toBe('2026-12-01');
      expect(res.json()).not.toHaveProperty('eventTime');
    });

    it('AC-F-030: смерть і припинення опіки — незалежні відомості: одна позначка не встановлює й не змінює другу', async () => {
      await seedEvent(t, 'death', admin.token, petId, { eventDate: '2026-12-01' });
      expect(await pet(owner.token)).toMatchObject({ deceased: true, ownershipClosed: false });
      await seedEvent(t, 'closure', vet.token, petId, { eventDate: '2026-12-10', eventTime: '10:20' });
      expect(await pet(owner.token)).toMatchObject({ deceased: true, ownershipClosed: true });
      const other2 = await pet(owner.token, otherPetId);
      expect(other2).toMatchObject({ deceased: false, ownershipClosed: false });
    });

    it.each(KINDS)('AC-F-030: клієнт позначки (%s) не встановлює (403); без сеансу — 401; невідома тварина — 404', async (kind) => {
      const res = await EVENTS[kind].record(t, owner.token, petId, { eventDate: '2026-12-01' });
      expect(res.statusCode).toBe(403);
      assertContractResponse(EVENTS[kind].operation, res);
      const anonymous = await EVENTS[kind].record(t, undefined, petId, { eventDate: '2026-12-01' });
      expect(anonymous.statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const unknown = await EVENTS[kind].record(t, admin.token, id, { eventDate: '2026-12-01' });
        expect(unknown.statusCode, id).toBe(404);
        assertContractResponse(EVENTS[kind].operation, unknown);
      }
      expect(await pet(owner.token)).toMatchObject({ deceased: false, ownershipClosed: false });
    });

    it.each(KINDS)('AC-F-030 / BDD-018: майбутні дата/час і майбутня дата без часу (%s) відхиляються (400); позначка не встановлюється', async (kind) => {
      await jumpToNow();
      const futures = [
        { eventDate: D1 },
        { eventDate: D1, eventTime: '09:00' },
        { eventDate: D0, eventTime: '10:01' },
        { eventDate: '2027-01-01', eventTime: '00:00' },
      ];
      for (const body of futures) {
        const res = await EVENTS[kind].record(t, admin.token, petId, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        assertContractResponse(EVENTS[kind].operation, res);
      }
      expect((await pet(owner.token))[EVENTS[kind].flag]).toBe(false);
    });

    it.each(KINDS)('AC-F-030: подія на поточний момент і лише з поточною датою приймається (%s); давність не обмежена', async (kind) => {
      await jumpToNow();
      expect((await EVENTS[kind].record(t, admin.token, petId, { eventDate: D0, eventTime: '10:00' })).statusCode).toBe(201);
      expect((await EVENTS[kind].record(t, admin.token, otherPetId, { eventDate: D0 })).statusCode).toBe(201);
      const old = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Старий' });
      expect((await EVENTS[kind].record(t, admin.token, old, { eventDate: '1990-01-01', eventTime: '08:15' })).statusCode).toBe(201);
    });

    it.each([
      ['недійсна дата', { eventDate: '2026-02-30' }],
      ['дата не у форматі РРРР-ММ-ДД', { eventDate: '01.12.2026' }],
      ['година 24:00', { eventDate: '2026-12-01', eventTime: '24:00' }],
      ['час без нуля', { eventDate: '2026-12-01', eventTime: '9:05' }],
      ['без дати', { eventTime: '09:00' }],
    ])('AC-F-030: %s відхиляється (400)', async (_name, body) => {
      const res = await recordDeath(t, admin.token, petId, body);
      expect(res.statusCode).toBe(400);
      assertContractResponse('recordPetDeath', res);
    });

    it('REQ-NF-003: неіснуючий (перехід на літній час) і неоднозначний (перехід на зимовий) місцевий час відхиляється без зсуву', async () => {
      t.clock.set('2027-04-05T08:00:00Z');
      await relogin(t, admin);
      const gap = await recordDeath(t, admin.token, petId, { eventDate: '2027-03-28', eventTime: '03:30' });
      expect(gap.statusCode).toBe(400);
      const overlap = await recordClosure(t, admin.token, petId, { eventDate: '2026-10-25', eventTime: '03:30' });
      expect(overlap.statusCode).toBe(400);
      expect(await pet(admin.token)).toMatchObject({ deceased: false, ownershipClosed: false });
    });

    it.each(KINDS)('AC-F-030: позначка (%s) видима в пошуку тварин працівником', async (kind) => {
      await seedEvent(t, kind, admin.token, petId, { eventDate: '2026-12-01' });
      const res = await searchPets(t, admin.token, 'namePart=Мур');
      expect(res.statusCode).toBe(200);
      expect(res.json().items[0]).toMatchObject({ id: petId, [EVENTS[kind].flag]: true });
    });
  });

  describe('REQ-F-031, REQ-F-032 наслідки події', () => {
    let recId: string;
    let proposalId: string;
    let appts: { nine: string; ten: string; eleven: string };

    beforeEach(async () => {
      appts = {
        nine: await seedAppointment(t, owner.token, mine('09:00')),
        ten: await seedAppointment(t, owner.token, mine('10:00')),
        eleven: await seedAppointment(t, owner.token, mine('11:00')),
      };
      recId = (await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-12-30'))).id;
      proposalId = await seedProposal(t, owner.token, petId, { name: 'Мурзик' });
      await jumpToNow();
    });

    it.each(KINDS)('AC-F-032 / BDD-018: подія (%s) о 09:00, внесена о 10:00: прийом на 11:00 скасовано з видимою клієнту причиною; на 10:00 і 09:00 не змінюються', async (kind) => {
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      const eleven = (await getAppointment(t, owner.token, appts.eleven)).json();
      expect(eleven.status).toBe('Скасований');
      expect(eleven.cancellationReason).toEqual(expect.stringMatching(/\S/));
      for (const id of [appts.nine, appts.ten]) expect((await getAppointment(t, owner.token, id)).json().status, id).toBe('Підтверджено');
    });

    it.each(KINDS)('AC-F-032: проведений прийом (%s) не змінюється; почався раніше — лишається', async (kind) => {
      await setAppointmentStatus(appts.nine, 'Проведений');
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      expect((await getAppointment(t, owner.token, appts.nine)).json().status).toBe('Проведений');
    });

    it.each(KINDS)('AC-F-032: автоматично скасовуються всі майбутні підтверджені прийоми цієї тварини (%s) — і наступних днів; прийоми іншої тварини лишаються', async (kind) => {
      const tomorrow = await seedAppointment(t, owner.token, mine('09:00', {}, D1));
      t.clock.set(BEFORE);
      const otherAppt = await seedAppointment(t, owner.token, mine('12:00', {}, D0, otherPetId));
      await jumpToNow();
      await seedEvent(t, kind, vet.token, petId, { eventDate: D0, eventTime: '09:00' });
      expect((await getAppointment(t, owner.token, tomorrow)).json().status).toBe('Скасований');
      expect((await getAppointment(t, owner.token, otherAppt)).json().status).toBe('Підтверджено');
    });

    it.each(KINDS)('AC-F-032: рекомендація (%s) лишається в історії, але не показується у списку очікування', async (kind) => {
      expect(await waitingIds()).toEqual([recId]);
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      expect(await waitingIds()).toEqual([]);
      const items = (await listPetRecommendations(t, owner.token, petId)).json().items as { id: string; canceled: boolean }[];
      expect(items).toEqual([expect.objectContaining({ id: recId, canceled: false })]);
    });

    it.each(KINDS)('AC-F-031 / BDD-018: після події (%s) нова пропозиція відхиляється (409), нерозглянута — відхилена з причиною, історія збережена', async (kind) => {
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      const created = await submitProposal(t, owner.token, petId, { name: 'Барсик' });
      expect(created.statusCode).toBe(409);
      assertContractResponse('createPetChangeProposal', created);
      const list = (await listProposals(t, owner.token, petId)).json().items as { id: string; decision?: string; rejectionReason?: string }[];
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: proposalId, decision: 'rejected' });
      expect(list[0]?.rejectionReason).toEqual(expect.stringMatching(/\S/));
      expect((await pet(owner.token)).needsChangeReview).toBe(false);
    });

    it.each(KINDS)('AC-F-031: після події (%s) клієнт і адміністратор нових прийомів не створюють (409), перегляд картки, історії й профілю зберігається', async (kind) => {
      const record = await seedAnalysis(t, vet.token, petId);
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      for (const token of [owner.token, admin.token]) {
        const res = await book(t, token, mine('15:00', {}, D0, petId));
        expect(res.statusCode).toBe(409);
        assertContractResponse('createAppointment', res);
      }
      expect((await getPet(t, owner.token, petId)).statusCode).toBe(200);
      const records = await listRecords(t, owner.token, petId);
      expect(records.statusCode).toBe(200);
      expect((records.json().items as { id: string }[]).map((r) => r.id)).toContain(record.id);
      expect((await getProfile(t, owner.token, owner.id)).statusCode).toBe(200);
      expect(((await listAppointments(t, owner.token, `petId=${petId}`)).json().items as unknown[]).length).toBe(3);
    });

    it.each(KINDS)('AC-F-031 / BDD-018: непідтверджена картка після події (%s) — пряме редагування клієнтом відхиляється (403), перегляд зберігається', async (kind) => {
      const unconfirmed = await seedUnconfirmedPet(t, owner.token, { name: 'Новачок' });
      const before = await patchPet(t, owner.token, unconfirmed, { name: 'Новачок-2' });
      expect(before.statusCode, before.body).toBe(200);
      await seedEvent(t, kind, admin.token, unconfirmed, { eventDate: D0, eventTime: '09:00' });
      const after = await patchPet(t, owner.token, unconfirmed, { name: 'Новачок-3' });
      expect(after.statusCode).toBe(403);
      assertContractResponse('updateUnconfirmedPet', after);
      const view = await getPet(t, owner.token, unconfirmed);
      expect(view.statusCode).toBe(200);
      expect(view.json().name).toBe('Новачок-2');
    });
  });

  describe('BDD-019 гонка між записом і позначкою події', () => {
    it.each(KINDS)('AC-F-032: подія (%s) після запису скасовує його; запис після події відхиляється — у двох окремих прогонах', async (kind) => {
      await seedSchedule(t, admin.token, vet.id, '2026-12-23');
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-12-30'));
      const first = await book(t, owner.token, mine('10:00', { extra: { recommendationId: rec.id } }, '2026-12-23'));
      expect(first.statusCode).toBe(201);
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0 });
      expect((await getAppointment(t, owner.token, first.json().id)).json().status).toBe('Скасований');
      const second = await book(t, owner.token, mine('11:00', { extra: { recommendationId: rec.id } }, '2026-12-23'));
      expect(second.statusCode).toBe(409);
      expect(await waitingIds()).toEqual([]);
    });

    it.each(KINDS)('AC-F-032 / BDD-019: паралельні запис і фіксація події (%s) дають узгоджений стан — чинного майбутнього прийому немає, рекомендація не очікує запису', async (kind) => {
      await seedSchedule(t, admin.token, vet.id, '2026-12-23');
      for (let round = 0; round < 6; round += 1) {
        const target = await seedConfirmedPet(t, admin.token, owner.id, { name: `Гонка-${round}` });
        const rec = await seedRecommendation(t, vet.token, clinicalOn(target, '2026-12-30'));
        const [booking, event] = await Promise.all([
          book(t, owner.token, mine('09:00', { petId: target, extra: { recommendationId: rec.id } }, '2026-12-23', target)),
          EVENTS[kind].record(t, admin.token, target, { eventDate: D0 }),
        ]);
        expect(event.statusCode, `round ${round}`).toBe(201);
        expect([201, 409], `round ${round}: ${booking.body}`).toContain(booking.statusCode);
        const stored = (await listAppointments(t, admin.token, `petId=${target}`)).json().items as { status: string }[];
        expect(stored.filter((a) => a.status === 'Підтверджено'), `round ${round}`).toEqual([]);
        expect(await waitingIds(), `round ${round}`).not.toContain(rec.id);
        if (booking.statusCode === 201) expect(stored.map((a) => a.status)).toEqual(['Скасований']);
      }
    });
  });

  describe('REQ-F-033 виправлення позначок', () => {
    let recId: string;
    let futureAppt: string;

    beforeEach(async () => {
      await seedSchedule(t, admin.token, vet.id, '2026-12-23');
      recId = (await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-12-01'))).id;
      futureAppt = await seedAppointment(t, owner.token, mine('10:00', {}, '2026-12-23'));
      await jumpToNow();
    });

    it('AC-F-033 / BDD-020: виправлення смерті зберігає причину й історію; припинення опіки не змінюється, запис усе ще заборонений; після виправлення й опіки — допустимі рекомендації повертаються, скасований прийом не відновлюється', async () => {
      await seedEvent(t, 'death', admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      await seedEvent(t, 'closure', admin.token, petId, { eventDate: D0, eventTime: '09:30' });
      expect((await getAppointment(t, owner.token, futureAppt)).json().status).toBe('Скасований');

      const first = await correctDeath(t, vet.token, petId, { corrected: true, reason: 'Помилково внесено смерть' });
      expect(first.statusCode).toBe(200);
      assertContractResponse('correctPetDeath', first);
      expect(first.json().correctionHistory).toEqual([expect.objectContaining({ reason: 'Помилково внесено смерть', correctedBy: vet.id })]);
      expect(new Date(first.json().correctionHistory[0].correctedAt).toISOString()).toBe('2026-12-21T08:00:00.000Z');
      expect(await pet(owner.token)).toMatchObject({ deceased: false, ownershipClosed: true });
      expect((await book(t, owner.token, mine('11:00', {}, '2026-12-23'))).statusCode).toBe(409);
      expect(await waitingIds()).toEqual([]);

      const second = await correctClosure(t, admin.token, petId, { corrected: true, reason: 'Опіку не припинено' });
      expect(second.statusCode).toBe(200);
      assertContractResponse('correctOwnershipClosure', second);
      expect(await pet(owner.token)).toMatchObject({ deceased: false, ownershipClosed: false });
      expect(await waitingIds()).toEqual([recId]);
      expect((await getAppointment(t, owner.token, futureAppt)).json().status).toBe('Скасований');
      expect((await book(t, owner.token, mine('11:00', {}, '2026-12-23'))).statusCode).toBe(201);
    });

    it.each(KINDS)('AC-F-033: виправлення (%s) не змінює іншу позначку; обидві історії незалежні', async (kind) => {
      await seedEvent(t, 'death', admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      await seedEvent(t, 'closure', admin.token, petId, { eventDate: D0, eventTime: '09:30' });
      const res = await EVENTS[kind].correct(t, admin.token, petId, { corrected: true, reason: 'Помилка' });
      expect(res.statusCode).toBe(200);
      const view = await pet(owner.token);
      expect(view[EVENTS[kind].flag]).toBe(false);
      expect(view[kind === 'death' ? 'ownershipClosed' : 'deceased']).toBe(true);
    });

    it.each(KINDS)('AC-F-033: після виправлення (%s) клієнт знову подає пропозиції, а нові записи дозволені', async (kind) => {
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      expect((await submitProposal(t, owner.token, petId, { name: 'Барсик' })).statusCode).toBe(409);
      expect((await EVENTS[kind].correct(t, admin.token, petId, { corrected: true, reason: 'Помилка' })).statusCode).toBe(200);
      expect((await submitProposal(t, owner.token, petId, { name: 'Барсик' })).statusCode).toBe(201);
      expect((await book(t, owner.token, mine('11:00', {}, '2026-12-23'))).statusCode).toBe(201);
    });

    it('AC-F-033: скасована рекомендація після виправлення в список не повертається', async () => {
      const canceledRec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-12-02'));
      expect((await cancelRecommendation(t, vet.token, canceledRec.id)).statusCode).toBe(200);
      await seedEvent(t, 'death', admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      expect((await correctDeath(t, admin.token, petId, { corrected: true, reason: 'Помилка' })).statusCode).toBe(200);
      expect(await waitingIds()).toEqual([recId]);
    });

    it.each(KINDS)('AC-F-033: виправлення (%s) без причини (відсутня, порожня) відхиляється (400); позначка діє', async (kind) => {
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      for (const body of [{ corrected: true }, { corrected: true, reason: '' }]) {
        const res = await EVENTS[kind].correct(t, admin.token, petId, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        assertContractResponse(EVENTS[kind].correction, res);
      }
      expect((await pet(owner.token))[EVENTS[kind].flag]).toBe(true);
    });

    it.each(KINDS)('AC-F-033: клієнт виправлення (%s) не виконує (403); без сеансу — 401; невідома тварина — 404', async (kind) => {
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      const byClient = await EVENTS[kind].correct(t, owner.token, petId, { corrected: true, reason: 'Спроба' });
      expect(byClient.statusCode).toBe(403);
      assertContractResponse(EVENTS[kind].correction, byClient);
      expect((await EVENTS[kind].correct(t, undefined, petId, { corrected: true, reason: 'Спроба' })).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await EVENTS[kind].correct(t, admin.token, id, { corrected: true, reason: 'Спроба' });
        expect(res.statusCode, id).toBe(404);
        assertContractResponse(EVENTS[kind].correction, res);
      }
      expect((await pet(owner.token))[EVENTS[kind].flag]).toBe(true);
    });

    it.each(KINDS)('AC-F-033: чужий клієнт нічого не змінює; іншу тварину виправлення (%s) не зачіпає', async (kind) => {
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      await seedEvent(t, kind, admin.token, otherPetId, { eventDate: D0, eventTime: '09:00' });
      expect((await EVENTS[kind].correct(t, admin.token, petId, { corrected: true, reason: 'Помилка' })).statusCode).toBe(200);
      expect((await pet(owner.token, otherPetId))[EVENTS[kind].flag]).toBe(true);
      expect((await EVENTS[kind].correct(t, other.token, otherPetId, { corrected: true, reason: 'Спроба' })).statusCode).toBe(403);
    });
  });
  describe('REQ-F-030, REQ-F-033 повторні дії не дублюють подій і не втрачають історію', () => {
    beforeEach(jumpToNow);

    it.each(KINDS)('AC-F-030: повторне внесення діючої позначки (%s) повертає ту саму подію без дублювання — початкові дата, час і автор лишаються', async (kind) => {
      const first = await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      t.clock.advance({ minutes: 5 });
      const again = await EVENTS[kind].record(t, vet.token, petId, { eventDate: '2026-12-20', eventTime: '08:00' });
      expect(again.statusCode).toBe(201);
      assertContractResponse(EVENTS[kind].operation, again);
      expect(again.json()).toMatchObject({ id: first.id, eventDate: D0, eventTime: '09:00', recordedBy: admin.id, recordedAt: first.recordedAt });
      const fixed = await EVENTS[kind].correct(t, admin.token, petId, { corrected: true, reason: 'Помилка' });
      expect(fixed.json().correctionHistory).toHaveLength(1);
    });

    it.each(KINDS)('AC-F-033: після виправлення (%s) нове внесення створює нову подію, а історія виправлення першої зберігається; повторне виправлення нічого не змінює', async (kind) => {
      const first = await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      const fixed = await EVENTS[kind].correct(t, admin.token, petId, { corrected: true, reason: 'Помилка' });
      expect(fixed.statusCode).toBe(200);
      t.clock.advance({ minutes: 5 });
      const repeat = await EVENTS[kind].correct(t, vet.token, petId, { corrected: true, reason: 'Ще раз' });
      expect(repeat.statusCode).toBe(200);
      expect(repeat.json()).toMatchObject({ id: first.id });
      expect(repeat.json().correctionHistory).toEqual([expect.objectContaining({ reason: 'Помилка', correctedBy: admin.id })]);
      const second = await seedEvent(t, kind, vet.token, petId, { eventDate: D0, eventTime: '09:30' });
      expect(second.id).not.toBe(first.id);
      expect(second.correctionHistory ?? []).toEqual([]);
      const again = await EVENTS[kind].correct(t, admin.token, petId, { corrected: true, reason: 'Знову помилка' });
      expect(again.json()).toMatchObject({ id: second.id });
      expect(again.json().correctionHistory).toHaveLength(1);
    });

    it.each(KINDS)('AC-F-033: виправлення (%s) без жодної внесеної позначки — 404; «corrected: false» не знімає позначку (400)', async (kind) => {
      const none = await EVENTS[kind].correct(t, admin.token, petId, { corrected: true, reason: 'Помилка' });
      expect(none.statusCode).toBe(404);
      assertContractResponse(EVENTS[kind].correction, none);
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: '09:00' });
      const keep = await EVENTS[kind].correct(t, admin.token, petId, { corrected: false, reason: 'Помилка' });
      expect(keep.statusCode).toBe(400);
      expect((await pet(owner.token))[EVENTS[kind].flag]).toBe(true);
    });

    it.each(KINDS)('AC-F-030: паралельні внесення однієї позначки (%s) дають одну подію', async (kind) => {
      const results = await Promise.all([0, 1, 2, 3].map(() => EVENTS[kind].record(t, admin.token, petId, { eventDate: D0, eventTime: '09:00' })));
      expect(results.map((r) => r.statusCode)).toEqual([201, 201, 201, 201]);
      expect(new Set(results.map((r) => r.json().id)).size).toBe(1);
    });
  });
});
