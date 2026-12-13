import { spawnSync } from 'node:child_process';
import { mkdirSync, openSync, closeSync } from 'node:fs';

// Keep subprocess diagnostics local; CI publishes only status and allowlisted JSON.
const tasks = {
  install: ['ci', '--no-audit', '--no-fund'],
  unit: ['test'],
  build: ['run', 'build', '--', '--logLevel', 'error'],
};
const name = process.argv[2];
if (!Object.hasOwn(tasks, name)) throw new Error('Unknown CI task.');
mkdirSync('artifacts', { recursive: true });
const fd = openSync(`artifacts/ci-${name}.log`, 'w');
let result;
try { result = spawnSync('npm', tasks[name], { stdio: ['ignore', fd, fd] }); }
finally { closeSync(fd); }
console.log(`${name}: ${result.status === 0 ? 'passed' : 'failed'}`);
process.exitCode = result.status === 0 ? 0 : 1;
