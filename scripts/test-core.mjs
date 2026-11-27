import { stripTypeScriptTypes } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const sources = ['payment-policy', 'probe', 'config', 'client', 'paid'];
const tests = ['payment-policy', 'probe', 'client', 'paid', 'paid-retry'];
const files = [
  ...sources.map(name => `src/${name}.ts`),
  ...tests.map(name => `test/${name}.test.ts`),
];
const runtime = join(root, 'evidence/core-runtime');
mkdirSync(runtime, { recursive: true });
writeFileSync(join(runtime, 'package.json'), JSON.stringify({ type: 'module' }) + '\n');

for (const file of files) {
  const target = join(runtime, file.replace(/\.ts$/, '.js'));
  const javascript = stripTypeScriptTypes(
    readFileSync(join(root, file), 'utf8'),
    { mode: 'strip' },
  );
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, javascript);
}

const env = { ...process.env, BIQ_DRY_RUN: '1', BIQ_LIVE_TESTS: '0' };
delete env.BIQ_PRIVATE_KEY;
const args = ['--test', ...tests.map(name => join(runtime, `test/${name}.test.js`))];
const result = spawnSync(process.execPath, args, {
  cwd: root, env, encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024,
});
const scope = 'Local simulated tests only. Type stripping does not perform TypeScript type checking or validate the full SDK build. Live tests are disabled.\n';
const output = scope + (result.stdout ?? '') + (result.stderr ?? '') +
  (result.error ? `Runner error: ${result.error.message}\n` : '') +
  `Exit code: ${result.status}; signal: ${result.signal ?? 'none'}\n`;
writeFileSync(join(root, 'evidence/core-runner-tests.txt'), output);
process.stdout.write(output);
process.exitCode = result.status ?? 1;
