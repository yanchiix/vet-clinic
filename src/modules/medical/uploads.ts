/**
 * @fileoverview Розбір multipart-запитів із вкладеннями до перевірки схеми.
 */

import multipart from '@fastify/multipart';
import type { FastifyInstance } from 'fastify';
import { invalidRequest } from '../../shared/errors.ts';

/** Найбільший розмір файла вкладення, байтів включно (REQ-F-057). */
export const MAX_FILE_BYTES = 10_000_000;

/** Розібраний multipart-запит: JSON-частина `record`, вміст `files` і ідентифікатори `removeAttachmentIds`. */
export interface Upload {
  record: string | undefined;
  files: Buffer[];
  removeAttachmentIds: string[];
}

const UPLOAD_OPERATIONS = new Set(['createMedicalRecordWithAttachments', 'reviseMedicalRecord']);
const BEARER = /^Bearer\s+\S+/i;

/**
 * Multipart розбирається до перевірки схеми: файли лишаються в `request.upload`, а тіло для схеми
 * складається з `record`, умовних назв файлів (для `maxItems`) і `removeAttachmentIds`.
 * Для запиту без маркера доступу вміст не читається (немає сенсу буферизувати файли до відмови 401).
 * Розмір файла обмежує сам розбір (413), кількість файлів — схема (400).
 */
export async function registerUploads(app: FastifyInstance): Promise<void> {
  await app.register(multipart, {
    throwFileSizeLimit: true,
    limits: { fileSize: MAX_FILE_BYTES, files: 20, fields: 20, parts: 40, fieldSize: 1_000_000 },
  });

  app.addHook('preValidation', async (request) => {
    if (!request.isMultipart()) return;
    const operationId = request.routeOptions.config.operationId;
    if (operationId === undefined || !UPLOAD_OPERATIONS.has(operationId)) throw invalidRequest([{ in: 'header', path: '/content-type', rule: 'unsupported' }]);
    if (!BEARER.test(request.headers.authorization ?? '')) {
      // Заповнювач лише проходить схему; далі безпеку перевіряє preHandler (401), вміст не використовується.
      request.body = { record: operationId === 'reviseMedicalRecord' ? { reason: '-' } : '' };
      return;
    }
    const upload: Upload = { record: undefined, files: [], removeAttachmentIds: [] };
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        if (part.fieldname !== 'files') throw invalidRequest([{ in: 'body', path: `/${part.fieldname}`, rule: 'unexpected_part' }]);
        upload.files.push(await part.toBuffer());
      } else if (part.fieldname === 'record') {
        // Частина application/json уже розібрана розбором multipart у значення; повертаємо до рядка.
        upload.record = typeof part.value === 'string' ? part.value : JSON.stringify(part.value);
      } else if (part.fieldname === 'removeAttachmentIds') {
        upload.removeAttachmentIds.push(String(part.value));
      } else {
        throw invalidRequest([{ in: 'body', path: `/${part.fieldname}`, rule: 'unexpected_part' }]);
      }
    }
    request.upload = upload;
    const body: Record<string, unknown> = {
      files: upload.files.map((_, index) => `file-${index}`),
      ...(upload.removeAttachmentIds.length > 0 ? { removeAttachmentIds: upload.removeAttachmentIds } : {}),
    };
    if (upload.record !== undefined) {
      // Для виправлення схема очікує об’єкт (частина `record` має тип application/json), для створення — рядок.
      body['record'] = operationId === 'reviseMedicalRecord' ? parseJsonObject(upload.record) : upload.record;
    }
    request.body = body;
  });
}

function parseJsonObject(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw invalidRequest([{ in: 'body', path: '/record', rule: 'json' }]);
  }
}
