import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, book, cancel, deleteAppointment, getAppointment, listAppointments, newKey, reschedule, seedAppointment, seedSchedule } from '../support/appointments.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import {
  CLINICAL,
  cancelRecommendation,
  clinicalOn,
  clinicalRelative,
  getRecommendation,
  homeOn,
  seedRecommendation,
  seedReferral,
  setAppointmentStatus,
  waitingList,
  type RecommendationView,
} from '../support/care.ts';
import { createInvitedClient, type ClientUser } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { seedDescription } from '../support/medical.ts';
import { seedConfirmedPet } from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, type StaffUser } from '../support/staff.ts';

const D = '2026-09-28';
const D2 = '2026-09-30';
const MISSING = '00000000-0000-4000-8000-000000000000';

// Пакет F06 (#13), тести T03 (#6): список очікування, запис за рекомендацією, повернення за статусами, конкуренція.
describe('F06 список очікування й запис за рекомендацією', () => {
  let t: TestApp;
  let admin: StaffUser;
  let vet: StaffUser;
  let vet2: StaffUser;
  let owner: ClientUser;
  let other: ClientUser;
  let petId: string;
  let otherPetId: string;
  let rec: RecommendationView;

  const waitingIds = async (): Promise<string[]> => ((await waitingList(t, admin.token)).json().items as { recommendationId: string }[]).map((r) => r.recommendationId);
  const mine = (hm: string, recommendationId?: string, date = D, over: Record<string, unknown> = {}) => ({
    clientId: owner.id,
    petId,
    veterinarianId: vet.id,
    startsAt: at(date, hm),
    ...(recommendationId === undefined ? {} : { extra: { recommendationId } }),
    ...over,
  });
  const linked = async (token: string, hm: string, recommendationId = rec.id, date = D, over: Record<string, unknown> = {}): Promise<string> =>
    seedAppointment(t, token, mine(hm, recommendationId, date, over));

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    t.clock.set('2026-09-20T08:00:00Z');
    t.sms.reset();
    admin = await seedAdministrator(t);
    vet = await createActiveStaff(t, admin.token, 'vet.one', 'veterinarian');
    vet2 = await createActiveStaff(t, admin.token, 'vet.two', 'veterinarian');
    owner = await createInvitedClient(t, admin.token, '+380671234567');
    other = await createInvitedClient(t, admin.token, '+380501112233');
    petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
    otherPetId = await seedConfirmedPet(t, admin.token, other.id, { name: 'Бобик' });
    for (const v of [vet, vet2]) {
      await seedSchedule(t, admin.token, v.id, D);
      await seedSchedule(t, admin.token, v.id, D2);
    }
    rec = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-08'));
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-064, REQ-F-068 список очікування запису', () => {
    it('AC-F-068 / BDD-046: клінічна рекомендація без прийому видима адміністратору з клієнтом, контактом, твариною, датою й рекомендацією щодо запису', async () => {
      const res = await waitingList(t, admin.token);
      expect(res.statusCode).toBe(200);
      assertContractResponse('listAppointmentWaitingRecommendations', res);
      expect(res.json()).toEqual({
        items: [
          {
            recommendationId: rec.id,
            clientName: 'Петро Шевченко',
            contact: '+380671234567',
            petName: 'Мурка',
            recommendedDate: '2026-10-08',
            recommendationText: expect.stringMatching(/\S/),
            bookingGuidance: CLINICAL.bookingGuidance,
          },
        ],
      });
    });

    it('AC-F-068: для відносного строку рядок містить строк і обрану підставу (прийом чи процедуру)', async () => {
      const appointmentId = await seedAppointment(t, owner.token, mine('09:00'));
      const relative = await seedRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id: appointmentId }, 10));
      const res = await waitingList(t, admin.token);
      assertContractResponse('listAppointmentWaitingRecommendations', res);
      const row = (res.json().items as Record<string, unknown>[]).find((r) => r['recommendationId'] === relative.id);
      expect(row).toEqual({
        recommendationId: relative.id,
        clientName: 'Петро Шевченко',
        contact: '+380671234567',
        petName: 'Мурка',
        relativeDays: 10,
        dateBasis: { type: 'appointment', id: appointmentId },
        recommendationText: expect.stringMatching(/\S/),
        bookingGuidance: CLINICAL.bookingGuidance,
      });
    });

    it('AC-F-064 / BDD-037: адміністратор не бачить діагнозу, лікування, дієти, домашніх інструкцій і версій — лише організаційні поля', async () => {
      const appointmentId = await seedAppointment(t, owner.token, mine('09:00'));
      await seedDescription(t, vet.token, appointmentId, { diagnosis: 'Гастрит-маркер', treatment: 'Омепразол-маркер', diet: 'Дієта-маркер' });
      await seedRecommendation(t, vet.token, homeOn(petId, '2026-10-12', { homeInstruction: 'Інструкція-маркер' }));
      await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-09', { recommendationText: 'Панкреатит-маркер, схема-лікування-маркер' }));
      const res = await waitingList(t, admin.token);
      const text = res.body;
      for (const marker of ['Гастрит-маркер', 'Омепразол-маркер', 'Дієта-маркер', 'Інструкція-маркер', 'Панкреатит-маркер', 'схема-лікування-маркер', CLINICAL.recommendationText, 'homeInstruction', 'versions', 'diagnosis']) expect(text).not.toContain(marker);
      const allowed = ['recommendationId', 'clientName', 'contact', 'petName', 'recommendedDate', 'relativeDays', 'dateBasis', 'recommendationText', 'bookingGuidance'];
      for (const row of res.json().items as Record<string, unknown>[]) for (const key of Object.keys(row)) expect(allowed, key).toContain(key);
    });

    it('AC-F-064: список очікування бачить лише адміністратор — ветеринар, клієнти (403), без сеансу — 401', async () => {
      for (const token of [vet.token, vet2.token, owner.token, other.token]) {
        const res = await waitingList(t, token);
        expect(res.statusCode).toBe(403);
        assertContractResponse('listAppointmentWaitingRecommendations', res);
      }
      const anonymous = await waitingList(t, undefined);
      expect(anonymous.statusCode).toBe(401);
      assertContractResponse('listAppointmentWaitingRecommendations', anonymous);
    });

    it('AC-F-068: без чинних клінічних рекомендацій список порожній (200)', async () => {
      await cancelRecommendation(t, vet.token, rec.id);
      const res = await waitingList(t, admin.token);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ items: [] });
    });

    it('AC-F-068 / BDD-047: домашня, скасована рекомендації й направлення до списку не входять; історія зберігається', async () => {
      const home = await seedRecommendation(t, vet.token, homeOn(petId, '2026-10-12'));
      const canceled = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-10'));
      await cancelRecommendation(t, vet.token, canceled.id, { reason: 'Не потрібна' });
      await seedReferral(t, vet.token, petId);
      expect(await waitingIds()).toEqual([rec.id]);
      expect(((await getRecommendation(t, vet.token, home.id)).json() as RecommendationView).format).toBe('Вдома');
      expect(((await getRecommendation(t, vet.token, canceled.id)).json() as RecommendationView).canceled).toBe(true);
    });

    it('AC-F-068: минулість рекомендованої дати сама не вилучає рекомендацію зі списку', async () => {
      const past = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-09-01'));
      expect(await waitingIds()).toEqual(expect.arrayContaining([past.id, rec.id]));
    });

    it('AC-F-068: рядки різних клієнтів і тварин — по одному на рекомендацію, з контактом свого клієнта', async () => {
      const foreign = await seedRecommendation(t, vet2.token, clinicalOn(otherPetId, '2026-10-20'));
      const rows = (await waitingList(t, admin.token)).json().items as { recommendationId: string; petName: string; contact: string }[];
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.recommendationId === foreign.id)).toMatchObject({ petName: 'Бобик', contact: '+380501112233' });
      expect(rows.find((r) => r.recommendationId === rec.id)).toMatchObject({ petName: 'Мурка', contact: '+380671234567' });
    });
  });

  describe('REQ-F-069 запис за рекомендацією', () => {
    it('AC-F-069: клієнт записує свою тварину за рекомендацією — зв’язок зберігається й видно всім дозволеним ролям; рекомендація залишає список', async () => {
      const res = await book(t, owner.token, mine('10:00', rec.id));
      expect(res.statusCode).toBe(201);
      assertContractResponse('createAppointment', res);
      expect(res.json()).toMatchObject({ recommendationId: rec.id, status: 'Підтверджено', petId, veterinarianId: vet.id });
      const id = res.json().id as string;
      for (const token of [owner.token, admin.token, vet.token]) {
        expect((await getAppointment(t, token, id)).json().recommendationId, 'getAppointment').toBe(rec.id);
      }
      const listed = (await listAppointments(t, owner.token)).json().items as { id: string; recommendationId: string | null }[];
      expect(listed.find((a) => a.id === id)?.recommendationId).toBe(rec.id);
      expect(await waitingIds()).toEqual([]);
    });

    it('AC-F-069: адміністратор записує клієнта за рекомендацією — зв’язок зберігається, рекомендація залишає список', async () => {
      const res = await book(t, admin.token, mine('10:00', rec.id));
      expect(res.statusCode).toBe(201);
      expect(res.json().recommendationId).toBe(rec.id);
      expect(await waitingIds()).toEqual([]);
    });

    it('AC-F-069: звичайний запис без рекомендації має recommendationId = null й не торкається списку очікування', async () => {
      const res = await book(t, owner.token, mine('10:00'));
      expect(res.statusCode).toBe(201);
      expect(res.json().recommendationId).toBeNull();
      expect(await waitingIds()).toEqual([rec.id]);
    });

    it('AC-F-069 / BDD-046: невдале бронювання (зайнятий, не за розкладом, минулий час) не прибирає рекомендацію зі списку й не створює зв’язку', async () => {
      await seedAppointment(t, other.token, { clientId: other.id, petId: otherPetId, veterinarianId: vet.id, startsAt: at(D, '10:00') });
      const busy = await book(t, owner.token, mine('10:00', rec.id));
      expect(busy.statusCode).toBe(409);
      assertContractResponse('createAppointment', busy);
      const offGrid = await book(t, owner.token, mine('10:07', rec.id));
      expect(offGrid.statusCode).toBe(400);
      const past = await book(t, owner.token, mine('10:00', rec.id, '2026-09-19'));
      expect(past.statusCode).toBe(400);
      expect(await waitingIds()).toEqual([rec.id]);
      const own = (await listAppointments(t, admin.token, `petId=${petId}`)).json().items;
      expect(own).toEqual([]);
    });

    it('BDD-046: після успішного запису на інший день, ніж рекомендована дата, збережені рекомендована дата й строк', async () => {
      const appointmentId = await seedAppointment(t, owner.token, mine('09:00'));
      const relative = await seedRecommendation(t, vet.token, clinicalRelative(petId, { type: 'appointment', id: appointmentId }, 10));
      expect((await book(t, owner.token, mine('11:00', relative.id, D2))).statusCode).toBe(201);
      expect(await waitingIds()).toEqual([rec.id]);
      expect((await getRecommendation(t, vet.token, relative.id)).json()).toMatchObject({ recommendedDate: '2026-10-08', relativeDays: 10 });
    });

    it('AC-F-069: невідома чи некоректна рекомендація — 400; рекомендація іншої тварини — 400 (для клієнта й адміністратора)', async () => {
      const foreign = await seedRecommendation(t, vet.token, clinicalOn(otherPetId, '2026-10-08'));
      for (const [token, id] of [[owner.token, MISSING], [owner.token, 'не-ідентифікатор'], [owner.token, foreign.id], [admin.token, foreign.id]] as const) {
        const res = await book(t, token, mine('10:00', id));
        expect(res.statusCode, id).toBe(400);
        assertContractResponse('createAppointment', res);
      }
      expect(await waitingIds()).toEqual(expect.arrayContaining([rec.id, foreign.id]));
    });

    it('AC-F-072: за домашньою рекомендацією онлайн-запис недоступний (400); вона не отримує зв’язку', async () => {
      const home = await seedRecommendation(t, vet.token, homeOn(petId, '2026-10-12'));
      const res = await book(t, owner.token, mine('10:00', home.id));
      expect(res.statusCode).toBe(400);
      assertContractResponse('createAppointment', res);
      expect((await listAppointments(t, admin.token, `petId=${petId}`)).json().items).toEqual([]);
    });

    it('AC-F-071: за скасованою рекомендацією нове бронювання заборонене (409)', async () => {
      await cancelRecommendation(t, vet.token, rec.id);
      for (const token of [owner.token, admin.token]) {
        const res = await book(t, token, mine('10:00', rec.id));
        expect(res.statusCode).toBe(409);
        assertContractResponse('createAppointment', res);
      }
      expect((await listAppointments(t, admin.token, `petId=${petId}`)).json().items).toEqual([]);
    });

    it('AC-F-069 / BDD-048: за рекомендацією з підтвердженим прийомом інший запис на інший час не створюється (409)', async () => {
      await linked(owner.token, '10:00');
      for (const token of [owner.token, admin.token]) {
        const res = await book(t, token, mine('11:00', rec.id));
        expect(res.statusCode).toBe(409);
        assertContractResponse('createAppointment', res);
      }
      expect(((await listAppointments(t, admin.token, `petId=${petId}`)).json().items as unknown[]).length).toBe(1);
    });

    it('AC-F-069 / BDD-048: після скасування прийому повторний запис за рекомендацією дозволений, після проведення — ні', async () => {
      const first = await linked(owner.token, '10:00');
      expect((await cancel(t, owner.token, first)).statusCode).toBe(200);
      const second = await linked(owner.token, '11:00');
      await setAppointmentStatus(second, 'Проведений');
      const third = await book(t, owner.token, mine('12:00', rec.id));
      expect(third.statusCode).toBe(409);
      assertContractResponse('createAppointment', third);
      expect(await waitingIds()).toEqual([]);
    });

    it('REQ-F-042: повтор тієї самої спроби з рекомендацією повертає той самий прийом (200); той самий ключ з іншою рекомендацією — 409', async () => {
      const idempotencyKey = newKey();
      const first = await book(t, owner.token, { ...mine('10:00', rec.id), idempotencyKey });
      expect(first.statusCode).toBe(201);
      const replay = await book(t, owner.token, { ...mine('10:00', rec.id), idempotencyKey });
      expect(replay.statusCode).toBe(200);
      assertContractResponse('createAppointment', replay);
      expect(replay.json()).toEqual(first.json());
      const second = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-09'));
      const conflicting = await book(t, owner.token, { ...mine('10:00', second.id), idempotencyKey });
      expect(conflicting.statusCode).toBe(409);
      expect(await waitingIds()).toEqual([second.id]);
    });

    it('BDD-048: одночасні записи за однією рекомендацією від клієнта й адміністратора на різні часи й лікарів — створено лише один прийом', async () => {
      const attempts = [
        book(t, owner.token, mine('10:00', rec.id)),
        book(t, admin.token, mine('11:00', rec.id)),
        book(t, owner.token, mine('12:00', rec.id, D, { veterinarianId: vet2.id })),
        book(t, admin.token, mine('10:20', rec.id, D2, { veterinarianId: vet2.id })),
        book(t, owner.token, mine('15:00', rec.id, D2)),
        book(t, admin.token, mine('16:00', rec.id, D2)),
      ];
      const results = await Promise.all(attempts);
      const codes = results.map((r) => r.statusCode).sort();
      expect(codes).toEqual([201, 409, 409, 409, 409, 409]);
      for (const res of results) assertContractResponse('createAppointment', res);
      const stored = (await listAppointments(t, admin.token, `petId=${petId}`)).json().items as { status: string; recommendationId: string }[];
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ status: 'Підтверджено', recommendationId: rec.id });
      expect(await waitingIds()).toEqual([]);
    });

    it('BDD-048: після одночасних спроб і скасування переможця рекомендація знову доступна для запису', async () => {
      const results = await Promise.all([book(t, owner.token, mine('10:00', rec.id)), book(t, admin.token, mine('11:00', rec.id))]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
      const winner = results.find((r) => r.statusCode === 201)?.json().id as string;
      expect((await cancel(t, owner.token, winner)).statusCode).toBe(200);
      expect(await waitingIds()).toEqual([rec.id]);
      expect((await book(t, owner.token, mine('15:00', rec.id))).statusCode).toBe(201);
    });
  });

  describe('REQ-F-070, REQ-F-071, REQ-F-082 повернення рекомендації до списку', () => {
    it('AC-F-070: скасування прийому повертає чинну клінічну рекомендацію до списку; запис за нею знову доступний', async () => {
      const id = await linked(owner.token, '10:00');
      expect(await waitingIds()).toEqual([]);
      expect((await cancel(t, owner.token, id)).statusCode).toBe(200);
      expect(await waitingIds()).toEqual([rec.id]);
      expect((await book(t, admin.token, mine('11:00', rec.id))).statusCode).toBe(201);
    });

    it('AC-F-070 / BDD-032: неявка повертає рекомендацію навіть із минулою рекомендованою датою', async () => {
      const past = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-09-01'));
      const id = await linked(owner.token, '10:00', past.id);
      expect(await waitingIds()).toEqual([rec.id]);
      await setAppointmentStatus(id, 'Неявка');
      expect(await waitingIds()).toEqual(expect.arrayContaining([past.id, rec.id]));
    });

    it('AC-F-070 / BDD-034: проведений прийом не повертає рекомендацію; виправлення «Проведений» → «Підтверджено» також не повертає', async () => {
      const id = await linked(owner.token, '10:00');
      await setAppointmentStatus(id, 'Проведений');
      expect(await waitingIds()).toEqual([]);
      await setAppointmentStatus(id, 'Підтверджено');
      expect(await waitingIds()).toEqual([]);
      expect((await getRecommendation(t, vet.token, rec.id)).json()).not.toHaveProperty('performed');
    });

    it('AC-F-070: проведення не змінює стан рекомендації — окремого стану «Виконана» немає', async () => {
      const id = await linked(owner.token, '10:00');
      await setAppointmentStatus(id, 'Проведений');
      const seen = (await getRecommendation(t, vet.token, rec.id)).json() as RecommendationView;
      expect(seen).toMatchObject({ canceled: false, format: 'У клініці' });
      for (const key of ['status', 'state', 'completed', 'done', 'performed']) expect(seen).not.toHaveProperty(key);
    });

    it('AC-F-071 / BDD-045: за скасованої рекомендації подальше скасування чи неявка прийому не повертають її до списку; прийом не змінюється', async () => {
      const first = await linked(owner.token, '10:00');
      const second = await seedRecommendation(t, vet.token, clinicalOn(petId, '2026-10-09'));
      const noShow = await linked(owner.token, '11:00', second.id);
      await cancelRecommendation(t, vet.token, rec.id);
      await cancelRecommendation(t, vet.token, second.id);
      expect((await getAppointment(t, owner.token, first)).json()).toMatchObject({ status: 'Підтверджено', recommendationId: rec.id });
      expect((await cancel(t, owner.token, first)).statusCode).toBe(200);
      await setAppointmentStatus(noShow, 'Неявка');
      expect(await waitingIds()).toEqual([]);
    });

    it('REQ-F-082: видалення помилкового прийому, створеного адміністратором, повертає пов’язану клінічну рекомендацію до списку', async () => {
      const id = await linked(admin.token, '10:00');
      expect(await waitingIds()).toEqual([]);
      expect((await deleteAppointment(t, admin.token, id, 'Помилковий запис')).statusCode).toBe(204);
      expect(await waitingIds()).toEqual([rec.id]);
    });

    it('REQ-F-082: прийом, створений клієнтом, видалити не можна (409), тому рекомендація лишається пов’язаною', async () => {
      const id = await linked(owner.token, '10:00');
      expect((await deleteAppointment(t, admin.token, id, 'Помилка')).statusCode).toBe(409);
      expect(await waitingIds()).toEqual([]);
    });
  });

  describe('REQ-F-043, REQ-F-044 перенесення прийому за рекомендацією', () => {
    it('AC-F-043 / BDD-028: успішне перенесення зберігає зв’язок; рекомендація не повертається до списку', async () => {
      const id = await linked(owner.token, '10:00');
      const res = await reschedule(t, owner.token, id, vet.id, at(D2, '11:00'));
      expect(res.statusCode).toBe(200);
      assertContractResponse('rescheduleAppointment', res);
      expect(res.json()).toMatchObject({ recommendationId: rec.id, status: 'Підтверджено' });
      expect(await waitingIds()).toEqual([]);
    });

    it('AC-F-044: перенесення до іншого лікаря адміністратором зберігає зв’язок із рекомендацією', async () => {
      const id = await linked(owner.token, '10:00');
      const res = await reschedule(t, admin.token, id, vet2.id, at(D, '11:00'));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ recommendationId: rec.id, veterinarianId: vet2.id });
      expect(await waitingIds()).toEqual([]);
    });

    it('AC-F-043 / BDD-028: невдале перенесення (новий час зайнятий) залишає старий запис і зв’язок без змін', async () => {
      await seedAppointment(t, other.token, { clientId: other.id, petId: otherPetId, veterinarianId: vet.id, startsAt: at(D2, '11:00') });
      const id = await linked(owner.token, '10:00');
      const res = await reschedule(t, owner.token, id, vet.id, at(D2, '11:00'));
      expect(res.statusCode).toBe(409);
      expect((await getAppointment(t, owner.token, id)).json()).toMatchObject({ recommendationId: rec.id, veterinarianId: vet.id, startsAt: expect.any(String) });
      expect(new Date((await getAppointment(t, owner.token, id)).json().startsAt).toISOString()).toBe(new Date(at(D, '10:00')).toISOString());
      expect(await waitingIds()).toEqual([]);
    });

    it('AC-F-043 / BDD-028: скасована рекомендація не заважає перенесенню; зв’язок і скасований стан рекомендації зберігаються', async () => {
      const id = await linked(owner.token, '10:00');
      await cancelRecommendation(t, vet.token, rec.id, { reason: 'Тварина одужала' });
      const res = await reschedule(t, owner.token, id, vet.id, at(D2, '11:00'));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ recommendationId: rec.id, status: 'Підтверджено' });
      expect((await getRecommendation(t, vet.token, rec.id)).json()).toMatchObject({ canceled: true, cancellationReason: 'Тварина одужала' });
      expect(await waitingIds()).toEqual([]);
    });

    it('AC-F-044: зміна лікаря блокується за наявності медичного запису прийому (409), прийом лишається без змін; перенесення до того самого лікаря дозволене', async () => {
      const id = await seedAppointment(t, owner.token, mine('10:00'));
      await seedDescription(t, vet.token, id);
      const blocked = await reschedule(t, admin.token, id, vet2.id, at(D, '11:00'));
      expect(blocked.statusCode).toBe(409);
      assertContractResponse('rescheduleAppointment', blocked);
      expect((await getAppointment(t, admin.token, id)).json()).toMatchObject({ veterinarianId: vet.id });
      const sameVet = await reschedule(t, admin.token, id, vet.id, at(D, '11:00'));
      expect(sameVet.statusCode, sameVet.body).toBe(200);
    });
  });
});
