import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, book, ms, cancel, deleteAppointment, deleteSchedule, getAppointment, reschedule, seedAppointment, seedSchedule } from '../support/appointments.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import { cancelRecommendation, clinicalOn, seedRecommendation, setAppointmentStatus, waitingList } from '../support/care.ts';
import { createInvitedClient, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { EVENTS, changeStatus, relogin, seedEvent, type EventKind } from '../support/events.ts';
import { seedDescription } from '../support/medical.ts';
import { seedConfirmedPet } from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, setBlocked, type StaffUser } from '../support/staff.ts';

const D0 = '2026-12-21';
const D1 = '2026-12-22';
const MISSING = '00000000-0000-4000-8000-000000000000';
// Зимою місцевий час клініки — UTC+2: 06:00Z = 08:00; 07:30Z = 09:30 (прийом о 09:00 уже почався).
const BEFORE = '2026-12-21T06:00:00Z';
const STARTED = '2026-12-21T07:30:00Z';
const RESTORE = { status: 'Підтверджено', reason: 'Статус змінено помилково' };

type HistoryEntry = { previousStatus: string; newStatus: string; changedBy: string; changedAt: string; reason?: string };

// Пакет F08 (#15), тести T03 (#6): проведення, неявка, скасування після початку, виправлення статусів і відновлення.
describe('F08 статуси прийому', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let vet2: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;
  let otherPetId: string;
  let apptId: string;

  const view = async (token: string, id = apptId) => (await getAppointment(t, token, id)).json();
  const history = async (id = apptId): Promise<HistoryEntry[]> => (await view(admin.token, id)).statusHistory ?? [];
  const waitingIds = async (): Promise<string[]> => ((await waitingList(t, admin.token)).json().items as { recommendationId: string }[]).map((r) => r.recommendationId);
  const mine = (hm: string, date = D0, over: Record<string, unknown> = {}) => ({ clientId: owner.id, petId, veterinarianId: vet.id, startsAt: at(date, hm), ...over });
  /** Час після початку прийому о 09:00; сеанси працівників відновлюються. */
  const started = async () => {
    t.clock.set(STARTED);
    await relogin(t, admin, vet, vet2);
  };
  /** Прийом на завтра, скасований адміністратором до початку. */
  const futureCancelled = async (hm = '10:00', extra: Record<string, unknown> = {}) => {
    const id = await seedAppointment(t, owner.token, { ...mine(hm, D1), extra });
    expect((await cancel(t, admin.token, id)).statusCode).toBe(200);
    return id;
  };
  const listAppointmentsFor = async (forPet: string): Promise<{ id: string; startsAt: string }[]> =>
    (await (await import('../support/appointments.ts')).listAppointments(t, admin.token, `petId=${forPet}`)).json().items;
  const seedDescriptionStatus = async (token: string, id: string): Promise<number> =>
    (await (await import('../support/medical.ts')).createAppointmentRecord(t, token, id, { reasonForVisit: 'Вялість', examinationResults: 'Огляд' })).statusCode;
  const restore = (id: string, token = admin.token, body: Record<string, unknown> = RESTORE) => changeStatus(t, token, id, body);

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    t.clock.set(BEFORE);
    t.sms.reset();
    admin = await seedAdministrator(t);
    vet = await createActiveStaff(t, admin.token, 'vet.one', 'veterinarian');
    vet2 = await createActiveStaff(t, admin.token, 'vet.two', 'veterinarian');
    owner = await createInvitedClient(t, admin.token, '+380671234567');
    other = await createInvitedClient(t, admin.token, '+380501112233');
    petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
    otherPetId = await seedConfirmedPet(t, admin.token, other.id, { name: 'Бобик' });
    for (const v of [vet, vet2]) {
      await seedSchedule(t, admin.token, v.id, D0);
      await seedSchedule(t, admin.token, v.id, D1);
    }
    apptId = await seedAppointment(t, owner.token, mine('09:00'));
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-046 проведення прийому', () => {
    it('AC-F-046 / BDD-031: до початку «Проведений» відхиляється (409), навіть за збереженого опису', async () => {
      await seedDescription(t, vet.token, apptId);
      const res = await changeStatus(t, vet.token, apptId, { status: 'Проведений' });
      expect(res.statusCode).toBe(409);
      assertContractResponse('changeAppointmentStatus', res);
      expect((await view(owner.token)).status).toBe('Підтверджено');
    });

    it('AC-F-046 / BDD-031: після початку без опису — 409; збереження опису статус не змінює; окрема дія призначеного лікаря дає «Проведений» із записом в історії', async () => {
      await started();
      expect((await changeStatus(t, vet.token, apptId, { status: 'Проведений' })).statusCode).toBe(409);
      await seedDescription(t, vet.token, apptId);
      expect((await view(owner.token)).status).toBe('Підтверджено');
      const done = await changeStatus(t, vet.token, apptId, { status: 'Проведений' });
      expect(done.statusCode, done.body).toBe(200);
      assertContractResponse('changeAppointmentStatus', done);
      expect(done.json().status).toBe('Проведений');
      const [entry] = await history();
      expect(entry).toMatchObject({ previousStatus: 'Підтверджено', newStatus: 'Проведений', changedBy: vet.id });
      expect(new Date(entry?.changedAt as string).toISOString()).toBe('2026-12-21T07:30:00.000Z');
    });

    it('AC-F-046: «Проведений» виконує лише призначений лікар — інший ветеринар, адміністратор, клієнт (403); без сеансу — 401; невідомий прийом — 404', async () => {
      await seedDescription(t, vet.token, apptId);
      await started();
      for (const token of [vet2.token, admin.token, owner.token]) {
        const res = await changeStatus(t, token, apptId, { status: 'Проведений' });
        expect(res.statusCode).toBe(403);
        assertContractResponse('changeAppointmentStatus', res);
      }
      expect((await changeStatus(t, undefined, apptId, { status: 'Проведений' })).statusCode).toBe(401);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await changeStatus(t, vet.token, id, { status: 'Проведений' });
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('changeAppointmentStatus', res);
      }
      expect((await view(owner.token)).status).toBe('Підтверджено');
    });

    it.each(['Скасований', 'Неявка', 'Проведений'] as const)('AC-F-046: прийом у статусі «%s» знову не проводиться (409)', async (status) => {
      await seedDescription(t, vet.token, apptId);
      await started();
      await setAppointmentStatus(apptId, status);
      expect((await changeStatus(t, vet.token, apptId, { status: 'Проведений' })).statusCode).toBe(409);
      expect((await view(admin.token)).status).toBe(status);
    });
  });

  describe('REQ-F-047 неявка', () => {
    it('AC-F-047 / BDD-032: до початку «Неявка» відхиляється (409)', async () => {
      const res = await changeStatus(t, admin.token, apptId, { status: 'Неявка' });
      expect(res.statusCode).toBe(409);
      assertContractResponse('changeAppointmentStatus', res);
      expect((await view(admin.token)).status).toBe('Підтверджено');
    });

    it('AC-F-047 / BDD-032: після початку адміністратор ставить «Неявка» з записом в історії; рекомендація з минулою датою знову доступна для запису', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-09-01'));
      const linked = await seedAppointment(t, owner.token, { ...mine('10:00'), extra: { recommendationId: rec.id } });
      expect(await waitingIds()).toEqual([]);
      await started();
      t.clock.set('2026-12-21T08:30:00Z');
      await relogin(t, admin);
      const res = await changeStatus(t, admin.token, linked, { status: 'Неявка' });
      expect(res.statusCode, res.body).toBe(200);
      assertContractResponse('changeAppointmentStatus', res);
      expect(res.json().status).toBe('Неявка');
      expect(await waitingIds()).toEqual([rec.id]);
      expect(await history(linked)).toEqual([expect.objectContaining({ previousStatus: 'Підтверджено', newStatus: 'Неявка', changedBy: admin.id })]);
    });

    it('AC-F-047: неявка не повертає до списку скасовану рекомендацію та рекомендацію померлої тварини', async () => {
      const canceled = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-09-01'));
      const alive = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-09-02'));
      const first = await seedAppointment(t, owner.token, { ...mine('10:00'), extra: { recommendationId: canceled.id } });
      const second = await seedAppointment(t, owner.token, { ...mine('11:00'), extra: { recommendationId: alive.id } });
      await cancelRecommendation(t, vet.token, canceled.id);
      await started();
      t.clock.set('2026-12-21T09:30:00Z');
      await relogin(t, admin);
      await seedEvent(t, 'death', admin.token, petId, { eventDate: D0, eventTime: '09:10' });
      expect((await changeStatus(t, admin.token, first, { status: 'Неявка' })).statusCode).toBe(200);
      expect((await changeStatus(t, admin.token, second, { status: 'Неявка' })).statusCode).toBe(200);
      expect(await waitingIds()).toEqual([]);
    });

    it('AC-F-047: «Неявка» — лише адміністратор: ветеринар, клієнт (403); без сеансу — 401', async () => {
      await started();
      for (const token of [vet.token, owner.token]) {
        const res = await changeStatus(t, token, apptId, { status: 'Неявка' });
        expect(res.statusCode).toBe(403);
        assertContractResponse('changeAppointmentStatus', res);
      }
      expect((await changeStatus(t, undefined, apptId, { status: 'Неявка' })).statusCode).toBe(401);
      expect((await view(admin.token)).status).toBe('Підтверджено');
    });

    it.each(['Скасований', 'Неявка', 'Проведений'] as const)('AC-F-047: пряме переписування кінцевого статусу «%s» на «Неявка» відхиляється (409)', async (status) => {
      await started();
      await setAppointmentStatus(apptId, status);
      expect((await changeStatus(t, admin.token, apptId, { status: 'Неявка' })).statusCode).toBe(409);
      expect((await view(admin.token)).status).toBe(status);
    });
  });

  describe('REQ-F-048 скасування після початку з боку клініки', () => {
    it('AC-F-048 / BDD-030: адміністратор скасовує почався прийом із причиною — причина видима клієнту; пов’язана рекомендація повертається до списку; в історії є запис', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-12-30'));
      const linked = await seedAppointment(t, owner.token, { ...mine('10:00'), extra: { recommendationId: rec.id } });
      await started();
      t.clock.set('2026-12-21T08:30:00Z');
      await relogin(t, admin);
      const res = await changeStatus(t, admin.token, linked, { status: 'Скасований', reason: 'Лікар захворів' });
      expect(res.statusCode, res.body).toBe(200);
      assertContractResponse('changeAppointmentStatus', res);
      expect(res.json()).toMatchObject({ status: 'Скасований', cancellationReason: 'Лікар захворів' });
      expect((await view(owner.token, linked)).cancellationReason).toBe('Лікар захворів');
      expect(await waitingIds()).toEqual([rec.id]);
      expect(await history(linked)).toEqual([expect.objectContaining({ previousStatus: 'Підтверджено', newStatus: 'Скасований', changedBy: admin.id, reason: 'Лікар захворів' })]);
    });

    it('AC-F-048: без причини (відсутня, порожня) скасування після початку відхиляється (400)', async () => {
      await started();
      for (const body of [{ status: 'Скасований' }, { status: 'Скасований', reason: '' }]) {
        const res = await changeStatus(t, admin.token, apptId, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        assertContractResponse('changeAppointmentStatus', res);
      }
      expect((await view(admin.token)).status).toBe('Підтверджено');
    });

    it('AC-F-048 / BDD-030: ветеринар і клієнт скасувати після початку не можуть (403); клієнтське скасування й перенесення після початку — 409', async () => {
      await started();
      for (const token of [vet.token, owner.token]) {
        expect((await changeStatus(t, token, apptId, { status: 'Скасований', reason: 'Спроба' })).statusCode).toBe(403);
      }
      expect((await cancel(t, owner.token, apptId)).statusCode).toBe(409);
      expect((await reschedule(t, admin.token, apptId, vet.id, at(D1, '10:00'))).statusCode).toBe(409);
      expect((await view(admin.token)).status).toBe('Підтверджено');
    });

    it.each(['Проведений', 'Неявка', 'Скасований'] as const)('AC-F-048: прийом у кінцевому статусі «%s» після початку не скасовується (409)', async (status) => {
      await started();
      await setAppointmentStatus(apptId, status);
      expect((await changeStatus(t, admin.token, apptId, { status: 'Скасований', reason: 'Спроба' })).statusCode).toBe(409);
      expect((await view(admin.token)).status).toBe(status);
    });
  });

  describe('REQ-F-049 виправлення статусів', () => {
    it('AC-F-049: адміністратор виправляє «Скасований» до «Підтверджено»; історія має попередній і новий статус, автора, час і причину', async () => {
      const id = await futureCancelled();
      t.clock.advance({ minutes: 5 });
      const res = await restore(id);
      expect(res.statusCode, res.body).toBe(200);
      assertContractResponse('changeAppointmentStatus', res);
      expect(res.json().status).toBe('Підтверджено');
      const last = (await history(id)).at(-1) as HistoryEntry;
      expect(last).toMatchObject({ previousStatus: 'Скасований', newStatus: 'Підтверджено', changedBy: admin.id, reason: RESTORE.reason });
      expect(new Date(last.changedAt).toISOString()).toBe('2026-12-21T06:05:00.000Z');
    });

    it('AC-F-049: скасування до початку власником записується в історію статусів із автором', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00', D1));
      expect((await cancel(t, owner.token, id)).statusCode).toBe(200);
      expect(await history(id)).toEqual([expect.objectContaining({ previousStatus: 'Підтверджено', newStatus: 'Скасований', changedBy: owner.id })]);
    });

    it('AC-F-049 / BDD-034: адміністратор виправляє «Неявка» до «Підтверджено»; проведення після цього окремо встановлює лікар', async () => {
      await started();
      expect((await changeStatus(t, admin.token, apptId, { status: 'Неявка' })).statusCode).toBe(200);
      const res = await restore(apptId);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().status).toBe('Підтверджено');
      await seedDescription(t, vet.token, apptId);
      expect((await view(owner.token)).status).toBe('Підтверджено');
      expect((await changeStatus(t, vet.token, apptId, { status: 'Проведений' })).statusCode).toBe(200);
    });

    it('AC-F-049: без причини (відсутня, порожня) виправлення відхиляється (400)', async () => {
      const id = await futureCancelled();
      for (const body of [{ status: 'Підтверджено' }, { status: 'Підтверджено', reason: '' }]) {
        const res = await restore(id, admin.token, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        assertContractResponse('changeAppointmentStatus', res);
      }
      expect((await view(admin.token, id)).status).toBe('Скасований');
    });

    it('AC-F-049 / BDD-034: помилковий «Проведений» виправляє лише призначений лікар; рекомендація до списку не повертається', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-12-30'));
      const linked = await seedAppointment(t, owner.token, { ...mine('10:00'), extra: { recommendationId: rec.id } });
      await started();
      await setAppointmentStatus(linked, 'Проведений');
      for (const token of [admin.token, vet2.token, owner.token]) {
        const res = await restore(linked, token);
        expect(res.statusCode).toBe(403);
        assertContractResponse('changeAppointmentStatus', res);
      }
      const res = await restore(linked, vet.token);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().status).toBe('Підтверджено');
      expect(await waitingIds()).toEqual([]);
      expect((await history(linked)).at(-1)).toMatchObject({ previousStatus: 'Проведений', newStatus: 'Підтверджено', changedBy: vet.id, reason: RESTORE.reason });
    });

    it('AC-F-049: ветеринар не виправляє «Скасований» і «Неявка», клієнт не виправляє нічого (403); адміністратор не може встановити «Проведений» (403)', async () => {
      await started();
      for (const status of ['Скасований', 'Неявка'] as const) {
        await setAppointmentStatus(apptId, status);
        for (const token of [vet.token, owner.token]) expect((await restore(apptId, token)).statusCode, `${status}`).toBe(403);
      }
      await setAppointmentStatus(apptId, 'Підтверджено');
      expect((await changeStatus(t, admin.token, apptId, { status: 'Проведений' })).statusCode).toBe(403);
    });

    it('AC-F-049: історія зберігає кожну зміну по порядку з усіма реквізитами', async () => {
      await started();
      expect((await changeStatus(t, admin.token, apptId, { status: 'Неявка' })).statusCode).toBe(200);
      t.clock.advance({ minutes: 1 });
      expect((await restore(apptId)).statusCode).toBe(200);
      t.clock.advance({ minutes: 1 });
      expect((await changeStatus(t, admin.token, apptId, { status: 'Скасований', reason: 'Лікар захворів' })).statusCode).toBe(200);
      t.clock.advance({ minutes: 1 });
      expect((await restore(apptId)).statusCode).toBe(200);
      const entries = await history();
      expect(entries.map((e) => `${e.previousStatus}→${e.newStatus}`)).toEqual(['Підтверджено→Неявка', 'Неявка→Підтверджено', 'Підтверджено→Скасований', 'Скасований→Підтверджено']);
      for (const entry of entries) {
        expect(entry.changedBy).toBe(admin.id);
        expect(Number.isNaN(new Date(entry.changedAt).getTime())).toBe(false);
      }
      expect(entries.map((e) => e.reason).slice(1)).toEqual([RESTORE.reason, 'Лікар захворів', RESTORE.reason]);
    });

    it('AC-F-047, AC-F-049: пряме переписування кінцевого статусу іншим кінцевим не обходить правила виправлення (409)', async () => {
      await started();
      const transitions: [string, Record<string, unknown>][] = [
        ['Неявка', { status: 'Скасований', reason: 'Спроба' }],
        ['Скасований', { status: 'Неявка' }],
        ['Проведений', { status: 'Неявка' }],
        ['Проведений', { status: 'Скасований', reason: 'Спроба' }],
        ['Підтверджено', RESTORE],
      ];
      for (const [from, body] of transitions) {
        await setAppointmentStatus(apptId, from as 'Неявка');
        const res = await changeStatus(t, admin.token, apptId, body);
        expect(res.statusCode, `${from} → ${String(body['status'])}`).toBe(409);
        expect((await view(admin.token)).status).toBe(from);
      }
    });

    it('REQ-F-082: прийом, створений адміністратором, з історією статусів не видаляється (409, перешкода «status_history»)', async () => {
      const id = await seedAppointment(t, admin.token, mine('10:00', D1));
      expect((await cancel(t, admin.token, id)).statusCode).toBe(200);
      expect((await restore(id)).statusCode).toBe(200);
      const res = await deleteAppointment(t, admin.token, id, 'Помилка');
      expect(res.statusCode).toBe(409);
      assertContractResponse('deleteAppointment', res);
      expect(res.json().details.blockingRelations).toContain('status_history');
    });
  });

  describe('REQ-F-050 перевірки відновлення запису', () => {
    it('AC-F-050 / BDD-033: майбутній запис у вже зайнятий час не відновлюється (409); інший прийом не скасовується', async () => {
      const id = await futureCancelled('10:00');
      const taken = await seedAppointment(t, other.token, { clientId: other.id, petId: otherPetId, veterinarianId: vet.id, startsAt: at(D1, '10:00') });
      const res = await restore(id);
      expect(res.statusCode).toBe(409);
      assertContractResponse('changeAppointmentStatus', res);
      expect((await view(admin.token, id)).status).toBe('Скасований');
      expect((await view(admin.token, taken)).status).toBe('Підтверджено');
    });

    it('AC-F-050 / BDD-033: за вільного часу й чинного розкладу майбутній запис відновлюється', async () => {
      const id = await futureCancelled();
      expect((await restore(id)).statusCode).toBe(200);
      expect((await view(owner.token, id)).status).toBe('Підтверджено');
    });

    it('AC-F-050 / BDD-033: час запису вилучено з розкладу — відновлення відхиляється (409)', async () => {
      const id = await futureCancelled();
      expect((await deleteSchedule(t, admin.token, vet.id, D1)).statusCode).toBe(204);
      expect((await restore(id)).statusCode).toBe(409);
      expect((await view(admin.token, id)).status).toBe('Скасований');
    });

    it.each(['death', 'closure'] as EventKind[])('AC-F-050 / BDD-033: навіть за вільного часу та розкладу відновлення майбутнього запису відхиляється за події «%s»', async (kind) => {
      const id = await futureCancelled();
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0 });
      expect((await restore(id)).statusCode).toBe(409);
      expect((await view(admin.token, id)).status).toBe('Скасований');
      expect((await EVENTS[kind].correct(t, admin.token, petId, { corrected: true, reason: 'Помилка' })).statusCode).toBe(200);
      expect((await restore(id)).statusCode).toBe(200);
    });

    it('AC-F-050 / BDD-033: майбутній запис до заблокованого лікаря не відновлюється (409)', async () => {
      const id = await futureCancelled();
      expect((await setBlocked(t, admin.token, vet.id, true)).statusCode).toBe(200);
      expect((await restore(id)).statusCode).toBe(409);
      expect((await view(admin.token, id)).status).toBe('Скасований');
    });

    it('AC-F-050 / BDD-034: другий активний прийом за тією самою рекомендацією не створюється — відновлення блокується, інший запис не скасовується', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-12-30'));
      const first = await futureCancelled('10:00', { recommendationId: rec.id });
      const second = await seedAppointment(t, owner.token, { ...mine('11:00', D1), extra: { recommendationId: rec.id } });
      const res = await restore(first);
      expect(res.statusCode).toBe(409);
      expect((await view(admin.token, first)).status).toBe('Скасований');
      expect((await view(admin.token, second)).status).toBe('Підтверджено');
    });

    it('AC-F-050: паралельні відновлення й нове бронювання того самого часу — успішна лише одна дія', async () => {
      const id = await futureCancelled();
      const [restored, booked] = await Promise.all([
        restore(id),
        book(t, other.token, { clientId: other.id, petId: otherPetId, veterinarianId: vet.id, startsAt: at(D1, '10:00') }),
      ]);
      const outcomes = [`${restored.statusCode === 200 ? 'відновлено' : restored.statusCode}`, `${booked.statusCode === 201 ? 'створено' : booked.statusCode}`];
      expect(outcomes.filter((o) => o === 'відновлено' || o === 'створено')).toHaveLength(1);
      expect(outcomes.filter((o) => o === '409')).toHaveLength(1);
    });

    it('AC-F-050: минулий запис відновлюється без перевірки поточного розкладу й за заблокованого лікаря', async () => {
      await started();
      expect((await changeStatus(t, admin.token, apptId, { status: 'Неявка' })).statusCode).toBe(200);
      expect((await setBlocked(t, admin.token, vet.id, true)).statusCode).toBe(200);
      const res = await restore(apptId);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().status).toBe('Підтверджено');
    });

    it.each([
      ['death', '09:10', 200],
      ['death', '08:50', 409],
      ['closure', '09:20', 200],
      ['closure', '09:10', 409],
    ] as [EventKind, string, number][])('AC-F-050 / BDD-034: відновлення минулого запису 09:00–09:20 відносно події «%s» о %s — %i (хронологія REQ-F-052)', async (kind, time, expected) => {
      await started();
      expect((await changeStatus(t, admin.token, apptId, { status: 'Неявка' })).statusCode).toBe(200);
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime: time });
      const res = await restore(apptId);
      expect(res.statusCode, res.body).toBe(expected);
      expect((await view(admin.token)).status).toBe(expected === 200 ? 'Підтверджено' : 'Неявка');
    });
  });
  describe('REQ-F-051, REQ-F-052, REQ-F-053 історичні прийоми', () => {
    const historical = (hm: string, over: Record<string, unknown> = {}, date = D0, forPet = petId, forVet = vet.id) =>
      book(t, admin.token, { clientId: forPet === otherPetId ? other.id : owner.id, petId: forPet, veterinarianId: forVet, startsAt: at(date, hm), extra: { historical: true, ...over } });
    beforeEach(async () => {
      t.clock.set('2026-12-21T12:00:00Z');
      await relogin(t, admin, vet, vet2);
    });

    it('AC-F-051 / BDD-035: адміністратор створює історичний прийом поза розкладом і без обмеження давності — 20 хвилин, «Підтверджено», автоматично не «Проведений»', async () => {
      const res = await historical('07:30', {}, '2025-03-14');
      expect(res.statusCode, res.body).toBe(201);
      assertContractResponse('createAppointment', res);
      expect(res.json().status).toBe('Підтверджено');
      expect(ms(res.json().startsAt)).toBe(ms(at('2025-03-14', '07:30')));
      expect(ms(res.json().endsAt)).toBe(ms(at('2025-03-14', '07:50')));
    });

    it('AC-F-051: час має бути вже минулим (поточний момент не приймається), інакше 400', async () => {
      for (const when of [[D0, '14:30'], [D1, '10:00']] as const) {
        const res = await historical(when[1], {}, when[0]);
        expect(res.statusCode, `${when}`).toBe(400);
        assertContractResponse('createAppointment', res);
      }
    });

    it('AC-F-051: клієнтський запит із ознакою історичності відхиляється (403); ветеринар — також (403)', async () => {
      for (const token of [owner.token, vet.token]) {
        const res = await book(t, token, { clientId: owner.id, petId, veterinarianId: vet.id, startsAt: at(D0, '09:00'), extra: { historical: true } });
        expect(res.statusCode).toBe(403);
        assertContractResponse('createAppointment', res);
      }
    });

    it('AC-F-051 / BDD-035: накладання не допускається — для лікаря і для тварини; «Скасований» інтервал не займає', async () => {
      expect((await historical('08:00')).statusCode).toBe(201);
      for (const [hm, forPet, forVet] of [['08:10', otherPetId, vet.id], ['08:10', petId, vet2.id]] as const) {
        const res = await historical(hm, {}, D0, forPet, forVet);
        expect(res.statusCode, `${hm}`).toBe(409);
        assertContractResponse('createAppointment', res);
      }
      const first = (await listAppointmentsFor(petId)).find((a) => ms(a.startsAt) === ms(at(D0, '08:00')));
      await setAppointmentStatus(first?.id as string, 'Скасований');
      expect((await historical('08:10')).statusCode).toBe(201);
    });

    it('AC-F-051, REQ-F-041: «Неявка» не звільняє інтервал для інших історичних прийомів того самого лікаря', async () => {
      const first = await historical('08:00');
      await setAppointmentStatus(first.json().id, 'Неявка');
      const res = await historical('08:10', {}, D0, otherPetId);
      expect(res.statusCode).toBe(409);
    });

    it.each([
      ['closure', '10:20', '10:00', 201],
      ['closure', '10:20', '10:10', 409],
      ['death', '10:10', '10:00', 201],
      ['death', '10:10', '10:10', 409],
    ] as [EventKind, string, string, number][])('AC-F-052 / BDD-036: подія «%s» о %s, історичний прийом о %s — %i', async (kind, eventTime, start, expected) => {
      await seedEvent(t, kind, admin.token, petId, { eventDate: D0, eventTime });
      const res = await historical(start);
      expect(res.statusCode, res.body).toBe(expected);
      assertContractResponse('createAppointment', res);
    });

    it('AC-F-052: прийом після події, навіть минулий, відхиляється; до події — припустимий', async () => {
      await seedEvent(t, 'death', admin.token, petId, { eventDate: '2026-12-20', eventTime: '12:00' });
      expect((await historical('12:30', {}, '2026-12-20')).statusCode).toBe(409);
      expect((await historical('09:00', {}, '2026-12-20')).statusCode).toBe(201);
    });

    it('AC-F-052 / BDD-036: за невідомого часу події прийом того ж дня без підтвердження відхиляється; з підтвердженням (причина) — створюється; з порожньою причиною — 400; інший день — підтвердження не потрібне', async () => {
      await seedEvent(t, 'closure', admin.token, petId, { eventDate: D0 });
      const refused = await historical('07:00');
      expect(refused.statusCode).toBe(409);
      assertContractResponse('createAppointment', refused);
      const empty = await historical('07:00', { sameDayEventConfirmation: { reason: '' } });
      expect(empty.statusCode).toBe(400);
      const confirmed = await historical('07:00', { sameDayEventConfirmation: { reason: 'Прийом відбувся до події, за словами лікаря' } });
      expect(confirmed.statusCode, confirmed.body).toBe(201);
      expect((await historical('07:00', {}, '2026-12-19')).statusCode).toBe(201);
    });

    it('AC-F-053 / BDD-036: для заблокованого лікаря історичний прийом створюється й лишається «Підтверджено»; майбутній — відхиляється', async () => {
      expect((await setBlocked(t, admin.token, vet.id, true)).statusCode).toBe(200);
      const past = await historical('07:00');
      expect(past.statusCode, past.body).toBe(201);
      expect(past.json().status).toBe('Підтверджено');
      const future = await book(t, admin.token, { clientId: owner.id, petId, veterinarianId: vet.id, startsAt: at(D1, '10:00') });
      expect(future.statusCode).toBe(409);
    });

    it('AC-F-053: інший ветеринар не описує й не проводить історичний прийом заблокованого лікаря (403)', async () => {
      expect((await setBlocked(t, admin.token, vet.id, true)).statusCode).toBe(200);
      const past = await historical('07:00');
      for (const [token, status] of [[vet2.token, 'Проведений']] as const) {
        expect((await changeStatus(t, token, past.json().id, { status })).statusCode).toBe(403);
      }
      expect((await seedDescriptionStatus(vet2.token, past.json().id))).toBe(403);
    });

    it('AC-F-051: рекомендація історичного прийому — як у звичайного: прив’язується до тієї самої тварини', async () => {
      const rec = await seedRecommendation(t, vet.token, clinicalOn(otherPetId, '2026-12-30'));
      const res = await historical('09:00', { recommendationId: rec.id });
      expect(res.statusCode).toBe(400);
      assertContractResponse('createAppointment', res);
    });
  });
});
