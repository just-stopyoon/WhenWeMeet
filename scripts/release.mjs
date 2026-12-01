// Release order for the Cloudflare Worker (#20 section 3, Q19·Q20·Q34).
// The Deploy and Migrate workflows stay thin and call this file; the order
// lives here so a fake command runner can test it.
//
// Root commands (GitHub Actions). gate-deploy/gate-migrate use Node built-ins
// only (no `npm ci`, no build in the workflows' target job); deploy/migrate run
// after `npm ci` and `npm run build`, which writes dist/server/wrangler.json:
//   node scripts/release.mjs gate-deploy     GITHUB_EVENT_PATH -> sha=<sha> in GITHUB_OUTPUT
//   node scripts/release.mjs gate-migrate    GITHUB_REF, GH_TOKEN -> sha=<sha> in GITHUB_OUTPUT
//   node scripts/release.mjs deploy <sha>    GH_TOKEN, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
//   node scripts/release.mjs migrate <sha>   same
// Every command needs GITHUB_REPOSITORY. Exit 0 done or skipped, 1 stopped.
// Lines start with `release:`; backup contents and export output never reach
// the log (the repository and its Actions logs are public).
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const shaPattern = /^[0-9a-f]{40}$/;
// GitHub owner (letters, digits, '-') / repository name, never '.' or '..'.
const repoPattern = /^[A-Za-z0-9-]+\/(?!\.\.?$)[\w.-]+$/;
const config = 'dist/server/wrangler.json';
const wrangler = 'node_modules/wrangler/bin/wrangler.js';
const backupBucket = 'whenwemeet-backup';

const isRecord = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isSha = (value) => typeof value === 'string' && shaPattern.test(value);
const isRepo = (value) => typeof value === 'string' && repoPattern.test(value);

// A runner answer we can trust the shape of, whatever run() returned.
function call(run, command, args) {
  const result = run(command, args);
  const text = (value) => (typeof value === 'string' ? value : '');
  return {
    status: Number.isInteger(result?.status) ? result.status : null,
    stdout: text(result?.stdout),
    stderr: text(result?.stderr),
  };
}

/**
 * Deploy target from a workflow_run event payload: { sha } only for a
 * completed, successful Tests run of a push to main in repo (this
 * repository, GITHUB_REPOSITORY), else { skip }.
 * Reasons are fixed text: payload values (branch names) are never printed.
 */
export function deployTarget(payload, repo) {
  const tests = isRecord(payload) ? payload.workflow_run : undefined;
  const skip = (reason) => ({ skip: reason });
  if (!isRecord(tests)) return skip('event has no workflow run');
  if (tests.event !== 'push') return skip('tests did not run for a push');
  if (tests.head_branch !== 'main') return skip('tests did not run on main');
  if (tests.status !== 'completed' || tests.conclusion !== 'success')
    return skip('tests did not succeed');
  if (
    !isRepo(repo) ||
    !isRecord(payload.repository) ||
    payload.repository.full_name !== repo ||
    !isRecord(tests.head_repository) ||
    tests.head_repository.full_name !== repo
  )
    return skip('tests ran for another repository');
  if (!isSha(tests.head_sha)) return skip('tests commit is not a sha');
  return { sha: tests.head_sha };
}

/** True when the Actions runs response has a successful main push Tests run of sha. */
export function testsPassed(response, sha, repo) {
  return (
    isSha(sha) &&
    isRepo(repo) &&
    isRecord(response) &&
    Array.isArray(response.workflow_runs) &&
    response.workflow_runs.some(
      (run) =>
        isRecord(run) &&
        run.head_sha === sha &&
        run.event === 'push' &&
        run.head_branch === 'main' &&
        run.conclusion === 'success' &&
        isRecord(run.head_repository) &&
        run.head_repository.full_name === repo,
    )
  );
}

