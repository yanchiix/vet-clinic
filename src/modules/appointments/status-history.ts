/**
 * @fileoverview Історія статусів прийому: лише додавання записів (REQ-F-049).
 */

import { sql, type Kysely } from 'kysely';
import { Temporal } from '@js-temporal/polyfill';
import type { AppointmentStatus, Database } from '../../shared/db.ts';
import { toLocalIso } from './time.ts';

type Db = Kysely<Database>;

export interface StatusChange {
  appointmentId: string;
  previous: AppointmentStatus;
  next: AppointmentStatus;
  by: string;
  at: Temporal.Instant;
  reason?: string | undefined;
}

/** Запис історії статусів (REQ-F-049): попередній і новий статус, автор, час і причина; лише додається. */
export async function recordStatusChange(db: Db, change: StatusChange): Promise<void> {
  await db
    .insertInto('appointment_status_history')
    .values({ appointment_id: change.appointmentId, previous_status: change.previous, new_status: change.next, changed_by: change.by, changed_at: change.at.toString(), reason: change.reason ?? null })
    .execute();
}

export interface HistoryEntry {
  previousStatus: AppointmentStatus;
  newStatus: AppointmentStatus;
  changedBy: string;
  changedAt: string;
  reason?: string;
}

/** Історія статусів прийомів у порядку внесення. */
export async function loadStatusHistory(db: Db, appointmentIds: string[]): Promise<Map<string, HistoryEntry[]>> {
  const result = new Map<string, HistoryEntry[]>();
  if (appointmentIds.length === 0) return result;
  const rows = await db
    .selectFrom('appointment_status_history')
    .select(['appointment_id', 'previous_status', 'new_status', 'changed_by', 'changed_at', 'reason'])
    .where('appointment_id', 'in', appointmentIds)
    .orderBy(sql`seq`)
    .execute();
  for (const r of rows) {
    const list = result.get(r.appointment_id) ?? [];
    list.push({
      previousStatus: r.previous_status,
      newStatus: r.new_status,
      changedBy: r.changed_by,
      changedAt: toLocalIso(Temporal.Instant.fromEpochMilliseconds(r.changed_at.getTime())),
      ...(r.reason === null ? {} : { reason: r.reason }),
    });
    result.set(r.appointment_id, list);
  }
  return result;
}
