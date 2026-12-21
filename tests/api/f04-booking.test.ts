import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import {
  at,
  book,
  cancel,
  getAppointment,
  listAppointments,
  ms,
  newKey,
  seedAppointment,
  seedSchedule,
  slotStarts,
  utc,
} from '../support/appointments.ts';
import { createInvitedClient, startClientSession, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { seedConfirmedPet, seedUnconfirmedPet } from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, setBlocked, startSession, type StaffUser } from '../support/staff.ts';

const D0 = '2026-12-21'; // «сьогодні»: 08:00Z = 10:00 за Києвом
const D1 = '2026-12-22';
const MISSING = '00000000-0000-4000-8000-000000000000';

// Пакет F04 (#11), тести T03 (#6): створення запису, час, перетини, конкуренція, повтор, перегляд.
describe('F04 запис на прийом', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let vet2: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;
  let otherPetId: string;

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
    await seedSchedule(t, admin.token, vet.id, D1);
    await seedSchedule(t, admin.token, vet2.id, D1);
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  const mine = (hm: string, over: Record<string, unknown> = {}, date = D1) => ({ clientId: owner.id, petId, veterinarianId: vet.id, startsAt: at(date, hm), ...over });
  const theirs = (hm: string, over: Record<string, unknown> = {}, date = D1) => ({ clientId: other.id, petId: otherPetId, veterinarianId: vet.id, startsAt: at(date, hm), ...over });

  describe('REQ-F-039 створення звичайного запису', () => {
    it('AC-F-039 / BDD-024: доступний інтервал зберігається й одразу показується підтвердженим', async () => {
      const res = await book(t, owner.token, mine('10:20'));
      expect(res.statusCode).toBe(201);
      assertContractResponse('createAppointment', res);
      const appointment = res.json();
      expect(appointment).toMatchObject({ clientId: owner.id, petId, veterinarianId: vet.id, status: 'Підтверджено' });
      expect(ms(appointment.startsAt)).toBe(ms(at(D1, '10:20')));
      expect(ms(appointment.endsAt) - ms(appointment.startsAt)).toBe(20 * 60_000);
      expect(appointment.recommendationId ?? null).toBeNull();
      const seen = await getAppointment(t, owner.token, appointment.id);
      expect(seen.statusCode).toBe(200);
      assertContractResponse('getAppointment', seen);
      expect(seen.json().status).toBe('Підтверджено');
      expect(await slotStarts(t, owner.token, D1, vet.id)).not.toContain(utc(D1, '10:20'));
    });

    it('AC-F-039: адміністратор створює запис клієнта; погодження й послуга не потрібні', async () => {
      const res = await book(t, admin.token, mine('10:00'));
      expect(res.statusCode).toBe(201);
      assertContractResponse('createAppointment', res);
      expect(res.json()).toMatchObject({ clientId: owner.id, petId, status: 'Підтверджено' });
    });

    it('AC-F-039 / AC-F-025 / BDD-012: непідтверджена тварина записується на прийом', async () => {
      const unconfirmed = await seedUnconfirmedPet(t, owner.token, { name: 'Новачок' });
      const res = await book(t, owner.token, mine('10:00', { petId: unconfirmed }));
      expect(res.statusCode).toBe(201);
      assertContractResponse('createAppointment', res);
    });

    it('AC-F-039: клієнт не записує чужу тварину (403) і не створює запис для іншого клієнта (403)', async () => {
      const foreignPet = await book(t, owner.token, mine('10:00', { petId: otherPetId }));
      expect(foreignPet.statusCode).toBe(403);
      assertContractResponse('createAppointment', foreignPet);
      const foreignClient = await book(t, owner.token, theirs('10:20'));
      expect(foreignClient.statusCode).toBe(403);
      assertContractResponse('createAppointment', foreignClient);
      expect((await listAppointments(t, admin.token)).json().items).toEqual([]);
    });

    it('AC-F-039: адміністратор не зв’язує тварину з чужим клієнтом (400)', async () => {
      const res = await book(t, admin.token, mine('10:00', { petId: otherPetId }));
      expect(res.statusCode).toBe(400);
      assertContractResponse('createAppointment', res);
    });

    it('AC-F-039: ветеринар не керує бронюваннями (403); без сеансу — 401', async () => {
      const byVet = await book(t, vet.token, mine('10:00'));
      expect(byVet.statusCode).toBe(403);
      assertContractResponse('createAppointment', byVet);
      const anonymous = await book(t, undefined, mine('10:00'));
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('createAppointment', anonymous);
    });

    it('AC-F-039: недійсні вхідні дані — 400 (поля, невідомі тварина й лікар, адміністратор замість лікаря)', async () => {
      const bad: Record<string, unknown>[] = [
        mine('10:00', { startsAt: 'завтра' }),
        mine('10:00', { idempotencyKey: '' }),
        mine('10:00', { petId: MISSING }),
        mine('10:00', { petId: 'не-ідентифікатор' }),
        mine('10:00', { veterinarianId: MISSING }),
        mine('10:00', { veterinarianId: admin.id }),
        mine('10:00', { clientId: 'не-ідентифікатор' }),
      ];
      for (const payload of bad) {
        const res = await book(t, owner.token, payload as never);
        expect([400, 403], JSON.stringify(payload)).toContain(res.statusCode);
        expect(res.statusCode).not.toBe(201);
        assertContractResponse('createAppointment', res);
      }
      const noKey = await t.app.inject({ method: 'POST', url: '/appointments', headers: { authorization: `Bearer ${owner.token}` }, payload: { clientId: owner.id, petId, veterinarianId: vet.id, startsAt: at(D1, '10:00') } });
      expect(noKey.statusCode).toBe(400);
      assertContractResponse('createAppointment', noKey);
      expect((await listAppointments(t, admin.token)).json().items).toEqual([]);
    });

    it('AC-F-037 / AC-F-039: час поза сіткою, у перерві, поза розкладом і лікаря без розкладу відхиляється (400)', async () => {
      for (const hm of ['10:10', '13:00', '13:20', '08:40', '17:50', '18:00']) {
        const res = await book(t, owner.token, mine(hm));
        expect(res.statusCode, hm).toBe(400);
        assertContractResponse('createAppointment', res);
      }
      const noSchedule = await book(t, owner.token, mine('10:00', { startsAt: at('2026-12-23', '10:00') }));
      expect(noSchedule.statusCode).toBe(400);
      const withSeconds = await book(t, owner.token, mine('10:00', { startsAt: `${at(D1, '10:00').replace('Z', '')}.500Z` }));
      expect(withSeconds.statusCode).toBe(400);
    });

    it('AC-F-039 / REQ-NF-003: час можна подати з будь-яким зсувом — береться момент, а не рядок', async () => {
      const res = await book(t, owner.token, mine('10:00', { startsAt: '2026-12-22T08:00:00+00:00' }));
      expect(res.statusCode).toBe(201);
      expect(ms(res.json().startsAt)).toBe(ms(at(D1, '10:00')));
      const shifted = await book(t, other.token, theirs('10:20', { startsAt: '2026-12-22T01:20:00-07:00' }));
      expect(shifted.statusCode).toBe(201);
      expect(ms(shifted.json().startsAt)).toBe(ms(at(D1, '10:20')));
    });

    it('AC-F-015 / BDD-010: заблокований ветеринар недоступний для нових записів (409); наявні прийоми зберігаються', async () => {
      const existing = await seedAppointment(t, owner.token, mine('10:00'));
      expect((await setBlocked(t, admin.token, vet.id, true)).statusCode).toBe(200);
      const res = await book(t, other.token, theirs('10:20'));
      expect(res.statusCode).toBe(409);
      assertContractResponse('createAppointment', res);
      expect((await getAppointment(t, admin.token, existing)).json()).toMatchObject({ status: 'Підтверджено', veterinarianId: vet.id });
      expect((await setBlocked(t, admin.token, vet.id, false)).statusCode).toBe(200);
      expect((await book(t, other.token, theirs('10:20'))).statusCode).toBe(201);
    });
  });

  describe('REQ-F-040 майбутній час клієнтського запису', () => {
    beforeEach(async () => {
      await seedSchedule(t, admin.token, vet.id, D0, [['09:00', '13:00']]);
    });

    it('AC-F-040 / BDD-024: о 10:00 клієнт не створює запис на 10:00 і раніше; 10:20 дозволений', async () => {
      for (const hm of ['09:00', '09:40', '10:00']) {
        const res = await book(t, owner.token, mine(hm, {}, D0));
        expect(res.statusCode, hm).toBe(400);
        assertContractResponse('createAppointment', res);
      }
      const ok = await book(t, owner.token, mine('10:20', {}, D0));
      expect(ok.statusCode).toBe(201);
    });

    it('AC-F-040: серверна перевірка діє й для адміністратора звичайного запису', async () => {
      const res = await book(t, admin.token, mine('10:00', {}, D0));
      expect(res.statusCode).toBe(400);
      assertContractResponse('createAppointment', res);
    });

    it('AC-F-040: межа — момент початку вже не є майбутнім (10:19:59 → 10:20 дозволено, 10:20:00 → ні)', async () => {
      await seedSchedule(t, admin.token, vet2.id, D0, [['09:00', '13:00']]);
      t.clock.set('2026-12-21T08:19:59Z');
      expect((await book(t, owner.token, mine('10:20', {}, D0))).statusCode).toBe(201);
      t.clock.set('2026-12-21T08:20:00Z');
      const late = await book(t, other.token, theirs('10:20', { veterinarianId: vet2.id }, D0));
      expect(late.statusCode).toBe(400);
      assertContractResponse('createAppointment', late);
    });
  });

  describe('REQ-F-041 перетини та конкурентне бронювання', () => {
    it('AC-F-041 / BDD-025: два конкурентні запити на один інтервал лікаря дають один запис', async () => {
      const results = await Promise.all([book(t, owner.token, mine('10:00')), book(t, other.token, theirs('10:00'))]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
      for (const r of results) assertContractResponse('createAppointment', r);
      expect((await listAppointments(t, admin.token, `from=${encodeURIComponent(at(D1, '10:00'))}&to=${encodeURIComponent(at(D1, '10:20'))}`)).json().items).toHaveLength(1);
    });

    it('AC-F-041: з десяти паралельних запитів клієнтів і адміністратора на один інтервал успішний один', async () => {
      const attempts = Array.from({ length: 10 }, (_, i) => {
        if (i % 3 === 0) return book(t, admin.token, mine('11:00'));
        return i % 2 === 0 ? book(t, owner.token, mine('11:00')) : book(t, other.token, theirs('11:00'));
      });
      const results = await Promise.all(attempts);
      expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
      expect(results.filter((r) => r.statusCode === 409)).toHaveLength(9);
    });

    it('AC-F-041: суміжні інтервали того самого лікаря не конфліктують (10:00–10:20 і 10:20–10:40)', async () => {
      expect((await book(t, owner.token, mine('10:00'))).statusCode).toBe(201);
      expect((await book(t, other.token, theirs('10:20'))).statusCode).toBe(201);
    });

    it('AC-F-041 / BDD-026: тварина не записується в той самий час до іншого лікаря (409), суміжний інтервал дозволений', async () => {
      await seedAppointment(t, owner.token, mine('10:00'));
      const overlap = await book(t, owner.token, mine('10:00', { veterinarianId: vet2.id }));
      expect(overlap.statusCode).toBe(409);
      assertContractResponse('createAppointment', overlap);
      expect((await book(t, owner.token, mine('10:20', { veterinarianId: vet2.id }))).statusCode).toBe(201);
    });

    it('AC-F-041: той самий час для іншої тварини клієнта до іншого лікаря не конфліктує', async () => {
      await seedAppointment(t, owner.token, mine('10:00'));
      const second = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Рекс' });
      expect((await book(t, owner.token, mine('10:00', { petId: second, veterinarianId: vet2.id }))).statusCode).toBe(201);
    });

    it('AC-F-041: одна тварина не може бути одночасно записана до двох лікарів на один час (паралельно)', async () => {
      const results = await Promise.all([book(t, owner.token, mine('12:00')), book(t, admin.token, mine('12:00', { veterinarianId: vet2.id }))]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    });

    it('AC-F-041: скасований запис не займає інтервал — час знову доступний', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      expect((await book(t, other.token, theirs('10:00'))).statusCode).toBe(409);
      expect((await cancel(t, owner.token, id)).statusCode).toBe(200);
      expect(await slotStarts(t, other.token, D1, vet.id)).toContain(utc(D1, '10:00'));
      expect((await book(t, other.token, theirs('10:00'))).statusCode).toBe(201);
      // Тварина теж звільнилась: її повторний запис на цей час (до іншого лікаря) допустимий.
      expect((await book(t, owner.token, mine('10:00', { veterinarianId: vet2.id }))).statusCode).toBe(201);
    });

    it('AC-F-041: невдала спроба не залишає записів', async () => {
      await seedAppointment(t, owner.token, mine('10:00'));
      expect((await book(t, other.token, theirs('10:00'))).statusCode).toBe(409);
      expect((await listAppointments(t, admin.token, `clientId=${other.id}`)).json().items).toEqual([]);
    });
  });

  describe('REQ-F-042 захист від повторного надсилання', () => {
    it('AC-F-042 / BDD-027: повтор тієї самої спроби повертає той самий запис (200), а не дубль чи «зайнято»', async () => {
      const key = newKey();
      const first = await book(t, owner.token, mine('10:00', { idempotencyKey: key }));
      expect(first.statusCode).toBe(201);
      const repeat = await book(t, owner.token, mine('10:00', { idempotencyKey: key }));
      expect(repeat.statusCode).toBe(200);
      assertContractResponse('createAppointment', repeat);
      expect(repeat.json().id).toBe(first.json().id);
      expect(repeat.json()).toMatchObject({ status: 'Підтверджено', startsAt: first.json().startsAt });
      expect((await listAppointments(t, owner.token)).json().items).toHaveLength(1);
    });

    it('AC-F-042: повтор від адміністратора теж ідемпотентний', async () => {
      const key = newKey();
      const first = await book(t, admin.token, mine('10:00', { idempotencyKey: key }));
      const repeat = await book(t, admin.token, mine('10:00', { idempotencyKey: key }));
      expect([first.statusCode, repeat.statusCode]).toEqual([201, 200]);
      expect(repeat.json().id).toBe(first.json().id);
    });

    it('AC-F-042: одночасні повтори однієї спроби дають один запис', async () => {
      const key = newKey();
      const results = await Promise.all([book(t, owner.token, mine('10:00', { idempotencyKey: key })), book(t, owner.token, mine('10:00', { idempotencyKey: key }))]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 201]);
      expect(results[0]?.json().id).toBe(results[1]?.json().id);
      expect((await listAppointments(t, admin.token)).json().items).toHaveLength(1);
    });

    it('AC-F-042: той самий ключ із іншими даними — не повтор (409), новий запис не створюється', async () => {
      const key = newKey();
      expect((await book(t, owner.token, mine('10:00', { idempotencyKey: key }))).statusCode).toBe(201);
      const different = await book(t, owner.token, mine('10:20', { idempotencyKey: key }));
      expect(different.statusCode).toBe(409);
      assertContractResponse('createAppointment', different);
      expect((await listAppointments(t, owner.token)).json().items).toHaveLength(1);
    });

    it('AC-F-042: ключ належить автору спроби — той самий ключ іншого користувача створює окремий запис', async () => {
      const key = newKey();
      const first = await book(t, owner.token, mine('10:00', { idempotencyKey: key }));
      const second = await book(t, other.token, theirs('10:20', { idempotencyKey: key }));
      expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
      expect(first.json().id).not.toBe(second.json().id);
    });

    it('AC-F-042: повтор після нового входу клієнта повертає той самий запис', async () => {
      const key = newKey();
      const first = await book(t, owner.token, mine('10:00', { idempotencyKey: key }));
      owner.token = await startClientSession(t, owner.phone, owner.password);
      const repeat = await book(t, owner.token, mine('10:00', { idempotencyKey: key }));
      expect(repeat.statusCode).toBe(200);
      expect(repeat.json().id).toBe(first.json().id);
    });
  });

  describe('REQ-F-039, REQ-NF-015 перегляд прийомів', () => {
    it('AC-F-039: власник, адміністратор і призначений лікар бачать прийом; чужий клієнт — 403; без сеансу — 401; невідомий — 404', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      for (const viewer of [owner.token, admin.token, vet.token]) {
        const res = await getAppointment(t, viewer, id);
        expect(res.statusCode).toBe(200);
        assertContractResponse('getAppointment', res);
        expect(res.json()).toMatchObject({ id, clientId: owner.id, petId, veterinarianId: vet.id });
      }
      const foreign = await getAppointment(t, other.token, id);
      expect(foreign.statusCode).toBe(403);
      assertContractResponse('getAppointment', foreign);
      expect((await getAppointment(t, undefined, id)).statusCode).toBe(401);
      for (const missing of [MISSING, 'не-ідентифікатор']) {
        const res = await getAppointment(t, admin.token, missing);
        expect(res.statusCode, missing).toBe(404);
        assertContractResponse('getAppointment', res);
      }
    });

    it('AC-F-039: перелік клієнта містить лише його прийоми за часом, включно зі скасованими', async () => {
      const late = await seedAppointment(t, owner.token, mine('11:00'));
      const early = await seedAppointment(t, owner.token, mine('10:00'));
      await seedAppointment(t, other.token, theirs('10:20'));
      expect((await cancel(t, owner.token, late)).statusCode).toBe(200);
      const res = await listAppointments(t, owner.token);
      expect(res.statusCode).toBe(200);
      assertContractResponse('listAppointments', res);
      expect(res.json().items.map((a: { id: string }) => a.id)).toEqual([early, late]);
      expect(res.json().items.map((a: { status: string }) => a.status)).toEqual(['Підтверджено', 'Скасований']);
    });

    it('AC-F-039: клієнт не запитує прийоми чужого клієнта чи тварини (403)', async () => {
      await seedAppointment(t, other.token, theirs('10:20'));
      for (const query of [`clientId=${other.id}`, `petId=${otherPetId}`]) {
        const res = await listAppointments(t, owner.token, query);
        expect(res.statusCode, query).toBe(403);
        assertContractResponse('listAppointments', res);
      }
      expect((await listAppointments(t, undefined)).statusCode).toBe(401);
    });

    it('AC-F-039: адміністратор бачить усі прийоми й фільтрує за твариною, клієнтом і проміжком [from, to)', async () => {
      const a = await seedAppointment(t, owner.token, mine('10:00'));
      const b = await seedAppointment(t, other.token, theirs('10:20'));
      const all = (await listAppointments(t, admin.token)).json().items.map((x: { id: string }) => x.id);
      expect(all).toEqual([a, b]);
      expect((await listAppointments(t, admin.token, `petId=${otherPetId}`)).json().items.map((x: { id: string }) => x.id)).toEqual([b]);
      expect((await listAppointments(t, admin.token, `clientId=${owner.id}`)).json().items.map((x: { id: string }) => x.id)).toEqual([a]);
      const range = (from: string, to: string) => listAppointments(t, admin.token, `from=${encodeURIComponent(at(D1, from))}&to=${encodeURIComponent(at(D1, to))}`);
      expect((await range('10:00', '10:20')).json().items.map((x: { id: string }) => x.id)).toEqual([a]);
      expect((await range('10:20', '10:40')).json().items.map((x: { id: string }) => x.id)).toEqual([b]);
      expect((await range('10:00', '10:40')).json().items).toHaveLength(2);
      const bad = await listAppointments(t, admin.token, 'from=вчора');
      expect(bad.statusCode).toBe(400);
      assertContractResponse('listAppointments', bad);
    });

    it('AC-F-039: ветеринар бачить прийоми, призначені йому', async () => {
      const mineId = await seedAppointment(t, owner.token, mine('10:00'));
      await seedAppointment(t, other.token, theirs('10:00', { veterinarianId: vet2.id }));
      const res = await listAppointments(t, vet.token);
      expect(res.statusCode).toBe(200);
      expect(res.json().items.map((x: { id: string }) => x.id)).toEqual([mineId]);
    });
  });
});
