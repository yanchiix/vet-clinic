import { describe, expect, it } from 'vitest';
import { colors, contrastRatio } from '../../src/styles/tokens.ts';

describe('F10 дизайн-завдання: палітра', () => {
  it('має затверджені кольори', () => {
    expect(colors.primary.toUpperCase()).toBe('#6545D1');
    expect(colors.primaryDeep.toUpperCase()).toBe('#382478');
    expect(colors.lavender.toUpperCase()).toBe('#EDE9FA');
    expect(colors.surface.toUpperCase()).toBe('#F8F8FC');
    expect(colors.ink.toUpperCase()).toBe('#191922');
  });

  it('відношення контрасту WCAG: чорне на білому = 21, однакові кольори = 1', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
    expect(contrastRatio('#6545D1', '#6545D1')).toBeCloseTo(1, 5);
  });

  // REQ-NF-001: підписи й дії читабельні; поріг AA для звичайного тексту — 4,5:1.
  it.each([
    ['ink', 'surface'],
    ['ink', 'lavender'],
    ['primaryDeep', 'surface'],
    ['primaryDeep', 'lavender'],
    ['primary', 'surface'],
    ['surface', 'primary'],
    ['surface', 'primaryDeep'],
    ['danger', 'surface'],
    ['success', 'surface'],
  ] as const)('текст %s на тлі %s має контраст не менше 4,5:1', (fg, bg) => {
    expect(contrastRatio(colors[fg], colors[bg])).toBeGreaterThanOrEqual(4.5);
  });
});
