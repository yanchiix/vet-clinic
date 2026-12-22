# Відповідність термінів коду глосарію SRS

Звірено 22.12.2026 з глосарієм `spec/SRS_Vet_Clinic_v0.1.tex`, типами БД (`src/shared/db.ts`) та `operationId` контракту. Код англомовний; значення переліків, видимі користувачу, збігаються з термінами SRS.

| Термін SRS | У коді та контракті | Примітка |
|---|---|---|
| Клієнт, профіль клієнта | `client`, `client_profile`, `ClientProfile` | Відповідає |
| Обліковий запис | `staff_account` (працівники); для клієнта — пароль у `client_profile` і `client_session` | Особистий і робочий доступи розділені, як у SRS |
| Поточний власник | `current_owner_id` | Відповідає |
| Колишній опікун | `ownershipClosed`, `ownership_closed`, `recordOwnershipClosure` | Код називає стан («опіку припинено»), окремої сутності «колишній опікун» немає |
| Картка тварини | `pet`, `PetCardView` | Відповідає |
| Основні дані / підтверджені дані | поля `pet`; `data_confirmed`, `verifyPetData` | Відповідає |
| Пропозиція змін | `pet_change_proposal` | Відповідає |
| Запис на прийом | `appointment` | Відповідає; слово `booking` — лише в назві компонента `BookAppointment` |
| Підтверджений / проведений прийом | статуси `'Підтверджено'`, `'Проведений'` (також `'Скасований'`, `'Неявка'`) | Значення збігаються з SRS |
| Медичний запис | `medical_record`, `medical_record_version` | Відповідає |
| Помилковий медичний запис | `erroneous` | Відповідає |
| Рекомендація («У клініці» / «Вдома») | `recommendation`, `format` | Відповідає |
| Рекомендація щодо запису | `booking_guidance`, `bookingGuidance` | Відповідає |
| Направлення | `referral` | Відповідає |
| Список очікування запису | `listAppointmentWaitingRecommendations` | Відповідає; окремої сутності черги немає, як і в SRS |
| Історія змін | `medical_record_version`, `recommendation_version`, `referral_revision`, `appointment_status_history` | Для одного поняття вжито `version` і `revision` |
| Ветеринар, адміністратор | ролі `veterinarian`, `administrator` | «Лікар» у коментарях — той самий `veterinarian` |
| Об’єднання профілів (ADD-003) | `client_merge`, `previewClientMerge`, `mergeClientProfiles`, `kept_client_id`, `duplicate_client_id` | Відповідає |

## Висновок

Розбіжностей, що змінюють зміст, не виявлено. Дві непослідовності (`version`/`revision`; `ownership` замість «опікун») не перейменовуються: назви входять у схему БД і контракт, а перейменування вимагало б міграції та API-GATE без зміни поведінки.
