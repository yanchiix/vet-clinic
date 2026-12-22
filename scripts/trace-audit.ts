/**
 * @fileoverview Генерація наскрізних зв’язків матриці простежуваності та її аудит (V02).
 * `node scripts/trace-audit.ts` — оновити розділ у матриці й перевірити;
 * `node scripts/trace-audit.ts --check` — лише перевірити, нічого не змінюючи.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, normalize } from 'node:path';
import YAML from 'yaml';

const ROOT = join(import.meta.dirname, '..');
const MATRIX = 'docs/planning/traceability.md';
const START = '<!-- trace:start -->';
const END = '<!-- trace:end -->';

const read = (path: string) => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');
const walk = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const sorted = (values: Iterable<string>) => [...new Set(values)].sort();

/** Ідентифікатори вимог у тексті; розгортає `REQ-F-087–089`, `REQ-F-012, 014…017`. */
function requirementIds(text: string): string[] {
  const ids: string[] = [];
  for (const match of text.matchAll(/REQ-(F|NF|DP)-(\d{3})((?:(?:\s*[…–]\s*|,\s*)\d{3}(?!\d))*)/g)) {
    const [, kind = '', first = '', tail = ''] = match;
    const id = (n: number) => `REQ-${kind}-${String(n).padStart(3, '0')}`;
    let previous = Number(first);
    ids.push(id(previous));
    for (const part of tail.matchAll(/([…–,])\s*(\d{3})/g)) {
      const next = Number(part[2]);
      if (part[1] === ',') ids.push(id(next));
      else for (let n = previous + 1; n <= next; n++) ids.push(id(n));
      previous = next;
    }
  }
  return ids;
}

function index(files: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const file of files) for (const id of sorted(requirementIds(read(file)))) map.set(id, [...(map.get(id) ?? []), file]);
  return map;
}

// --- джерела ---
const specFiles = walk('spec').filter((f) => /SRS.*\.(tex|md)$/.test(f));
const specText = specFiles.map(read).join('\n');
const specRequirements = sorted([
  ...[...specText.matchAll(/\\requirement\{(REQ-[A-Z]+-\d{3})\}/g)].map((m) => m[1] ?? ''),
  ...[...specText.matchAll(/^\|\s*(REQ-[A-Z]+-\d{3})\s*\|/gm)].map((m) => m[1] ?? ''),
]);
const specAcceptance = new Set(specText.match(/AC-[A-Z]+-\d{3}/g));
const specScenarios = new Set(specText.match(/BDD-\d{3}/g));

const matrix = read(MATRIX);
const outside = matrix.includes(START) ? matrix.slice(0, matrix.indexOf(START)) + matrix.slice(matrix.indexOf(END) + END.length) : matrix;
const rows = new Map<string, { ac: string; bdd: string; tickets: string }>();
let inBaseTable = false;
for (const line of outside.split('\n')) {
  const cells = line.split('|').map((c) => c.trim());
  if (cells[1] === 'REQ-ID') inBaseTable = cells[2] === 'AC-ID';
  else if (!line.startsWith('|')) inBaseTable = false;
  else if (inBaseTable && /^REQ-/.test(cells[1] ?? '')) rows.set(cells[1] ?? '', { ac: cells[2] ?? '', bdd: cells[3] ?? '', tickets: cells[4] ?? '' });
}

const sources = [...walk('src'), ...walk('db/migrations'), 'scripts/setup-admin.ts'];
const uiFiles = walk('web/src').filter((f) => /\.(ts|tsx|css)$/.test(f) && !f.startsWith('web/src/api/'));
const testFiles = [...walk('tests'), ...walk('web/tests'), ...walk('web/e2e')].filter((f) => /\.(test|spec)\.tsx?$/.test(f));
const codeByReq = index(sources);
const uiByReq = index(uiFiles);
// Тест може називати лише AC-ID: він зараховується вимозі з тим самим номером.
const testsByReq = new Map<string, string[]>();
for (const file of testFiles) {
  for (const id of sorted(requirementIds(read(file).replace(/AC-(F|NF|DP)-(?=\d{3})/g, 'REQ-$1-')))) testsByReq.set(id, [...(testsByReq.get(id) ?? []), file]);
}

