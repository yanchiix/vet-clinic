import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BRAND, loadBrand, parseBrand } from '../../src/config/brand.ts';

const WEB = resolve(import.meta.dirname, '..', '..');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));

describe('F10 конфігурація бренду: назва, логотип і контакти', () => {
  it('типова конфігурація — PixieVet без контактів', () => {
    expect(DEFAULT_BRAND.name).toBe('PixieVet');
    expect(DEFAULT_BRAND.contacts).toEqual({});
    expect(DEFAULT_BRAND.logo).toBeUndefined();
  });

  it('public/brand.json існує й відповідає схемі', () => {
    const parsed = parseBrand(JSON.parse(readFileSync(join(WEB, 'public', 'brand.json'), 'utf8')));
    expect(parsed.name).toBe('PixieVet');
    expect(parsed.contacts).toEqual({});
  });

  it('приймає власну назву, логотип і контакти; обрізає зайві пробіли', () => {
    const brand = parseBrand({ name: '  Клініка «Лапка»  ', logo: { src: '/brand/logo.svg' }, contacts: { phone: ' +380 44 123 45 67 ', email: 'info@example.org', address: 'м. Київ, вул. Прикладна, 1', hours: 'Пн–Пт 09:00–18:00' } });
    expect(brand).toEqual({ name: 'Клініка «Лапка»', logo: { src: '/brand/logo.svg' }, contacts: { phone: '+380 44 123 45 67', email: 'info@example.org', address: 'м. Київ, вул. Прикладна, 1', hours: 'Пн–Пт 09:00–18:00' } });
  });

  it('порожні необов’язкові поля відкидаються, назва за замовчуванням — PixieVet', () => {
    expect(parseBrand({ contacts: { phone: '   ', email: '' } })).toEqual({ name: 'PixieVet', contacts: {} });
    expect(parseBrand({})).toEqual({ name: 'PixieVet', contacts: {} });
  });

  it.each([
    ['назва не рядок', { name: 42 }],
    ['порожня назва', { name: '   ' }],
    ['надто довга назва', { name: 'а'.repeat(81) }],
    ['некоректна пошта', { contacts: { email: 'не-пошта' } }],
    ['логотип javascript:', { logo: { src: 'javascript:alert(1)' } }],
    ['логотип data:', { logo: { src: 'data:image/svg+xml,<svg/>' } }],
    ['корінь не об’єкт', 'PixieVet'],
    ['контакти не об’єкт', { contacts: 'x' }],
  ])('відхиляє: %s', (_n, input) => {
    expect(() => parseBrand(input)).toThrow();
  });

  it('логотип лише відносним шляхом або https', () => {
    expect(parseBrand({ logo: { src: 'https://cdn.example.org/logo.svg' } }).logo?.src).toBe('https://cdn.example.org/logo.svg');
    expect(() => parseBrand({ logo: { src: 'http://insecure.example.org/logo.svg' } })).toThrow();
  });

  it('loadBrand читає /brand.json; без файла чи з помилкою — типова конфігурація; недійсний файл не ламає застосунок', async () => {
    const ok = async () => new Response(JSON.stringify({ name: 'Лапка' }), { status: 200, headers: { 'content-type': 'application/json' } });
    expect((await loadBrand(ok as unknown as typeof fetch)).name).toBe('Лапка');
    const missing = async () => new Response('', { status: 404 });
    expect(await loadBrand(missing as unknown as typeof fetch)).toEqual(DEFAULT_BRAND);
    const invalid = async () => new Response(JSON.stringify({ name: 7 }), { status: 200 });
    expect(await loadBrand(invalid as unknown as typeof fetch)).toEqual(DEFAULT_BRAND);
    const broken = async () => Promise.reject(new TypeError('offline'));
    expect(await loadBrand(broken as unknown as typeof fetch)).toEqual(DEFAULT_BRAND);
  });

  it('назва продукту не вписана в код: «PixieVet» лише в конфігурації та brand.json', () => {
    const offenders = walk(join(WEB, 'src')).filter((f) => /\.(ts|tsx|css)$/.test(f) && !f.endsWith('config\\brand.ts') && !f.endsWith('config/brand.ts') && !f.endsWith('schema.d.ts')).filter((f) => /pixievet/i.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
    expect(/pixievet/i.test(readFileSync(join(WEB, 'index.html'), 'utf8'))).toBe(false);
  });
});
