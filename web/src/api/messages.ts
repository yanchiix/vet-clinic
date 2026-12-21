const BY_CODE: Record<string, string> = {
  invalid_request: 'Перевірте введені дані: деякі значення некоректні.',
  unauthorized: 'Сеанс завершено або потрібно увійти знову.',
  forbidden: 'У вас немає прав для цієї дії.',
  not_found: 'Запис не знайдено.',
  conflict: 'Стан змінився іншим користувачем або дія вже неможлива. Оновіть сторінку й спробуйте ще раз.',
  schedule_conflict: 'Цей час уже зайнятий. Оберіть інший час.',
  deletion_blocked: 'Видалення неможливе: є пов’язані дані.',
  last_administrator_protected: 'Це дія над останнім адміністратором: систему не можна залишити без адміністратора.',
  self_block_forbidden: 'Не можна заблокувати власний обліковий запис.',
  login_locked: 'Вхід тимчасово недоступний. Спробуйте пізніше.',
  login_taken: 'Цей логін уже зайнятий.',
  phone_already_registered: 'Цей номер вже зареєстровано.',
  client_already_activated: 'Клієнт уже має доступ до кабінету.',
  link_invalid: 'Посилання недійсне або термін його дії минув.',
  sms_unconfirmed: 'SMS не підтверджено: надсилання не вдалося або не підтверджене. Спробуйте ще раз.',
  phone_not_confirmed: 'Номер телефону не підтверджено.',
  code_retry_too_early: 'Повторити можна пізніше: код уже надіслано нещодавно.',
  current_password_invalid: 'Поточний пароль неправильний.',
  payload_too_large: 'Файл завеликий: розмір має бути не більше 10 000 000 байтів.',
  invalid_attachment_format: 'Недозволений формат файла: потрібні PDF, JPEG або PNG.',
  storage_unavailable: 'Сховище файлів тимчасово недоступне. Спробуйте пізніше.',
  network_error: 'Немає з’єднання із сервером. Перевірте мережу й спробуйте ще раз.',
  unexpected_error: 'Сталася помилка. Спробуйте пізніше.',
  internal_error: 'Сталася помилка. Спробуйте пізніше.',
};

/** Україномовне повідомлення для коду помилки API (без технічних ідентифікаторів). */
export function messageFor(error: { status: number; code: string }): string {
  const known = BY_CODE[error.code];
  if (known) return known;
  if (error.status === 401) return BY_CODE['unauthorized']!;
  if (error.status === 403) return BY_CODE['forbidden']!;
  if (error.status === 404) return BY_CODE['not_found']!;
  if (error.status === 409) return BY_CODE['conflict']!;
  if (error.status === 413) return BY_CODE['payload_too_large']!;
  if (error.status === 429) return BY_CODE['login_locked']!;
  return error.status >= 500 || error.status === 0 ? BY_CODE['unexpected_error']! : BY_CODE['invalid_request']!;
}
