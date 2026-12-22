/**
 * @fileoverview Локальний адаптер резервного копіювання: `pg_dump`/`pg_restore` у контейнері Docker і копії вкладень з контрольними сумами.
 */

import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Temporal } from '@js-temporal/polyfill';
import type { BackupCopy, BackupTarget } from '../modules/operations/backup.ts';
import type { Clock } from '../shared/clock.ts';
import { isCanonicalUuid } from '../shared/uuid.ts';

/** Клієнтські засоби PostgreSQL 17 за ім’ям бази; паролі в аргументах і журналі не передаються. */
export interface PgTools {
  dump(database: string, outFile: string): Promise<void>;
  restore(inFile: string, database: string): Promise<void>;
  /** Дані однієї таблиці дампа у вигляді SQL (`COPY … FROM stdin`) — для перевірки посилань знімка. */
  tableData(inFile: string, table: string): Promise<string>;
  /** Кількість таблиць схеми `public`: відновлення дозволене лише в порожню базу. */
  publicTableCount(database: string): Promise<number>;
}

/** Виконує команду; помилка містить лише код завершення (stderr може містити рядки підключення, REQ-NF-014). */
function run(command: string, args: string[], io: { stdin?: string; stdout?: string }): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const chunks: Buffer[] = [];
    let written: Promise<void> = Promise.resolve();
    if (io.stdout) {
      const output = createWriteStream(io.stdout, { flags: 'wx', mode: 0o600 });
      written = new Promise<void>((done) => output.once('close', () => done()));
      output.on('error', reject);
      child.stdout.pipe(output);
    } else {
      child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    }
    child.stderr.resume();
    child.stdin.on('error', () => {});
    if (io.stdin) createReadStream(io.stdin).on('error', reject).pipe(child.stdin);
    else child.stdin.end();
    child.on('error', reject);
    child.on('close', (code) => {
      void written.then(() => (code === 0 ? resolvePromise(Buffer.concat(chunks).toString('utf8')) : reject(new Error(`${command} завершився з кодом ${code}`))));
    });
  });
}

/** Засоби всередині контейнера PostgreSQL розробницького Docker-середовища (`docker exec`, локальний сокет контейнера). */
export function createDockerPgTools(options: { container: string; user: string }): PgTools {
  const { container, user } = options;
  const exec = (interactive: boolean, tool: string[]) => ['exec', ...(interactive ? ['-i'] : []), container, ...tool];
  return {
    dump: async (database, outFile) => {
      await run('docker', exec(false, ['pg_dump', '-U', user, '-d', database, '--format=custom', '--no-owner']), { stdout: outFile });
    },
    restore: async (inFile, database) => {
      await run('docker', exec(true, ['pg_restore', '-U', user, '-d', database, '--no-owner', '--exit-on-error']), { stdin: inFile });
    },
    tableData: (inFile, table) => run('docker', exec(true, ['pg_restore', '--data-only', '-t', table, '-f', '-']), { stdin: inFile }),
    publicTableCount: async (database) => {
      const out = await run('docker', exec(false, ['psql', '-U', user, '-d', database, '-tAc', "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"]), {});
      return Number(out.trim());
    },
  };
}

export interface LocalBackupOptions {
  /** Каталог резервних копій; має лежати поза каталогом вкладень. */
  dir: string;
  filesDir: string;
  database: string;
  pg: PgTools;
  clock: Clock;
}

export interface RestoreReport {
  copyId: string;
  startedAt: Temporal.Instant;
  finishedAt: Temporal.Instant;
  durationMs: number;
  fileCount: number;
}

export interface LocalBackupTarget extends BackupTarget {
  /** Пробне або робоче відновлення в порожню базу й порожній каталог вкладень; наявні дані не перезаписуються (REQ-NF-009). */
  restore(copyId: string, to: { database: string; filesDir: string }): Promise<RestoreReport>;
}

interface Manifest {
  id: string;
  createdAt: string;
  database: string;
  dump: { sha256: string; size: number };
  files: { path: string; sha256: string; size: number }[];
}

const DUMP = 'database.dump';
const FILES = 'files';
const MANIFEST = 'manifest.json';

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

const exists = (path: string) => stat(path).then(() => true, () => false);

/** Усі файли каталогу (відносні шляхи через `/`), без тимчасових `.tmp`. */
async function listFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && !entry.name.endsWith('.tmp')) found.push(relative(root, full).split(sep).join('/'));
    }
  };
  await walk(root);
  return found.sort();
}

/** Ключі вкладень, на які посилається дамп: колонка `storage_key` даних таблиці `medical_attachment`. */
function attachmentKeys(copySql: string): string[] {
  const lines = copySql.split('\n');
  const start = lines.findIndex((l) => l.startsWith('COPY public.medical_attachment '));
  if (start < 0) return [];
  const columns = /\(([^)]*)\)/.exec(lines[start] as string)?.[1]?.split(',').map((c) => c.trim()) ?? [];
  const index = columns.indexOf('storage_key');
  if (index < 0) throw new Error('У дампі немає колонки storage_key таблиці вкладень');
  const keys: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line === '\\.') break;
    const key = line.split('\t')[index];
    if (key) keys.push(key);
  }
  return keys;
}

const inside = (parent: string, child: string) => child === parent || child.startsWith(parent + sep);

/**
 * Локальне сховище копій.
 * @throws Error, якщо каталог копій і каталог вкладень містять один одного.
 */
