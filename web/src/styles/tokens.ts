/** Палітра дизайн-завдання F10 та похідні службові кольори (контраст ≥ 4,5:1 на світлому тлі). */
export const colors = {
  primary: '#6545D1',
  primaryDeep: '#382478',
  lavender: '#EDE9FA',
  surface: '#F8F8FC',
  ink: '#191922',
  danger: '#B3261E',
  success: '#1E6B3A',
};

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
/** Відношення контрасту WCAG 2.x між двома кольорами #RRGGBB. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
