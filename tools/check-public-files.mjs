import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';

// Run in the application root. Only filenames and rule names are reported;
// matched contents are never printed. This is a guard, not a history/image audit.
let names;
try {
  names = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\0').filter(Boolean);
} catch {
  console.error('Public-file check requires a Git checkout.');
  process.exit(1);
}
const blockedPath = /(^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.ssh|\.aws|\.auth|\.codex|\.vscode|\.idea|node_modules|dist|data|private|secrets|credentials|playwright-report|test-results|blob-report|artifacts|coverage|tmp|temp|\.cache)(\/|$)|\.(?:pem|key|p12|pfx|sqlite3?|db|har|webm)(?:$|-)|(^|\/)(?:credentials[^/]*|service-account[^/]*|storage-?state[^/]*)\.json$/i;
const rules = [
  ['machine-specific absolute path', /\/(?:Users|home|root|private|tmp|var|Volumes|mnt|opt|etc)\/|(?<![A-Za-z])[A-Za-z]:[\\/]|file:\/\/\//],
  ['private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['API token', /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/],
  ['credential assignment', /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\b["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i],
];
const textExtensions = new Set(['.md', '.mjs', '.js', '.ts', '.json', '.html', '.css', '.yml', '.yaml', '.txt', '.gitignore']);
let failures = 0, inspected = 0;
for (const name of [...new Set(names)]) {
  if (blockedPath.test(name)) { console.error(`${name}: excluded material is visible to Git`); failures++; continue; }
  let stat;
  try { stat = lstatSync(name); } catch { continue; }
  if (stat.isSymbolicLink()) { console.error(`${name}: symbolic link requires manual review`); failures++; continue; }
  if (!stat.isFile() || !textExtensions.has(extname(name)) && name !== '.gitignore') continue;
  inspected++;
  const lines = readFileSync(name, 'utf8').split('\n');
  lines.forEach((line, index) => {
    for (const [label, pattern] of rules) {
      if (pattern.test(line)) { console.error(`${name}:${index + 1}: ${label}`); failures++; }
    }
  });
}
console.log(`Public-file check: ${inspected} text files; ${failures} finding(s). Images and Git history require separate review.`);
process.exitCode = failures ? 1 : 0;
