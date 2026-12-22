# HTML-довідник API

[`index.html`](index.html) — довідник HTTP API PixieVet, згенерований Redocly CLI 2.78.0 з [`api/openapi.yaml`](../../api/openapi.yaml) 0.3.0 (77 операцій). Файл не редагується вручну.

## Відкриття

```powershell
Start-Process docs/api/index.html
```

Зміст сторінки вже є в HTML; інтерактивна частина (меню, пошук) завантажує `redoc.standalone.js` з `cdn.redocly.com`, тому для неї потрібна мережа.

## Генерація

```powershell
npm ci
```

```powershell
npm run docs:api
```

За незмінних контракту та версії Redocly повторна генерація дає той самий файл.
