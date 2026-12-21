import { existsSync, readFileSync } from 'node:fs';
import { analyzeLog, formatSummary } from './log-analysis.ts';

// Використання: npm run logs:check -- [файл] [--forbid значення]...
const args = process.argv.slice(2);
const forbidden: string[] = [];
let file = 'var/log/app.log';
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--forbid' && args[i + 1]) forbidden.push(args[++i] as string);
  else file = args[i] as string;
}
if (!existsSync(file)) {
  console.error(`Файл журналу ${file} не знайдено`);
  process.exit(2);
}
const summary = analyzeLog(readFileSync(file, 'utf8'), forbidden);
console.log(`Аналіз журналу ${file}:\n${formatSummary(summary)}`);
process.exit(summary.findings.length > 0 || summary.invalidLines > 0 ? 1 : 0);
