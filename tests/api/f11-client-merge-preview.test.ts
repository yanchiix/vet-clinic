import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, book, newKey, seedAppointment } from '../support/appointments.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import { createInvitedClient, createPendingClient, getProfile } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { createPetAsStaff, getPet, seedConfirmedPet } from '../support/pets.ts';
import {
  DUP_PHONE,
  KEPT_PHONE,
  D,
  mergeBody,
  mergeProfiles,
  mergeTrailRows,
  previewMerge,
  previewThenMerge,
  seedMergeWorld,
  type MergeWorld,
  digestOf,
} from '../support/merge.ts';
import { bearer } from '../support/staff.ts';

const MISSING = '00000000-0000-4000-8000-000000000000';
const codes = (items: { code: string }[] | undefined) => (items ?? []).map((i) => i.code);

// Пакет F11 (#28), ADD-003: REQ-F-088 перегляд наслідків, конфлікти, застарілий перегляд, паралельні зміни.
describe('F11 REQ-F-088 перегляд наслідків і конфлікти', () => {
  let t: TestApp;
  let w: MergeWorld;

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    w = await seedMergeWorld(t);
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('перегляд наслідків', () => {
    it('AC-F-088 / BDD-065: містить профілі, картки, прийоми за статусами, рядки списку очікування, відбиток', async () => {
      const res = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode, res.body).toBe(200);
      assertContractResponse('previewClientMerge', res);
      const body = res.json();
      expect(body.keptClient).toMatchObject({ id: w.kept.id, phone: KEPT_PHONE, hasPassword: true, archived: false });
      expect(body.duplicateClient).toMatchObject({ id: w.dup.id, phone: DUP_PHONE, hasPassword: true, archived: false });
      expect((body.pets as { id: string; name: string; deceased?: boolean }[]).map((p) => p.id).sort()).toEqual([w.dupPet, w.deadPet].sort());
      expect(body.pets.find((p: { id: string }) => p.id === w.deadPet)).toMatchObject({ name: 'Рекс', deceased: true });
      expect(body.appointmentsByStatus).toEqual({ Підтверджено: 1, Скасований: 1 });
      const waiting = body.waitingListItems as { recommendationId: string; petId: string; hasLinkedAppointment: boolean }[];
      expect(waiting.find((i) => i.recommendationId === w.waitingRec.id)).toMatchObject({ petId: w.dupPet, hasLinkedAppointment: false });
      expect(waiting.find((i) => i.recommendationId === w.linkedRec.id)).toMatchObject({ petId: w.dupPet, hasLinkedAppointment: true });
      expect(body.conflicts).toEqual([]);
      expect(typeof body.previewDigest).toBe('string');
      expect(body.previewDigest.length).toBeGreaterThan(0);
    });

    it('AC-F-088 / BDD-065: двічі поспіль однаковий результат, дані й слід не змінюються', async () => {
      const trailBefore = await mergeTrailRows();
      const first = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      const second = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(first.statusCode).toBe(200);
      expect(second.json()).toEqual(first.json());
      expect(await mergeTrailRows()).toEqual(trailBefore);
      expect((await getPet(t, w.admin.token, w.dupPet)).json().currentOwnerId).toBe(w.dup.id);
    });

    it('AC-F-088 / REQ-F-054, REQ-F-064: у перегляді немає медичного змісту й тексту направлення', async () => {
      const res = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode).toBe(200);
      for (const marker of ['Вялість', 'Загальний аналіз крові', 'УЗД черевної порожнини', 'Спостерігати за апетитом', 'Давати воду']) {
        expect(res.body, marker).not.toContain(marker);
      }
    });

    it('AC-F-088 / BDD-064: ветеринар і клієнт — 403, без входу — 401', async () => {
      for (const token of [w.vet.token, w.kept.token, w.dup.token]) {
        const res = await previewMerge(t, token, w.kept.id, w.dup.id);
        expect(res.statusCode).toBe(403);
        assertContractResponse('previewClientMerge', res);
      }
      expect((await previewMerge(t, undefined, w.kept.id, w.dup.id)).statusCode).toBe(401);
    });

    it('AC-F-088: без duplicateClientId — 400; неіснуючий профіль — 404', async () => {
      const noParam = await previewMerge(t, w.admin.token, w.kept.id);
      expect(noParam.statusCode).toBe(400);
      assertContractResponse('previewClientMerge', noParam);
      for (const [kept, dup] of [[MISSING, w.dup.id], [w.kept.id, MISSING]] as const) {
        const res = await previewMerge(t, w.admin.token, kept, dup);
        expect(res.statusCode).toBe(404);
        assertContractResponse('previewClientMerge', res);
      }
    });
  });

  describe('застереження (не блокують)', () => {
    it('AC-F-088: залишуваний профіль без пароля, а в дубля є — kept_without_access; об’єднання можливе, пароль не копіюється', async () => {
      const pending = await createPendingClient(t, w.admin.token, '+380931112244', { firstName: 'Олена', lastName: 'Бойко' });
      const preview = await previewMerge(t, w.admin.token, pending, w.dup.id);
      expect(codes(preview.json().warnings)).toContain('kept_without_access');
      expect(preview.json().keptClient.hasPassword).toBe(false);
      const res = await mergeProfiles(t, w.admin.token, pending, mergeBody(w.dup.id, digestOf(preview)));
      expect(res.statusCode, res.body).toBe(200);
      const login = await t.app.inject({ method: 'POST', url: '/auth/client-sessions', payload: { phone: '+380931112244', password: w.dup.password } });
      expect(login.statusCode).toBe(401);
      expect((await getProfile(t, w.admin.token, pending)).json().pets).toHaveLength(2);
    });

    it('AC-F-088 / BDD-063: однакові кличка й вид у двох профілів — possible_duplicate_pets, картки не об’єднуються', async () => {
      const twin = await seedConfirmedPet(t, w.admin.token, w.kept.id, { name: 'Мурка' });
      const preview = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(codes(preview.json().warnings)).toContain('possible_duplicate_pets');
      expect(preview.json().conflicts).toEqual([]);
      const res = await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.dup.id, digestOf(preview)));
      expect(res.statusCode, res.body).toBe(200);
      for (const id of [twin, w.dupPet]) expect((await getPet(t, w.admin.token, id)).json().currentOwnerId).toBe(w.kept.id);
    });

    it('AC-F-088: рядок списку очікування з прийомом — застереження waiting_list_with_appointment', async () => {
      const preview = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(codes(preview.json().warnings)).toContain('waiting_list_with_appointment');
    });
  });

  describe('блокувальні конфлікти', () => {
    it('AC-F-088 / BDD-072: архівний профіль як будь-яка зі сторін — 409 merge_profile_archived', async () => {
      const first = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(first.res.statusCode, first.res.body).toBe(200);
      const third = await createInvitedClient(t, w.admin.token, '+380931112244');
      for (const [kept, dup] of [[third.id, w.dup.id], [w.dup.id, third.id]] as const) {
        const preview = await previewMerge(t, w.admin.token, kept, dup);
        expect(preview.statusCode).toBe(200);
        expect(codes(preview.json().conflicts)).toContain('merge_profile_archived');
        const res = await mergeProfiles(t, w.admin.token, kept, mergeBody(dup, digestOf(preview)));
        expect(res.statusCode, res.body).toBe(409);
        expect(res.json().code).toBe('merge_profile_archived');
        expect((res.json().details?.conflicts ?? []).map((c: { code: string }) => c.code)).toContain('merge_profile_archived');
        assertContractResponse('mergeClientProfiles', res);
      }
    });

    it('AC-F-088 / BDD-072: незавершене особисте відновлення доступу — 409 merge_access_recovery_open; без змін', async () => {
      const recovery = await t.app.inject({
        method: 'POST',
        url: '/auth/client-access-recoveries',
        headers: bearer(w.admin.token),
        payload: { clientId: w.dup.id, result: 'positive' },
      });
      expect(recovery.statusCode, recovery.body).toBe(201);
      const preview = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(codes(preview.json().conflicts)).toContain('merge_access_recovery_open');
      const res = await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.dup.id, digestOf(preview)));
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().code).toBe('merge_access_recovery_open');
      expect((await getPet(t, w.admin.token, w.dupPet)).json().currentOwnerId).toBe(w.dup.id);
    });
  });

  describe('застарілий перегляд', () => {
    it('AC-F-088 / BDD-066: після зміни стану виконання зі старим відбитком — 409 merge_preview_stale, нічого не перенесено', async () => {
      const before = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      const extra = await seedAppointment(t, w.admin.token, { clientId: w.dup.id, petId: w.dupPet, veterinarianId: w.vet.id, startsAt: at(D, '12:00') });
      const trailBefore = await mergeTrailRows();
      const stale = await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.dup.id, digestOf(before)));
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.json().code).toBe('merge_preview_stale');
      assertContractResponse('mergeClientProfiles', stale);
      expect((await getPet(t, w.admin.token, w.dupPet)).json().currentOwnerId).toBe(w.dup.id);
      expect(await mergeTrailRows()).toEqual(trailBefore);
      const fresh = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(digestOf(fresh)).not.toBe(digestOf(before));
      expect(fresh.json().appointmentsByStatus).toEqual({ Підтверджено: 2, Скасований: 1 });
      const ok = await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.dup.id, digestOf(fresh)));
      expect(ok.statusCode, ok.body).toBe(200);
      expect((await getAppointment(extra)).clientId).toBe(w.kept.id);
    });

    it('AC-F-088 / BDD-066: нова картка в профілі-дубля теж робить перегляд застарілим', async () => {
      const before = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      const created = await createPetAsStaff(t, w.admin.token, w.dup.id, { name: 'Новий' });
      expect(created.statusCode, created.body).toBe(201);
      const stale = await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.dup.id, digestOf(before)));
      expect(stale.statusCode).toBe(409);
      expect(stale.json().code).toBe('merge_preview_stale');
    });

    it('AC-F-088: відбиток чужої пари профілів не підходить', async () => {
      const third = await createInvitedClient(t, w.admin.token, '+380931112244');
      const other = await previewMerge(t, w.admin.token, third.id, w.dup.id);
      const res = await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.dup.id, digestOf(other)));
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe('merge_preview_stale');
    });
  });

  const getAppointment = async (id: string) =>
    (await t.app.inject({ method: 'GET', url: `/appointments/${id}`, headers: bearer(w.admin.token) })).json() as { clientId: string };

  describe('паралельні запити до реальної БД', () => {
    const owners = async (ids: string[]) => Promise.all(ids.map(async (id) => (await getPet(t, w.admin.token, id)).json().currentOwnerId as string));

    it('AC-F-088 / BDD-067: той самий профіль-дубль у два різні залишувані — рівно один успіх, інший 409, без 5xx', async () => {
      const third = await createInvitedClient(t, w.admin.token, '+380931112244');
      const [p1, p2] = await Promise.all([previewMerge(t, w.admin.token, w.kept.id, w.dup.id), previewMerge(t, w.admin.token, third.id, w.dup.id)]);
      const [a, b] = await Promise.all([
        mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.dup.id, digestOf(p1))),
        mergeProfiles(t, w.admin.token, third.id, mergeBody(w.dup.id, digestOf(p2))),
      ]);
      expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
      const winner = a.statusCode === 200 ? w.kept.id : third.id;
      expect(await owners([w.dupPet, w.deadPet])).toEqual([winner, winner]);
      expect((await getAppointment(w.dupAppt)).clientId).toBe(winner);
      expect((await mergeTrailRows()).filter((r) => r.row.includes(w.dup.id) && r.row.includes('positive'))).toHaveLength(1);
    });

    it('AC-F-088 / BDD-068: перехресні об’єднання A→B і B→A — рівно один успіх, без 5xx і тупика', async () => {
      for (let i = 0; i < 3; i += 1) {
        const a = await createInvitedClient(t, w.admin.token, `+38067000000${i}`);
        const b = await createInvitedClient(t, w.admin.token, `+38067100000${i}`);
        const petA = await seedConfirmedPet(t, w.admin.token, a.id, { name: `А${i}` });
        const petB = await seedConfirmedPet(t, w.admin.token, b.id, { name: `Б${i}` });
        const [ab, ba] = await Promise.all([previewMerge(t, w.admin.token, a.id, b.id), previewMerge(t, w.admin.token, b.id, a.id)]);
        const [x, y] = await Promise.all([
          mergeProfiles(t, w.admin.token, a.id, mergeBody(b.id, digestOf(ab))),
          mergeProfiles(t, w.admin.token, b.id, mergeBody(a.id, digestOf(ba))),
        ]);
        expect([x.statusCode, y.statusCode].sort(), `ітерація ${i}`).toEqual([200, 409]);
        const winner = x.statusCode === 200 ? a.id : b.id;
        expect(await owners([petA, petB])).toEqual([winner, winner]);
      }
    });

    it('AC-F-088: чотири паралельні об’єднання того самого дубля — рівно один успіх, решта 409', async () => {
      const targets = [w.kept.id];
      for (let i = 0; i < 3; i += 1) targets.push((await createInvitedClient(t, w.admin.token, `+38093000000${i}`)).id);
      const previews = await Promise.all(targets.map((id) => previewMerge(t, w.admin.token, id, w.dup.id)));
      const results = await Promise.all(targets.map((id, i) => mergeProfiles(t, w.admin.token, id, mergeBody(w.dup.id, digestOf(previews[i]!)))));
      const codesSeen = results.map((r) => r.statusCode).sort();
      expect(codesSeen).toEqual([200, 409, 409, 409]);
      const winner = targets[results.findIndex((r) => r.statusCode === 200)]!;
      expect(await owners([w.dupPet, w.deadPet])).toEqual([winner, winner]);
    });

    it('AC-F-088 / BDD-070: бронювання для профілю-дубля під час об’єднання — прийом або під залишуваним профілем, або відхилений', async () => {
      for (let i = 0; i < 4; i += 1) {
        const dup = await createInvitedClient(t, w.admin.token, `+38050200000${i}`);
        const kept = await createInvitedClient(t, w.admin.token, `+38050300000${i}`);
        const pet = await seedConfirmedPet(t, w.admin.token, dup.id, { name: `Гість${i}` });
        const preview = await previewMerge(t, w.admin.token, kept.id, dup.id);
        const [merged, booked] = await Promise.all([
          mergeProfiles(t, w.admin.token, kept.id, mergeBody(dup.id, digestOf(preview))),
          book(t, w.admin.token, { clientId: dup.id, petId: pet, veterinarianId: w.vet.id, startsAt: at(D, `${14 + i}:00`), idempotencyKey: newKey() }),
        ]);
        expect([200, 409], `merge #${i}`).toContain(merged.statusCode);
        expect([201, 409], `book #${i}`).toContain(booked.statusCode);
        if (merged.statusCode === 200) {
          // Об’єднано: під архівним профілем нових записів немає.
          expect((await getPet(t, w.admin.token, pet)).json().currentOwnerId).toBe(kept.id);
          if (booked.statusCode === 201) expect((await getAppointment(booked.json().id)).clientId, `book #${i}`).toBe(kept.id);
        } else {
          // Перегляд застарів: прийом збережено під профілем-дублем, нічого не перенесено.
          expect(merged.json().code).toBe('merge_preview_stale');
          expect(booked.statusCode).toBe(201);
          expect((await getAppointment(booked.json().id)).clientId).toBe(dup.id);
        }
      }
    });

    it('AC-F-088 / BDD-070: нова картка для профілю-дубля під час об’єднання не лишається під архівним профілем', async () => {
      for (let i = 0; i < 4; i += 1) {
        const dup = await createInvitedClient(t, w.admin.token, `+38050400000${i}`);
        const kept = await createInvitedClient(t, w.admin.token, `+38050500000${i}`);
        await seedConfirmedPet(t, w.admin.token, dup.id, { name: `Перша${i}` });
        const preview = await previewMerge(t, w.admin.token, kept.id, dup.id);
        const [merged, created] = await Promise.all([
          mergeProfiles(t, w.admin.token, kept.id, mergeBody(dup.id, digestOf(preview))),
          createPetAsStaff(t, w.admin.token, dup.id, { name: `Друга${i}` }),
        ]);
        expect([200, 409]).toContain(merged.statusCode);
        expect([201, 409]).toContain(created.statusCode);
        if (merged.statusCode === 200 && created.statusCode === 201) {
          expect((await getPet(t, w.admin.token, created.json().id)).json().currentOwnerId).toBe(kept.id);
        }
        if (merged.statusCode === 200) {
          const profile = (await getProfile(t, w.admin.token, dup.id)).json();
          expect(profile.mergedInto).toBe(kept.id);
          expect(profile.pets ?? []).toEqual([]);
        }
      }
    });
  });
});
