// Migration check (#20 section 2, Q34): judges one run of
// `wrangler d1 migrations list DB` against the repository's migration files.
//
// Root command, after `npm run build` (reads dist/server/wrangler.json):
//   node scripts/migration-status.mjs --remote                     (needs Cloudflare credentials)
//   node scripts/migration-status.mjs --local --persist-to <dir>   (no credentials)
// Prints exactly one line and exits 0 none, 2 pending, 1 unknown:
//   migration-status: none
//   migration-status: pending <name> <name> ...
//   migration-status: unknown <reason>
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const noneText = '✅ No migrations to apply!';
const pendingText = 'Migrations to be applied:';
// Wrangler's name table, line by line; anything else in it is unreadable.
const tableTop = /^┌─+┐$/;
const tableHeader = /^│ Name +│$/;
const tableDivider = /^├─+┤$/;
const tableRow = /^│ ([^\s│][^│]*?) +│$/;
const tableBottom = /^└─+┘$/;
const tableChar = /[┌┐├┤└┘│]/;

const unknown = (reason) => ({ status: 'unknown', reason });

// Names from a complete table, or null when any line does not fit.
function readTable(lines) {
  if (!tableTop.test(lines[0] ?? '') || !tableHeader.test(lines[1] ?? ''))
    return null;
  const names = [];
  let index = 2;
  while (tableDivider.test(lines[index] ?? '')) {
    const row = tableRow.exec(lines[index + 1] ?? '');
    if (!row) return null;
    names.push(row[1]);
    index += 2;
  }
  return names.length &&
    tableBottom.test(lines[index] ?? '') &&
    index === lines.length - 1
    ? names
    : null;
}

/**
 * Pure judgement, fail-closed. Input: { exitCode, stdout, repoNames } where
 * repoNames are the repository's `*.sql` file names in apply order.
 * Output: { status: 'none' } | { status: 'pending', names } (the newest
 * repoNames, in order) | { status: 'unknown', reason }.
 */
export function judgeMigrations(input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    return unknown('input is not an object');
  const { exitCode, stdout, repoNames } = input;
  if (!Number.isInteger(exitCode)) return unknown('exit code is missing');
  if (exitCode !== 0) return unknown(`wrangler exited with ${exitCode}`);
  if (typeof stdout !== 'string') return unknown('output is not text');
  if (!stdout.trim()) return unknown('output is empty');
  if (
    !Array.isArray(repoNames) ||
    !repoNames.length ||
    !repoNames.every(
      (name) => typeof name === 'string' && name && name.trim() === name,
    ) ||
    new Set(repoNames).size !== repoNames.length
  )
    return unknown('repository migration list is invalid');
  if (stdout.includes('\x1b')) return unknown('output has terminal codes');

  const lines = stdout.split(/\r?\n/).map((line) => line.trimEnd());
  while (lines.at(-1) === '') lines.pop();
  const noneAt = lines.flatMap((line, i) => (line === noneText ? [i] : []));
  const pendingAt = lines.flatMap((line, i) =>
    line === pendingText ? [i] : [],
  );
  if (noneAt.length && pendingAt.length)
    return unknown('output has both messages');
  if (noneAt.length > 1 || pendingAt.length > 1)
    return unknown('output repeats its message');
  if (noneAt.length) {
    if (lines.some((line) => tableChar.test(line)))
      return unknown('none message comes with a table');
    if (noneAt[0] !== lines.length - 1)
      return unknown('output continues after the none message');
    return { status: 'none' };
  }
  if (!pendingAt.length) return unknown('output has neither message');

  if (lines.slice(0, pendingAt[0]).some((line) => tableChar.test(line)))
    return unknown('table comes before the pending message');
  const names = readTable(lines.slice(pendingAt[0] + 1));
  if (!names) return unknown('pending name table cannot be read');
  if (new Set(names).size !== names.length)
    return unknown('pending names repeat');
  const missing = names.find((name) => !repoNames.includes(name));
  if (missing !== undefined)
    return unknown(`pending name is not in the repository: ${missing}`);
  const newest = repoNames.slice(-names.length);
  if (names.some((name, index) => name !== newest[index]))
    return unknown('pending names are not the newest repository files');
  return { status: 'pending', names };
}

export function formatJudgement(result) {
  if (result.status === 'pending')
    return `migration-status: pending ${result.names.join(' ')}`;
  if (result.status === 'none') return 'migration-status: none';
  return `migration-status: unknown ${result.reason}`;
}

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const configPath = 'dist/server/wrangler.json';

// Wrangler 4.166.0 compareMigrationPaths: leading number first, then name.
function compareMigrationNames(a, b) {
  const [aNumber, bNumber] = [a, b].map((name) =>
    parseInt(name.split('_')[0], 10),
  );
  if (aNumber !== bNumber) {
    if (Number.isFinite(aNumber) && Number.isFinite(bNumber))
      return aNumber - bNumber;
    if (Number.isFinite(aNumber)) return -1;
    if (Number.isFinite(bNumber)) return 1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function locationArgs(args) {
  if (args.length === 1 && args[0] === '--remote') return args;
  // An empty or flag-like folder would make Wrangler use .wrangler/state.
  if (
    args.length === 3 &&
    args[0] === '--local' &&
    args[1] === '--persist-to' &&
    args[2].trim() &&
    !args[2].startsWith('-')
  )
    return args;
  return null;
}

function check(args) {
  const location = locationArgs(args);
  if (!location) return unknown('use --remote or --local --persist-to <dir>');
  let repoNames;
  try {
    // Same files Wrangler reads: DB's migrations_dir relative to the built
    // config, top-level `*.sql` files only, in Wrangler's order.
    const config = JSON.parse(readFileSync(join(root, configPath), 'utf8'));
    const folder = config.d1_databases.find(
      (database) => database.binding === 'DB',
    ).migrations_dir;
    if (typeof folder !== 'string' || !folder.trim()) throw new Error();
    repoNames = readdirSync(resolve(root, dirname(configPath), folder), {
      withFileTypes: true,
    })
      .filter(
        (entry) =>
          entry.isFile() &&
          !entry.name.startsWith('.') &&
          entry.name.endsWith('.sql'),
      )
      .map((entry) => entry.name)
      .sort(compareMigrationNames);
  } catch {
    return unknown(`cannot read ${configPath} migrations (run npm run build)`);
  }
  const listed = spawnSync(
    process.execPath,
    [
      join(root, 'node_modules/wrangler/bin/wrangler.js'),
      'd1',
      'migrations',
      'list',
      'DB',
      '--config',
      configPath,
      ...location,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      // FORCE_COLOR (set by Playwright, some CI) wraps table cells in ANSI
      // codes; the judgement reads plain text only.
      env: {
        ...process.env,
        WRANGLER_SEND_METRICS: 'false',
        WRANGLER_WRITE_LOGS: 'false',
        FORCE_COLOR: '0',
      },
      // Wrangler's own errors (login, network) stay visible on stderr.
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 120_000,
    },
  );
  return judgeMigrations({
    exitCode: listed.status,
    stdout: listed.stdout,
    repoNames,
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const result = check(process.argv.slice(2));
  console.log(formatJudgement(result));
  process.exitCode = { none: 0, pending: 2 }[result.status] ?? 1;
}
