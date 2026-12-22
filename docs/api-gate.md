# API-GATE: готовність OpenAPI-контракту

## Мета й межі

Цей документ оцінює технічну готовність API-first baseline за пунктами 1–14 порядку виконання роботи. Це контрольний список, сформований для цієї оцінки, а не раніше затверджені проєктні критерії API-GATE. Технічна оцінка сама по собі не є рішенням Human GO/REVISE і не підтверджує реалізацію бізнес-поведінки; окреме рішення наведено нижче.

Оцінювання спирається на `api/openapi.yaml`, `docs/contract-testing.md`, матрицю простежуваності та затверджені SRS v0.1 і ADD-001. Результати lint і mock наведено за наданими доказами; повторний запуск інструментів не виконувався.

## Критерії та результати

| № | Критерій (порядок виконання) | Доказ | Статус |
|---:|---|---|---|
| 1 | Визначено функціональні вимоги SRS, доступні через REST API | Операції мають `x-requirement-ids`; базові зв’язки REQ → AC → BDD містяться в traceability. | PASS |
| 2 | Виділено ресурси предметної області | Контракт містить ресурси для доступу, клієнтів, працівників, тварин, розкладу, медичних записів, рекомендацій і направлень. | PASS |
| 3 | Визначено URI та HTTP-методи | У контракту 46 paths і 54 operations. | PASS |
| 4 | Для операцій описано параметри, запити, відповіді й HTTP-коди | Операції містять OpenAPI-поля параметрів, request body та responses; Redocly lint не виявив errors. Поведінку backend це не підтверджує. | PASS із обмеженням lint |
| 5 | Визначено схеми основних ресурсів | У контракті 69 schemas. | PASS |
| 6 | Визначено єдину модель помилки API | Контракт має спільну схему `ApiError` і повторно використовувані відповіді помилок. | PASS |
| 7 | Суттєві операції пов’язані з REQ-ID | Підтверджено: усі операції мають `x-requirement-ids`. | PASS |
| 8 | Створено OpenAPI YAML | `api/openapi.yaml` описує OpenAPI 3.0.3; артефакти зафіксовано комітом `1ce7033` (за наданими даними). | PASS |
| 9 | OpenAPI перевірено автоматичним валідатором | Redocly CLI `--extends=minimal`: VALID, 0 errors, 56 warnings. | PASS із відомими warnings |
| 10 | Запущено mock без backend-реалізації | Prism mock успішно запущено на `http://127.0.0.1:4010`. | PASS |
| 11 | Сформовано позитивні сценарії | Smoke містить валідні запити для слотів, списку рекомендацій, створення тварини й прийому та перегляду медичної історії; це лише вибіркова перевірка. | LIMITED |
| 12 | Сформовано негативні сценарії | Smoke перевіряє відсутню авторизацію, некоректні/відсутні параметри та тіла запитів; повного покриття негативних сценаріїв немає. | LIMITED |
| 13 | Перевірено відтворення контракту mock-сервером | `prism-smoke.ps1`: 14 PASS, 0 FAIL. Перевірено лише вибрані HTTP-відповіді, не всю специфікацію. | LIMITED |
| 14 | Нову поведінку поза SRS оформлюють уточненням або адендумом | SRS v0.1 та ADD-001 визначені джерелами істини; спостереження Prism HTTP 422 не внесено як задекларовану відповідь операції. | PASS для меж цього baseline |

## Відомі обмеження

- 56 Redocly warnings належать до `no-required-schema-properties-undefined` у композиційних схемах з умовними `required`. Це прийняті warnings; відповідні умовні обмеження ще не підтверджені на реальному backend.
- Prism mock не реалізує бізнес-правила, не перевіряє збереження даних, рольову авторизацію, конкурентні операції чи інтеграції. 14 smoke-сценаріїв дають лише обмежене покриття HTTP-контракту.
- Для `POST /auth/client-sessions` HTTP 422 є фактичною поведінкою Prism на некоректному тілі. Ця операція не декларує 422 в OpenAPI, тому код не є гарантією API або backend.
- Наведене нижче Human GO стосується лише API-first baseline; воно не підтверджує реалізацію backend чи інтеграцій.

## Висновок

**READY FOR API-FIRST BASELINE** — надані докази підтверджують наявність і технічну валідність OpenAPI-контракту та базову перевірку вибраних сценаріїв через Prism. Висновок діє лише з наведеними обмеженнями та не означає готовність backend або виконання всіх вимог.

