# PixieVet — інформаційна система ветеринарної клініки

Вебзастосунок однієї клініки з трьома ролями: клієнт, адміністратор, ветеринар. Профілі клієнтів і тварин, розклад і запис на прийом, медична історія з версіями та вкладеннями, рекомендації й направлення, об’єднання дубльованих профілів.

**Стан:** локальна демонстраційна реалізація ([контрольна точка](logs/checkpoint-2026-12-22.md)). Готовність до реального впровадження не підтверджена — див. [Обмеження](#обмеження).

## Стек і архітектура

| Шар | Технології |
|---|---|
| Мова | TypeScript; Node.js виконує `.ts` без збирання |
| API | Fastify 5, `fastify-openapi-glue` — маршрути й валідація з [`api/openapi.yaml`](api/openapi.yaml) (0.3.0, 77 операцій) |
| Дані | PostgreSQL 17 (Docker), Kysely і міграції |
| Інтерфейс | React 19, React Router, Vite |
| Тести | Vitest, Testing Library, Playwright, Prism |

Модульний моноліт: `src/modules/<область>` (доступ, працівники, клієнти, тварини, прийоми, медичні записи, плани догляду, резервування). Цілісність (унікальність, неперетин прийомів, незмінність версій) забезпечує БД. Докладно — [`docs/architecture.md`](docs/architecture.md).

```
api/        контракт OpenAPI
src/        backend
db/         міграції та ініціалізація тестової БД
web/        інтерфейс (окремий package.json)
tests/      тести backend і контракту
scripts/    міграції, перший адміністратор, аналіз журналів
spec/       вимоги (SRS та адендуми)
docs/       документація
logs/       журнали розробки
```

Залежності з точними версіями — у [`package.json`](package.json) і [`web/package.json`](web/package.json) (lockfile поруч).

## Передумови

- Node.js 24.7 або новіший (вбудований Argon2) і npm;
- Docker з Docker Compose;
- для E2E-тестів — браузери Playwright; для `contract:smoke` — Windows PowerShell.

Команди наведено для PowerShell.

## Налаштування

```powershell
npm ci
```

```powershell
npm --prefix web ci
```

```powershell
Copy-Item .env.example .env
```

У `.env` задайте власні значення. Файл не комітиться.

| Змінна | Значення |
|---|---|
| `POSTGRES_PASSWORD` | пароль локальної БД |
| `DATABASE_URL`, `TEST_DATABASE_URL` | замініть `<POSTGRES_PASSWORD>` на той самий пароль |
| `SMS_CODE_SECRET` | випадковий рядок щонайменше 32 байти |
| `HOST`, `PORT`, `LOG_LEVEL`, `LOG_FILE` | мають типові значення |
| `FILES_DIR` | каталог вкладень (типово `var/files`) |
| `BACKUP_DIR`, `BACKUP_ALERT_EMAIL`, `BACKUP_PG_DOCKER_CONTAINER` | необов’язково: локальне резервування |

## База даних і міграції

```powershell
npm run db:up
```

```powershell
npm run db:migrate
```

PostgreSQL слухає `127.0.0.1:5433`. Тестова БД `vet_clinic_test` створюється під час першої ініціалізації тому. `npm run db:down` зупиняє контейнер, дані лишаються в томі.

## Перший адміністратор

```powershell
npm run setup:admin -- admin.local
```

Команда працює лише, доки жодного адміністратора немає, і виводить одноразовий токен у консоль. Після запуску API та інтерфейсу відкрийте `http://localhost:5173/staff/password#token=ТОКЕН` і задайте пароль (15–128 символів).

## Запуск

API (`http://127.0.0.1:3000`):

```powershell
npm start
```

Інтерфейс в окремому вікні (`http://localhost:5173`; запити до API проксуються):

```powershell
npm --prefix web run dev
```

Збирання статичного інтерфейсу: `npm --prefix web run build`. Роздавання зібраних файлів і HTTPS у проєкті не налаштовано.

## Тестування

Backend (потрібна запущена БД; тести очищують лише `vet_clinic_test`):

```powershell
npm test
```

```powershell
npm run typecheck
```

Інтерфейс:

```powershell
npm --prefix web test
```

```powershell
npm --prefix web run typecheck
```

E2E (один раз установіть браузери: `npx playwright install chromium firefox` у каталозі `web`). Піднімає власні API (порт 3100) та Vite (порт 5173) на тестовій БД, тому `npm --prefix web run dev` перед цим зупиніть:

```powershell
npm --prefix web run test:e2e
```

Не запускайте `npm test` і E2E одночасно: вони спільно використовують тестову БД.

Контракт: лінт і smoke проти mock-сервера (mock — в окремому вікні):

```powershell
npm run lint:api
```

```powershell
npm run mock:api
```

```powershell
npm run contract:smoke
```

Аналіз журналу після контрольного запуску:

```powershell
npm run logs:check -- var/log/app.log
```

Стиль коду (Biome в Docker):

```powershell
npm run lint
```

## Генерація документації

HTML-довідник API з контракту:

```powershell
npm run docs:api
```

Типи інтерфейсу з контракту: `npm --prefix web run gen:api`. Знімки екранів: `npx playwright test -c playwright.screens.config.ts` у каталозі `web` (очищує тестову БД, перезаписує `docs/ui/screenshots`).

## Документація

| Для кого | Документ |
|---|---|
| Клієнт | [`docs/user/client.md`](docs/user/client.md) |
| Ветеринар | [`docs/user/veterinarian.md`](docs/user/veterinarian.md) |
| Адміністратор | [`docs/user/administrator.md`](docs/user/administrator.md) |
| Розробник | [API-довідник](docs/api/README.md), [архітектура](docs/architecture.md), [Coding Convention](docs/coding-convention.md), [коментарі TSDoc](docs/documentation-comments.md), [терміни](docs/terminology.md), [перевірки контракту](docs/contract-testing.md), [Git](docs/git-workflow.md) |
| Приймання | [простежуваність](docs/planning/traceability.md), [ручна валідація](docs/validation-f11-client-merge.md), [матеріали FINAL-GATE](docs/planning/final-gate.md) |

## Обмеження

- Реального SMS-сервісу немає (DEP-002): під `npm start` самореєстрація, відновлення пароля та зміна номера за SMS-кодом завершуються відмовою. Клієнта створює адміністратор і передає посилання-запрошення.
- Пошта не надсилається; лист про помилку копіювання лише фіксується в журналі як невдалий.
- HTTPS, production-розгортання, окреме сховище копій і реальне відновлення не налаштовані та не перевірені (REQ-NF-007…009, REQ-NF-013).
- Продуктивність (REQ-NF-004, REQ-NF-005), Safari/iOS і реальні Android-пристрої не перевірялися.
- OPEN-003 та OPEN-006 залишаються відкритими.
