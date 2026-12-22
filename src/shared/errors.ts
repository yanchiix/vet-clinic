/** Помилка API у форматі схеми `ApiError` контракту. */
export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;

  constructor(statusCode: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }

  toBody(): { code: string; message: string; details?: Record<string, unknown> } {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details };
  }
}

/** Місце й правило порушення; значення із запиту не повертаються (можуть містити секрети). */
export interface ValidationIssue {
  in: string;
  path: string;
  rule: string;
}

export const invalidRequest = (issues?: ValidationIssue[]) =>
  new ApiError(400, 'invalid_request', 'Запит не відповідає вимогам.', issues ? { issues } : undefined);
export const unauthorized = () => new ApiError(401, 'unauthorized', 'Потрібен вхід.');
export const forbidden = (code = 'forbidden', message = 'Дію заборонено.') => new ApiError(403, code, message);
export const notFound = () => new ApiError(404, 'not_found', 'Ресурс не знайдено.');
/** Одноразове посилання прострочене, замінене, використане або чуже. */
export const linkInvalid = () => new ApiError(410, 'link_invalid', 'Посилання недійсне або його строк дії завершився.');
/** Фізичне видалення неможливе; перелік перешкод (ADD-002). */
export const deletionBlocked = (blockingRelations: string[]) =>
  new ApiError(409, 'deletion_blocked', 'Запис має пов’язані дані і не може бути видалений.', { blockingRelations });
/** Профіль клієнта архівовано після об’єднання (ADD-003): змін і нових посилань на нього немає. */
export const clientArchived = () => new ApiError(409, 'client_archived', 'Профіль архівовано після об’єднання.');
/** Конфлікт стану або конкурентної операції (відповідь `Conflict` контракту). */
export const conflict = () => new ApiError(409, 'conflict', 'Операцію неможливо виконати для поточного стану.');

/** Зміна чи видалення розкладу заблоковані майбутніми підтвердженими прийомами (схема `ScheduleConflict`). */
export class ScheduleConflictError extends ApiError {
  readonly appointmentIds: string[];

  constructor(appointmentIds: string[]) {
    super(409, 'schedule_conflict', 'Розклад не вміщує підтверджені прийоми.');
    this.appointmentIds = appointmentIds;
  }

  override toBody(): { code: string; message: string; appointmentIds: string[] } {
    return { code: this.code, message: this.message, appointmentIds: this.appointmentIds };
  }
}
