# Coding Convention: TypeScript, Node.js, React

## 1. Першоджерела

| Область | Джерело |
|---|---|
| TypeScript і модулі Node.js | [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html) — основний стиль |
| React | [Rules of React](https://react.dev/reference/rules) |
| Перевірка | [Biome](https://biomejs.dev) 2.6.10, конфігурація [`biome.json`](../biome.json) |

Google TypeScript Style Guide обрано як найближчий до наявного коду: іменовані експорти, одинарні лапки, обов’язкові крапки з комою, `const`/`let`, `import type`, заборона `namespace` і `#private`-полів, TSDoc `/** */` для документації та `//` для пояснень реалізації. Окремого офіційного стилю для Node.js немає: серверний код підпорядковано тим самим правилам плюс префікс `node:` для вбудованих модулів.

## 2. Правила проєкту

### Файли й модулі

- ES-модулі, UTF-8, відносні імпорти з розширенням (`./errors.ts`).
- Лише іменовані експорти. Виняток — конфігурації інструментів, які вимагають `export default`.
- Типи імпортуються через `import type` або `type` у переліку.
- Вбудовані модулі — з префіксом `node:`.
- Імена файлів: `kebab-case.ts`; компоненти React — `PascalCase.tsx`; хуки — `useName.ts`.

### Форматування

- Відступ 2 пробіли, одинарні лапки (у JSX-атрибутах — подвійні), крапка з комою обов’язкова.
- Кінцеві коми в багаторядкових списках, дужки навколо параметрів стрілкових функцій.
- Рядок — до 200 символів. Google TS guide ліміту не задає; це межа, за якої наявний код відрізняється від форматера найменше.
- Переводи рядків у репозиторії — LF.

### Імена

| Що | Стиль | Приклад |
|---|---|---|
| Типи, інтерфейси, класи, компоненти | `UpperCamelCase` | `ApiError`, `ClientProfileTable` |
| Змінні, функції, методи, властивості | `lowerCamelCase` | `normalizePhone`, `requireStaff` |
| Константи модуля | `CONSTANT_CASE` | `SLOT_MINUTES`, `CLINIC_TIME_ZONE` |
| Колонки й таблиці БД | `snake_case` — зовнішня схема | `current_owner_id` |
| Значення переліків SRS | як у вимогах | `'Проведений'`, `'У клініці'` |
| Обов’язковий невикористаний параметр | префікс `_` | `(_chunk, _encoding, done)` |

### Типи й конструкції

- `strict` і `noUncheckedIndexedAccess` увімкнені; `any` — лише з поясненням, інакше `unknown`.
- `!` і `as` — лише там, де значення гарантоване попередньою перевіркою або обмеженням БД.
- Помилки — тільки об’єкти `Error` (API — `ApiError`).
- Однорядковий `if` без фігурних дужок дозволено (як у Google TS guide).

### React

- Лише функціональні компоненти й хуки; хуки викликаються безумовно на верхньому рівні.
- Ключі списків — стабільні ідентифікатори; виняток пояснюється `biome-ignore`.
- Семантичні HTML-елементи замість `div` з `role`.

### Коментарі

Правила й теги — [`documentation-comments.md`](documentation-comments.md). Коментар пояснює причину або контракт і посилається на REQ-ID; очевидний код не коментується.

## 3. Відомі відхилення від Google TS guide

| Відхилення | Причина |
|---|---|
| Стрілкові функції в `const` для коротких іменованих функцій (guide надає перевагу `function`) | Усталений стиль коду; масове переписування не виконувалося |
| Поля `private`/`#` майже не використовуються: стан інкапсулюється замиканнями фабрик `create…` | Наявна архітектура |
| Не всі рядки відповідають виводу форматера (див. §4) | Без масового переформатування: зміни не дають користі для поведінки й ускладнюють історію |
| Попередження `noNonNullAssertion` та ін. залишено | Виправлення вимагали б зміни логіки чи затверджених тестів |

## 4. Перевірка та результати

```powershell
npm run lint
```

```powershell
npm run format:check
```

Обидві команди запускають Biome в Docker-контейнері з образу, зафіксованого за версією та digest. Контейнер використано тому, що Windows Smart App Control блокує непідписаний нативний `biome.exe`; захист ОС не вимикався. `format:check` лише повідомляє про відмінності й нічого не змінює.

### Результати 22.12.2026 (213 файлів)

| Стан | Помилки | Попередження | Інфо | Файли з відмінностями форматера |
|---|---|---|---|---|
| Початковий: `recommended` + стильові правила, без адаптації, код до змін | 56 | 565 | 225 | 96 |
| Конфігурацію адаптовано до конвенції, код до змін | 7 | 91 | 0 | 96 |
| Після точкових виправлень | **0** | 88 | 0 | 95 |

Адаптація конфігурації (не виправлення коду):

- `useNamingConvention`: для властивостей об’єктів і типів дозволено `snake_case` і `CONSTANT_CASE` (колонки БД, коди помилок, змінні оточення); імена з кирилицею дозволені.
- `useValidAriaRole`: `ignoreNonDom` — `role` у `PetCardView` і `RequireRole` є пропсом, а не ARIA-атрибутом.
- `useLiteralKeys` вимкнено: `process.env['X']` — усталений запис.
- `noExplicitAny` вимкнено для міграцій (Kysely використовує `Kysely<any>`); `noDefaultExport` — для файлів конфігурацій.
- Для тестів низку правил знижено з помилки до попередження: затверджені тести не переписувалися.
- Сортування імпортів (`assist`) вимкнено.

Виправлення коду (вручну, без `--write --unsafe`): невикористані імпорти, `import type`, `for…of` замість `forEach` із поверненням значення, `<section>` замість `div role="region"`, три `biome-ignore` з причиною (клік по тлу діалогу, залежності `useResource`, ключі інтервалів розкладу) і один — для `Kysely<any>` у `migrateToLatest`.

Залишок попереджень: `noNonNullAssertion` 54, `noExplicitAny` у тестах 9, `noCommaOperator` 7, `useNamingConvention` 5, інші (переважно тести) 13.

Відмінності форматера — переважно розбиття довгих ланцюжків викликів і тернарних виразів або, навпаки, зведення коротких ланцюжків Kysely в один рядок.

## 5. Приклади з проєкту

Іменований експорт, `import type`, TSDoc із тегами ([`src/shared/input.ts`](../src/shared/input.ts)):

```ts
import { invalidRequest } from './errors.ts';

/**
 * Номер із тіла запиту, нормалізований за REQ-F-002.
 * @param value - номер, як його ввели.
 * @param path - JSON-шлях поля для `details.issues`.
 * @returns номер у форматі `+380XXXXXXXXX`.
 * @throws {@link ApiError} `400`, якщо формат недопустимий.
 */
export function requirePhone(value: string, path: string): string {
  const phone = normalizePhone(value);
  if (!phone) throw invalidRequest([{ in: 'body', path, rule: 'format' }]);
  return phone;
}
```

Константи, інтерфейс, `readonly` і `override` ([`src/shared/errors.ts`](../src/shared/errors.ts)):

```ts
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
```

React-хук із контрактом помилки ([`web/src/app/context.tsx`](../web/src/app/context.tsx)):

```tsx
export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('AppContext відсутній');
  return value;
}
```
