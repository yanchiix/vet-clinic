import { readFileSync } from 'node:fs';
import { Ajv, type ValidateFunction } from 'ajv';
import addFormatsModule from 'ajv-formats';
import YAML from 'yaml';
import { CONTRACT_PATH } from '../../src/app.ts';

const addFormats = addFormatsModule as unknown as (ajv: Ajv) => Ajv;

/** Перевірка відповіді реального backend за `api/openapi.yaml`: код задекларований, тіло відповідає схемі. */
const spec = YAML.parse(readFileSync(CONTRACT_PATH, 'utf8'));
const ajv = addFormats(new Ajv({ strict: false, allErrors: true }));
ajv.addSchema(spec, 'openapi.json');

interface OperationRef {
  method: string;
  path: string;
  pointer: string;
  operation: any;
}

const operations = new Map<string, OperationRef>();
for (const [path, item] of Object.entries<any>(spec.paths)) {
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const operation = item[method];
    if (!operation) continue;
    const pointer = `#/paths/${path.replaceAll('~', '~0').replaceAll('/', '~1')}/${method}`;
    operations.set(operation.operationId, { method: method.toUpperCase(), path, pointer, operation });
  }
}

export function contractOperations(): OperationRef[] {
  return [...operations.values()];
}

const validators = new Map<string, ValidateFunction>();

function responsePointer(ref: OperationRef, status: string): string {
  const response = ref.operation.responses[status];
  if (typeof response?.$ref === 'string') return response.$ref as string;
  return `${ref.pointer}/responses/${status}`;
}

function resolve(pointer: string): any {
  return pointer
    .replace(/^#\//, '')
    .split('/')
    .reduce((node, part) => node?.[part.replaceAll('~1', '/').replaceAll('~0', '~')], spec);
}

export interface ContractResponse {
  statusCode: number;
  body: string;
}

/** Кидає помилку з поясненням, якщо відповідь не відповідає контракту операції. */
export function assertContractResponse(operationId: string, res: ContractResponse): void {
  const ref = operations.get(operationId);
  if (!ref) throw new Error(`Операцію ${operationId} не знайдено в контракті`);
  // 4xx мають бути задекларовані явно (ADD-002, розділ 6.2); 5xx описує відповідь `default`.
  const explicit = String(res.statusCode);
  const status = explicit in ref.operation.responses ? explicit : res.statusCode >= 500 && 'default' in ref.operation.responses ? 'default' : undefined;
  if (!status) {
    throw new Error(`HTTP ${explicit} не задекларовано для ${ref.method} ${ref.path} (${operationId})`);
  }
  const pointer = responsePointer(ref, status);
  const content = resolve(pointer)?.content;
  if (!content) {
    if (res.body !== '') throw new Error(`${operationId} ${status}: контракт не передбачає тіла відповіді`);
    return;
  }
  const key = `${pointer}/content/application~1json/schema`;
  let validate = validators.get(key);
  if (!validate) {
    validate = ajv.compile({ $ref: `openapi.json${key}` });
    validators.set(key, validate);
  }
  const body = res.body === '' ? undefined : JSON.parse(res.body);
  if (!validate(body)) {
    throw new Error(`${operationId} ${status}: тіло не відповідає схемі: ${ajv.errorsText(validate.errors)}`);
  }
}
