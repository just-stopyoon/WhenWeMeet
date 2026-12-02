import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '../support/fixtures';
import {
  deployTarget,
  migrateTarget,
  release,
  testsPassed,
} from '../../scripts/release.mjs';

const repo = 'owner/app';
const sha = '0123456789abcdef0123456789abcdef01234567';
const now = new Date('2026-12-02T03:04:05.678Z');
const config = 'dist/server/wrangler.json';
const wrangler = 'node_modules/wrangler/bin/wrangler.js';
const key = `whenwemeet-backup/migrate/20261202T030405Z-${sha}.sql`;
const secretUrl = 'https://export.example/signed?token=SECRET';

const main = [
  'gh',
  'api',
  `repos/${repo}/branches/main`,
  '--jq',
  '.commit.sha',
];
const judge = ['node', 'scripts/migration-status.mjs', '--remote'];
const apply = [
  'node',
  wrangler,
  'd1',
  'migrations',
  'apply',
  'DB',
  '--remote',
  '--config',
  config,
  '--force',
];
const deploy = [
  'node',
  wrangler,
  'deploy',
  '--config',
  config,
  '--message',
  sha,
];

type Result = { status: number | null; stdout: string; stderr: string };
const ok = (stdout = ''): Result => ({ status: 0, stdout, stderr: '' });
const pending = (): Result => ({
  status: 2,
  stdout: 'migration-status: pending 0001_a.sql 0002_b.sql\n',
  stderr: '',
});
const none = () => ok('migration-status: none\n');
// Export and r2 talk about the dump; none of it may reach the log.
const leak = (status = 0): Result => ({
  status,
  stdout: `Download it here: ${secretUrl}\n`,
  stderr: `fetch ${secretUrl} failed\n`,
});

// A stand-in for gh and Wrangler: records every call, plays each step's
// answer, and writes the files export and r2 get would write.
function scenario(
  mode: 'deploy' | 'migrate',
  answers: {
    judge?: Result[];
    exported?: 'ok' | 'failed' | 'empty';
    put?: Result;
    get?: 'same' | 'short' | 'missing';
    apply?: Result;
    deploy?: Result;
    main?: string;
  } = {},
) {
  const tempRoot = mkdtempSync(join(tmpdir(), 'release-spec-'));
  const calls: string[][] = [];
  const logs: string[] = [];
  const judgements = [...(answers.judge ?? [pending(), none()])];
  let backupSeen = false;
  const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
  const run = (command: string, args: string[]): Result => {
    const call = [command, ...args];
    calls.push(call);
    if (command === 'gh') return ok(`${answers.main ?? sha}\n`);
    if (args[0] === 'scripts/migration-status.mjs')
      return judgements.length ? (judgements.shift() as Result) : none();
    const step = args.slice(1, 4).join(' ');
    if (step === 'd1 export DB') {
      if (answers.exported === 'failed') return leak(1);
      writeFileSync(
        after(args, '--output'),
        answers.exported === 'empty' ? '' : 'CREATE TABLE secret_rows;',
      );
      return leak();
    }
    if (step === 'r2 object put') {
      backupSeen = existsSync(after(args, '--file'));
      return answers.put ?? leak();
    }
    if (step === 'r2 object get') {
      const file = after(args, '--file');
      if (answers.get === 'missing') {
        writeFileSync(file, '');
        return leak(1);
      }
      writeFileSync(
        file,
        answers.get === 'short' ? 'CREATE' : 'CREATE TABLE secret_rows;',
      );
      return leak();
    }
    if (step === 'd1 migrations apply') return answers.apply ?? ok('applied');
    if (args[1] === 'deploy') return answers.deploy ?? ok('deployed');
    throw new Error(`unexpected call ${call.join(' ')}`);
  };
  const code = release({
    mode,
    sha,
    repo,
    run,
    log: (line: string) => logs.push(line),
    now,
    tempRoot,
  });
  const left = readdirSync(tempRoot);
  rmSync(tempRoot, { recursive: true, force: true });
  return { code, calls, logs, left, backupSeen, tempRoot };
}

function backupCalls(calls: string[][], tempRoot: string) {
  const exportCall = calls.find((call) => call.includes('export'));
  const file = exportCall?.at(-1) ?? '';
  const folder = file.slice(0, file.lastIndexOf('/'));
  expect(folder.startsWith(join(tempRoot, 'whenwemeet-backup-'))).toBe(true);
  const check = join(folder, 'check.sql');
  return [
    [
      'node',
      wrangler,
      'd1',
      'export',
      'DB',
      '--remote',
      '--config',
      config,
      '--skip-confirmation',
      '--output',
      join(folder, 'backup.sql'),
    ],
    ['node', wrangler, 'r2', 'object', 'put', key, '--remote', '--file', file],
    ['node', wrangler, 'r2', 'object', 'get', key, '--remote', '--file', check],
  ];
}

