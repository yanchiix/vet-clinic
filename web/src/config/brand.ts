export interface BrandConfig {
  name: string;
  /** Власний логотип; без нього показується вбудований знак. */
  logo?: { src: string };
  contacts: { phone?: string; email?: string; address?: string; hours?: string };
}
export const DEFAULT_BRAND: BrandConfig = { name: 'PixieVet', contacts: {} };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function optionalText(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error(`brand.${field}: очікується рядок`);
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** Перевіряє й нормалізує `brand.json`; недопустимі значення відхиляються з помилкою. */
export function parseBrand(input: unknown): BrandConfig {
  if (!isRecord(input)) throw new Error('brand: очікується об’єкт');
  let name = DEFAULT_BRAND.name;
  if (input['name'] !== undefined) {
    if (typeof input['name'] !== 'string' || input['name'].trim() === '' || input['name'].trim().length > 80) throw new Error('brand.name: 1–80 символів');
    name = input['name'].trim();
  }
  const result: BrandConfig = { name, contacts: {} };
  const logo = input['logo'];
  if (logo !== undefined) {
    if (!isRecord(logo) || typeof logo['src'] !== 'string') throw new Error('brand.logo.src: очікується рядок');
    const src = logo['src'].trim();
    const relative = src.startsWith('/') && !src.startsWith('//');
    if (!relative && !src.startsWith('https://')) throw new Error('brand.logo.src: лише відносний шлях або https');
    result.logo = { src };
  }
  const contacts = input['contacts'];
  if (contacts !== undefined) {
    if (!isRecord(contacts)) throw new Error('brand.contacts: очікується об’єкт');
    for (const field of ['phone', 'email', 'address', 'hours'] as const) {
      const value = optionalText(contacts[field], `contacts.${field}`);
      if (value === undefined) continue;
      if (field === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error('brand.contacts.email: некоректна адреса');
      result.contacts[field] = value;
    }
  }
  return result;
}

/** Завантажує `/brand.json`; за відсутності чи недійсності файла повертає типову конфігурацію. */
export async function loadBrand(fetchImpl: typeof fetch): Promise<BrandConfig> {
  try {
    const response = await fetchImpl('/brand.json', { cache: 'no-store', credentials: 'omit' });
    if (!response.ok) return DEFAULT_BRAND;
    return parseBrand(await response.json());
  } catch {
    return DEFAULT_BRAND;
  }
}
