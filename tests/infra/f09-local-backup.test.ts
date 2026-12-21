import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDockerPgTools, createLocalBackupTarget, type LocalBackupTarget } from '../../src/integrations/local-backup.ts';
import { createLocalFileStorage } from '../../src/integrations/local-file-storage.ts';
import { createDb } from '../../src/shared/db.ts';
import { createBackupService } from '../../src/modules/operations/backup.ts';
import { createLogger } from '../../src/shared/logging.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import { FlakyMailer } from '../support/backup.ts';
import { createInvitedClient } from '../support/clients.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { testDatabaseUrl } from '../support/env.ts';
import { sampleFile, seedWithFiles } from '../support/medical.ts';
import { seedConfirmedPet } from '../support/pets.ts';
import { createActiveStaff, seedAdministrator, type StaffUser } from '../support/staff.ts';

const CONTAINER = process.env['BACKUP_TEST_PG_CONTAINER'] ?? 'vet-clinic-db-1';
const SOURCE_DB = new URL(testDatabaseUrl()).pathname.slice(1);
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');

// F09: локальний адаптер резервування PostgreSQL 17 і вкладень (REQ-NF-007…009). Працює з реальною БД Docker і
// тимчасовими каталогами; не підтверджує окреме розміщення, швидкість на робочих обсягах і відновлення за 4 години (V01/INT-OPS).
// Кожна дія pg-засобів — окремий `docker exec`; на повільних машинах тест відновлення перевищує типовий ліміт 15 с.
describe('F09 локальний адаптер резервування', { timeout: 90_000 }, () => {
  let t: TestApp;
  let root: string;
  let filesDir: string;
  let backupDir: string;
  let target: LocalBackupTarget;
  let admin: StaffUser;
  let vet: StaffUser;
  let petId: string;
  const scratch: string[] = [];

  const fileStorage = () => createLocalFileStorage(filesDir);
  const pg = () => createDockerPgTools({ container: CONTAINER, user: 'vet_clinic' });
  const makeTarget = (over: Partial<Parameters<typeof createLocalBackupTarget>[0]> = {}) =>
    createLocalBackupTarget({ dir: backupDir, filesDir, database: SOURCE_DB, pg: pg(), clock: t.clock, ...over });

  /** Порожня база для відновлення; видаляється після тесту. */
  async function scratchDatabase(): Promise<string> {
    const name = `vet_restore_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    await sql`CREATE DATABASE ${sql.id(name)}`.execute(testDb());
    scratch.push(name);
    return name;
  }
  const connect = (database: string) => {
    const url = new URL(testDatabaseUrl());
    url.pathname = `/${database}`;
    return createDb(url.toString(), 1);
  };
  const hashes = async (dir: string): Promise<Map<string, string>> => {
    const result = new Map<string, string>();
    for (const shard of await readdir(dir).catch(() => [] as string[])) {
      for (const name of await readdir(join(dir, shard))) result.set(name, sha(await readFile(join(dir, shard, name))));
    }
    return result;
  };

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    root = await mkdtemp(join(tmpdir(), 'vet-backup-'));
    filesDir = join(root, 'files');
    backupDir = join(root, 'backups');
    await mkdir(filesDir);
    await mkdir(backupDir);
    t.clock.set('2026-12-21T08:00:00Z');
    // Застосунок із реальним локальним сховищем вкладень: БД і файли утворюють узгоджений набір.
    await t.app.close();
    t = await createTestApp({ db: testDb(), files: fileStorage() });
    admin = await seedAdministrator(t);
    vet = await createActiveStaff(t, admin.token, 'vet.one', 'veterinarian');
    const owner = await createInvitedClient(t, admin.token, '+380671234567');
    petId = await seedConfirmedPet(t, admin.token, owner.id, { name: 'Мурка' });
    await seedWithFiles(t, vet.token, petId, [sampleFile('pdf', 2048, 3), sampleFile('png', 4096, 9)]);
    target = makeTarget();
  });
  afterEach(async () => {
    for (const name of scratch.splice(0)) await sql`DROP DATABASE IF EXISTS ${sql.id(name)} WITH (FORCE)`.execute(testDb());
    await rm(root, { recursive: true, force: true });
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  it('AC-NF-007: створення копії дає придатну копію з часом за годинником; перелік містить її й лише її', async () => {
    const { id } = await target.create();
    const copies = await target.list();
    expect(copies).toEqual([{ id, createdAt: t.clock.now() }]);
  });

  it('AC-NF-007 / BDD-050: відновлення в окрему порожню базу повертає картки, історію й вкладення тієї ж миті копіювання; файли відкриваються, байти збігаються', async () => {
    const before = await hashes(filesDir);
    expect(before.size).toBe(2);
    const { id } = await target.create();
    const restoredDb = await scratchDatabase();
    const restoredFiles = join(root, 'restored-files');
    const report = await target.restore(id, { database: restoredDb, filesDir: restoredFiles });
    expect(report).toMatchObject({ copyId: id, fileCount: 2 });
    expect(report.durationMs).toBeGreaterThanOrEqual(0);
    expect(await hashes(restoredFiles)).toEqual(before);

    const restored = connect(restoredDb);
    try {
      const source = testDb();
      for (const table of ['pet', 'client_profile', 'medical_record', 'medical_record_version', 'medical_attachment', 'staff_account'] as const) {
        const a = await sql<{ n: string }>`SELECT count(*)::text AS n FROM ${sql.table(table)}`.execute(source);
        const b = await sql<{ n: string }>`SELECT count(*)::text AS n FROM ${sql.table(table)}`.execute(restored);
        expect(b.rows[0]?.n, table).toBe(a.rows[0]?.n);
      }
      // Кожне вкладення відновлених записів має відповідний файл (узгодженість БД і файлів).
      const keys = await sql<{ storage_key: string }>`SELECT storage_key FROM medical_attachment`.execute(restored);
      expect(keys.rows).toHaveLength(2);
      for (const { storage_key } of keys.rows) expect(before.has(storage_key)).toBe(true);
      expect((await hashes(restoredFiles)).has(keys.rows[0]?.storage_key as string)).toBe(true);
    } finally {
      await restored.destroy();
    }
  });

  it('AC-NF-007: зміни після моменту копіювання (нова картка й новий файл) у відновленій копії відсутні', async () => {
    const { id } = await target.create();
    const owner2 = await createInvitedClient(t, admin.token, '+380501112233');
    const late = await seedConfirmedPet(t, admin.token, owner2.id, { name: 'Пізня' });
    await seedWithFiles(t, vet.token, late, [sampleFile('jpeg', 1024, 5)]);
    const restoredDb = await scratchDatabase();
    const restoredFiles = join(root, 'restored-files');
    await target.restore(id, { database: restoredDb, filesDir: restoredFiles });
    const restored = connect(restoredDb);
    try {
      const pets = await sql<{ name: string }>`SELECT name FROM pet`.execute(restored);
      expect(pets.rows.map((p) => p.name)).toEqual(['Мурка']);
      const attachments = await sql<{ n: string }>`SELECT count(*)::text AS n FROM medical_attachment`.execute(restored);
      expect(attachments.rows[0]?.n).toBe('2');
    } finally {
      await restored.destroy();
    }
  });

  it('AC-NF-008: незавершена копія й каталог без чинного маніфеста не вважаються придатними копіями', async () => {
    const { id } = await target.create();
    await mkdir(join(backupDir, `${randomUUID()}.partial`));
    await mkdir(join(backupDir, randomUUID()));
    const broken = randomUUID();
    await mkdir(join(backupDir, broken));
    await writeFile(join(backupDir, broken, 'manifest.json'), '{не json');
    expect((await target.list()).map((c) => c.id)).toEqual([id]);
  });

  it('AC-NF-007: пошкоджений файл копії виявляється під час відновлення — відновлення відхиляється, цільова база й каталог лишаються порожніми', async () => {
    const { id } = await target.create();
    const files = await readdir(join(backupDir, id), { recursive: true, withFileTypes: true });
    const victim = files.find((f) => f.isFile() && f.name !== 'manifest.json' && /^[0-9a-f-]{36}$/.test(f.name));
    expect(victim).toBeDefined();
    await writeFile(join(victim!.parentPath, victim!.name), Buffer.from('пошкоджено'));
    const restoredDb = await scratchDatabase();
    const restoredFiles = join(root, 'restored-files');
    await expect(target.restore(id, { database: restoredDb, filesDir: restoredFiles })).rejects.toThrow(/цілісн|integrity|SHA/i);
    const restored = connect(restoredDb);
    try {
      const tables = await sql<{ n: string }>`SELECT count(*)::text AS n FROM information_schema.tables WHERE table_schema = 'public'`.execute(restored);
      expect(tables.rows[0]?.n).toBe('0');
    } finally {
      await restored.destroy();
    }
    expect(await stat(restoredFiles).then(() => true, () => false)).toBe(false);
  });

  it('REQ-NF-009: відновлення ніколи не перезаписує — непорожня база чи непорожній каталог вкладень відхиляються', async () => {
    const { id } = await target.create();
    const restoredDb = await scratchDatabase();
    const restoredFiles = join(root, 'restored-files');
    await target.restore(id, { database: restoredDb, filesDir: restoredFiles });
    await expect(target.restore(id, { database: await scratchDatabase(), filesDir: restoredFiles })).rejects.toThrow();
    await expect(target.restore(id, { database: restoredDb, filesDir: join(root, 'other-files') })).rejects.toThrow();
  });

  it('REQ-NF-014: ідентифікатор копії не може вийти за каталог копій (недійсний ідентифікатор); невідома копія — «не знайдено»; файли поза каталогом копій не зачіпаються', async () => {
    await target.create();
    for (const id of ['../files', '..', 'a/b']) {
      await expect(target.restore(id, { database: await scratchDatabase(), filesDir: join(root, 'restored') })).rejects.toThrow(/недійсний ідентифікатор/i);
      await expect(target.remove(id)).rejects.toThrow(/недійсний ідентифікатор/i);
    }
    await expect(target.restore(randomUUID(), { database: await scratchDatabase(), filesDir: join(root, 'restored') })).rejects.toThrow(/не знайдено/i);
    expect((await readdir(filesDir)).length).toBeGreaterThan(0);
  });

  it('AC-NF-008: видалення копії прибирає її з переліку й диска', async () => {
    const first = await target.create();
    t.clock.advance({ minutes: 60 });
    const second = await target.create();
    expect(second.id).not.toBe(first.id);
    await target.remove(first.id);
    expect((await target.list()).map((c) => c.id)).toEqual([second.id]);
    expect(await readdir(backupDir)).toEqual([second.id]);
  });

  it('AC-F-074: помилка дампа (база не існує) — створення відхиляється, жодних слідів копії не лишається', async () => {
    const broken = makeTarget({ database: 'vet_no_such_database' });
    await expect(broken.create()).rejects.toThrow();
    expect(await readdir(backupDir)).toEqual([]);
    expect(await broken.list()).toEqual([]);
  });

  it('REQ-NF-008: каталог копій усередині каталогу вкладень (або навпаки, або той самий) відхиляється — копії мають лежати окремо', () => {
    expect(() => makeTarget({ dir: join(filesDir, 'backups') })).toThrow();
    expect(() => makeTarget({ dir: filesDir })).toThrow();
    expect(() => makeTarget({ dir: root })).toThrow();
  });

  it('AC-NF-007, REQ-F-074: сервіс резервування з реальним адаптером створює копію, лист не надсилається; після невдачі адаптера лист один', async () => {
    const mailer = new FlakyMailer(t.clock);
    const logger = createLogger({ level: 'error', destination: { write: () => {} } });
    const service = createBackupService({ target, mailer, clock: t.clock, alertEmail: 'tech.owner@clinic.example', logger });
    expect(await service.runBackup()).toMatchObject({ status: 'created' });
    expect(mailer.attempts).toEqual([]);
    const broken = createBackupService({ target: makeTarget({ database: 'vet_no_such_database' }), mailer, clock: t.clock, alertEmail: 'tech.owner@clinic.example', logger });
    expect(await broken.runBackup()).toMatchObject({ status: 'failed', notification: 'sent' });
    expect(await broken.runBackup()).toMatchObject({ status: 'failed', notification: 'suppressed' });
    expect(mailer.attempts).toHaveLength(1);
  });
  it('AC-NF-007 / BDD-050: якщо бракує хоча б одного файла, на який посилається знімок БД, копія не створюється й не вважається успішною — слідів не лишається', async () => {
    const [victim] = [...(await hashes(filesDir)).keys()];
    await rm(join(filesDir, (victim as string).slice(0, 2), victim as string));
    await expect(target.create()).rejects.toThrow(/бракує/i);
    expect(await readdir(backupDir)).toEqual([]);
    expect(await target.list()).toEqual([]);
  });

  it('AC-NF-007: сервіс резервування вважає копію без частини вкладень невдалою — надсилає лист, копії не додає', async () => {
    const [victim] = [...(await hashes(filesDir)).keys()];
    await rm(join(filesDir, (victim as string).slice(0, 2), victim as string));
    const mailer = new FlakyMailer(t.clock);
    const logger = createLogger({ level: 'error', destination: { write: () => {} } });
    const service = createBackupService({ target, mailer, clock: t.clock, alertEmail: 'tech.owner@clinic.example', logger });
    expect(await service.runBackup()).toMatchObject({ status: 'failed', notification: 'sent' });
    expect(await target.list()).toEqual([]);
  });

  it('AC-NF-007: сторонній файл у каталозі вкладень, на який немає посилань, копії не заважає й не псує відновлення', async () => {
    const stray = randomUUID();
    await mkdir(join(filesDir, stray.slice(0, 2)), { recursive: true });
    await writeFile(join(filesDir, stray.slice(0, 2), stray), Buffer.from('без посилання'));
    const { id } = await target.create();
    const report = await target.restore(id, { database: await scratchDatabase(), filesDir: join(root, 'restored-files') });
    expect(report.fileCount).toBe(3);
  });
});