test('migrate는 남음이면 백업·확인·적용·재판정 뒤 배포한다', () => {
  const run = scenario('migrate');
  expect(run.code).toBe(0);
  expect(run.calls).toEqual([
    main,
    judge,
    ...backupCalls(run.calls, run.tempRoot),
    apply,
    judge,
    deploy,
  ]);
  expect(run.backupSeen).toBe(true);
  expect(run.left).toEqual([]);
  expect(run.logs).toContain(`release: backup ${key} 25 bytes confirmed`);
  expect(run.logs.at(-1)).toBe(`release: deployed ${sha}`);
});

test('migrate는 백업 업로드가 확인되지 않으면 적용·배포하지 않는다', () => {
  for (const get of ['short', 'missing'] as const) {
    const run = scenario('migrate', { get });
    expect(run.code).toBe(1);
    expect(run.calls).toEqual([
      main,
      judge,
      ...backupCalls(run.calls, run.tempRoot),
    ]);
    expect(run.left).toEqual([]);
    expect(run.logs.at(-1)).toBe(
      'release: stopped: backup upload could not be confirmed',
    );
  }
});

test('migrate는 적용이 실패하면 배포하지 않는다', () => {
  const run = scenario('migrate', {
    apply: { status: 1, stdout: '', stderr: 'apply failed' },
  });
  expect(run.code).toBe(1);
  expect(run.calls).toEqual([
    main,
    judge,
    ...backupCalls(run.calls, run.tempRoot),
    apply,
  ]);
  expect(run.left).toEqual([]);
  expect(run.logs.at(-1)).toBe(
    'release: stopped: migrations apply failed (exit 1)',
  );
});

test('migrate는 export 실패·빈 백업·업로드 실패면 적용·배포하지 않는다', () => {
  const cases = [
    [{ exported: 'failed' }, 1, 'backup export failed (exit 1)'],
    [{ exported: 'empty' }, 1, 'backup export is empty'],
    [{ put: leak(1) }, 2, 'backup upload failed (exit 1)'],
  ] as const;
  for (const [answers, steps, reason] of cases) {
    const run = scenario('migrate', answers);
    expect(run.code).toBe(1);
    expect(run.calls).toEqual([
      main,
      judge,
      ...backupCalls(run.calls, run.tempRoot).slice(0, steps),
    ]);
    expect(run.left).toEqual([]);
    expect(run.logs.at(-1)).toBe(`release: stopped: ${reason}`);
    expect(run.logs.join('\n')).not.toContain('SECRET');
  }
});

test('migrate는 적용 뒤에도 남으면 배포하지 않고, 남은 것 없음이면 배포만 한다', () => {
  const still = scenario('migrate', { judge: [pending(), pending()] });
  expect(still.code).toBe(1);
  expect(still.calls.at(-1)).toEqual(judge);
  expect(still.left).toEqual([]);
  expect(still.logs.at(-1)).toBe(
    'release: stopped: migrations still pending after apply',
  );

  const lost = scenario('migrate', {
    judge: [pending(), { status: 1, stdout: '', stderr: 'network' }],
  });
  expect(lost.code).toBe(1);
  expect(lost.calls.at(-1)).toEqual(judge);
  expect(lost.left).toEqual([]);
  expect(lost.logs.at(-1)).toBe(
    'release: stopped: migration status is unknown',
  );

  const clean = scenario('migrate', { judge: [none()] });
  expect(clean.code).toBe(0);
  expect(clean.calls).toEqual([main, judge, deploy]);
});

test('백업 내용과 export·r2 출력(서명 URL)은 로그에 남지 않는다', () => {
  for (const answers of [{}, { get: 'missing' as const }]) {
    const run = scenario('migrate', answers);
    const text = run.logs.join('\n');
    expect(run.calls.length).toBeGreaterThan(4);
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('secret_rows');
  }
});

test('자동 배포는 남은 것 없음이면 그 SHA로 배포하고, 남음이면 한 줄 이유로 멈춘다', () => {
  const clean = scenario('deploy', { judge: [none()] });
  expect(clean.code).toBe(0);
  expect(clean.calls).toEqual([main, judge, deploy]);

  const stopped = scenario('deploy', { judge: [pending()] });
  expect(stopped.code).toBe(1);
  expect(stopped.calls).toEqual([main, judge]);
  expect(stopped.logs.at(-1)).toBe(
    'release: stopped: migrations pending (0001_a.sql 0002_b.sql); run the migrate workflow',
  );
});