function mainSha(repo, run) {
  const result = call(run, 'gh', [
    'api',
    `repos/${repo}/branches/main`,
    '--jq',
    '.commit.sha',
  ]);
  const sha = result.status === 0 ? result.stdout.trim() : '';
  return isSha(sha) ? sha : null;
}

/** Migrate target: main's newest sha, only on main and once its Tests passed. */
export function migrateTarget({ ref, repo, run }) {
  if (!isRepo(repo)) return { stop: 'repository is invalid' };
  if (ref !== 'refs/heads/main') return { stop: 'migrate runs only on main' };
  const sha = mainSha(repo, run);
  if (!sha) return { stop: 'cannot read main' };
  const listed = call(run, 'gh', [
    'api',
    `repos/${repo}/actions/workflows/test.yml/runs?head_sha=${sha}&event=push&branch=main&status=success`,
  ]);
  let response;
  try {
    if (listed.status !== 0) throw new Error();
    response = JSON.parse(listed.stdout);
  } catch {
    return { stop: 'cannot read tests runs' };
  }
  return testsPassed(response, sha, repo)
    ? { sha }
    : { stop: 'tests have not passed for main' };
}

const fileSize = (file) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

/**
 * Runs one release while holding the shared queue. mode 'deploy' stops on
 * pending migrations; mode 'migrate' backs up, confirms the upload, applies,
 * judges again and deploys. run(command, args) -> { status, stdout, stderr }
 * is injected; temporary files live in one folder under tempRoot that is
 * removed whatever happens. Returns the exit code.
 */
