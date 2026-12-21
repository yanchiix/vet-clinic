// Створює адаптивні WebP-варіанти головного зображення. Оригінал hero-pets.png не змінюється.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const source = join(import.meta.dirname, '..', '..', 'hero-pets.png');
const outDir = join(import.meta.dirname, '..', 'public', 'images');
mkdirSync(outDir, { recursive: true });
for (const width of [640, 1280, 1670]) {
  const info = await sharp(source).resize({ width, withoutEnlargement: true }).webp({ quality: 82, effort: 5 }).toFile(join(outDir, `hero-${width}.webp`));
  console.log(`hero-${width}.webp: ${info.width}×${info.height}, ${(info.size / 1024).toFixed(0)} КБ`);
}