test('판정 불가·main 이동·배포 실패는 멈춘다', () => {
  for (const mode of ['deploy', 'migrate'] as const) {
    for (const answer of [
      { status: 1, stdout: 'migration-status: unknown x\n', stderr: '' },
      { status: 0, stdout: 'migration-status: pending a.sql\n', stderr: '' },
      { status: 2, stdout: 'migration-status: none\n', stderr: '' },
      { status: 2, stdout: 'migration-status: pending none\n', stderr: '' },
      { status: 2, stdout: 'migration-status: pending \n', stderr: '' },
      {
        status: 2,
        stdout: 'migration-status: pending 0001_a.sql\nEXTRA line\n',
        stderr: '',
      },
      { status: 0, stdout: 'migration-status: none\nEXTRA\n', stderr: '' },
      { status: null, stdout: '', stderr: '' },
      null,
      { status: 2, stdout: null, stderr: 1 },
    ]) {
      const unknown = scenario(mode, { judge: [answer as Result] });
      expect(unknown.code).toBe(1);
      expect(unknown.calls).toEqual([main, judge]);
      expect(unknown.logs.join('\n')).not.toContain('EXTRA');
      expect(unknown.logs.at(-1)).toBe(
        'release: stopped: migration status is unknown',
      );
    }
    const moved = scenario(mode, { main: 'f'.repeat(40) });
    expect(moved.code).toBe(1);
    expect(moved.calls).toEqual([main]);
    expect(moved.logs.at(-1)).toBe(
      'release: stopped: main has moved past the target; the newer commit deploys itself',
    );
    const unreadable = scenario(mode, { main: 'not a sha' });
    expect(unreadable.calls).toEqual([main]);
    expect(unreadable.logs.at(-1)).toBe('release: stopped: cannot read main');
  }
  const failed = scenario('deploy', {
    judge: [none()],
    deploy: { status: 1, stdout: '', stderr: '' },
  });
  expect(failed.code).toBe(1);
  expect(failed.logs.at(-1)).toBe('release: stopped: deploy failed (exit 1)');
});

test('main 응답이 손상되면 크래시 없이 멈춘다', () => {
  for (const answer of [null, 1, {}, { status: 0, stdout: null }]) {
    const logs: string[] = [];
    const code = release({
      mode: 'deploy',
      sha,
      repo,
      run: () => answer,
      log: (line: string) => logs.push(line),
    });
    expect(code).toBe(1);
    expect(logs).toEqual(['release: stopped: cannot read main']);
  }
});

test('잘못된 SHA·모드·저장소는 명령을 하나도 부르지 않는다', () => {
  for (const [mode, target, name] of [
    ['deploy', 'abc', repo],
    ['deploy', sha.toUpperCase(), repo],
    ['deploy', null, repo],
    ['ship', sha, repo],
    ['deploy', sha, '../evil'],
    ['migrate', sha, ''],
    ['deploy', sha, null],
    ['deploy', sha, 'owner/..'],
    ['deploy', sha, 'owner/app\n'],
  ]) {
    const calls: unknown[] = [];
    const code = release({
      mode,
      sha: target,
      repo: name,
      run: (...call: unknown[]) => {
        calls.push(call);
        return ok();
      },
      log: () => {},
    });
    expect(code).toBe(1);
    expect(calls).toEqual([]);
  }
});

const pushRun = {
  status: 'completed',
  event: 'push',
  head_branch: 'main',
  conclusion: 'success',
  head_sha: sha,
  head_repository: { full_name: repo },
};

