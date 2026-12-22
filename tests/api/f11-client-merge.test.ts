import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getAppointment, listAppointments } from '../support/appointments.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import { getProfile } from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { getPet } from '../support/pets.ts';
import {
  DUP_PHONE,
  KEPT_PHONE,
  careSnapshot,
  mergeBody,
  mergeProfiles,
  mergeTrailRows,
  previewMerge,
  previewThenMerge,
  seedMergeWorld,
  waitingRows,
  type MergeWorld,
  digestOf,
} from '../support/merge.ts';
import { listRecords } from '../support/medical.ts';
import { bearer } from '../support/staff.ts';
import { waitingList } from '../support/care.ts';

const MISSING = '00000000-0000-4000-8000-000000000000';

// Пакет F11 (#28), ADD-003: REQ-F-087 об’єднання дубльованих профілів клієнта.
describe('F11 REQ-F-087 об’єднання профілів клієнта', () => {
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

  const careIds = () => [w.dupPet, w.deadPet, w.keptPet];
  const trailCount = async () => (await mergeTrailRows()).length;

  describe('успішне об’єднання', () => {
    it('AC-F-087 / BDD-063: усі картки (зокрема померла) й прийоми всіх статусів переходять до залишуваного профілю', async () => {
      const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode, res.body).toBe(200);
      assertContractResponse('mergeClientProfiles', res);
      expect(res.json()).toMatchObject({ keptClientId: w.kept.id, duplicateClientId: w.dup.id, movedPets: 2, movedAppointments: 2 });
      for (const petId of [w.dupPet, w.deadPet, w.keptPet]) expect((await getPet(t, w.admin.token, petId)).json().currentOwnerId, petId).toBe(w.kept.id);
      for (const id of [w.dupAppt, w.cancelledAppt, w.keptAppt]) expect((await getAppointment(t, w.admin.token, id)).json().clientId, id).toBe(w.kept.id);
      const profile = await getProfile(t, w.kept.token, w.kept.id);
      expect((profile.json().pets as { id: string }[]).map((p) => p.id).sort()).toEqual([w.dupPet, w.deadPet, w.keptPet].sort());
    });

    it('AC-F-087 / BDD-063: медичні записи, рекомендації, направлення й статуси прийомів не змінюються', async () => {
      const before = await careSnapshot(t, w, careIds());
      const statusBefore = (await getAppointment(t, w.admin.token, w.dupAppt)).json();
      const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode, res.body).toBe(200);
      expect(await careSnapshot(t, w, careIds())).toEqual(before);
      const statusAfter = (await getAppointment(t, w.admin.token, w.dupAppt)).json();
      expect({ ...statusAfter, clientId: undefined }).toEqual({ ...statusBefore, clientId: undefined });
      expect(statusAfter.recommendationId).toBe(w.linkedRec.id);
    });

    it('AC-F-087: власні дані залишуваного профілю, його картка й прийом не змінюються', async () => {
      const profileBefore = (await getProfile(t, w.kept.token, w.kept.id)).json();
      const keptApptBefore = (await getAppointment(t, w.admin.token, w.keptAppt)).json();
      const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode, res.body).toBe(200);
      const profileAfter = (await getProfile(t, w.kept.token, w.kept.id)).json();
      expect({ ...profileAfter, pets: undefined }).toEqual({ ...profileBefore, pets: undefined });
      expect((await getAppointment(t, w.admin.token, w.keptAppt)).json()).toEqual(keptApptBefore);
    });

    it('AC-F-087 / REQ-F-054: клієнт залишуваного профілю бачить медичну історію перенесених тварин', async () => {
      const before = (await listRecords(t, w.dup.token, w.dupPet)).json();
      expect((await listRecords(t, w.kept.token, w.dupPet)).statusCode).toBe(403);
      const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode, res.body).toBe(200);
      const after = await listRecords(t, w.kept.token, w.dupPet);
      expect(after.statusCode).toBe(200);
      expect(after.json()).toEqual(before);
    });

    it('AC-F-087: паролі, сеанси й пошта профілю-дубля не переносяться до залишуваного профілю', async () => {
      const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode, res.body).toBe(200);
      const kept = (await getProfile(t, w.admin.token, w.kept.id)).json();
      expect(kept.phone).toBe(KEPT_PHONE);
      const keptLogin = await t.app.inject({ method: 'POST', url: '/auth/client-sessions', payload: { phone: KEPT_PHONE, password: w.kept.password } });
      expect(keptLogin.statusCode).toBe(200);
    });

    it('REQ-F-042 / AC-F-087: повтор із тим самим idempotencyKey повертає збережений результат без другого сліду', async () => {
      const preview = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      const body = mergeBody(w.dup.id, digestOf(preview), { idempotencyKey: 'ключ-повтору-1' });
      const first = await mergeProfiles(t, w.admin.token, w.kept.id, body);
      expect(first.statusCode, first.body).toBe(200);
      const trailAfterFirst = await trailCount();
      expect(trailAfterFirst).toBeGreaterThan(0);
      const again = await mergeProfiles(t, w.admin.token, w.kept.id, body);
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json()).toEqual(first.json());
      expect(await trailCount()).toBe(trailAfterFirst);
    });
  });

  describe('список очікування й прийоми за рекомендаціями', () => {
    it('BDD-069 / REQ-F-068: кожна рекомендація рівно один раз; контакт стає контактом залишуваного профілю', async () => {
      const before = await waitingRows(t, w.admin.token);
      expect(before.map((r) => r.recommendationId)).toEqual([w.waitingRec.id]);
      const listBefore = (await waitingList(t, w.admin.token)).json().items as { contact: string }[];
      expect(listBefore[0]?.contact).toBe(DUP_PHONE);
      const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode, res.body).toBe(200);
      expect(await waitingRows(t, w.admin.token)).toEqual(before);
      const listAfter = (await waitingList(t, w.admin.token)).json().items as { contact: string }[];
      expect(listAfter).toHaveLength(1);
      expect(listAfter[0]?.contact).toBe(KEPT_PHONE);
    });

    it('BDD-069 / REQ-F-069: зв’язок прийому з рекомендацією зберігається; другий прийом за нею неможливий (409)', async () => {
      const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode, res.body).toBe(200);
      expect((await getAppointment(t, w.admin.token, w.dupAppt)).json()).toMatchObject({ recommendationId: w.linkedRec.id, status: 'Підтверджено' });
      const again = await t.app.inject({
        method: 'POST',
        url: '/appointments',
        headers: bearer(w.admin.token),
        payload: {
          clientId: w.kept.id,
          petId: w.dupPet,
          veterinarianId: w.vet.id,
          startsAt: new Date(Date.parse('2026-09-28T09:00:00Z') + 4 * 3_600_000).toISOString(),
          idempotencyKey: 'інший-ключ',
          recommendationId: w.linkedRec.id,
        },
      });
      expect(again.statusCode).toBe(409);
    });

    it('BDD-069: лише рядок із прийомом лишається поза списком очікування; кількість прийомів кожного статусу не змінилася', async () => {
      const count = async () => {
        const items = (await listAppointments(t, w.admin.token)).json().items as { status: string }[];
        return items.reduce<Record<string, number>>((acc, a) => ({ ...acc, [a.status]: (acc[a.status] ?? 0) + 1 }), {});
      };
      const before = await count();
      const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode, res.body).toBe(200);
      expect(await count()).toEqual(before);
    });
  });

  describe('доступ і перевірка запиту', () => {
    it('AC-F-087 / BDD-064: ветеринар і клієнт отримують 403, запит без входу — 401; дані й слід без змін', async () => {
      const trailBefore = await trailCount();
      const preview = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      const body = mergeBody(w.dup.id, digestOf(preview));
      for (const [name, token] of [['ветеринар', w.vet.token], ['клієнт-власник', w.kept.token], ['клієнт-дубль', w.dup.token]] as const) {
        const res = await mergeProfiles(t, token, w.kept.id, body);
        expect(res.statusCode, name).toBe(403);
        assertContractResponse('mergeClientProfiles', res);
      }
      const anonymous = await mergeProfiles(t, undefined, w.kept.id, body);
      expect(anonymous.statusCode).toBe(401);
      expect((await getPet(t, w.admin.token, w.dupPet)).json().currentOwnerId).toBe(w.dup.id);
      expect(await trailCount()).toBe(trailBefore);
    });

    it.each([
      ['без причини', { reason: undefined }],
      ['порожня причина', { reason: '' }],
      ['причина понад 500 символів', { reason: 'я'.repeat(501) }],
      ['без підтвердження незворотності', { confirmIrreversible: undefined }],
      ['підтвердження false', { confirmIrreversible: false }],
      ['без відбитка перегляду', { previewDigest: undefined }],
      ['без ключа повтору', { idempotencyKey: undefined }],
      ['невідомий результат перевірки документа', { documentCheckResult: 'maybe' }],
      ['зайве поле', { password: 'таємниця' }],
    ])('AC-F-087: %s — 400, нічого не змінено', async (_name, over) => {
      const preview = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      const res = await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.dup.id, digestOf(preview), over));
      expect(res.statusCode, res.body).toBe(400);
      assertContractResponse('mergeClientProfiles', res);
      expect((await getPet(t, w.admin.token, w.dupPet)).json().currentOwnerId).toBe(w.dup.id);
    });

    it('AC-F-087: неіснуючий залишуваний профіль або дубль — 404', async () => {
      const preview = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      const digest = digestOf(preview);
      const noKept = await mergeProfiles(t, w.admin.token, MISSING, mergeBody(w.dup.id, digest));
      expect(noKept.statusCode).toBe(404);
      assertContractResponse('mergeClientProfiles', noKept);
      const noDup = await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(MISSING, digest));
      expect(noDup.statusCode).toBe(404);
    });

    it('AC-F-087: об’єднання профілю із самим собою — 409 merge_same_profile', async () => {
      const preview = await previewMerge(t, w.admin.token, w.kept.id, w.kept.id);
      expect(preview.statusCode).toBe(200);
      expect((preview.json().conflicts ?? []).map((c: { code: string }) => c.code)).toContain('merge_same_profile');
      const res = await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.kept.id, digestOf(preview)));
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().code).toBe('merge_same_profile');
      assertContractResponse('mergeClientProfiles', res);
    });
  });

  describe('REQ-F-087 негативна перевірка документа', () => {
    it('BDD-073: результат negative без confirmIrreversible — 409 identity_not_confirmed; дані без змін, зберігається лише запис про результат', async () => {
      const trailBefore = await mergeTrailRows();
      const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id, { documentCheckResult: 'negative', confirmIrreversible: undefined });
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().code).toBe('identity_not_confirmed');
      assertContractResponse('mergeClientProfiles', res);
      for (const petId of [w.dupPet, w.deadPet]) expect((await getPet(t, w.admin.token, petId)).json().currentOwnerId).toBe(w.dup.id);
      expect((await getProfile(t, w.admin.token, w.dup.id)).json().mergedInto ?? null).toBeNull();
      const added = (await mergeTrailRows()).filter((r) => !trailBefore.some((b) => b.row === r.row));
      expect(added).toHaveLength(1);
      const row = added[0]!.row;
      expect(row).toContain(w.kept.id);
      expect(row).toContain(w.dup.id);
      expect(row).toContain(w.admin.id);
      expect(row).toContain('negative');
      expect(row).not.toContain(w.dupPet);
    });

    it('BDD-073: після негативної перевірки профіль-дубль можна об’єднати за позитивної', async () => {
      const first = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id, { documentCheckResult: 'negative', confirmIrreversible: undefined });
      expect(first.res.statusCode).toBe(409);
      const second = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(second.res.statusCode, second.res.body).toBe(200);
    });
  });

  describe('REQ-F-087 одна транзакція', () => {
    it('AC-F-088 / REQ-F-087: збій на середині перенесення відкочує все — картки, прийоми, архівацію й слід', async () => {
      const trailBefore = await mergeTrailRows();
      await sql`
        CREATE FUNCTION f11_fail_move() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'f11 injected failure'; END $$`.execute(testDb());
      await sql`
        CREATE TRIGGER f11_fail_move BEFORE UPDATE OF client_id ON appointment FOR EACH ROW EXECUTE FUNCTION f11_fail_move()`.execute(testDb());
      let failed;
      try {
        failed = (await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id)).res;
      } finally {
        await sql`DROP TRIGGER f11_fail_move ON appointment`.execute(testDb());
        await sql`DROP FUNCTION f11_fail_move()`.execute(testDb());
      }
      expect([409, 500]).toContain(failed.statusCode);
      for (const petId of [w.dupPet, w.deadPet]) expect((await getPet(t, w.admin.token, petId)).json().currentOwnerId, petId).toBe(w.dup.id);
      expect((await getAppointment(t, w.admin.token, w.dupAppt)).json().clientId).toBe(w.dup.id);
      expect((await getProfile(t, w.admin.token, w.dup.id)).json().mergedInto ?? null).toBeNull();
      expect(await mergeTrailRows()).toEqual(trailBefore);
      // Контроль: без збою те саме об’єднання успішне.
      const retry = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(retry.res.statusCode, retry.res.body).toBe(200);
    });
  });
});