G03 Integrity Gate — окремий, ширший контрольний етап. Він залишається відкритим до реалізації та інтеграційного тестування, включно з належними доказами й окремим рішенням Human.

## Human decision

- **Decision:** GO
- **Scope:** API-first baseline only
- **Decision maker:** Student / Project owner
- **Decision date:** 2026-11-02
- **Basis:** OpenAPI VALID (0 errors, 56 documented warnings), Prism smoke tests (14 PASS, 0 FAIL), traceability and contract-testing evidence.
- **Accepted limitations:** limited mock coverage, unverified backend behavior, Prism-specific HTTP 422.
- **Explicit exclusion:** This GO does not close G03 Integrity Gate and does not certify backend implementation or integrations.

## Повторна оцінка після рев’ю контракту (14.11.2026)

### Зауваження рев’ю

05.11.2026 рецензент (викладач) переглянув API-контракт і зауважив:

1. для тварини в описі контракту видно лише `POST` і `PATCH` — незрозуміло, як отримати чи видалити тварину;
2. для всіх сутностей мають бути Create, Read, Update, Delete;
3. тести й зведені таблиці мають відповідати тому, як написано в YAML.

### Що змінено

| Зауваження | Виправлення | Доказ |
|---|---|---|
| 1 | `GET /pets` і `GET /pets/{petId}` у YAML були; додано `DELETE /pets/{petId}`; складено повну CRUD-таблицю сутностей | [ADD-002, розділ 6.4](../spec/SRS_Vet_Clinic_v0.1_addendum_002.md#64-підсумкова-матриця-crud) |
| 2 | ADD-002: 21 нова операція, 10 сутностей з CRUD; процеси й обчислювані ресурси без CRUD явно пояснено | [ADD-002](../spec/SRS_Vet_Clinic_v0.1_addendum_002.md), `api/openapi.yaml` 0.2.0 |
| 3 | Smoke-тест перевіряє, що кожен очікуваний код задекларований в операції; прибрано недекларовані `422` і `401`; 69 операцій доповнено відповідями `400/401/403/404`; mock-відповіді відповідають схемам | [contract-testing.md](contract-testing.md) |

### Критерії, що змінилися

| № | Критерій | Було (0.1.0) | Стало (0.2.0) |
|---:|---|---|---|
| 2 | Виділено ресурси предметної області | PASS | PASS; додано CRUD-матрицю сутностей і перелік ресурсів-процесів |
| 3 | Визначено URI та HTTP-методи | 46 paths, 54 operations | **49 paths, 75 operations**; Delete у 10 сутностях |
| 4 | Описано відповіді й HTTP-коди | PASS із обмеженням lint | PASS; кожна операція декларує `400/401/403/404` за правилами ADD-002, розділ 6.2 |
| 5 | Схеми основних ресурсів | 69 schemas | **75 schemas** |
| 7 | Операції пов’язані з REQ-ID | PASS | PASS; нові операції пов’язані з REQ-F-075–REQ-F-086 |
| 9 | Автоматичний валідатор | VALID, 0 errors, 56 warnings | VALID, **0 errors, 56 warnings** (без нових попереджень) |
| 11 | Позитивні сценарії | LIMITED (вибіркові) | PASS для HTTP-контракту: **46** позитивних; покрито CRUD-операції сутностей, крім `PATCH /medical-records/{recordId}` (обмеження Prism для multipart); 27 із 75 операцій, переважно процеси, smoke-тестами не покриті |
| 12 | Негативні сценарії | LIMITED | PASS для HTTP-контракту: **44** негативні (`400`, `401`, `403`, `404`, `409`) |
| 13 | Відтворення контракту mock-сервером | 14 PASS, 0 FAIL; 422 поза контрактом | **90 PASS, 0 FAIL**; усі очікувані коди задекларовані; 0 порушень схем у відповідях |
| 14 | Нову поведінку оформлено адендумом | PASS | PASS — ADD-002 |

Обмеження з розділу «Відомі обмеження» лишаються чинними, крім пункту про HTTP 422: він більше не використовується.

### Висновок повторної оцінки

**READY FOR API-FIRST BASELINE 0.2.0.** Висновок не означає готовність backend і не закриває G03.

### Human decision (повторний API-GATE)

- **Decision:** GO
- **Scope:** API-first baseline 0.2.0 (SRS v0.1 + ADD-001 + ADD-002)
- **Decision maker:** Student / Project owner
- **Decision date:** 2026-11-14
- **Basis:** ADD-002 approved (SPEC-ADDENDUM-GATE: GO); OpenAPI 0.2.0 VALID (0 errors, 56 warnings); Prism smoke 90 PASS, 0 FAIL with declared-code check; traceability for REQ-F-075–086; two gate audits (A1–A7 resolved).
- **Accepted limitations:** mock does not verify business rules or deletion conditions; 403/404/409 checked via `Prefer`; `PATCH /medical-records/{recordId}` and 26 process operations are not covered by smoke; `DELETE /referrals/{referralId}` annuls instead of removing (documented in ADD-002).
- **Explicit exclusion:** This GO does not close G03 Integrity Gate and does not certify backend implementation.

## Виправлення контракту 0.2.1 (F05, пункт 7)

Підстава: REQ-F-062, AC-F-062, BDD-043 вимагають джерело історичної процедури; OpenAPI 0.2.0 допускав `source: null`. Зміни: `StandaloneMedicalRecordInput` (третій варіант `oneOf` і опис) та `MedicalRecordRevision` — `source` обов'язково непорожній рядок; `MedicalRecord.name` у відповіді — `nullable` (історична процедура може мати невідому назву). Нових операцій і змін SRS немає.

### Human decision (API-GATE, виправлення 0.2.1)

- **Decision:** GO
- **Scope:** чотири зміни схем медичного запису, версія контракту 0.2.1
- **Decision maker:** Student / Project owner
- **Decision date:** 2026-12-21
- **Basis:** `lint:api` — valid, 0 errors, 56 warnings (без нових); Prism smoke 90 PASS, 0 FAIL; повний `npm test` — 510 passed, журнал без порушень.

## Зміни контракту 0.3.0 (ADD-003, об’єднання профілів клієнта)

Підстава: ADD-003 (APPROVED, SPEC-ADDENDUM-GATE: GO, 22.12.2026), REQ-F-087–090, AC-F-087–090, BDD-063–075. Зміни: операції `previewClientMerge` (`GET /clients/{clientId}/merge-preview`) і `mergeClientProfiles` (`POST /clients/{clientId}/merges`); схеми `ClientMergeInput`, `ClientMergeResult`, `ClientMergePreview`, `MergePartyPreview`, `MergeIssue`, `MergeWaitingListItem`; відповідь `MergeConflict`; необов’язкове поле `mergedInto` у `ClientProfile` і елементах `ClientSearchResults`; уточнено описи `getClientProfile` і `searchClients`. Семантика наявних операцій для неархівних профілів не змінюється; версія 0.2.1 → 0.3.0.

Докази: `npm run lint:api` — valid, 0 errors, 56 warnings (без нових); Prism smoke — 101 PASS, 0 FAIL; 77 операцій, у кожної є `x-requirement-ids`. Нові операції не мають обробників до F11 (`501 not_implemented`); тест каркаса `app-skeleton` оновлено з 75 до 77 операцій.

### Human decision (API-GATE, контракт 0.3.0)

- **Decision:** GO
- **Scope:** контракт 0.3.0: операції `previewClientMerge` і `mergeClientProfiles`, схеми та відповідь `MergeConflict`, поле `mergedInto` (ADD-003)
- **Decision maker:** Student / Project owner
- **Decision date:** 2026-12-22
- **Basis:** `lint:api` — valid, 0 errors, 56 warnings (без нових); Prism smoke 101 PASS, 0 FAIL.
- **Explicit exclusion:** GO не є TEST-GATE, не дозволяє реалізацію F11 і не закриває G03.

### Точкове уточнення 0.3.0: `confirmIrreversible` (22.12.2026)

Підстава: TEST-GATE (Human: REVISE щодо `confirmIrreversible`). Зміна лише схеми `ClientMergeInput`: `confirmIrreversible` перестає бути обов’язковим у всіх випадках; `oneOf`: за `documentCheckResult = positive` обов’язкове й дорівнює `true`, за `negative` не потрібне (якщо передане, не впливає на результат). Версія контракту лишається 0.3.0 (контракт ще не реалізовано). Інші операції, схеми й коди не змінювалися.

### Human decision (API-GATE, уточнення 0.3.0)

- **Decision:** GO
- **Scope:** `ClientMergeInput.confirmIrreversible`: обов’язкове й `true` лише при `positive`
- **Decision maker:** Student / Project owner
- **Decision date:** 2026-12-22
- **Basis:** `lint:api` — valid, 0 errors, 56 warnings (без нових); Prism smoke 103 PASS, 0 FAIL.
