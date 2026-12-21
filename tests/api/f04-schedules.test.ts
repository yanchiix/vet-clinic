import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import {
  at,
  cancel,
  deleteSchedule,
  getAppointment,
  getSchedule,
  listSlots,
  localTime,
  ms,
  reschedule,
  seedAppointment,
  seedSchedule,
  setSchedule,
  slotStarts,
  utc,
  WORKDAY,
} from '../support/appointments.ts';
import { createInvitedClient, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { seedConfirmedPet } from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, setBlocked, startSession, type StaffUser } from '../support/staff.ts';

const D0 = '2026-12-21'; // «сьогодні»: 08:00Z = 10:00 за Києвом
const D1 = '2026-12-22';
const MISSING = '00000000-0000-4000-8000-000000000000';

// Пакет F04 (#11), тести T03 (#6): розклад на дату, слоти, зміна й видалення розкладу, часовий пояс.
describe('F04 розклад і доступні інтервали', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let vet2: StaffUser;
  let owner: ClientUser;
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
    vet2 = await createActiveStaff(t, admin.token, 'vet.two', 'veterinarian');
    owner = await createInvitedClient(t, admin.token, '+380671234567');
    petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  const booking = (date: string, hm: string, vetId = vet.id) => ({ clientId: owner.id, petId, veterinarianId: vetId, startsAt: at(date, hm) });
  const extraPet = (name: string) => seedConfirmedPet(t, admin.token, owner.id, { name });

  describe('REQ-F-036 розклад на конкретні дати', () => {
    it('AC-F-036 / BDD-022: адміністратор задає 09:00–13:00 та 14:00–18:00; лікар і адміністратор їх бачать', async () => {
      const res = await setSchedule(t, admin.token, vet.id, D1, WORKDAY);
      expect(res.statusCode).toBe(200);
      assertContractResponse('setStaffScheduleForDate', res);
      expect(res.json()).toEqual({ intervals: [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '18:00' }] });
      for (const viewer of [admin.token, vet.token]) {
        const got = await getSchedule(t, viewer, vet.id, D1);
        expect(got.statusCode).toBe(200);
        assertContractResponse('getStaffScheduleForDate', got);
        expect(got.json().intervals).toEqual([{ start: '09:00', end: '13:00' }, { start: '14:00', end: '18:00' }]);
      }
    });

    it('AC-F-036: у перерві між інтервалами час для звичайного запису не пропонується', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      const starts = await slotStarts(t, owner.token, D1, vet.id);
      expect(starts).toContain(utc(D1, '12:40'));
      expect(starts).toContain(utc(D1, '14:00'));
      for (const hm of ['13:00', '13:20', '13:40', '18:00']) expect(starts).not.toContain(utc(D1, hm));
    });

    it('AC-F-036: ветеринар і клієнт розклад не змінюють (403), без сеансу — 401', async () => {
      for (const actor of [vet.token, owner.token]) {
        const res = await setSchedule(t, actor, vet.id, D1, WORKDAY);
        expect(res.statusCode).toBe(403);
        assertContractResponse('setStaffScheduleForDate', res);
      }
      const anonymous = await setSchedule(t, undefined, vet.id, D1, WORKDAY);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('setStaffScheduleForDate', anonymous);
      expect((await getSchedule(t, admin.token, vet.id, D1)).statusCode).toBe(404);
    });

    it('AC-F-081: ветеринар бачить лише власний розклад; інший лікар і клієнт — 403; без сеансу — 401', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      const other = await getSchedule(t, vet2.token, vet.id, D1);
      expect(other.statusCode).toBe(403);
      assertContractResponse('getStaffScheduleForDate', other);
      expect((await getSchedule(t, owner.token, vet.id, D1)).statusCode).toBe(403);
      expect((await getSchedule(t, undefined, vet.id, D1)).statusCode).toBe(401);
    });

    it('AC-F-036: незаданий розклад — 404; невідомий і недійсний працівник — 404; адміністратор не є лікарем — 400', async () => {
      const none = await getSchedule(t, admin.token, vet.id, D1);
      expect(none.statusCode).toBe(404);
      assertContractResponse('getStaffScheduleForDate', none);
      for (const id of [MISSING, 'не-ідентифікатор']) {
        const res = await setSchedule(t, admin.token, id, D1, WORKDAY);
        expect(res.statusCode, id).toBe(404);
        assertContractResponse('setStaffScheduleForDate', res);
      }
      const forAdmin = await setSchedule(t, admin.token, admin.id, D1, WORKDAY);
      expect(forAdmin.statusCode).toBe(400);
      assertContractResponse('setStaffScheduleForDate', forAdmin);
    });

    it('AC-F-036: некоректні інтервали відхиляються без зміни розкладу', async () => {
      await seedSchedule(t, admin.token, vet.id, D1, [['09:00', '12:00']]);
      const bad: [string, string][][] = [
        [['13:00', '09:00']],
        [['09:00', '09:00']],
        [['09:00', '13:00'], ['12:00', '15:00']],
        [['09:00', '13:00'], ['10:00', '11:00']],
        [['9:00', '13:00']],
        [['09:00', '24:00']],
        [['09:60', '13:00']],
        [],
      ];
      for (const list of bad) {
        const res = await setSchedule(t, admin.token, vet.id, D1, list);
        expect(res.statusCode, JSON.stringify(list)).toBe(400);
        assertContractResponse('setStaffScheduleForDate', res);
      }
      expect((await getSchedule(t, admin.token, vet.id, D1)).json().intervals).toEqual([{ start: '09:00', end: '12:00' }]);
    });

    it('AC-F-036 / REQ-NF-003: суміжні інтервали не є перетином ([початок, кінець))', async () => {
      const res = await setSchedule(t, admin.token, vet.id, D1, [['09:00', '13:00'], ['13:00', '18:00']]);
      expect(res.statusCode).toBe(200);
    });

    it('AC-F-036: недійсна календарна дата — 400', async () => {
      for (const date of ['2026-02-30', '2026-13-01', '22.12.2026']) {
        const res = await setSchedule(t, admin.token, vet.id, date, WORKDAY);
        expect(res.statusCode, date).toBe(400);
        assertContractResponse('setStaffScheduleForDate', res);
      }
    });

    it('AC-F-036: нове задання замінює розклад на цю дату; інші дати й лікарі не змінюються', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      await seedSchedule(t, admin.token, vet2.id, D1);
      await seedSchedule(t, admin.token, vet.id, '2026-12-23');
      await seedSchedule(t, admin.token, vet.id, D1, [['10:00', '11:00']]);
      expect((await getSchedule(t, admin.token, vet.id, D1)).json().intervals).toEqual([{ start: '10:00', end: '11:00' }]);
      expect((await getSchedule(t, admin.token, vet2.id, D1)).json().intervals).toHaveLength(2);
      expect((await getSchedule(t, admin.token, vet.id, '2026-12-23')).json().intervals).toHaveLength(2);
    });

    it('AC-F-036: повторюваного тижневого розкладу немає', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      expect(await slotStarts(t, owner.token, '2026-12-29', vet.id)).toEqual([]);
      expect((await getSchedule(t, admin.token, vet.id, '2026-12-29')).statusCode).toBe(404);
    });
  });

  describe('REQ-F-037 тривалість і доступні інтервали', () => {
    it('AC-F-037 / BDD-022: для 09:00–09:50 доступні початки 09:00 і 09:20, але не 09:40', async () => {
      await seedSchedule(t, admin.token, vet.id, D1, [['09:00', '09:50']]);
      const res = await listSlots(t, owner.token, `date=${D1}&veterinarianId=${vet.id}`);
      expect(res.statusCode).toBe(200);
      assertContractResponse('listAppointmentSlots', res);
      expect(res.json().items).toHaveLength(2);
      expect(res.json().items.map((s: { startsAt: string }) => ms(s.startsAt))).toEqual([ms(at(D1, '09:00')), ms(at(D1, '09:20'))]);
      for (const s of res.json().items) expect(ms(s.endsAt) - ms(s.startsAt)).toBe(20 * 60_000);
      expect(res.json().items.every((s: { veterinarianId: string }) => s.veterinarianId === vet.id)).toBe(true);
    });

    it('AC-F-037: сітка рахується від початку кожного інтервалу; залишок менше 20 хвилин не пропонується', async () => {
      await seedSchedule(t, admin.token, vet.id, D1, [['09:10', '10:00'], ['14:05', '14:45']]);
      expect(await slotStarts(t, owner.token, D1, vet.id)).toEqual([utc(D1, '09:10'), utc(D1, '09:30'), utc(D1, '14:05'), utc(D1, '14:25')]);
    });

    it('AC-F-037: інтервал рівно 20 хвилин дає один слот; коротший — жодного', async () => {
      await seedSchedule(t, admin.token, vet.id, D1, [['09:00', '09:20'], ['10:00', '10:19']]);
      expect(await slotStarts(t, owner.token, D1, vet.id)).toEqual([utc(D1, '09:00')]);
    });

    it('AC-F-037: без veterinarianId повертаються слоти всіх лікарів із розкладом, за часом; фільтр залишає одного', async () => {
      await seedSchedule(t, admin.token, vet.id, D1, [['09:00', '09:40']]);
      await seedSchedule(t, admin.token, vet2.id, D1, [['09:20', '10:00']]);
      const all = (await listSlots(t, admin.token, `date=${D1}`)).json().items as { veterinarianId: string; startsAt: string }[];
      expect(all.map((s) => `${new Date(s.startsAt).toISOString()}|${s.veterinarianId}`).sort()).toEqual(
        [`${utc(D1, '09:00')}|${vet.id}`, `${utc(D1, '09:20')}|${vet.id}`, `${utc(D1, '09:20')}|${vet2.id}`, `${utc(D1, '09:40')}|${vet2.id}`].sort(),
      );
      const times = all.map((s) => ms(s.startsAt));
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(await slotStarts(t, vet.token, D1, vet2.id)).toEqual([utc(D1, '09:20'), utc(D1, '09:40')]);
    });

    it('AC-F-037: ветеринар без розкладу на дату не має слотів', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      expect(await slotStarts(t, owner.token, D1, vet2.id)).toEqual([]);
    });

    it('AC-F-037: слоти бачать клієнт і працівники; без сеансу — 401; без дати чи з недійсною датою — 400', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      for (const viewer of [owner.token, admin.token, vet.token]) expect((await listSlots(t, viewer, `date=${D1}`)).statusCode).toBe(200);
      const anonymous = await listSlots(t, undefined, `date=${D1}`);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('listAppointmentSlots', anonymous);
      for (const query of ['', 'date=2026-02-30', 'date=сьогодні']) {
        const res = await listSlots(t, owner.token, query);
        expect(res.statusCode, query).toBe(400);
        assertContractResponse('listAppointmentSlots', res);
      }
    });

    it('AC-F-037 / AC-F-040: минулий час і поточний момент не пропонуються, найближчий слот — наступний', async () => {
      // 08:00Z = 10:00 за Києвом.
      await seedSchedule(t, admin.token, vet.id, D0, [['09:00', '11:00']]);
      expect(await slotStarts(t, owner.token, D0, vet.id)).toEqual([utc(D0, '10:20'), utc(D0, '10:40')]);
    });

    it('AC-F-037: зайнятий час не пропонується; суміжні слоти лишаються', async () => {
      await seedSchedule(t, admin.token, vet.id, D1, [['09:00', '10:00']]);
      await seedAppointment(t, owner.token, booking(D1, '09:20'));
      expect(await slotStarts(t, owner.token, D1, vet.id)).toEqual([utc(D1, '09:00'), utc(D1, '09:40')]);
    });

    it('AC-F-015 / BDD-010: заблокований ветеринар недоступний у виборі лікарів; після розблокування слоти повертаються', async () => {
      await seedSchedule(t, admin.token, vet.id, D1, [['09:00', '09:40']]);
      await seedSchedule(t, admin.token, vet2.id, D1, [['09:00', '09:40']]);
      expect((await setBlocked(t, admin.token, vet.id, true)).statusCode).toBe(200);
      const open = (await listSlots(t, owner.token, `date=${D1}`)).json().items as { veterinarianId: string }[];
      expect(open.length).toBeGreaterThan(0);
      expect(new Set(open.map((s) => s.veterinarianId))).toEqual(new Set([vet2.id]));
      expect(await slotStarts(t, owner.token, D1, vet.id)).toEqual([]);
      expect((await setBlocked(t, admin.token, vet.id, false)).statusCode).toBe(200);
      expect(await slotStarts(t, owner.token, D1, vet.id)).toHaveLength(2);
    });
  });

  describe('REQ-NF-003 часовий пояс Europe/Kyiv', () => {
    it('AC-NF-003 / BDD-022: слоти показуються за часом клініки зі зсувом +02:00 узимку й +03:00 влітку', async () => {
      await seedSchedule(t, admin.token, vet.id, D1, [['09:00', '09:20']]);
      await seedSchedule(t, admin.token, vet.id, '2027-06-01', [['09:00', '09:20']]);
      const winter = (await listSlots(t, owner.token, `date=${D1}&veterinarianId=${vet.id}`)).json().items[0];
      const summer = (await listSlots(t, owner.token, `date=2027-06-01&veterinarianId=${vet.id}`)).json().items[0];
      expect(winter.startsAt).toMatch(/^2026-12-22T09:00:00(\.000)?\+02:00$/);
      expect(winter.endsAt).toMatch(/^2026-12-22T09:20:00(\.000)?\+02:00$/);
      expect(summer.startsAt).toMatch(/^2027-06-01T09:00:00(\.000)?\+03:00$/);
      expect(new Date(winter.startsAt).toISOString()).toBe('2026-12-22T07:00:00.000Z');
      expect(new Date(summer.startsAt).toISOString()).toBe('2027-06-01T06:00:00.000Z');
    });

    it('AC-NF-003 / BDD-022: неіснуючий місцевий час весняного переходу (03:00–03:59 28.03.2027) відхиляється без зсуву', async () => {
      for (const list of [[['03:30', '05:00']], [['02:00', '03:30']], [['03:00', '04:00']]] as [string, string][][]) {
        const res = await setSchedule(t, admin.token, vet.id, '2027-03-28', list);
        expect(res.statusCode, JSON.stringify(list)).toBe(400);
        assertContractResponse('setStaffScheduleForDate', res);
      }
      expect((await getSchedule(t, admin.token, vet.id, '2027-03-28')).statusCode).toBe(404);
    });

    it('AC-NF-003 / BDD-022: неоднозначний місцевий час осіннього переходу (03:00–03:59 31.10.2027) відхиляється без зсуву', async () => {
      for (const list of [[['03:30', '05:00']], [['02:00', '03:30']]] as [string, string][][]) {
        const res = await setSchedule(t, admin.token, vet.id, '2027-10-31', list);
        expect(res.statusCode, JSON.stringify(list)).toBe(400);
        assertContractResponse('setStaffScheduleForDate', res);
      }
      expect((await getSchedule(t, admin.token, vet.id, '2027-10-31')).statusCode).toBe(404);
    });

    it('AC-NF-003: той самий інтервал у дні навколо переходів дає правильні моменти', async () => {
      for (const date of ['2027-03-27', '2027-03-28', '2027-10-30', '2027-10-31']) await seedSchedule(t, admin.token, vet.id, date, [['09:00', '09:20']]);
      expect(await slotStarts(t, owner.token, '2027-03-27', vet.id)).toEqual(['2027-03-27T07:00:00.000Z']);
      expect(await slotStarts(t, owner.token, '2027-03-28', vet.id)).toEqual(['2027-03-28T06:00:00.000Z']);
      expect(await slotStarts(t, owner.token, '2027-10-30', vet.id)).toEqual(['2027-10-30T06:00:00.000Z']);
      expect(await slotStarts(t, owner.token, '2027-10-31', vet.id)).toEqual(['2027-10-31T07:00:00.000Z']);
    });

    it('AC-NF-003: інтервал навколо весняного переходу не пропонує неіснуючого місцевого часу', async () => {
      await seedSchedule(t, admin.token, vet.id, '2027-03-28', [['02:00', '05:00']]);
      const starts = await slotStarts(t, owner.token, '2027-03-28', vet.id);
      expect(starts.map(localTime)).toEqual(['02:00', '02:20', '02:40', '04:00', '04:20', '04:40']);
    });

    it('AC-NF-003: інтервал навколо осіннього переходу не пропонує неоднозначного місцевого часу', async () => {
      await seedSchedule(t, admin.token, vet.id, '2027-10-31', [['02:00', '05:00']]);
      const starts = await slotStarts(t, owner.token, '2027-10-31', vet.id);
      expect(starts.map(localTime)).toEqual(['02:00', '02:20', '02:40', '04:00', '04:20', '04:40']);
    });
  });

  describe('REQ-F-038 зміна розкладу з наявними записами', () => {
    it('AC-F-038 / BDD-023: вилучення робочого часу з підтвердженим майбутнім прийомом не зберігається й показує прийом', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      const id = await seedAppointment(t, owner.token, booking(D1, '10:00'));
      const res = await setSchedule(t, admin.token, vet.id, D1, [['14:00', '18:00']]);
      expect(res.statusCode).toBe(409);
      assertContractResponse('setStaffScheduleForDate', res);
      expect(res.json()).toMatchObject({ code: 'schedule_conflict', appointmentIds: [id] });
      expect((await getSchedule(t, admin.token, vet.id, D1)).json().intervals).toEqual([{ start: '09:00', end: '13:00' }, { start: '14:00', end: '18:00' }]);
    });

    it('AC-F-038: прийом має вміщуватися в інтервал повністю — часткове виходження блокує зміну', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      const id = await seedAppointment(t, owner.token, booking(D1, '10:00'));
      for (const list of [[['09:00', '10:10']], [['10:10', '13:00']]] as [string, string][][]) {
        const res = await setSchedule(t, admin.token, vet.id, D1, list);
        expect(res.statusCode, JSON.stringify(list)).toBe(409);
        expect(res.json().appointmentIds).toEqual([id]);
      }
      expect((await setSchedule(t, admin.token, vet.id, D1, [['10:00', '10:20']])).statusCode).toBe(200);
    });

    it('AC-F-038: показано всі перешкоджальні прийоми; прийоми інших лікарів і дат не блокують', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      await seedSchedule(t, admin.token, vet2.id, D1);
      await seedSchedule(t, admin.token, vet.id, '2026-12-23');
      const first = await seedAppointment(t, owner.token, booking(D1, '10:00'));
      const second = await seedAppointment(t, owner.token, { ...booking(D1, '11:00'), petId: await extraPet('Бобик') });
      await seedAppointment(t, owner.token, { ...booking(D1, '10:00', vet2.id), petId: await extraPet('Рекс') });
      await seedAppointment(t, owner.token, booking('2026-12-23', '10:00'));
      const res = await setSchedule(t, admin.token, vet.id, D1, [['14:00', '18:00']]);
      expect(res.statusCode).toBe(409);
      expect([...res.json().appointmentIds].sort()).toEqual([first, second].sort());
    });

    it('AC-F-038 / BDD-023: після перенесення або скасування прийому зміна зберігається', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      const first = await seedAppointment(t, owner.token, booking(D1, '10:00'));
      expect((await setSchedule(t, admin.token, vet.id, D1, [['14:00', '18:00']])).statusCode).toBe(409);
      expect((await reschedule(t, owner.token, first, vet.id, at(D1, '14:00'))).statusCode).toBe(200);
      expect((await setSchedule(t, admin.token, vet.id, D1, [['14:00', '18:00']])).statusCode).toBe(200);
      expect((await setSchedule(t, admin.token, vet.id, D1, [['09:00', '12:00']])).statusCode).toBe(409);
      expect((await cancel(t, owner.token, first)).statusCode).toBe(200);
      expect((await setSchedule(t, admin.token, vet.id, D1, [['09:00', '12:00']])).statusCode).toBe(200);
    });

    it('AC-F-038 / BDD-023: початок 09:00 → 09:10 за кінця 13:00 дозволений; прийом 10:00 лишається, слоти з перетином недоступні', async () => {
      await seedSchedule(t, admin.token, vet.id, D1, [['09:00', '13:00']]);
      const id = await seedAppointment(t, owner.token, booking(D1, '10:00'));
      const res = await setSchedule(t, admin.token, vet.id, D1, [['09:10', '13:00']]);
      expect(res.statusCode).toBe(200);
      const kept = await getAppointment(t, owner.token, id);
      expect(ms(kept.json().startsAt)).toBe(ms(at(D1, '10:00')));
      expect(kept.json().status).toBe('Підтверджено');
      const starts = await slotStarts(t, owner.token, D1, vet.id);
      expect(starts).toContain(utc(D1, '09:10'));
      expect(starts).toContain(utc(D1, '09:30'));
      expect(starts).not.toContain(utc(D1, '09:50'));
      expect(starts).not.toContain(utc(D1, '10:10'));
      expect(starts).toContain(utc(D1, '10:30'));
      expect(starts).not.toContain(utc(D1, '09:00'));
    });

    it('AC-F-038 / BDD-023: прийом, що вже почався, і скасований не блокують зміну', async () => {
      await seedSchedule(t, admin.token, vet.id, D0, [['09:00', '13:00']]);
      const past = await seedAppointment(t, owner.token, booking(D0, '10:20'));
      const cancelled = await seedAppointment(t, owner.token, { ...booking(D0, '11:00'), petId: await extraPet('Бобик') });
      expect((await cancel(t, owner.token, cancelled)).statusCode).toBe(200);
      t.clock.set('2026-12-21T09:00:00Z'); // 11:00 за Києвом: початок першого минув
      admin.token = await startSession(t, admin.login, admin.password);
      expect((await setSchedule(t, admin.token, vet.id, D0, [['15:00', '17:00']])).statusCode).toBe(200);
      expect((await getAppointment(t, admin.token, past)).json().status).toBe('Підтверджено');
    });

    it('AC-F-038: у тій самій даті блокує лише майбутній прийом, а не той, що вже почався', async () => {
      await seedSchedule(t, admin.token, vet.id, D0, [['09:00', '13:00']]);
      const started = await seedAppointment(t, owner.token, booking(D0, '10:20'));
      const future = await seedAppointment(t, owner.token, { ...booking(D0, '12:00'), petId: await extraPet('Бобик') });
      t.clock.set('2026-12-21T08:30:00Z'); // 10:30 за Києвом
      admin.token = await startSession(t, admin.login, admin.password);
      const res = await setSchedule(t, admin.token, vet.id, D0, [['09:00', '11:00']]);
      expect(res.statusCode).toBe(409);
      expect(res.json().appointmentIds).toEqual([future]);
      expect(res.json().appointmentIds).not.toContain(started);
    });
  });

  describe('REQ-F-081 перегляд і видалення розкладу на дату', () => {
    it('AC-F-081: розклад без майбутніх підтверджених прийомів видаляється; слоти зникають', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      const res = await deleteSchedule(t, admin.token, vet.id, D1);
      expect(res.statusCode).toBe(204);
      assertContractResponse('deleteStaffScheduleForDate', res);
      expect((await getSchedule(t, admin.token, vet.id, D1)).statusCode).toBe(404);
      expect(await slotStarts(t, owner.token, D1, vet.id)).toEqual([]);
    });

    it('AC-F-081 / BDD-058: за підтвердженого майбутнього прийому — 409 з ідентифікатором; після скасування видалення успішне', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      const id = await seedAppointment(t, owner.token, booking(D1, '10:00'));
      const res = await deleteSchedule(t, admin.token, vet.id, D1);
      expect(res.statusCode).toBe(409);
      assertContractResponse('deleteStaffScheduleForDate', res);
      expect(res.json()).toMatchObject({ code: 'schedule_conflict', appointmentIds: [id] });
      expect((await getSchedule(t, admin.token, vet.id, D1)).statusCode).toBe(200);
      expect((await cancel(t, owner.token, id)).statusCode).toBe(200);
      expect((await deleteSchedule(t, admin.token, vet.id, D1)).statusCode).toBe(204);
    });

    it('AC-F-081: історичні прийоми видалення не блокують', async () => {
      await seedSchedule(t, admin.token, vet.id, D0, [['09:00', '13:00']]);
      await seedAppointment(t, owner.token, booking(D0, '10:20'));
      t.clock.set('2026-12-21T09:00:00Z');
      admin.token = await startSession(t, admin.login, admin.password);
      expect((await deleteSchedule(t, admin.token, vet.id, D0)).statusCode).toBe(204);
    });

    it('AC-F-081: видаляє лише адміністратор; без розкладу — 404; недійсна дата — 400', async () => {
      await seedSchedule(t, admin.token, vet.id, D1);
      for (const actor of [vet.token, owner.token]) {
        const res = await deleteSchedule(t, actor, vet.id, D1);
        expect(res.statusCode).toBe(403);
        assertContractResponse('deleteStaffScheduleForDate', res);
      }
      expect((await deleteSchedule(t, undefined, vet.id, D1)).statusCode).toBe(401);
      const missing = await deleteSchedule(t, admin.token, vet.id, '2026-12-30');
      expect(missing.statusCode).toBe(404);
      assertContractResponse('deleteStaffScheduleForDate', missing);
      expect((await deleteSchedule(t, admin.token, vet.id, '2026-02-30')).statusCode).toBe(400);
      expect((await deleteSchedule(t, admin.token, MISSING, D1)).statusCode).toBe(404);
      expect((await getSchedule(t, admin.token, vet.id, D1)).statusCode).toBe(200);
    });
  });
});
