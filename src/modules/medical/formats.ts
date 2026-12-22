/**
 * @fileoverview Визначення формату вкладення за сигнатурою вмісту (REQ-F-057).
 */

import { ApiError } from '../../shared/errors.ts';

export type AttachmentType = 'application/pdf' | 'image/jpeg' | 'image/png';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF = Buffer.from('%PDF-');

/** Фактичний формат за сигнатурою вмісту; розширення й заявлений тип не враховуються (REQ-F-057). */
export function detectFormat(data: Buffer): AttachmentType | undefined {
  if (data.length >= PDF.length && data.subarray(0, PDF.length).equals(PDF)) return 'application/pdf';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= PNG.length && data.subarray(0, PNG.length).equals(PNG)) return 'image/png';
  return undefined;
}

export const EXTENSIONS: Record<AttachmentType, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

/** Перевіряє кожен файл і повертає типи; пояснення не містить імені файла чи вмісту. */
export function requireAllowedFormats(files: Buffer[]): AttachmentType[] {
  return files.map((file, index) => {
    const type = detectFormat(file);
    if (!type) {
      throw new ApiError(400, 'invalid_attachment_format', 'Файл має недозволений формат: допускаються PDF, JPEG і PNG.', { index });
    }
    return type;
  });
}