test('자동 배포 대상은 같은 저장소 main push의 성공한 Tests뿐이다', () => {
  const event = (workflowRun: unknown, full = repo) => ({
    workflow_run: workflowRun,
    repository: { full_name: full },
  });
  expect(deployTarget(event(pushRun), repo)).toEqual({ sha });
  const skipped: [string, unknown][] = [
    ['PR 실행', { ...pushRun, event: 'pull_request' }],
    ['다른 브랜치', { ...pushRun, head_branch: 'feature' }],
    ['취소', { ...pushRun, conclusion: 'cancelled' }],
    ['실패', { ...pushRun, conclusion: 'failure' }],
    ['진행 중', { ...pushRun, status: 'in_progress' }],
    ['상태 없음', { ...pushRun, status: undefined }],
    ['다른 저장소', { ...pushRun, head_repository: { full_name: 'fork/app' } }],
    ['저장소 없음', { ...pushRun, head_repository: null }],
    ['SHA 틀림', { ...pushRun, head_sha: 'main' }],
    ['SHA 숫자', { ...pushRun, head_sha: 1 }],
    ['run null', null],
    ['run 배열', [pushRun]],
  ];
  for (const [name, workflowRun] of skipped)
    expect(Object.keys(deployTarget(event(workflowRun), repo)), name).toEqual([
      'skip',
    ]);
  for (const payload of [null, 1, [], {}, { workflow_run: pushRun }])
    expect(Object.keys(deployTarget(payload, repo))).toEqual(['skip']);
  // GITHUB_REPOSITORY must agree with the payload as well.
  for (const expected of ['fork/app', '', null, undefined])
    expect(Object.keys(deployTarget(event(pushRun), expected))).toEqual([
      'skip',
    ]);
  expect(Object.keys(deployTarget(event(pushRun, 'fork/app'), repo))).toEqual([
    'skip',
  ]);
  const fork = { ...pushRun, head_repository: { full_name: 'fork/app' } };
  expect(Object.keys(deployTarget(event(fork, 'fork/app'), repo))).toEqual([
    'skip',
  ]);
});

test('migrate 대상은 main에서, Tests가 성공한 main 최신 SHA뿐이다', () => {
  const runs = JSON.stringify({ workflow_runs: [pushRun] });
  const target = (ref: unknown, answer = runs, head = sha) => {
    const calls: string[][] = [];
    const result = migrateTarget({
      ref,
      repo,
      run: (command: string, args: string[]) => {
        calls.push([command, ...args]);
        return ok(args.includes('--jq') ? `${head}\n` : answer);
      },
    });
    return { result, calls };
  };
  const passed = target('refs/heads/main');
  expect(passed.result).toEqual({ sha });
  expect(passed.calls).toEqual([
    main,
    [
      'gh',
      'api',
      `repos/${repo}/actions/workflows/test.yml/runs?head_sha=${sha}&event=push&branch=main&status=success`,
    ],
  ]);
  for (const ref of ['refs/heads/feature', 'refs/tags/main', null, 1]) {
    const other = target(ref);
    expect(other.calls).toEqual([]);
    expect(other.result).toEqual({ stop: 'migrate runs only on main' });
  }
  expect(target('refs/heads/main', '{"workflow_runs":[]}').result).toEqual({
    stop: 'tests have not passed for main',
  });
  expect(target('refs/heads/main', '{not json').result).toEqual({
    stop: 'cannot read tests runs',
  });
  for (const bad of ['../evil', '', null]) {
    const calls: unknown[] = [];
    expect(
      migrateTarget({
        ref: 'refs/heads/main',
        repo: bad,
        run: (...call: unknown[]) => {
          calls.push(call);
          return ok(sha);
        },
      }),
    ).toEqual({ stop: 'repository is invalid' });
    expect(calls).toEqual([]);
  }
  expect(target('refs/heads/main', runs, 'oops').result).toEqual({
    stop: 'cannot read main',
  });
});

test('Tests 성공 판정은 응답 모양이 틀리면 거절한다', () => {
  const runs = (list: unknown) => ({ workflow_runs: list });
  expect(testsPassed(runs([pushRun]), sha, repo)).toBe(true);
  // A response that matches missing or empty targets proves nothing.
  const blank = runs([
    { ...pushRun, head_sha: undefined, head_repository: {} },
    { ...pushRun, head_sha: '', head_repository: { full_name: '' } },
    { ...pushRun, head_sha: 'abc', head_repository: { full_name: repo } },
  ]);
  for (const [target, name] of [
    [undefined, undefined],
    ['', ''],
    [sha, ''],
    ['abc', repo],
  ])
    expect(testsPassed(blank, target, name)).toBe(false);
  for (const response of [
    null,
    'x',
    {},
    runs(null),
    runs([]),
    runs([null]),
    runs([{ ...pushRun, conclusion: 'failure' }]),
    runs([{ ...pushRun, event: 'pull_request' }]),
    runs([{ ...pushRun, head_branch: 'feature' }]),
    runs([{ ...pushRun, head_sha: 'f'.repeat(40) }]),
    runs([{ ...pushRun, head_repository: { full_name: 'fork/app' } }]),
  ])
    expect(testsPassed(response, sha, repo)).toBe(false);
});

// No credentials reach the child: it must not call gh or Wrangler here.
// CI's own GITHUB_* values are dropped so each case sets exactly its inputs.
function gateEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env))
    if (/^(CLOUDFLARE_|GH_|GITHUB_)/.test(key)) delete env[key];
  return { ...env, GITHUB_REPOSITORY: repo, ...extra };
}