// --- операції контракту ---
const contract = YAML.parse(read('api/openapi.yaml')) as { paths: Record<string, Record<string, { operationId?: string; 'x-requirement-ids'?: string[] }>> };
const operationsByReq = new Map<string, string[]>();
const operations: string[] = [];
for (const item of Object.values(contract.paths)) {
  for (const operation of Object.values(item)) {
    if (!operation?.operationId) continue;
    operations.push(operation.operationId);
    for (const id of operation['x-requirement-ids'] ?? []) operationsByReq.set(id, [...(operationsByReq.get(id) ?? []), operation.operationId]);
  }
}
const handlerOf = new Map<string, string>();
const uiOf = new Map<string, string[]>();
for (const operation of operations) {
  const handler = sources.find((f) => new RegExp(`\\b(async ${operation}\\(|${operation}: async)`).test(read(f)));
  if (handler) handlerOf.set(operation, handler);
  uiOf.set(
    operation,
    uiFiles.filter((f) => read(f).includes(`'${operation}'`)),
  );
}

// --- документація ---
const DOCS: [RegExp, string[]][] = [
  [/pages\/client\/Book/, ['client.md#записатися-на-прийом']],
  [/pages\/client\/PetForm/, ['client.md#додати-тварину']],
  [/pages\/client\//, ['client.md#мій-кабінет']],
  [/pages\/public\/(Login|Register|PasswordLink)/, ['client.md#як-отримати-доступ', 'veterinarian.md#вхід', 'administrator.md#вхід']],
  [/pages\/vet\/Home/, ['veterinarian.md#прийоми-на-день']],
  [/pages\/vet\//, ['veterinarian.md#пошук-і-картка-тварини']],
  [/pages\/admin\/ClientMerge/, ['administrator.md#об’єднання-дубльованих-профілів']],
  [/pages\/admin\/Clients/, ['administrator.md#клієнти']],
  [/pages\/admin\/Staff/, ['administrator.md#працівники']],
  [/pages\/admin\/Schedule/, ['administrator.md#розклад']],
  [/pages\/admin\/Appointments/, ['administrator.md#прийоми']],
  [/pages\/admin\/Pets/, ['administrator.md#тварини']],
  [/PetCardView/, ['client.md#картка-тварини', 'veterinarian.md#пошук-і-картка-тварини', 'administrator.md#тварини']],
  [/PetSearchView/, ['veterinarian.md#пошук-і-картка-тварини', 'administrator.md#тварини']],
];

const manual = new Set(requirementIds(matrix.slice(matrix.indexOf('## Ручна валідація'), matrix.indexOf(START) === -1 ? undefined : matrix.indexOf(START)).replace(/^\| REQ-NF-001, REQ-NF-002.*$/m, '')));

const short = (file: string) => basename(file).replace(/\.(test|spec)\.tsx?$|\.tsx?$/, '');
const cell = (values: string[], empty: string) => (values.length ? values.join(', ') : empty);

function traceRow(id: string): string {
  const row = rows.get(id);
  const ops = sorted(operationsByReq.get(id) ?? []);
  const code = sorted([...ops.flatMap((o) => handlerOf.get(o) ?? []), ...(codeByReq.get(id) ?? [])]).map((f) => f.replace(/^src\/(modules\/)?|^db\/|\.ts$/g, ''));
  const uiPaths = sorted([...ops.flatMap((o) => uiOf.get(o) ?? []), ...(uiByReq.get(id) ?? [])].filter((f) => /pages|components\/(shared|layout)/.test(f)));
  const tests = sorted(testsByReq.get(id) ?? []).map((f) => (f.startsWith('web/e2e') ? `e2e:${short(f)}` : f.startsWith('web/') ? `web:${short(f)}` : short(f)));
  const uiOps = ops.filter((o) => (uiOf.get(o) ?? []).length > 0);
  const docs = sorted(uiPaths.flatMap((f) => DOCS.find(([pattern]) => pattern.test(f))?.[1] ?? [])).map((d) => `[${d.replace('.md#', ' § ')}](../user/${d})`);
  if (ops.length > uiOps.length) docs.push('[API](../api/index.html)');

  const process = id.startsWith('REQ-DP');
  const ui = uiPaths.length
    ? `${uiPaths.map(short).join(', ')}${ops.length > uiOps.length ? ` (частково: ${uiOps.length}/${ops.length} операцій)` : ''}`
    : ops.length
      ? 'немає (лише API)'
      : '—';
  const verification = process ? 'журнали, Git' : [tests.length ? 'авто' : 'не перевірено', manual.has(id) ? 'ручна' : ''].filter(Boolean).join(' + ');
  return `| ${id} | ${row?.ac ?? '—'} | ${row?.tickets ?? '—'} | ${cell(tests, process ? '—' : 'немає')} | ${verification} | ${cell(code, process ? '—' : 'не визначено')} | ${process ? '—' : ui} | ${cell(docs, '—')} |`;
}

const section = `${START}
## Наскрізні зв’язки REQ → AC → тікет → тест → код → UI → документація

Згенеровано \`npm run trace:audit\`; вручну не редагується. Метод: тести, код і UI — за згадками REQ-ID та за \`x-requirement-ids\` операцій контракту (обробник і сторінки, що викликають операцію). Зв’язок показує, **де** вимогу реалізовано чи перевірено, а не те, що всі її AC виконано.

Позначення: «—» — незастосовно; «немає», «не визначено», «не перевірено» — зв’язку не виявлено; «немає (лише API)» — операції є, інтерфейс їх не викликає; «частково» — інтерфейс викликає не всі операції вимоги. \`web:\` — Vitest інтерфейсу, \`e2e:\` — Playwright, без префікса — backend. «ручна» — вимога є в розділі ручної валідації.

| REQ-ID | AC-ID | Тікети | Тести | Перевірка | Модуль коду | UI | Документація |
|---|---|---|---|---|---|---|---|
${specRequirements.map(traceRow).join('\n')}
${END}`;

const updated = matrix.includes(START) ? matrix.slice(0, matrix.indexOf(START)) + section + matrix.slice(matrix.indexOf(END) + END.length) : `${matrix.trimEnd()}\n\n${section}\n`;

// --- аудит ---
const problems: string[] = [];
const report = (name: string, values: string[]) => values.length && problems.push(`${name}: ${values.join(', ')}`);

report('вимоги SRS без рядка матриці', specRequirements.filter((id) => !rows.has(id)));
report('рядки матриці без вимоги в SRS', [...rows.keys()].filter((id) => !specRequirements.includes(id)));
report('невідомі AC у матриці', sorted(outside.match(/AC-[A-Z]+-\d{3}/g) ?? []).filter((id) => !specAcceptance.has(id)));
report('невідомі BDD у матриці', sorted(outside.match(/BDD-\d{3}/g) ?? []).filter((id) => !specScenarios.has(id)));
report('невідомі REQ у тестах, коді чи контракті', sorted([...testsByReq.keys(), ...codeByReq.keys(), ...uiByReq.keys(), ...operationsByReq.keys()]).filter((id) => !specRequirements.includes(id)));
report('операції контракту без обробника', operations.filter((o) => !handlerOf.has(o)));
const known = [...testFiles, ...walk('tests/contract')].map((f) => basename(f));
report('згадані в матриці тестові файли, яких немає', sorted(outside.match(/[\w-]+\.(test\.tsx?|spec\.ts|ps1)/g) ?? []).filter((name) => !known.includes(name)));
const issues = new Map<string, Set<string>>();
for (const { tickets } of rows.values()) for (const m of tickets.matchAll(/([A-Z]+\d+) \(#(\d+)\)/g)) issues.set(m[1] ?? '', (issues.get(m[1] ?? '') ?? new Set()).add(m[2] ?? ''));
report('тікет із різними номерами Issue', [...issues].filter(([, numbers]) => numbers.size > 1).map(([ticket]) => ticket));

const anchors = (path: string) => new Set([...read(path).matchAll(/^#+ (.+)$/gm)].map((m) => (m[1] ?? '').toLowerCase().replace(/[^\p{L}\p{N} _’-]/gu, '').replace(/ /g, '-')));
const documents = ['README.md', ...walk('docs').filter((f) => f.endsWith('.md'))];
const broken: string[] = [];
for (const file of documents) {
  const text = file === MATRIX ? updated : read(file);
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const [path = '', anchor] = (m[1] ?? '').split('#');
    if (/^(https?|mailto):/.test(path)) continue;
    const target = path ? normalize(join(dirname(file), path)).replaceAll('\\', '/') : file;
    if (!existsSync(join(ROOT, target))) broken.push(`${file} → ${m[1]}`);
    else if (anchor && target.endsWith('.md') && !anchors(target).has(anchor)) broken.push(`${file} → ${m[1]} (немає заголовка)`);
  }
}
report('биті посилання в документації', sorted(broken));

const checkOnly = process.argv.includes('--check');
if (checkOnly && updated !== matrix) problems.push('розділ наскрізних зв’язків застарів: запустіть npm run trace:audit');
if (!checkOnly && updated !== matrix) writeFileSync(join(ROOT, MATRIX), updated);

console.log(`Вимог у SRS: ${specRequirements.length}; рядків матриці: ${rows.size}; операцій: ${operations.length}; тестових файлів: ${testFiles.length}; документів: ${documents.length}.`);
console.log(problems.length ? `Порушення:\n- ${problems.join('\n- ')}` : 'Порушень: 0.');
process.exitCode = problems.length ? 1 : 0;