export function createLocalBackupTarget(options: LocalBackupOptions): LocalBackupTarget {
  const dir = resolve(options.dir);
  const filesDir = resolve(options.filesDir);
  const { pg, clock, database } = options;
  // Копії поза каталогом вкладень і навпаки: інакше копія копіювала б сама себе, а видалення зачепило б вкладення.
  if (inside(filesDir, dir) || inside(dir, filesDir)) throw new Error('Каталог копій і каталог вкладень не можуть містити один одного');

  const copyPath = (id: string): string => {
    if (!isCanonicalUuid(id)) throw new Error('Недійсний ідентифікатор копії');
    return join(dir, id);
  };

  async function readManifest(path: string): Promise<Manifest | undefined> {
    try {
      const value = JSON.parse(await readFile(join(path, MANIFEST), 'utf8')) as Manifest;
      const valid = typeof value.id === 'string' && typeof value.createdAt === 'string' && !Number.isNaN(Date.parse(value.createdAt)) && Array.isArray(value.files) && typeof value.dump?.sha256 === 'string';
      return valid ? value : undefined;
    } catch {
      return undefined;
    }
  }

  /** Цілісність: усі файли копії на місці, розмір і SHA-256 збігаються з маніфестом. */
  async function verify(path: string, manifest: Manifest): Promise<void> {
    const bad = () => new Error('Порушено цілісність копії: вміст не збігається з маніфестом (SHA-256)');
    if (!(await exists(join(path, DUMP))) || (await sha256(join(path, DUMP))) !== manifest.dump.sha256) throw bad();
    for (const file of manifest.files) {
      const full = join(path, FILES, ...file.path.split('/'));
      if (!(await exists(full)) || (await sha256(full)) !== file.sha256) throw bad();
    }
  }

  async function create(): Promise<{ id: string }> {
    const id = randomUUID();
    const partial = join(dir, `${id}.partial`);
    await mkdir(partial, { recursive: true, mode: 0o700 });
    try {
      const dump = join(partial, DUMP);
      // Спершу дамп, потім вкладення: файли лише додаються, тож усе, на що посилається дамп, уже лежить у каталозі.
      await pg.dump(database, dump);
      if (await exists(filesDir)) await cp(filesDir, join(partial, FILES), { recursive: true, filter: (source) => !source.endsWith('.tmp') });
      await mkdir(join(partial, FILES), { recursive: true });
      const copied = await listFiles(join(partial, FILES));
      const keys = attachmentKeys(await pg.tableData(dump, 'medical_attachment'));
      const present = new Set(copied.map((p) => p.split('/').pop()));
      const missing = keys.filter((key) => !present.has(key));
      // Копія без хоча б одного вкладення, на яке посилається знімок БД, не є успішною.
      if (missing.length > 0) throw new Error(`Бракує вкладень, на які посилається знімок БД: ${missing.length}`);
      const manifest: Manifest = {
        id,
        createdAt: clock.now().toString(),
        database,
        dump: { sha256: await sha256(dump), size: (await stat(dump)).size },
        files: await Promise.all(copied.map(async (path) => ({ path, sha256: await sha256(join(partial, FILES, ...path.split('/'))), size: (await stat(join(partial, FILES, ...path.split('/')))).size }))),
      };
      await writeFile(join(partial, MANIFEST), JSON.stringify(manifest, null, 2), { flag: 'wx', mode: 0o600 });
      await rename(partial, join(dir, id));
      return { id };
    } catch (error) {
      await rm(partial, { recursive: true, force: true });
      throw error;
    }
  }

  async function list(): Promise<BackupCopy[]> {
    const copies: BackupCopy[] = [];
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || !isCanonicalUuid(entry.name)) continue;
      const manifest = await readManifest(join(dir, entry.name));
      if (manifest?.id === entry.name) copies.push({ id: entry.name, createdAt: Temporal.Instant.from(manifest.createdAt) });
    }
    return copies.sort((a, b) => Temporal.Instant.compare(a.createdAt, b.createdAt));
  }

  async function remove(id: string): Promise<void> {
    await rm(copyPath(id), { recursive: true, force: true });
  }

  async function restore(id: string, to: { database: string; filesDir: string }): Promise<RestoreReport> {
    const path = copyPath(id);
    const startedAt = clock.now();
    const started = performance.now();
    const manifest = await readManifest(path);
    if (!manifest) throw new Error('Копію не знайдено');
    await verify(path, manifest);
    // Наявні дані не перезаписуються: ціль має бути порожньою (БД без таблиць, каталог вкладень відсутній або порожній).
    const target = resolve(to.filesDir);
    if (inside(target, dir) || inside(dir, target)) throw new Error('Каталог відновлення не може збігатися з каталогом копій');
    if (await exists(target)) {
      if ((await readdir(target)).length > 0) throw new Error('Каталог вкладень для відновлення не порожній');
    }
    if ((await pg.publicTableCount(to.database)) > 0) throw new Error('База для відновлення не порожня');
    await pg.restore(join(path, DUMP), to.database);
    await mkdir(dirname(target), { recursive: true });
    await cp(join(path, FILES), target, { recursive: true, errorOnExist: true, force: false });
    return { copyId: id, startedAt, finishedAt: clock.now(), durationMs: Math.round(performance.now() - started), fileCount: manifest.files.length };
  }

  return { create, list, remove, restore };
}
