// Release order for the Cloudflare Worker (#20 section 3, Q19·Q20·Q34).
// The Deploy and Migrate workflows stay thin and call this file; the order
// lives here so a fake command runner can test it.
//
// Root commands (GitHub Actions, after `npm ci`; deploy/migrate also after
// `npm run build`, which writes dist/server/wrangler.json):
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
const repoPattern = /^[\w.-]+\/[\w.-]+$/;
const config = 'dist/server/wrangler.json';
const wrangler = 'node_modules/wrangler/bin/wrangler.js';
const backupBucket = 'whenwemeet-backup';

const isRecord = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isSha = (value) => typeof value === 'string' && shaPattern.test(value);

/**
 * Deploy target from a workflow_run event payload: { sha } only for a
 * successful Tests run of a push to main in this repository, else { skip }.
 * Reasons are fixed text: payload values (branch names) are never printed.
 */
export function deployTarget(payload) {
  const tests = isRecord(payload) ? payload.workflow_run : undefined;
  const repo = isRecord(payload) ? payload.repository?.full_name : undefined;
  const skip = (reason) => ({ skip: reason });
  if (!isRecord(tests)) return skip('event has no workflow run');
  if (tests.event !== 'push') return skip('tests did not run for a push');
  if (tests.head_branch !== 'main') return skip('tests did not run on main');
  if (tests.conclusion !== 'success') return skip('tests did not succeed');
  if (
    typeof repo !== 'string' ||
    !repo ||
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
  const result = run('gh', [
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
  if (ref !== 'refs/heads/main') return { stop: 'migrate runs only on main' };
  const sha = mainSha(repo, run);
  if (!sha) return { stop: 'cannot read main' };
  const listed = run('gh', [
    'api',
    `repos/${repo}/actions/workflows/test.yml/runs?head_sha=${sha}&event=push&branch=main&status=success`,
  ]);
  let response;
  try {
    response = listed.status === 0 ? JSON.parse(listed.stdout) : null;
  } catch {
    response = null;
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
      if (text?.trim()) log(text.trimEnd());
  };
  const judge = () => {
    const result = run('node', ['scripts/migration-status.mjs', '--remote']);
    show(result);
    const line = result.stdout?.trim() ?? '';
    if (result.status === 0 && line === 'migration-status: none') return 'none';
    if (result.status === 2 && line.startsWith('migration-status: pending '))
      return line.slice('migration-status: pending '.length);
    return null;
  };

  if (mode !== 'deploy' && mode !== 'migrate') return stop('unknown mode');
  if (!isSha(sha)) return stop('target sha is invalid');
  // The queue is ours now: a newer main has its own run and deploys itself.
  const head = mainSha(repo, run);
  if (!head) return stop('cannot read main');
  if (head !== sha)
    return stop(
      'main has moved past the target; the newer commit deploys itself',
    );

  const status = judge();
  if (status === null) return stop('migration status is unknown');
  if (status !== 'none') {
    if (mode === 'deploy')
      return stop(`migrations pending (${status}); run the migrate workflow`);
    const folder = mkdtempSync(join(tempRoot, 'whenwemeet-backup-'));
    try {
      const reason = migrate(folder);
      if (reason) return stop(reason);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  const deployed = run('node', [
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
    const exported = run('node', [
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
    const size = fileSize(backup);
    if (exported.status !== 0 || !size)
      return `backup export failed (exit ${exported.status})`;
    const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
    const object = `${backupBucket}/migrate/${stamp}-${sha}.sql`;
    const put = run('node', [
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
    const got = run('node', [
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

    const applied = run('node', [
      wrangler,
      'd1',
      'migrations',
      'apply',
      'DB',
      '--remote',
      '--config',
      config,
    ]);
    show(applied);
    if (applied.status !== 0)
      return `migrations apply failed (exit ${applied.status})`;
    if (judge() !== 'none') return 'migrations still pending after apply';
    return null;
  }
}

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function realRun(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', FORCE_COLOR: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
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
  if (!repoPattern.test(repo)) {
    console.log('release: stopped: GITHUB_REPOSITORY is not set');
    return 1;
  }
  if (command === 'gate-deploy' && sha === undefined) {
    let payload = null;
    try {
      payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    } catch {
      // An unreadable event is skipped like any other non-target run.
    }
    const target = deployTarget(payload);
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