function entry(args: string[], extra: Record<string, string>) {
  const result = spawnSync(process.execPath, ['scripts/release.mjs', ...args], {
    encoding: 'utf8',
    env: gateEnv(extra),
    timeout: 30_000,
  });
  return { code: result.status, stdout: result.stdout };
}

// The workflows' first job runs exactly this; no network is involved.
test('gate-deploy 진입점은 이벤트 파일을 읽어 대상 SHA만 출력에 쓴다', () => {
  const folder = mkdtempSync(join(tmpdir(), 'release-gate-'));
  try {
    const gate = (workflowRun: unknown) => {
      const event = join(folder, 'event.json');
      const output = join(folder, 'output.txt');
      writeFileSync(
        event,
        JSON.stringify({
          workflow_run: workflowRun,
          repository: { full_name: repo },
        }),
      );
      writeFileSync(output, '');
      const result = spawnSync(
        process.execPath,
        ['scripts/release.mjs', 'gate-deploy'],
        {
          encoding: 'utf8',
          env: gateEnv({
            GITHUB_EVENT_PATH: event,
            GITHUB_OUTPUT: output,
          }),
          timeout: 30_000,
        },
      );
      return {
        code: result.status,
        stdout: result.stdout,
        output: readFileSync(output, 'utf8'),
      };
    };
    expect(gate(pushRun)).toEqual({
      code: 0,
      stdout: `release: target ${sha}\n`,
      output: `sha=${sha}\n`,
    });
    expect(gate({ ...pushRun, event: 'pull_request' })).toEqual({
      code: 0,
      stdout: 'release: skip: tests did not run for a push\n',
      output: '',
    });
    expect(statSync(join(folder, 'output.txt')).size).toBe(0);

    const bad = spawnSync(
      process.execPath,
      ['scripts/release.mjs', 'deploy', 'not-a-sha'],
      {
        encoding: 'utf8',
        env: gateEnv({}),
        timeout: 30_000,
      },
    );
    expect(bad.status).toBe(1);
    expect(bad.stdout).toBe('release: stopped: target sha is invalid\n');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('진입점은 이벤트·출력·저장소·ref가 틀리면 실패로 끝난다', () => {
  const folder = mkdtempSync(join(tmpdir(), 'release-entry-'));
  try {
    const file = (name: string, text: string) => {
      writeFileSync(join(folder, name), text);
      return join(folder, name);
    };
    const output = file('output.txt', '');
    const push = file(
      'push.json',
      JSON.stringify({
        workflow_run: pushRun,
        repository: { full_name: repo },
      }),
    );
    const stopped = (reason: string) => ({
      code: 1,
      stdout: `release: stopped: ${reason}\n`,
    });
    const unreadable = stopped('cannot read GITHUB_EVENT_PATH');
    expect(entry(['gate-deploy'], { GITHUB_OUTPUT: output })).toEqual(
      unreadable,
    );
    for (const text of ['{not-json', '1', 'null', '[]'])
      expect(
        entry(['gate-deploy'], {
          GITHUB_EVENT_PATH: file('bad.json', text),
          GITHUB_OUTPUT: output,
        }),
      ).toEqual(unreadable);
    expect(
      entry(['gate-deploy'], {
        GITHUB_EVENT_PATH: join(folder, 'missing.json'),
        GITHUB_OUTPUT: output,
      }),
    ).toEqual(unreadable);
    expect(entry(['gate-deploy'], { GITHUB_EVENT_PATH: push })).toEqual(
      stopped('GITHUB_OUTPUT is not set'),
    );
    expect(
      entry(['gate-deploy'], {
        GITHUB_EVENT_PATH: push,
        GITHUB_OUTPUT: output,
        GITHUB_REPOSITORY: '',
      }),
    ).toEqual(stopped('GITHUB_REPOSITORY is not set'));
    expect(readFileSync(output, 'utf8')).toBe('');

    // A gh on PATH that leaves a mark proves the ref check comes first.
    const bin = join(folder, 'bin');
    const mark = join(folder, 'gh-called');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\ntouch '${mark}'\n`, {
      mode: 0o755,
    });
    expect(
      entry(['gate-migrate'], {
        GITHUB_REF: 'refs/heads/feature',
        GITHUB_OUTPUT: output,
        PATH: `${bin}:${process.env.PATH}`,
      }),
    ).toEqual(stopped('migrate runs only on main'));
    expect(existsSync(mark)).toBe(false);
    expect(entry(['ship'], {}).code).toBe(1);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
