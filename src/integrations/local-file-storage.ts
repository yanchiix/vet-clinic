/**
 * @fileoverview Локальна файлова реалізація сховища вкладень (порт `FileStorage`).
 */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { isCanonicalUuid } from '../shared/uuid.ts';
import type { FileStorage } from './ports.ts';

/**
 * Локальне сховище: файл лежить під ключем-UUID у підкаталозі з двох перших символів.
 * Ім’я файла від користувача не використовується; ключ перевіряється, тож вихід за каталог
 * сховища неможливий. Запис через тимчасовий файл і перейменування — читач не бачить половини файла.
 */
export function createLocalFileStorage(root: string): FileStorage {
  const base = resolve(root);
  const pathOf = (key: string): string => {
    if (!isCanonicalUuid(key)) throw new Error('Недійсний ключ файла');
    const path = resolve(join(base, key.slice(0, 2), key));
    if (!path.startsWith(base + sep)) throw new Error('Недійсний ключ файла');
    return path;
  };
  return {
    async put(key, data) {
      const path = pathOf(key);
      await mkdir(join(base, key.slice(0, 2)), { recursive: true, mode: 0o700 });
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
        await rename(temporary, path);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
    async get(key) {
      try {
        return await readFile(pathOf(key));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
      }
    },
    async remove(key) {
      await rm(pathOf(key), { force: true });
    },
  };
}
