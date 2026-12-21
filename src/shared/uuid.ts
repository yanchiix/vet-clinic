const HEX = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ANY_CASE = new RegExp(`^${HEX}$`, 'i');
const CANONICAL = new RegExp(`^${HEX}$`);

/** UUID у будь-якому регістрі: ідентифікатор, якого не може бути в БД, означає відсутній ресурс. */
export const isUuid = (value: string): boolean => ANY_CASE.test(value);

/**
 * Лише канонічний UUID у нижньому регістрі. Потрібен там, де значення стає ім'ям файла чи каталогу:
 * інший регістр дав би два імені для одного ключа (REQ-NF-014: вихід за каталог сховища неможливий).
 */
export const isCanonicalUuid = (value: string): boolean => CANONICAL.test(value);
