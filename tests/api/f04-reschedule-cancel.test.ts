import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import {
  at,
  book,
  cancel,
  deleteAppointment,
  getAppointment,
  ms,
  reschedule,
  seedAppointment,
  seedSchedule,
  slotStarts,
  utc,
} from '../support/appointments.ts';
import { createInvitedClient, createPendingClient, startClientSession, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { deletePet, seedConfirmedPet } from '../support/pets.ts';
import { bearer, createActiveStaff, createPendingStaff, seedAdministrator, setBlocked, startSession, type StaffUser } from '../support/staff.ts';

const D0 = '2026-12-21'; // «сьогодні»: 08:00Z = 10:00 за Києвом
const D1 = '2026-12-22';
const MISSING = '00000000-0000-4000-8000-000000000000';

// Пакет F04 (#11), тести T03 (#6): перенесення, зміна лікаря, скасування, видалення прийому, перешкоди видалення.
describe('F04 перенесення, скасування й видалення прийому', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let vet2: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;
  let otherPetId: string;

  const trail = async () => (await sql<Record<string, unknown>>`SELECT * FROM deletion_trail`.execute(testDb())).rows;
  const mine = (hm: string, over: Record<string, unknown> = {}, date = D1) => ({ clientId: owner.id, petId, veterinarianId: vet.id, startsAt: at(date, hm), ...over });
  const theirs = (hm: string, over: Record<string, unknown> = {}, date = D1) => ({ clientId: other.id, petId: otherPetId, veterinarianId: vet.id, startsAt: at(date, hm), ...over });

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    t.clock.set('2026-12-21T08:00:00Z');
    t.sms.reset();
    admin = await seedAdministrator(t);
    vet = await createActiveStaff(t, admin.token, 'vet.one', 'veterinarian');
    vet2 = await createActiveStaff(t, admin.token, 'vet.two', 'veterinarian');
    owner = await createInvitedClient(t, admin.token, '+380671234567');
    other = await createInvitedClient(t, admin.token, '+380501112233');
    petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
    otherPetId = await seedConfirmedPet(t, admin.token, other.id, { name: 'Бобик' });
    for (const v of [vet, vet2]) {
      await seedSchedule(t, admin.token, v.id, D1);
      await seedSchedule(t, admin.token, v.id, D0, [['09:00', '13:00']]);
    }
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  /** Після зміни годинника сеанси застарівають (REQ-NF-012): нові входи. */
  async function relogin(): Promise<void> {
    admin.token = await startSession(t, admin.login, admin.password);
    owner.token = await startClientSession(t, owner.phone, owner.password);
    other.token = await startClientSession(t, other.phone, other.password);
  }

  describe('REQ-F-043 перенесення запису', () => {
    it('AC-F-043 / BDD-028: клієнт переносить власний запис; старий час звільняється, запис той самий', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      const res = await reschedule(t, owner.token, id, vet.id, at(D1, '11:00'));
      expect(res.statusCode).toBe(200);
      assertContractResponse('rescheduleAppointment', res);
      expect(res.json()).toMatchObject({ id, status: 'Підтверджено', veterinarianId: vet.id, petId, clientId: owner.id });
      expect(ms(res.json().startsAt)).toBe(ms(at(D1, '11:00')));
      expect(ms(res.json().endsAt)).toBe(ms(at(D1, '11:20')));
      const starts = await slotStarts(t, other.token, D1, vet.id);
      expect(starts).toContain(utc(D1, '10:00'));
      expect(starts).not.toContain(utc(D1, '11:00'));
    });

    it('AC-F-043: адміністратор переносить запис клініки', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      const res = await reschedule(t, admin.token, id, vet.id, at(D1, '10:40'));
      expect(res.statusCode).toBe(200);
      expect(ms(res.json().startsAt)).toBe(ms(at(D1, '10:40')));
    });

    it('AC-F-043 / BDD-028: за зайнятого нового часу запис лишається без змін; другий вільний час успішний', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      await seedAppointment(t, other.token, theirs('11:00'));
      const busy = await reschedule(t, owner.token, id, vet.id, at(D1, '11:00'));
      expect(busy.statusCode).toBe(409);
      assertContractResponse('rescheduleAppointment', busy);
      const unchanged = (await getAppointment(t, owner.token, id)).json();
      expect(ms(unchanged.startsAt)).toBe(ms(at(D1, '10:00')));
      expect(unchanged.veterinarianId).toBe(vet.id);
      expect(await slotStarts(t, other.token, D1, vet.id)).not.toContain(utc(D1, '10:00'));
      const ok = await reschedule(t, owner.token, id, vet.id, at(D1, '11:20'));
      expect(ok.statusCode).toBe(200);
      expect(await slotStarts(t, other.token, D1, vet.id)).toContain(utc(D1, '10:00'));
    });

    it('AC-F-043: суміжний новий час допустимий (10:00 → 10:20), перетин із власним старим часом не потрібен', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      expect((await reschedule(t, owner.token, id, vet.id, at(D1, '10:20'))).statusCode).toBe(200);
    });

    it('AC-F-043: час поза сіткою, у перерві й поза розкладом відхиляється (400); запис не змінюється', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      for (const hm of ['10:10', '13:20', '08:40', '18:00']) {
        const res = await reschedule(t, owner.token, id, vet.id, at(D1, hm));
        expect(res.statusCode, hm).toBe(400);
        assertContractResponse('rescheduleAppointment', res);
      }
      expect(ms((await getAppointment(t, owner.token, id)).json().startsAt)).toBe(ms(at(D1, '10:00')));
    });

    it('AC-F-043 / BDD-028: у момент початку первісного прийому перенесення відхиляється для клієнта й адміністратора', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:20', {}, D0));
      t.clock.set('2026-12-21T08:20:00Z'); // рівно 10:20 за Києвом
      await relogin();
      for (const actor of [owner.token, admin.token]) {
        const res = await reschedule(t, actor, id, vet.id, at(D1, '10:00'));
        expect(res.statusCode).toBe(409);
        assertContractResponse('rescheduleAppointment', res);
      }
      expect(ms((await getAppointment(t, admin.token, id)).json().startsAt)).toBe(ms(at(D0, '10:20')));
    });

    it('AC-F-043: за секунду до початку перенесення ще допустиме', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:20', {}, D0));
      t.clock.set('2026-12-21T08:19:59Z');
      expect((await reschedule(t, owner.token, id, vet.id, at(D1, '10:00'))).statusCode).toBe(200);
    });

    it('AC-F-043 / BDD-028: перенесення на минулий (і поточний) час відхиляється (400) для клієнта й адміністратора', async () => {
      const id = await seedAppointment(t, owner.token, mine('12:00'));
      for (const actor of [owner.token, admin.token]) {
        for (const hm of ['09:00', '10:00']) {
          const res = await reschedule(t, actor, id, vet.id, at(D0, hm));
          expect(res.statusCode, hm).toBe(400);
          assertContractResponse('rescheduleAppointment', res);
        }
      }
      expect(ms((await getAppointment(t, owner.token, id)).json().startsAt)).toBe(ms(at(D1, '12:00')));
    });

    it('AC-F-043: переносять власник і адміністратор; ветеринар (навіть призначений) і чужий клієнт — 403; без сеансу — 401; невідомий — 404', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      for (const actor of [vet.token, other.token]) {
        const res = await reschedule(t, actor, id, vet.id, at(D1, '11:00'));
        expect(res.statusCode).toBe(403);
        assertContractResponse('rescheduleAppointment', res);
      }
      const anonymous = await reschedule(t, undefined, id, vet.id, at(D1, '11:00'));
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('rescheduleAppointment', anonymous);
      for (const missing of [MISSING, 'не-ідентифікатор']) {
        const res = await reschedule(t, admin.token, missing, vet.id, at(D1, '11:00'));
        expect(res.statusCode, missing).toBe(404);
        assertContractResponse('rescheduleAppointment', res);
      }
      expect(ms((await getAppointment(t, owner.token, id)).json().startsAt)).toBe(ms(at(D1, '10:00')));
    });

    it('AC-F-043: скасований запис не переноситься (409)', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      await cancel(t, owner.token, id);
      const res = await reschedule(t, owner.token, id, vet.id, at(D1, '11:00'));
      expect(res.statusCode).toBe(409);
      assertContractResponse('rescheduleAppointment', res);
      expect((await getAppointment(t, owner.token, id)).json().status).toBe('Скасований');
    });

    it('AC-F-041 / AC-F-043: новий час не перетинається з іншим прийомом тієї ж тварини (409)', async () => {
      const first = await seedAppointment(t, owner.token, mine('10:00'));
      await seedAppointment(t, owner.token, mine('11:00', { veterinarianId: vet2.id }));
      const res = await reschedule(t, owner.token, first, vet.id, at(D1, '11:00'));
      expect(res.statusCode).toBe(409);
      expect(ms((await getAppointment(t, owner.token, first)).json().startsAt)).toBe(ms(at(D1, '10:00')));
    });

    it('AC-F-043 / BDD-025: два прийоми одночасно переносяться на один вільний час — успішний один; невдалий лишається на місці', async () => {
      const a = await seedAppointment(t, owner.token, mine('10:00'));
      const b = await seedAppointment(t, other.token, theirs('10:20'));
      const results = await Promise.all([reschedule(t, owner.token, a, vet.id, at(D1, '12:00')), reschedule(t, other.token, b, vet.id, at(D1, '12:00'))]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const [movedId, stayedId, stayedAt] = results[0]?.statusCode === 200 ? [a, b, '10:20'] : [b, a, '10:00'];
      expect(ms((await getAppointment(t, admin.token, movedId as string)).json().startsAt)).toBe(ms(at(D1, '12:00')));
      expect(ms((await getAppointment(t, admin.token, stayedId as string)).json().startsAt)).toBe(ms(at(D1, stayedAt as string)));
    });

    it('AC-F-043 / BDD-025: перенесення й нове бронювання на той самий час одночасно — зберігається одне', async () => {
      const a = await seedAppointment(t, owner.token, mine('10:00'));
      const results = await Promise.all([reschedule(t, owner.token, a, vet.id, at(D1, '12:00')), book(t, other.token, theirs('12:00'))]);
      expect([results[0].statusCode, results[1].statusCode].filter((s) => s === 200 || s === 201)).toHaveLength(1);
      expect([results[0].statusCode, results[1].statusCode]).toContain(409);
    });
  });

  describe('REQ-F-044 перенесення до іншого ветеринара', () => {
    it('AC-F-044 / BDD-029: клієнт для своєї тварини переносить прийом без медичного запису до іншого лікаря на вільний час', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      const res = await reschedule(t, owner.token, id, vet2.id, at(D1, '10:40'));
      expect(res.statusCode).toBe(200);
      assertContractResponse('rescheduleAppointment', res);
      expect(res.json()).toMatchObject({ id, veterinarianId: vet2.id, status: 'Підтверджено' });
      expect(ms(res.json().startsAt)).toBe(ms(at(D1, '10:40')));
      expect(await slotStarts(t, other.token, D1, vet.id)).toContain(utc(D1, '10:00'));
      expect(await slotStarts(t, other.token, D1, vet2.id)).not.toContain(utc(D1, '10:40'));
    });

    it('AC-F-044 / BDD-029: адміністратор переносить прийом клініки до іншого лікаря', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      const res = await reschedule(t, admin.token, id, vet2.id, at(D1, '10:00'));
      expect(res.statusCode).toBe(200);
      expect(res.json().veterinarianId).toBe(vet2.id);
    });

    it('AC-F-044 / BDD-029: за недоступного нового часу в іншого лікаря попередній запис лишається без змін', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      await seedAppointment(t, other.token, theirs('11:00', { veterinarianId: vet2.id }));
      const res = await reschedule(t, owner.token, id, vet2.id, at(D1, '11:00'));
      expect(res.statusCode).toBe(409);
      const unchanged = (await getAppointment(t, owner.token, id)).json();
      expect(unchanged.veterinarianId).toBe(vet.id);
      expect(ms(unchanged.startsAt)).toBe(ms(at(D1, '10:00')));
    });

    it('AC-F-015 / AC-F-044: заблокований ветеринар не є доступним цільовим лікарем (409); невідомий лікар і адміністратор — 400', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      await setBlocked(t, admin.token, vet2.id, true);
      const blocked = await reschedule(t, owner.token, id, vet2.id, at(D1, '11:00'));
      expect(blocked.statusCode).toBe(409);
      assertContractResponse('rescheduleAppointment', blocked);
      for (const target of [MISSING, admin.id, 'не-ідентифікатор']) {
        const res = await reschedule(t, owner.token, id, target, at(D1, '11:00'));
        expect(res.statusCode, target).toBe(400);
        assertContractResponse('rescheduleAppointment', res);
      }
      expect((await getAppointment(t, owner.token, id)).json().veterinarianId).toBe(vet.id);
    });

    it('AC-F-015: заблокований призначений лікар не заважає перенесенню до доступного; прийом лишається в нього, доки його не перенесено', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      await setBlocked(t, admin.token, vet.id, true);
      expect((await getAppointment(t, admin.token, id)).json()).toMatchObject({ veterinarianId: vet.id, status: 'Підтверджено' });
      const res = await reschedule(t, admin.token, id, vet2.id, at(D1, '10:00'));
      expect(res.statusCode).toBe(200);
      expect(res.json().veterinarianId).toBe(vet2.id);
    });
  });

  describe('REQ-F-045 скасування до початку', () => {
    it('AC-F-045 / BDD-030: клієнт скасовує власний майбутній запис; час стає доступним', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      const res = await cancel(t, owner.token, id);
      expect(res.statusCode).toBe(200);
      assertContractResponse('cancelAppointment', res);
      expect(res.json()).toMatchObject({ id, status: 'Скасований' });
      expect(await slotStarts(t, other.token, D1, vet.id)).toContain(utc(D1, '10:00'));
      expect((await getAppointment(t, owner.token, id)).json().status).toBe('Скасований');
    });

    it('AC-F-045: адміністратор скасовує будь-який запис до початку', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      const res = await cancel(t, admin.token, id);
      expect(res.statusCode).toBe(200);
      expect(res.json().status).toBe('Скасований');
    });

    it('AC-F-045: клієнт не скасовує чужий запис (403); ветеринар не виконує цю дію (403); без сеансу — 401; невідомий — 404', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      for (const actor of [other.token, vet.token]) {
        const res = await cancel(t, actor, id);
        expect(res.statusCode).toBe(403);
        assertContractResponse('cancelAppointment', res);
      }
      const anonymous = await cancel(t, undefined, id);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('cancelAppointment', anonymous);
      for (const missing of [MISSING, 'не-ідентифікатор']) {
        const res = await cancel(t, admin.token, missing);
        expect(res.statusCode, missing).toBe(404);
        assertContractResponse('cancelAppointment', res);
      }
      expect((await getAppointment(t, owner.token, id)).json().status).toBe('Підтверджено');
    });

    it('AC-F-045: запис, початок якого настав, клієнт не скасовує (409); повторне скасування — 409', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:20', {}, D0));
      t.clock.set('2026-12-21T08:20:00Z');
      await relogin();
      const started = await cancel(t, owner.token, id);
      expect(started.statusCode).toBe(409);
      assertContractResponse('cancelAppointment', started);
      expect((await getAppointment(t, owner.token, id)).json().status).toBe('Підтверджено');
      const future = await seedAppointment(t, owner.token, mine('10:00'));
      expect((await cancel(t, owner.token, future)).statusCode).toBe(200);
      const again = await cancel(t, owner.token, future);
      expect(again.statusCode).toBe(409);
      assertContractResponse('cancelAppointment', again);
    });

    it('AC-F-045: за секунду до початку скасування ще допустиме', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:20', {}, D0));
      t.clock.set('2026-12-21T08:19:59Z');
      expect((await cancel(t, owner.token, id)).statusCode).toBe(200);
    });

    it('AC-F-045: одночасні скасування одного запису дають один успіх і один 409', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      const results = await Promise.all([cancel(t, owner.token, id), cancel(t, admin.token, id)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    });
  });

  describe('REQ-F-082 видалення помилково внесеного прийому', () => {
    it('AC-F-082 / BDD-059: адмінський майбутній прийом без історії видаляється зі слідом; час вільний', async () => {
      const id = await seedAppointment(t, admin.token, mine('10:00'));
      const res = await deleteAppointment(t, admin.token, id, 'Записано не до того лікаря');
      expect(res.statusCode).toBe(204);
      assertContractResponse('deleteAppointment', res);
      expect((await getAppointment(t, admin.token, id)).statusCode).toBe(404);
      expect(await slotStarts(t, other.token, D1, vet.id)).toContain(utc(D1, '10:00'));
      const rows = await trail();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ object_type: 'appointment', object_id: id, author_id: admin.id, reason: 'Записано не до того лікаря' });
      expect(new Date(rows[0]?.['deleted_at'] as string).toISOString()).toBe('2026-12-21T08:00:00.000Z');
    });

    it('AC-F-082: після видалення дозволено правильний запис на той самий час і ту саму тварину', async () => {
      const id = await seedAppointment(t, admin.token, mine('10:00'));
      await deleteAppointment(t, admin.token, id, 'Помилка');
      expect((await book(t, admin.token, mine('10:00', { veterinarianId: vet2.id }))).statusCode).toBe(201);
    });

    it('AC-F-082: прийом, створений клієнтом, не видаляється (409)', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      const res = await deleteAppointment(t, admin.token, id, 'Помилка');
      expect(res.statusCode).toBe(409);
      assertContractResponse('deleteAppointment', res);
      expect(res.json().code).toBe('deletion_blocked');
      expect(res.json().details.blockingRelations.length).toBeGreaterThan(0);
      expect((await getAppointment(t, admin.token, id)).statusCode).toBe(200);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-082: скасований (є історія) і розпочатий прийоми не видаляються (409)', async () => {
      const cancelled = await seedAppointment(t, admin.token, mine('10:00'));
      await cancel(t, admin.token, cancelled);
      const cancelledRes = await deleteAppointment(t, admin.token, cancelled, 'Помилка');
      expect(cancelledRes.statusCode).toBe(409);
      assertContractResponse('deleteAppointment', cancelledRes);
      const started = await seedAppointment(t, admin.token, mine('10:20', {}, D0));
      t.clock.set('2026-12-21T08:20:00Z');
      await relogin();
      const startedRes = await deleteAppointment(t, admin.token, started, 'Помилка');
      expect(startedRes.statusCode).toBe(409);
      expect((await getAppointment(t, admin.token, started)).statusCode).toBe(200);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-082: видаляє лише адміністратор (клієнт, лікар — 403; без сеансу — 401); причина обов’язкова (400); невідомий — 404', async () => {
      const id = await seedAppointment(t, admin.token, mine('10:00'));
      for (const actor of [owner.token, vet.token]) {
        const res = await deleteAppointment(t, actor, id, 'Помилка');
        expect(res.statusCode).toBe(403);
        assertContractResponse('deleteAppointment', res);
      }
      expect((await deleteAppointment(t, undefined, id, 'Помилка')).statusCode).toBe(401);
      for (const reason of [undefined, '']) {
        const res = await deleteAppointment(t, admin.token, id, reason);
        expect(res.statusCode, String(reason)).toBe(400);
        assertContractResponse('deleteAppointment', res);
      }
      for (const missing of [MISSING, 'не-ідентифікатор']) {
        const res = await deleteAppointment(t, admin.token, missing, 'Помилка');
        expect(res.statusCode, missing).toBe(404);
        assertContractResponse('deleteAppointment', res);
      }
      expect((await getAppointment(t, admin.token, id)).statusCode).toBe(200);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-086 / AC-F-082: слід видалення прийому не містить даних клієнта, тварини чи секретів', async () => {
      const id = await seedAppointment(t, admin.token, mine('10:00'));
      await deleteAppointment(t, admin.token, id, 'Помилка');
      const text = JSON.stringify(await trail());
      for (const value of ['Мурка', 'Петро', 'Шевченко', '+380671234567', '671234567']) expect(text).not.toContain(value);
    });
  });

  describe('REQ-F-076, REQ-F-078, REQ-F-079 перешкоди видалення через розклад і прийоми', () => {
    it('AC-F-079: картка з прийомом будь-якого статусу не видаляється (409, перешкода «appointments»)', async () => {
      const active = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Рекс' });
      const cancelledPet = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Барсик' });
      await seedAppointment(t, owner.token, mine('10:00', { petId: active }));
      const cancelled = await seedAppointment(t, owner.token, mine('10:20', { petId: cancelledPet }));
      await cancel(t, owner.token, cancelled);
      for (const pet of [active, cancelledPet]) {
        const res = await deletePet(t, admin.token, pet, 'Помилка');
        expect(res.statusCode).toBe(409);
        assertContractResponse('deletePet', res);
        expect(res.json().details.blockingRelations).toContain('appointments');
      }
      expect(await trail()).toEqual([]);
    });

    it('AC-F-079: після видалення помилкового прийому картка без історії видаляється', async () => {
      const id = await seedAppointment(t, admin.token, mine('10:00'));
      expect((await deletePet(t, admin.token, petId, 'Помилка')).statusCode).toBe(409);
      await deleteAppointment(t, admin.token, id, 'Помилка');
      expect((await deletePet(t, admin.token, petId, 'Помилка')).statusCode).toBe(204);
    });

    it('AC-F-076 / BDD-054: профіль із карткою й прийомом не видаляється; перешкоди «pets» і «appointments»', async () => {
      const clientId = await createPendingClient(t, admin.token, '+380931112244');
      const pet = await seedConfirmedPet(t, admin.token, clientId, { name: 'Мурка' });
      await seedAppointment(t, admin.token, { clientId, petId: pet, veterinarianId: vet.id, startsAt: at(D1, '10:00') });
      const res = await t.app.inject({ method: 'DELETE', url: `/clients/${clientId}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(admin.token) });
      expect(res.statusCode).toBe(409);
      assertContractResponse('deleteClientProfile', res);
      expect(res.json().details.blockingRelations).toEqual(expect.arrayContaining(['pets', 'appointments']));
    });

    it('AC-F-078: обліковий запис лікаря із розкладом не видаляється (409, перешкода «schedule»)', async () => {
      const staffId = await createPendingStaff(t, admin.token, 'vet.draft', 'veterinarian');
      await seedSchedule(t, admin.token, staffId, D1);
      const res = await t.app.inject({ method: 'DELETE', url: `/staff-accounts/${staffId}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(admin.token) });
      expect(res.statusCode).toBe(409);
      assertContractResponse('deleteStaffAccount', res);
      expect(res.json().details.blockingRelations).toContain('schedule');
    });

    it('AC-F-078: обліковий запис лікаря із прийомом не видаляється (409, перешкода «appointments»); без розкладу й прийомів видаляється', async () => {
      const staffId = await createPendingStaff(t, admin.token, 'vet.draft', 'veterinarian');
      await seedSchedule(t, admin.token, staffId, D1);
      await seedAppointment(t, admin.token, mine('10:00', { veterinarianId: staffId }));
      const blocked = await t.app.inject({ method: 'DELETE', url: `/staff-accounts/${staffId}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(admin.token) });
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().details.blockingRelations).toEqual(expect.arrayContaining(['schedule', 'appointments']));
      const clean = await createPendingStaff(t, admin.token, 'vet.clean', 'veterinarian');
      const ok = await t.app.inject({ method: 'DELETE', url: `/staff-accounts/${clean}?reason=${encodeURIComponent('Помилка')}`, headers: bearer(admin.token) });
      expect(ok.statusCode).toBe(204);
    });
  });
});
