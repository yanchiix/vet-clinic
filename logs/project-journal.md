# Журнал розвитку інформаційної системи «Ветеринарна клініка»

**Тип документа:** живий журнал рішень, перевірок і переходів між етапами розвитку продукту

**Дата останнього зафіксованого етапу:** 21.12.2026 (рішення перед реалізацією й TEST-INFRA; див. §4.2.5, §4.3)

**Поточний стан:** післяаудитну редакцію D02 затверджено Human і збережено в commit `3461740e61edd3d20b3055fe9be5b3b6561f7535`; Human опублікував G02: GO та закрив Issue #23 як completed. Стек і архітектуру погоджено, DEP-005 — READY (21.12.2026); TEST-INFRA виконано й очікує Human Review, F01 ще не розпочато.

## 1. Призначення журналу

Журнал зберігає фактичну історію розвитку інформаційної системи: джерела рішень, участь Agent і Human, зміни артефактів, результати перевірок, невідповідності та відкриті дії. Записи відновлено з Git history, актуальних GitHub Issues, планових документів, diff і доступної історії робочого діалогу.

Поточна детальна частина охоплює завершене планування та фактичне Human-рішення G02: GO. Розробка F01–F10, функціональні тести, validation і підготовка до випуску ще не виконувалися, тому журнал не містить вигаданих Red/Green результатів або Gate-рішень.