export function release({
  mode,
  sha,
  repo,
  run,
  log = console.log,
  now = new Date(),
  tempRoot = tmpdir(),
}) {
  const stop = (reason) => {
    log(`release: stopped: ${reason}`);
    return 1;
  };
  const show = (result) => {
    for (const text of [result.stdout, result.stderr])
      if (text.trim()) log(text.trimEnd());
  };
  // T2 contract: exactly one line, and its head matches the exit code
  // (0 none, 2 pending, else unknown). Anything else is unknown.
  const judge = () => {
    const result = call(run, 'node', [
      'scripts/migration-status.mjs',
      '--remote',
    ]);
    const line = result.stdout.endsWith('\n')
      ? result.stdout.slice(0, -1)
      : result.stdout;
    const oneLine = /^migration-status: \S/.test(line) && !/[\r\n]/.test(line);
    // Only the contract's own line is echoed; Wrangler errors are on stderr.
    if (oneLine) log(line);
    if (result.stderr.trim()) log(result.stderr.trimEnd());
    if (!oneLine) return { status: 'unknown' };
    if (result.status === 0 && line === 'migration-status: none')
      return { status: 'none' };
    const names = line.slice('migration-status: pending '.length);
    if (
      result.status === 2 &&
      line.startsWith('migration-status: pending ') &&
      names.split(' ').every((name) => /^\S+\.sql$/.test(name))
    )
      return { status: 'pending', names };
    return { status: 'unknown' };
  };

  if (mode !== 'deploy' && mode !== 'migrate') return stop('unknown mode');
  if (!isSha(sha)) return stop('target sha is invalid');
  if (!isRepo(repo)) return stop('repository is invalid');
  // The queue is ours now: a newer main has its own run and deploys itself.
  const head = mainSha(repo, run);
  if (!head) return stop('cannot read main');
  if (head !== sha)
    return stop(
      'main has moved past the target; the newer commit deploys itself',
    );

  const judged = judge();
  if (judged.status === 'unknown') return stop('migration status is unknown');
  if (judged.status === 'pending') {
    if (mode === 'deploy')
      return stop(
        `migrations pending (${judged.names}); run the migrate workflow`,
      );
    const folder = mkdtempSync(join(tempRoot, 'whenwemeet-backup-'));
    try {
      const reason = migrate(folder);
      if (reason) return stop(reason);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  const deployed = call(run, 'node', [
    wrangler,
    'deploy',
    '--config',
    config,
    '--message',
    sha,
  ]);
  show(deployed);
  if (deployed.status !== 0)
    return stop(`deploy failed (exit ${deployed.status})`);
  log(`release: deployed ${sha}`);
  return 0;

  // Backup -> confirm upload -> apply -> judge again. Returns a stop reason.
  function migrate(folder) {
    const backup = join(folder, 'backup.sql');
    const check = join(folder, 'check.sql');
    // Export output is never shown: it carries a signed URL to the dump.
    const exported = call(run, 'node', [
      wrangler,
      'd1',
      'export',
      'DB',
      '--remote',
      '--config',
      config,
      '--skip-confirmation',
      '--output',
      backup,
    ]);
    if (exported.status !== 0)
      return `backup export failed (exit ${exported.status})`;
    const size = fileSize(backup);
    if (!size) return 'backup export is empty';
    const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
    const object = `${backupBucket}/migrate/${stamp}-${sha}.sql`;
    const put = call(run, 'node', [
      wrangler,
      'r2',
      'object',
      'put',
      object,
      '--remote',
      '--file',
      backup,
    ]);
    if (put.status !== 0) return `backup upload failed (exit ${put.status})`;
    const got = call(run, 'node', [
      wrangler,
      'r2',
      'object',
      'get',
      object,
      '--remote',
      '--file',
      check,
    ]);
    if (got.status !== 0 || fileSize(check) !== size)
      return 'backup upload could not be confirmed';
    log(`release: backup ${object} ${size} bytes confirmed`);

    const applied = call(run, 'node', [
      wrangler,
      'd1',
      'migrations',
      'apply',
      'DB',
      '--remote',
      '--config',
      config,
      '--force',
    ]);
    show(applied);
    if (applied.status !== 0)
      return `migrations apply failed (exit ${applied.status})`;
    const after = judge().status;
    if (after === 'unknown') return 'migration status is unknown';
    if (after !== 'none') return 'migrations still pending after apply';
    return null;
  }
}

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function realRun(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_WRITE_LOGS: 'false',
      FORCE_COLOR: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    // Well inside the job's 30 minutes, so cleanup still runs on a hang.
    timeout: 600_000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function writeTarget(sha) {
  if (!process.env.GITHUB_OUTPUT) {
    console.log('release: stopped: GITHUB_OUTPUT is not set');
    return 1;
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\n`);
  console.log(`release: target ${sha}`);
  return 0;
}

function main([command, sha, ...rest]) {
  const repo = process.env.GITHUB_REPOSITORY ?? '';
  if (!isRepo(repo)) {
    console.log('release: stopped: GITHUB_REPOSITORY is not set');
    return 1;
  }
  if (command === 'gate-deploy' && sha === undefined) {
    let payload;
    try {
      payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    } catch {
      payload = undefined;
    }
    // A broken event is a failed run, not a skipped one.
    if (!isRecord(payload)) {
      console.log('release: stopped: cannot read GITHUB_EVENT_PATH');
      return 1;
    }
    const target = deployTarget(payload, repo);
    if (target.skip) {
      console.log(`release: skip: ${target.skip}`);
      return 0;
    }
    return writeTarget(target.sha);
  }
  if (command === 'gate-migrate' && sha === undefined) {
    const target = migrateTarget({
      ref: process.env.GITHUB_REF,
      repo,
      run: realRun,
    });
    if (target.stop) {
      console.log(`release: stopped: ${target.stop}`);
      return 1;
    }
    return writeTarget(target.sha);
  }
  if ((command === 'deploy' || command === 'migrate') && !rest.length)
    return release({
      mode: command,
      sha,
      repo,
      run: realRun,
      tempRoot: process.env.RUNNER_TEMP || tmpdir(),
    });
  console.log(
    'release: stopped: use gate-deploy, gate-migrate, deploy <sha> or migrate <sha>',
  );
  return 1;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = main(process.argv.slice(2));
}
