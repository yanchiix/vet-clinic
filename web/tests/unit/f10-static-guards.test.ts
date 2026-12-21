import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OPERATIONS_USED } from '../../src/api/operations.ts';

const WEB = resolve(import.meta.dirname, '..', '..');
const ROOT = resolve(WEB, '..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}
const sources = () => walk(join(WEB, 'src')).filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('schema.d.ts'));

describe('F10 REQ-NF-014: без постійного сховища браузера', () => {
  it('код не звертається до localStorage, sessionStorage, IndexedDB, Cache API та document.cookie', () => {
    const files = sources();
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/localStorage|sessionStorage|indexedDB|caches\.|document\.cookie|serviceWorker/);
    }
  });
});

describe('F10 контракт: UI викликає лише операції з api/openapi.yaml', () => {
  const require = createRequire(join(ROOT, 'package.json'));
  const { parse } = require('yaml') as { parse(text: string): { paths: Record<string, Record<string, { operationId?: string }>> } };
  const spec = parse(readFileSync(join(ROOT, 'api', 'openapi.yaml'), 'utf8'));
  const declared = new Map<string, { method: string; path: string }>();
  for (const [path, item] of Object.entries(spec.paths))
    for (const [method, op] of Object.entries(item)) if (op?.operationId) declared.set(op.operationId, { method: method.toUpperCase(), path });

  it('кожна використана операція існує з тим самим методом і шляхом', () => {
    const used = Object.entries(OPERATIONS_USED);
    expect(used.length).toBeGreaterThanOrEqual(30);
    for (const [id, op] of used) expect(declared.get(id), id).toEqual(op);
  });

  it('усі роботи кабінетів покриті: вхід, сеанс, прийоми, тварини, медична частина, облікові записи', () => {
    for (const id of [
      'createClientSession', 'createStaffSession', 'getCurrentSession', 'deleteCurrentSession',
      'requestClientRegistrationCode', 'confirmClientRegistration', 'setClientPasswordFromInvitation', 'setStaffPasswordFromLink',
      'getClientProfile', 'listAppointmentSlots', 'listAppointments', 'createAppointment', 'cancelAppointment', 'changeAppointmentStatus',
      'getPet', 'createPet', 'listPetMedicalRecords', 'createAppointmentMedicalRecord', 'createMedicalRecordWithAttachments', 'getMedicalAttachment',
      'listStaffAccounts', 'createStaffAccount', 'changeStaffAccountAvailability', 'createStaffPasswordLink',
      'searchClients', 'createClientProfile', 'createClientInvitation', 'searchPets',
    ]) expect(OPERATIONS_USED, id).toHaveProperty(id);
  });

  it('типи API згенеровані з поточного контракту (web/src/api/schema.d.ts містить усі operationId)', () => {
    const schema = readFileSync(join(WEB, 'src', 'api', 'schema.d.ts'), 'utf8');
    for (const id of declared.keys()) expect(schema, id).toContain(`${id}:`);
  });
});

describe('F10 головна: зображення', () => {
  const HERO_SHA256 = '44074103d20c761d0cba277c70ad35d3499b3d05f94facdd85f173ca0a2de0c7';

  it('оригінал hero-pets.png незмінний', () => {
    expect(createHash('sha256').update(readFileSync(join(ROOT, 'hero-pets.png'))).digest('hex')).toBe(HERO_SHA256);
  });

  it('оптимізовані варіанти створено (WebP трьох ширин) і вони легші за оригінал', () => {
    const original = statSync(join(ROOT, 'hero-pets.png')).size;
    for (const width of [640, 1280, 1670]) {
      const file = join(WEB, 'public', 'images', `hero-${width}.webp`);
      expect(existsSync(file), file).toBe(true);
      expect(statSync(file).size).toBeLessThan(original / 2);
    }
  });
});

describe('F10 REQ-NF-001: адаптивність і доступність у стилях', () => {
  const css = () => walk(join(WEB, 'src')).filter((f) => f.endsWith('.css')).map((f) => readFileSync(f, 'utf8')).join('\n');

  it('брейкпоінти 768 і 1280 пікселів, мінімальна ширина 360', () => {
    const text = css();
    expect(text).toMatch(/min-width:\s*768px/);
    expect(text).toMatch(/min-width:\s*1280px/);
    expect(text).toMatch(/min-width:\s*360px|--min-width:\s*360px/);
  });

  it('стримані анімації: prefers-reduced-motion вимикає їх; видимий :focus-visible', () => {
    const text = css();
    expect(text).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(text).toMatch(/:focus-visible/);
  });

  it('шрифти підключені локально, без зовнішніх CDN', () => {
    const text = css() + walk(join(WEB, 'src')).filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n') + readFileSync(join(WEB, 'index.html'), 'utf8');
    expect(text).not.toMatch(/https?:\/\/(fonts\.googleapis|fonts\.gstatic|cdn\.)/);
    expect(text).toMatch(/@fontsource-variable\/manrope/);
    expect(text).toMatch(/@fontsource-variable\/inter/);
  });
});