Журнал є процесним доказом D01 (#18), але сам по собі не закриває D01, D02, V02 або G02.

## 2. Етапи розвитку продукту

| Етап | Фактичний стан | Основний результат | Наступна контрольна точка |
|---|---|---|---|
| Аналіз і специфікація вимог | Завершено для baseline SRS v0.1 та ADD-001 | Затверджена SRS, історичний SPEC-GATE G01, ADD-001 без зміни стабільних REQ/AC/BDD | Використовувати baseline як межу подальших рішень |
| Планування реалізації | Завершено: нову D02 затверджено й зафіксовано в Git; Human опублікував G02: GO, Issue #23 completed | Погоджений пакет у commit `3461740`; докази двох незалежних аудитів і Human-рішення | Перехід до реалізації за передумовами затвердженого плану |
| Розробка та тестування | Перехід дозволено Human; роботи не розпочато | Немає реалізаційних commit, Red/Green або integration evidence | Підтвердити implementation stack перед TEST-INFRA та готовність відповідних DEP; Red перед production-кодом |
| Валідація та підготовка до випуску | Не розпочато | VAL01, фінальний V02, G03/G04 evidence відсутні як виконані результати | Майбутні Human Review, G03, VAL01 і G04 за планом та фактичними доказами |

## 3. Нормативна й процесна основа

- [SRS v0.1](../spec/SRS_Vet_Clinic_v0.1.tex);
- [ADD-001](../spec/SRS_Vet_Clinic_v0.1_addendum_001.md);
- [SKED summary](sked-summary.md);
- [SPEC-GATE log](spec-gate.md);
- [правила Git workflow](../docs/git-workflow.md);
- [матриця простежуваності](../docs/planning/traceability.md);
- [план реалізації](../docs/planning/implementation-plan.md);
- [реєстр ризиків](../docs/planning/risk-register.md);
- [повторний аудит планової частини V02](../docs/planning/v02-planning-audit.md);
- [PLAN-GATE journal](plan-gate.md);
- [незалежний аудит G02](../audits/g02-initial/report.md);
- [повторний незалежний аудит G02](../audits/g02-repeat/report.md);
- [Issue #18 — D01](https://github.com/yanchiix/vet-clinic/issues/18).

Дати комітів наведено за Git history у часовому поясі `+03:00`. Для GitHub Issues збережено фактичні UTC timestamps там, де вони потрібні як доказ. Якщо точного часу Human-рішення немає, журнал подає лише достовірну дату й прямо позначає обмеження доказу.

## 4. Хронологія розвитку

### 4.1. Аналіз і специфікація вимог

| Дата | Відповідальний | Дії та причина | Результат | Докази |
|---|---|---|---|---|
| 02.10.2026 | Agent — аналіз і виправлення; Human — Review вимог | Опрацьовано блокуючі зауваження SPEC-GATE, уточнено припущення й перевірено специфікацію перед baseline. Метою було усунути неоднозначності до затвердження вимог. | Підготовлено переглянутий SRS draft і журнали перевірок. | Commits [`d2bb92b`](https://github.com/yanchiix/vet-clinic/commit/d2bb92bead8667599e458d783f47ea59c389e47e), [`bbdc09e`](https://github.com/yanchiix/vet-clinic/commit/bbdc09e70ca8c4d50968df5deae3dedbb2e47e4c), [`5166dd6`](https://github.com/yanchiix/vet-clinic/commit/5166dd6cbf95ed18180ec8555155bc019a44705d); [SKED summary](sked-summary.md); [SPEC-GATE log](spec-gate.md). |
| 03.10.2026, 15:21:10 +03:00 | Human — затвердження baseline; Agent — підготовка доказів | Після SPEC-GATE Human затвердив SRS baseline. G01 зберігається як історичний Gate аналізу й специфікації, а не як дозвіл на початок реалізації. | `SRS_Vet_Clinic_v0.1.tex` зафіксовано як baseline. | Commit [`f6a9589`](https://github.com/yanchiix/vet-clinic/commit/f6a95894fe1e08da6b6787a0d26e6bacaf653e6d), `gate: approve SRS baseline`. |
| 03.10.2026, 17:01:27 +03:00 | Agent — синхронізація артефактів; Human — погодження уточнення | Додано ADD-001 для уточнення застосування REQ-F-067 разом із REQ-F-062 без створення нових REQ/AC/BDD. | Baseline доповнено нормативним ADD-001; метадані SRS і SPEC-GATE синхронізовано. | Commit [`76cec12`](https://github.com/yanchiix/vet-clinic/commit/76cec123adb1afbf4353ff9756ee933bdb6c00b6), `spec: add SRS addendum and sync baseline metadata`; [ADD-001](../spec/SRS_Vet_Clinic_v0.1_addendum_001.md). |

### 4.2. Планування реалізації

| Дата | Відповідальний | Дії та причина | Результат | Докази |
|---|---|---|---|---|
| 17.10.2026 | Agent — первинна декомпозиція; Human — перевірка й рішення щодо структури | Вимоги згруповано у керовані tickets без створення окремого Issue для кожного REQ. Human уточнив різницю між start prerequisites і closure/integration verification, відокремив історичний G01 від G02, підтвердив Ticket ID у V02, додав D02 і погодив компактний набір. | Фінальна декомпозиція містить 25 Local ID: S01, A01, G01, T01–T04, F01–F10, D01–D02, V01–V02, VAL01, G02–G04. Зафіксовано workflow `Todo → In Progress → Review → Done`; Review, validation і Gate-рішення залишено Human. | [Issues #1–#25](https://github.com/yanchiix/vet-clinic/issues?q=is%3Aissue+sort%3Acreated-asc) створені між `2026-10-17T18:02:43Z` і `2026-10-17T18:05:10Z`. Human-рішення підтверджені робочим діалогом; окремого репозиторного файла з дослівним текстом первинного Review немає. |
| 17.10.2026, 21:34:38 +03:00 | Agent — технічна підготовка; Human — попереднє погодження змісту | Створено `docs/planning/traceability.md`, щоб пов’язати baseline із запланованими роботами й перевірками. | Збережено 95 REQ та нормативні REQ → AC → BDD; кожен рядок отримав планові Ticket ID. | Commit [`f04fd2e`](https://github.com/yanchiix/vet-clinic/commit/f04fd2efe1c1543575516f8fede3a186ee5b65cd), `docs: add Lab 3 ticket traceability matrix`. Назву commit відтворено без змін як історичний факт. |
| 17–18.10.2026 | Agent — технічне створення Issues; Human — погодження scope і дозволи | Створено 25 погоджених GitHub Issues без дублікатів. S01, A01 і G01 закрито як історичні артефакти; решту залишено відкритими. G03 уточнено для access/integrity evidence та ADD-001. | Кожен Issue має Local ID, label, Source requirements, AC/BDD, розділені dependencies, роль і Done when. G03 (#24) відкритий; `updated_at` — `2026-10-17T22:59:49Z`. | Актуальні [Issues #1–#25](https://github.com/yanchiix/vet-clinic/issues?q=is%3Aissue+sort%3Acreated-asc); [G03 #24](https://github.com/yanchiix/vet-clinic/issues/24). Окремого машинного журналу авторства GitHub API-операцій у репозиторії немає; розподіл Agent/Human підтверджений робочим діалогом. |
| 18.10.2026, 01:45:03 +03:00 | Agent — підготовка документів; Human — поетапне погодження моделі | Створено `implementation-plan.md` і `risk-register.md`; у матрицю додано десять погоджених зв’язків G03 (#24) для REQ-F-030–033 та REQ-F-067–072. Визначено одного Agent, окремий Human resource, відносні дні, INT-роботи, Gate і `BK-168H`. | Підготовлено пакет D02: етапи, start/closure dependencies, числовий Gantt, resource-constrained sequence, 12 traditional і 6 AI-specific risks, high-cost-of-failure controls. Сценарій: Agent 246 год, Human 37,5 год, горизонт 46 відносних робочих днів. | Commit [`10e051b`](https://github.com/yanchiix/vet-clinic/commit/10e051b0bc945a56e69a16b5539860d1014c13a6), `docs: add Lab 3 implementation plan and risk register`. Назву commit відтворено без змін. |
| 18.10.2026 | Agent — незалежний аудит; Human — розгляд зауважень | Виконано планову частину V02: звірено SRS/ADD-001, 95 рядків матриці, усі 25 Issues, D02, dependencies, Gate, Gantt, Human actions і ризики. | Початковий результат — `REVIEW REQUIRED`; виявлено V02-PA-01–05. До рішення Human автоматичних виправлень не виконувалося. | [V02 planning audit](../docs/planning/v02-planning-audit.md), розділи 2–4; актуальні Issue bodies; Git diff пакета D02. |
| 18.10.2026 | Human — рішення щодо scope виправлень; Agent — точкові зміни й повторна перевірка | Human погодив V02-PA-01–05. Agent змінив лише погоджені зв’язки й формулювання, додав Mermaid Gantt і повторив перевірки. | PA-01–05 опрацьовано. Підтверджено 95/95 REQ, незмінність AC/BDD, двосторонню простежуваність, ADD-001/G03, відсутність dependency cycles і нової функціональності. | [V02 planning audit](../docs/planning/v02-planning-audit.md); [G03 #24](https://github.com/yanchiix/vet-clinic/issues/24); commit [`d69899d`](https://github.com/yanchiix/vet-clinic/commit/d69899d51caa076dbf2bf835274897cb3992fe5c). |
| 18.10.2026 | Agent — технічна перевірка; Human — фінальний Review D02 | Числову таблицю Gantt зіставлено з Mermaid-діаграмою: 38 робіт, D0–D46, один Agent, окремий Human resource, паралельні G03/INT-OPS і validation-гілки. Human переглянув пакет і повідомив `APPROVE` у робочому діалозі. | D02 схвалено Human у діалозі. Рішення не є G02: GO і не змінює Issue/Project автоматично. Точний час Review у доступних доказах відсутній; достовірна дата — 18.10.2026. | [Implementation plan, розділ 11](../docs/planning/implementation-plan.md); [V02 planning audit, розділ 6](../docs/planning/v02-planning-audit.md); робочий діалог. Формальний коментар Human у [D02 #19](https://github.com/yanchiix/vet-clinic/issues/19) на момент запису не опубліковано. |
| 18.10.2026, 12:57:52 +03:00 | Agent — commit/push після прямого дозволу Human | Перевірено HEAD, status, staging, погоджений diff і `git diff --check`; до commit включено лише чотири planning-файли. Виконано fast-forward push без force, щоб не переписати сторонні зміни. | `origin/main` і локальний HEAD оновлено до `d69899d51caa076dbf2bf835274897cb3992fe5c`. Issues, Project statuses і Gate-рішення не змінювалися. | Commit [`d69899d`](https://github.com/yanchiix/vet-clinic/commit/d69899d51caa076dbf2bf835274897cb3992fe5c), `docs: resolve V02 planning audit findings`; Git history. |
| 18.10.2026, 16:24:07 +03:00 | Agent — commit/push після Human APPROVE редакції; Human — попередній Review | Додано `logs/project-journal.md` і професійно узгоджено стиль планових документів без зміни нормативних зв’язків. | `origin/main` оновлено до `b1a6cd8608ad59f6bce5dc7c835e0178b6881a81`; до commit увійшли лише три planning-файли та журнал. | Commit [`b1a6cd8`](https://github.com/yanchiix/vet-clinic/commit/b1a6cd8608ad59f6bce5dc7c835e0178b6881a81), `docs: add project journal and polish planning documentation`. |
| 18.10.2026, 16:31:54–16:32:00 +03:00 | Human | Human опублікував `D02: APPROVE`, передав пакет на G02 PLAN-GATE; Issue D02 #19 закрито як completed. | Approval і закриття D02 підтверджені GitHub. Це рішення не є G02: GO. | [Коментар D02 #19](https://github.com/yanchiix/vet-clinic/issues/19#issuecomment-6250515670); audit `live-state.json`. |
| 18.10.2026 | Незалежний аудитор | Перевірено G02 checklist, baseline, 25 Issues, traceability, Gantt, ресурси й ризики на SHA `b1a6cd8`. | Рекомендація `REVISE`; блокуюча неоднозначність G02-A01 і неблокуючі G02-A02–A05. Остаточного Human-рішення G02 не прийнято. | [Звіт аудиту G02](../audits/g02-initial/report.md), [verification results](../audits/g02-initial/verification-results.json). |
| 18.10.2026 | Agent — аналіз і виправлення; Human — майбутній повторний Review | A01–A05 перевірено за SRS, Issues і планом. Підготовлено нову уточнену TDD/D01 point estimate всередині 123 годин `Fxx-LG` і 54 годин INT; виправлено `crit` G03, Mermaid dependencies, статус D02 і межу Human/DEP effort; створено `logs/plan-gate.md`. | Base estimate залишається 246/37,5 год і 46 днів після scope-check, але її достатність ще має оцінити Human; G03 має 0,5 дня slack; 38/38 робіт узгоджені. Пакет має статус `AWAITING HUMAN DECISION`; повторного незалежного аудиту ще не було. | [Implementation plan](../docs/planning/implementation-plan.md); [PLAN-GATE journal](plan-gate.md); поточний diff і самоперевірка Agent. |
| 18.10.2026 | Human — Review виправлень; Agent — фінальна підготовка повторного аудиту | Human визнав виправлення A01–A05 загалом обґрунтованими й передав 123/54/46 як запропоновану модель, без approval нової D02. Agent перевірив repository contents і виявив відсутність runner/config/dependencies/fixtures; додав окрему `TEST-INFRA`, перерахував графік і переніс мінімальні первинні audit evidence у стабільний каталог без зміни оригіналів. | Запропонована модель стала 258 Agent-год, 37,5 Human-год і D0–D48; 123 години `Fxx-LG` та 54 години INT збережені без включення infrastructure effort. Пакет підготовлено до повторного незалежного аудиту; G02-рішення відсутнє. | [Implementation plan](../docs/planning/implementation-plan.md); [PLAN-GATE journal](plan-gate.md); [initial audit evidence](../audits/g02-initial/report.md). |

### 4.2.1. Повторний аудит і фінальні виправлення перед Human Review

18.10.2026 повторний незалежний аудитор перевірив незакомічену модель на HEAD `b1a6cd8608ad59f6bce5dc7c835e0178b6881a81` і рекомендував **GO щодо технічної готовності**. A02–A05 технічно закриті; A01 має REVIEW REQUIRED через необхідність Human прийняття оцінок. Зауваження G02-R01 і G02-R02 неблокуючі. Докази: [звіт](../audits/g02-repeat/report.md), [первинні результати](../audits/g02-repeat/results.json), [скрипт](../audits/g02-repeat/check.cjs).

18.10.2026 Agent за запитом Human уточнив історичні inputs та безпечне ізольоване відтворення первинного аудиту в [PLAN-GATE journal](plan-gate.md), округлив межі початку production-коду F03/F05/F09 вгору й явно зберіг фактичний зафіксований Red як обов’язкову умову. Три файли повторного аудиту скопійовано побайтово до постійного архіву; історичні докази обох аудитів не переписані. Планові оцінки, таблиця Gantt і Mermaid не змінені.

Фінальна самоперевірка: 39/39 робіт, 258 Agent-год, 37,5 Human-год, D0–D48; циклів, накладень і розбіжностей немає, G03 slack 0,5 дня. Перевірено всі десять меж Tests/Red → production, суми 12/123/54 без дублювання T01–T04, локальні Markdown-посилання та `git diff --check`. Ізольований replay побайтово відтворив первинний JSON. Staging, commit, push, зміни Issues/Project і реалізація не виконувалися. Це самоперевірка виправлень, а не третій незалежний аудит. **Нова D02 та рішення G02 залишаються на Human Review.**

### 4.2.2. Затвердження пакета та завершення G02

18.10.2026 Human завершив фінальний Review і повідомив `APPROVE` післяаудитної редакції D02 для фіксації в Git. Після дозволу Human Agent створив commit [`3461740e61edd3d20b3055fe9be5b3b6561f7535`](https://github.com/yanchiix/vet-clinic/commit/3461740e61edd3d20b3055fe9be5b3b6561f7535), `docs: resolve G02 audit findings and finalize planning baseline`, із рівно 11 погодженими файлами та виконав fast-forward push у `origin/main`. `outputs/` і `docs/.gitkeep` не включено.

Human `yanchiix` окремо опублікував [рішення G02: GO](https://github.com/yanchiix/vet-clinic/issues/23#issuecomment-6254511663), затвердив оновлений пакет D02 та дозволив перехід до розробки. Актуальне читання GitHub підтвердило для Issue #23 `state: closed`, `state_reason: completed`, `closed_at: 2026-10-18T20:03:48Z` — **18.10.2026, 23:03:48 +03:00 (Europe/Kyiv)**. Точний час коментаря конектор не повернув (`null`); його не ототожнено з часом закриття. Project status не перевірено й не виведено зі стану Issue.

Погоджено умовну модель: 39 робіт, 12 год TEST-INFRA, 123 год Fxx-LG, 54 год INT, загалом 258 Agent-год і 37,5 Human-год, горизонт 48 відносних робочих днів, G03 slack 0,5 дня. Це оцінки, а не гарантія строків; після вибору stack або зміни припущень потрібен перегляд. Процесна основа — G02/D02, пов’язані REQ-DP-001/005 і AC-DP-001/005; нових нормативних ID не створено.

Agent лише фіксує вже прийняте Human-рішення в журналах. Затверджений план і докази двох аудитів залишаються незмінними. Реалізація не починається цією дією; наступна робота потребує підтвердженого stack перед TEST-INFRA, відповідних DEP та дотримання TDD. Деталі: [PLAN-GATE journal, §7](plan-gate.md#7-фактичне-завершення-g02).

### 4.2.3. API-first контракт

| Дата | Відповідальний | Дії та причина | Результат | Докази |
|---|---|---|---|---|
| 02.11.2026 | Agent (OpenAI Codex) — контракт і перевірки; Human — запуск інструментів і рішення API-GATE | За SRS v0.1 і ADD-001 створено OpenAPI-контракт і smoke-тести на Prism mock до реалізації backend. | Контракт 0.1.0: 46 paths, 54 operations, 69 schemas; Redocly VALID (0 errors, 56 warnings); Prism smoke 14 PASS. Human: API-GATE GO для API-first baseline. | Commits [`1ce7033`](https://github.com/yanchiix/vet-clinic/commit/1ce70330644a4b8f9278523570cdb82a3c299b13), [`df7e0f9`](https://github.com/yanchiix/vet-clinic/commit/df7e0f9fb3880437220a78691ea6d45c4c848d03), [`9a5b4e7`](https://github.com/yanchiix/vet-clinic/commit/9a5b4e7b610540173b565923e1fce4c4bac1cb33); [API-GATE](../docs/api-gate.md). |
| 05.11.2026 | Рецензент (викладач) — рев’ю; Human | Зовнішнє рев’ю контракту: (1) для тварини видно лише `POST`/`PATCH`; (2) для всіх сутностей потрібен CRUD; (3) тести й зведені таблиці мають відповідати YAML. | Зауваження прийнято до виправлення перед реалізацією backend. | Повідомлення рецензента, надане Human 14.11.2026. |

### 4.2.4. Доповнення контракту за рев’ю (ADD-002)

| Дата | Відповідальний | Дії та причина | Результат | Докази |
|---|---|---|---|---|
| 14.11.2026 | Agent (Claude Code) — аналіз; Human — рішення | Звірено YAML зі зведеними таблицями й тестами: `GET` для тварини був, `DELETE` бракувало всім сутностям, частині — `GET` чи `PATCH`; тести очікували недекларовані `422` і `401`. Human розглянув потребу видалення (помилково створений клієнт займає номер, REQ-F-002/003) і практику медичних систем. | Human погодив принцип: фізично видаляється лише помилковий запис без історії, інакше `409`; `DELETE` медичного запису завжди `409` (REQ-F-060); направлення анулюється; додаються вихід із сеансу та читання, зміна й відкликання пропозиції змін. | Робочий діалог 14.11.2026; [ADD-002](../spec/SRS_Vet_Clinic_v0.1_addendum_002.md) (PROPOSED). |
| 14.11.2026 | Agent (Claude Code) | Базові перевірки 0.1.0 відтворено (0 errors, 56 warnings; 14 PASS). Контракт 0.2.0: 21 нова операція, задекларовані `400/401/403/404` у 69 операціях, `example` для 5 складних схем. Smoke-тест перевіряє, що очікуваний код задекларований у YAML. Перший прогін — 71 PASS / 19 FAIL: `DELETE /medical-records` повертав 200 через `default`, а Prism зупинявся на кириличних enum (`sl-violations` header). Причини встановлено за логом Prism; сценарії змінено без підгонки очікуваних кодів. | 49 paths, 75 operations, 75 schemas; Redocly VALID, 0 errors, 56 warnings; smoke **90 PASS, 0 FAIL** (46 позитивних, 44 негативні); 0 порушень схем у відповідях mock (у 0.1.0 — 31). Старий сценарій із `422` тепер падає на перевірці контракту. | [`prism-smoke-2026-11-14.txt`](evidence/prism-smoke-2026-11-14.txt); [contract-testing.md](../docs/contract-testing.md). |
| 14.11.2026 | Agent (Claude Code) | Оновлено traceability (REQ-F-075–086 і зв’язки REQ → OpenAPI → smoke) та повторну оцінку API-GATE. | Створено тікет [A02 (#26)](https://github.com/yanchiix/vet-clinic/issues/26); до Source requirements [G03 (#24)](https://github.com/yanchiix/vet-clinic/issues/24) додано пов’язані REQ ADD-002. | [Traceability](../docs/planning/traceability.md); [API-GATE](../docs/api-gate.md). |
| 14.11.2026 | Agent (Claude Code) — аудит і виправлення; Human — рішення | Gate-аудит ADD-002 і контракту 0.2.0 у робочому діалозі: REVISE, знахідки A1–A7 (зокрема неточне твердження про покриття CRUD — `PATCH /medical-records` не перевіряється на Prism через multipart; зайвий `403` в операціях сеансу). Виправлено A1, A2, A4, A6, A7; повторний аудит перевірив узгодженість і перевантаженість усіх змін дня. | Human: **GO** на SPEC-ADDENDUM-GATE (ADD-002 — APPROVED) і на повторному API-GATE для baseline 0.2.0. Lint 0 errors, smoke 90 PASS. | [ADD-002, розділ 9](../spec/SRS_Vet_Clinic_v0.1_addendum_002.md); [API-GATE](../docs/api-gate.md). |

### 4.2.5. Рішення перед реалізацією (21.12.2026)

| Відповідальний | Дія та причина | Результат | Докази |
|---|---|---|---|
| Agent (Claude Code) — аналіз і пропозиції; Human — рішення | Перед TEST-INFRA потрібен підтверджений stack (план, розділ 16, умова 1). Agent проаналізував артефакти й запропонував стек, архітектуру, постійні інструкції агентів і розв’язання чотирьох проблем. | Human погодив: стек (TypeScript, Node.js 24, Fastify + openapi-glue, PostgreSQL 17, Kysely, Vitest), модульний моноліт, `AGENTS.md`; DEP-005 — READY (Argon2id, HMAC для SMS-кодів, секрети в оточенні, HTTPS через reverse proxy); журнал дій системи як технічний журнал запитів без бізнес-журналу подій; REQ-NF-012 без зміни контракту (UI без фонових запитів до захищених операцій); компактна переоцінка плану після ADD-002 (+13,5 Agent-год, D50,25); префікси `refactor:` і `build:`; групування тестів у пакети з одним TEST-GATE на пакет. | [`AGENTS.md`](../AGENTS.md); [architecture](../docs/architecture.md); [план, розділ 17](../docs/planning/implementation-plan.md); [git-workflow](../docs/git-workflow.md). |
| Agent | Перевірено сумісність Fastify з контрактом 0.2.0 на спайку. | Зареєстровано 75/75 операцій; валідація `oneOf`/`allOf`, форматів і кириличних `enum` працює; особливості (ApiError для серіалізації помилок, `strict: false`, multipart у F05) враховано. | [architecture, розділ 2](../docs/architecture.md). |

Відкриті дії Human: закрити A02 (#26) — ADD-002 затверджено 14.11.2026.

### 4.3. Розробка та тестування

| Дата | Тікет | Відповідальний | Результат | Докази |
|---|---|---|---|---|
| 21.12.2026 | TEST-INFRA (план, розділ 7) | Agent (Claude Code) | Зафіксовані залежності, PostgreSQL 17 у Docker, міграції, каркас застосунку з контракту (501 до реалізації, захищені операції закриті до F01), журнал дій із маскуванням і аналізом після кожного прогону, тестова підтримка (керований годинник, заглушки SMS/email, ізоляція БД, перевірка відповідей за контрактом). Red → Green задокументовано; 36/36 тестів, 0 порушень у журналах, контракт: 0 errors, smoke 90/90. | [TDD journal, TEST-INFRA](tdd-journal.md#test-infra--тестове-середовище-й-каркас-21122026) |

| 21.12.2026 | F01 (#8), тести T01 (#4) | Agent (Claude Code); TEST-GATE — Human | Робочі облікові записи й захист доступу: початкове налаштування першого адміністратора (CLI), посилання для пароля, вхід із блокуванням після 5 помилок, сеанси з бездіяльністю 30 хв, перегляд, блокування з захистом останнього адміністратора, видалення помилково створеного запису зі слідом. Три TEST-GATE (GO) з поетапним Red; 71 тест F01, усього 107/107; рефакторинг із повторним Green. Нових залежностей немає (Argon2id — `node:crypto`). Коміти `9961e6c` test, `a4f352c` feat, `6640990` refactor. | [TDD journal, F01](tdd-journal.md#f01--робочі-облікові-записи-та-захист-доступу-пакет-1) |
| 21.12.2026 | F02 (#9), тести T01 (#4) | Agent (Claude Code); TEST-GATE і тлумачення — Human | Клієнтський профіль і доступ: створення профілю адміністратором із нормалізацією й унікальністю номера, запрошення лише для профілю без пароля, самостійна реєстрація через SMS-код, вхід із блокуванням після 5 помилок, сеанси з бездіяльністю 24 год, розрізнення ролі токена (403), відновлення пароля, зміна номера, особисте відновлення доступу, редагування й видалення помилково створеного профілю зі слідом. SMS-коди — лише HMAC, 5 хв, 5 спроб, повтор через 60 с, граничне очікування сервісу 10 с; детерміновані коди в тестах. Два TEST-GATE (GO), рішення щодо запрошень і `changeClientPhone` (`400` за контрактом, без API-GATE); 94 тести F02, усього 201/201; рефакторинг із повторним Green. Нових залежностей немає. Коміти `c330ab6` test, `4ce2c06` feat, `373d66f` refactor. | [TDD journal, F02](tdd-journal.md#f02--клієнтський-профіль-реєстрація-та-відновлення-пакет-2) |
| 21.12.2026 | F03 (#10), тести T02 (#5) | Agent (Claude Code); TEST-GATE і тлумачення 1–5 — Human | Картка тварини: створення клієнтом (непідтверджена) і працівником (підтверджена), валідація даних і дат за Europe/Kyiv, унікальний мікрочип на рівні БД, первинна перевірка, прямі виправлення, пропозиції змін із першим рішенням, що виграє, пошук клієнтів і тварин, видалення помилкової картки зі слідом, перешкода «тварини» при видаленні профілю. 124 тести F03, усього 327/327; Red → Green → рефакторинг. Нових залежностей немає; контракт не змінено. Коміт `14f8f01` test. | [TDD journal, F03](tdd-journal.md#f03--картка-тварини-перевірка-даних-пропозиції-пошук-пакет-3) |
| 21.12.2026 | F04 (#11), тести T03 (#6) | Agent (Claude Code); TEST-GATE і тлумачення 1–8 — Human | Розклад і записи на прийом: розклад лікаря на дату з перевіркою зміни щодо підтверджених майбутніх прийомів, слоти по 20 хвилин за Europe/Kyiv (неіснуючий і неоднозначний час відхиляється без зсуву), створення запису клієнтом чи адміністратором, неперетин лікаря й тварини та ключ повтору на рівні БД, перенесення (зокрема до іншого лікаря), скасування до початку, видалення помилково внесеного прийому зі слідом, перешкоди видалення через розклад і прийоми, недоступність заблокованого лікаря. 103 тести F04, усього 430/430. Нових залежностей немає; контракт не змінено. Коміт `3942e0a` test. | [TDD journal, F04](tdd-journal.md#f04--розклад-запис-на-прийом-перенесення-скасування-пакет-4) |
| 21.12.2026 | F05 (#12), тести T04 (#7) | Agent (Claude Code); TEST-GATE і тлумачення 1–6, 8–10, залежність `@fastify/multipart` 10.1.10 — Human | Медична історія: опис прийому, результати й процедури, версії з причиною, помилкові записи, вкладення (PDF/JPEG/PNG до 5 файлів по 10 000 000 байтів) у локальному сховищі, доступ власника й ветеринарів, заборона видалення. Червоне — 73/74, зелене — 74/74; п. 7 (`source: null`) закрито API-GATE: GO, контракт 0.2.1; повний набір 510 пройдено, журнал без порушень. |

F06–F10 відкриті; T04 лишається відкритим до F06; T03 лишається відкритим до F08 (історичні прийоми, статуси); T02 лишається відкритим до F07 (смерть, припинення опіки). Для F01 лишаються частини інших пакетів: недоступність заблокованого лікаря для записів (F04), перешкоди видалення через розклад і медичні дані (F04–F06), HTTPS (V01). Для F02 — фактична доставка SMS і HTTPS (V01), достатність доказів особистої перевірки (DEP-004).

### 4.4. Валідація та підготовка до випуску

Етап не розпочато. G03, VAL01, завершальний V02 і G04 залишаються майбутніми контрольними роботами. Умовні Gate outcomes у planning model не є фактичними рішеннями.

## 5. Ключові рішення планування

| Рішення | Причина | Відповідальний за остаточне рішення | Доказ |
|---|---|---|---|
| Згрупувати 95 REQ у 25 Issues | Зберегти керовану структуру робіт і не створювати окремий ticket для кожної вимоги | Human після пропозиції Agent | [Issues #1–#25](https://github.com/yanchiix/vet-clinic/issues?q=is%3Aissue+sort%3Acreated-asc), [traceability matrix](../docs/planning/traceability.md) |
| Залишити G01 історичним і створити окремий G02 | SPEC-GATE підтверджує baseline вимог, а PLAN-GATE має окремо оцінити готовність плану | Human | [G01 #3](https://github.com/yanchiix/vet-clinic/issues/3), [G02 #23](https://github.com/yanchiix/vet-clinic/issues/23) |
| Розділити start prerequisites і closure/integration verification | Не перетворювати майбутні інтеграційні докази на умови старту та не створювати взаємного очікування Done | Human після аналізу Agent | [Implementation plan, розділи 5–6](../docs/planning/implementation-plan.md) |
| Використовувати локальний Green як milestone | Дозволити наступній Agent-роботі використовувати перевірений механізм до повного інтеграційного закриття попереднього Issue | Human | [Implementation plan, розділ 7](../docs/planning/implementation-plan.md) |
| Планувати одного Agent і окремий Human resource | Відобразити реальне ресурсне обмеження сценарію та не планувати дві активні Agent-роботи одночасно | Human | [Implementation plan, розділи 3 і 13](../docs/planning/implementation-plan.md) |
| Виконувати чотири сценарії ADD-001 в INT-APPT | Основний доказ стосується зв’язку рекомендації з бронюванням; INT-MED має використати його без повторного effort | Human після source sanity-check | [Implementation plan, розділ 8](../docs/planning/implementation-plan.md), [risk register](../docs/planning/risk-register.md) |
| Відокремити `BK-168H` від робочих днів | REQ-NF-008 задає 168 календарних годин зберігання; очікування не є безперервною Agent-роботою | Human | [Implementation plan, розділ 10](../docs/planning/implementation-plan.md) |
| Обмежити G03 погодженим high-cost scope | Посилити перевірку доступу, медичних даних, критичних статусів і рекомендацій без розширення Gate на невказані REQ | Human | [G03 #24](https://github.com/yanchiix/vet-clinic/issues/24), [risk register](../docs/planning/risk-register.md) |
| Залишити Review, validation і Gate-рішення за Human | Не делегувати Agent прийняття критичних переходів або продуктового результату | Human | [D01 #18](https://github.com/yanchiix/vet-clinic/issues/18), G02–G04 |

## 6. Зауваження V02-PA-01–05

| ID | Виявлена невідповідність | Погоджене виправлення | Фактичний результат і доказ |
|---|---|---|---|
| V02-PA-01 | У Related AC / BDD Issue #24 бракувало BDD-030 для REQ-F-048 / AC-F-048. | Додати лише BDD-030 без зміни Title, label, state, Project status або інших розділів. | У [G03 #24](https://github.com/yanchiix/vet-clinic/issues/24) міститься `BDD-030–034`; Issue лишається відкритим. |
| V02-PA-02 | D01 (#18) не було у рядку REQ-DP-005, хоча Source requirements D01 охоплюють REQ-DP-003–006. | Додати D01 (#18) до REQ-DP-005 зі збереженням інших Ticket ID. | Виправлено в [traceability matrix](../docs/planning/traceability.md); commit [`d69899d`](https://github.com/yanchiix/vet-clinic/commit/d69899d51caa076dbf2bf835274897cb3992fe5c). |
| V02-PA-03 | A01 не був відображений у REQ-F-062 і REQ-F-067. | Додати A01 (#2) як історичний Addendum-ticket у два рядки. | Виправлено без зміни REQ/AC/BDD у [traceability matrix](../docs/planning/traceability.md). |
| V02-PA-04 | Планові документи містили застарілі твердження про версію матриці й майбутнє оновлення G03. | Посилатися на матрицю з того самого planning-пакета та описати фактичний стан Issue #24 і матриці. | Узгоджено `implementation-plan.md`, `risk-register.md` і Planning verification; commit [`d69899d`](https://github.com/yanchiix/vet-clinic/commit/d69899d51caa076dbf2bf835274897cb3992fe5c). |
| V02-PA-05 | Зведені risk-рядки можна було прочитати як повне Gate-покриття REQ-F-051–053. | Уточнити, що G03 у цій групі контролює REQ-F-046–050; не розширювати Gate. | Межу G03 уточнено в [risk register](../docs/planning/risk-register.md); REQ-F-051–053 залишено для T03/V01/VAL01. |

## 7. Розмежування відповідальності

| Роль | Підтверджені дії | Межі повноважень |
|---|---|---|
| Agent | Готував декомпозицію, GitHub-ready тексти, planning-документи, risk register і аудит; після дозволу технічно створював або оновлював артефакти; перевіряв traceability, dependencies, Gantt, diff і Git-стан. | Не приймає validation або Gate-рішення; не фіксує Human approval без прямого повідомлення; не додає функціональність поза baseline. |
| Human | Уточнював dependencies, додав D02, погодив workflow, ресурсну модель, Gantt, risks, G03 і PA-01–05; виконав фінальний Review D02 та повідомив `APPROVE`; самостійно контролює публікацію формального коментаря. | Лише Human приймає Review, validation і `GO / REVISE`. APPROVE D02 не дорівнює G02: GO. |
| Agent + Human | Працювали через послідовність proposal → Review → correction → recheck; Agent готував доказ, Human приймав або повертав результат. | D01 ведеться протягом наступних етапів і закривається лише за повного набору процесних доказів. |

## 8. Результати повторних перевірок

Ці результати стосуються документації та планової частини V02. Вони не є результатами розробки або функціонального тестування F01–F10.

| Перевірка | Результат |
|---|---|
| SRS ↔ traceability | 95 REQ у SRS і 95 рядків матриці; 0 розбіжностей AC/BDD |
| Issues ↔ matrix | 24 точні двосторонні відповідності; G04 (#25) — задокументований release-wide виняток |
| Актуальні Issues | Прочитано всі 25; Local ID, label, state, обов’язкові розділи й нормативні ID перевірено |
| ADD-001 | Чотири сценарії заплановано виконати в INT-APPT; INT-MED має використати evidence без повторного effort |
| G03 | Узгоджено control access, medical-record integrity, REQ-F-030–033, REQ-F-046–050 і рекомендацій у чинному scope |
| Gantt, test infrastructure і TDD effort | Повторний незалежний аудит і фінальна самоперевірка: 39 робіт; D0–D48; Agent 258 год; Human 37,5 год; окрема `TEST-INFRA` 12 год не дублює 123 години `Fxx-LG` або 54 години INT; конфліктів і cycles немає; G03 slack — 0,5 дня. Оцінки прийнято Human як умовну модель; див. §4.2.2 |
| Git diff | Whitespace-перевірка пройдена; commit `d69899d` містить лише чотири погоджені planning-файли |
| Нова функціональність | Не додана; OPEN-003 і OPEN-006 збережено як обмеження baseline |

## 9. Поточний стан, відкриті питання та наступні дії

- **D02 (#19):** попереднє approval і закриття від 18.10.2026 збережені в історії. Післяаудитну редакцію окремо затверджено Human, зафіксовано в commit `3461740e61edd3d20b3055fe9be5b3b6561f7535` та підтверджено в коментарі G02.
- **G02 (#23):** завершено: [Human G02: GO](https://github.com/yanchiix/vet-clinic/issues/23#issuecomment-6254511663), Issue `closed / completed` від 18.10.2026, 23:03:48 +03:00. Перехід до реалізації дозволено з дотриманням передумов плану. Рекомендації двох аудитів збережені як історичні докази.
- **V02 (#21):** планова частина має технічний PASS; Issue залишається відкритим до фінального аудиту після розробки та перевірок.
- **D01 (#18):** Issue відкритий. Журнал охоплює analysis/specification і planning; майбутні TDD, Agent actions, Human Review, validation та Gate-рішення додаються після фактичного виконання.
- **F01–F10 і T01–T04:** відкриті, реалізація й тестування не починалися; Red/Green evidence відсутні.
- **DEP-001–005:** у базовому розкладі вважаються готовими до відповідних залежних робіт. Фактичну готовність потрібно перевірити перед стартом; невідомі затримки не оцінюються вигаданими числами.
- **OPEN-003 і OPEN-006:** залишаються обмеженнями baseline. Нова поведінка потребуватиме Human Review і, за потреби, Addendum.
- **Обмеження доказів:** точний час фінального Human Review D02 та постійний URL на робочий діалог недоступні. Дослівні prompts, непідтверджені commands і вигадані результати не включено.

## 10. Правило продовження журналу

Новий запис додається лише після появи фактичного доказу й містить:

1. дату та етап розвитку продукту;
2. Ticket ID і пов’язані REQ/AC/BDD;
3. відповідального Agent, Human або Agent + Human;
4. виконану дію та причину рішення;
5. посилання на commit, Issue, diff, test protocol або Gate evidence;
6. фактичний результат і наступну контрольну точку.

Для розробки й тестів додатково фіксуються очікуваний та фактичний Red, Green після реалізації й повторний Green після refactoring, якщо він був. Для Review, validation і Gate фіксуються пакет доказів, автор рішення Human і фактичний результат без автоматичного припущення.

Наступні записи очікуються після фактичної події: підтвердження implementation stack або DEP-readiness, старту дозволеної Agent-роботи, появи TDD-доказів або нового підтвердженого блокера. Порожні чи прогнозні записи не створюються.
