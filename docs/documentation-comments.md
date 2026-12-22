# Документувальні коментарі (TSDoc/JSDoc)

Коментарі документування пишуться українською у форматі `/** … */` за [TSDoc](https://tsdoc.org) і розділом «Comments and documentation» [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html). Типи в тегах не дублюються: їх задає TypeScript.

## Що документується

- Модулі — заголовок `@fileoverview`, коли призначення не очевидне з назви файла.
- Публічні функції, класи й типи з неочевидним контрактом: помилки, межі, блокування, часові правила.
- Не документуються очевидні речі: інтерфейси рядків таблиць, прості компоненти сторінок, `down`-міграції.
- `//` — пояснення реалізації всередині коду. Посилання на вимоги (`REQ-…`, `ADD-…`, `DEP-…`) — частина тексту, а не окремий тег.

## Теги

| Тег | Призначення | Приклад у проєкті |
|---|---|---|
| `@fileoverview` | Призначення файла (тег JSDoc/Google; у TSDoc аналог — `@packageDocumentation`) | [`time.ts`](../src/modules/appointments/time.ts) |
| `@param name -` | Значення параметра, одиниці, формат | `requirePhone` у [`input.ts`](../src/shared/input.ts) |
| `@returns` | Що повертається, зокрема коли `undefined` | `normalizePhone` у [`phone.ts`](../src/shared/phone.ts) |
| `@throws` | Яка помилка й коли | `requireStaff` у [`authorization.ts`](../src/modules/access/authorization.ts) |
| `@typeParam` | Параметр типу | `useResource` у [`useResource.ts`](../web/src/lib/useResource.ts) |
| `@remarks` | Додаткові правила після короткого опису | `resolveIntervals`, `slotStartsOf` у [`time.ts`](../src/modules/appointments/time.ts) |
| `@example` | Приклад виклику з результатом | `normalizePhone` у [`phone.ts`](../src/shared/phone.ts) |
| `@see` | Пов’язаний символ | `Clock` у [`clock.ts`](../src/shared/clock.ts) |
| `{@link Name}` | Посилання на символ усередині тексту | `@throws {@link ApiError}` |

## Приклади

Модуль:

```ts
/**
 * @fileoverview Розклад і час клініки: Europe/Kyiv, інтервали `[початок, кінець)`, слоти по 20 хвилин.
 */
```

Параметри, результат і приклад ([`src/shared/phone.ts`](../src/shared/phone.ts)):

```ts
/**
 * REQ-F-002: перед перевіркою прибираються лише пробіли, дужки й дефіси; після цього
 * має лишитися +380 і рівно дев’ять цифр. Номер без коду країни не доповнюється.
 * @param value - номер, як його ввели.
 * @returns нормалізований номер або `undefined`, якщо формат недопустимий.
 * @example
 * ```ts
 * normalizePhone('+380 (67) 123-45-67'); // '+380671234567'
 * normalizePhone('0671234567'); // undefined
 * ```
 */
```

Помилки й посилання ([`src/modules/access/authorization.ts`](../src/modules/access/authorization.ts)):

```ts
/**
 * Серверна перевірка ролі для кожного запиту (REQ-NF-015).
 * @param request - запит з уже визначеним `actor`.
 * @returns актор-працівник.
 * @throws {@link ApiError} `403`, якщо актор не працівник.
 */
```

Узагальнений хук ([`web/src/lib/useResource.ts`](../web/src/lib/useResource.ts)):

```ts
/**
 * Завантаження даних зі станами: завантаження, помилка, готово. Без таймерів і опитування.
 * @typeParam T - тип результату.
 * @param load - функція запиту.
 * @param deps - залежності, при зміні яких запит повторюється.
 * @param enabled - `false` пропускає запит і очищує дані.
 * @returns дані, стани та `reload`.
 */
```

HTML-довідник HTTP API генерується окремо з контракту, а не з коментарів коду: [`api/README.md`](api/README.md).
