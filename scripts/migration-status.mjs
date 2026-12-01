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
// One table row of Wrangler's box-drawn table: `│ <cell> │`.
const tableRow = /^│ (.*?) *│$/;

const unknown = (reason) => ({ status: 'unknown', reason });

/**
 * Pure judgement. Input: { exitCode, stdout, repoNames } where repoNames are
 * the repository's `*.sql` file names in apply order.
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
    !repoNames.every((name) => typeof name === 'string' && name)
  )
    return unknown('repository migration list is invalid');

  const lines = stdout.split(/\r?\n/);
  const rows = lines.flatMap((line) => {
    const match = tableRow.exec(line.trim());
    return match ? [match[1]] : [];
  });
  const hasNone = lines.some((line) => line.trim() === noneText);
  const hasPending = lines.some((line) => line.trim() === pendingText);
  if (hasNone && hasPending) return unknown('output has both messages');
  if (hasNone)
    return rows.length
      ? unknown('none message comes with a name table')
      : { status: 'none' };
  if (!hasPending) return unknown('output has neither message');

  const [header, ...names] = rows;
  if (header !== 'Name' || !names.length)
    return unknown('pending message has no name table');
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

function locationArgs(args) {
  if (args.length === 1 && args[0] === '--remote') return args;
  if (args.length === 3 && args[0] === '--local' && args[1] === '--persist-to')
    return args;
  return null;
}

function check(args) {
  const location = locationArgs(args);
  if (!location) return unknown('use --remote or --local --persist-to <dir>');
  let repoNames;
  try {
    // Same folder Wrangler reads: migrations_dir relative to the built config.
    const config = JSON.parse(readFileSync(join(root, configPath), 'utf8'));
    const folder = resolve(
      root,
      dirname(configPath),
      config.d1_databases[0].migrations_dir,
    );
    repoNames = readdirSync(folder)
      .filter((name) => name.endsWith('.sql'))
      .sort();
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
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false', FORCE_COLOR: '0' },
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
