import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLocalFileStorage } from '../../src/integrations/local-file-storage.ts';

// F05: локальне сховище вкладень — безпечні ключі, атомарний запис, вилучення.
describe('локальне сховище файлів', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'vet-files-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const names = async (): Promise<string[]> => {
    const all: string[] = [];
    for (const shard of await readdir(root)) all.push(...(await readdir(join(root, shard))));
    return all;
  };

  it('REQ-F-057: файл зберігається й читається без змін під ключем-UUID', async () => {
    const storage = createLocalFileStorage(root);
    const key = randomUUID();
    const data = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3]);
    await storage.put(key, data);
    expect(Buffer.compare((await storage.get(key)) as Buffer, data)).toBe(0);
    expect(await names()).toEqual([key]);
  });

  it('REQ-NF-015: ключ, що не є UUID (вихід за каталог, розділювачі), відхиляється для запису, читання й вилучення', async () => {
    const storage = createLocalFileStorage(root);
    for (const key of ['../escape', '..\\escape', 'a/b', '', 'scan.pdf', `${randomUUID()}/../x`, randomUUID().toUpperCase()]) {
      await expect(storage.put(key, Buffer.from('x')), key).rejects.toThrow();
      await expect(storage.get(key), key).rejects.toThrow();
      await expect(storage.remove(key), key).rejects.toThrow();
    }
  });

  it('REQ-F-058: невдалий запис не лишає ні файла, ні тимчасового залишку; відсутній файл читається як undefined', async () => {
    const storage = createLocalFileStorage(root);
    const key = randomUUID();
    await expect(storage.put(key, 12345 as never)).rejects.toThrow();
    expect(await names()).toEqual([]);
    expect(await storage.get(key)).toBeUndefined();
  });

  it('REQ-F-058: вилучення прибирає файл; повторне вилучення не є помилкою', async () => {
    const storage = createLocalFileStorage(root);
    const key = randomUUID();
    await storage.put(key, Buffer.from('дані'));
    await storage.remove(key);
    await storage.remove(key);
    expect(await storage.get(key)).toBeUndefined();
  });
});
