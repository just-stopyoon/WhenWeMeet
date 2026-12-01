import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect } from '../support/fixtures';
import { judgeMigrations } from '../../scripts/migration-status.mjs';

const repo = [
  '0000_shared_rooms.sql',
  '0001_account_profiles.sql',
  '0002_push_subscriptions.sql',
];

// Raw stdout of `wrangler d1 migrations list` (4.166.0) recorded on a local D1:
// nothing applied, 0000–0001 applied, everything applied (#22 T2 first step).
async function recorded(name: string): Promise<string> {
  return readFile(`tests/api/fixtures/migrations-list-${name}.txt`, 'utf8');
}

test('판정은 실측 출력에서 남음·남은 것 없음을 낸다', async () => {
  const pendingAll = await recorded('pending-all');
  const pendingLast = await recorded('pending-last');
  const none = await recorded('none');

  expect(
    judgeMigrations({ exitCode: 0, stdout: pendingAll, repoNames: repo }),
  ).toEqual({ status: 'pending', names: repo });
  expect(
    judgeMigrations({ exitCode: 0, stdout: pendingLast, repoNames: repo }),
  ).toEqual({ status: 'pending', names: ['0002_push_subscriptions.sql'] });
  expect(
    judgeMigrations({ exitCode: 0, stdout: none, repoNames: repo }),
  ).toEqual({ status: 'none' });
});

test('판정은 이상한 입력을 모두 판정 불가로 낸다', async () => {
  const pendingAll = await recorded('pending-all');
  const pendingLast = await recorded('pending-last');
  const none = await recorded('none');
  const nameTable = pendingAll.slice(
    pendingAll.indexOf('Migrations to be applied:'),
  );
  const cases: [string, unknown][] = [
    ['빈 출력', { exitCode: 0, stdout: '', repoNames: repo }],
    ['공백 출력', { exitCode: 0, stdout: ' \n', repoNames: repo }],
    ['종료 코드 1', { exitCode: 1, stdout: none, repoNames: repo }],
    ['종료 코드 없음', { exitCode: null, stdout: none, repoNames: repo }],
    ['종료 코드 문자열', { exitCode: '0', stdout: none, repoNames: repo }],
    [
      '두 문구 동시',
      { exitCode: 0, stdout: none + nameTable, repoNames: repo },
    ],
    [
      '남은 것 없음 문구와 이름 표',
      {
        exitCode: 0,
        stdout: none + nameTable.replace('Migrations to be applied:', ''),
        repoNames: repo,
      },
    ],
    [
      '둘 다 없음',
      { exitCode: 0, stdout: 'Resource location: local\n', repoNames: repo },
    ],
    [
      // Mutation: the name table is deleted from a pending output.
      '이름 표 삭제',
      {
        exitCode: 0,
        stdout: pendingAll.slice(0, pendingAll.indexOf('┌')),
        repoNames: repo,
      },
    ],
    [
      '저장소에 없는 이름',
      {
        exitCode: 0,
        stdout: pendingLast.replace(
          '0002_push_subscriptions.sql',
          '0003_unknown_change.sql    ',
        ),
        repoNames: repo,
      },
    ],
    [
      // 0000 and 0002 applied, 0001 left: order is broken.
      '중간 빠짐',
      {
        exitCode: 0,
        stdout: pendingLast.replace(
          '0002_push_subscriptions.sql',
          '0001_account_profiles.sql  ',
        ),
        repoNames: repo,
      },
    ],
    [
      '저장소 목록 중간 빠짐',
      { exitCode: 0, stdout: pendingAll, repoNames: [repo[0], repo[2]] },
    ],
    [
      '끝부분이 아님',
      {
        exitCode: 0,
        stdout: pendingLast,
        repoNames: [...repo, '0003_later.sql'],
      },
    ],
    ['stdout null', { exitCode: 0, stdout: null, repoNames: repo }],
    ['stdout 숫자', { exitCode: 0, stdout: 0, repoNames: repo }],
    ['stdout 배열', { exitCode: 0, stdout: [none], repoNames: repo }],
    ['저장소 목록 null', { exitCode: 0, stdout: none, repoNames: null }],
    ['저장소 목록 숫자', { exitCode: 0, stdout: none, repoNames: 3 }],
    ['저장소 목록 빈 배열', { exitCode: 0, stdout: none, repoNames: [] }],
    ['저장소 목록에 숫자', { exitCode: 0, stdout: none, repoNames: [0] }],
    ['입력 null', null],
    ['입력 배열', [0, none, repo]],
  ];
  for (const [label, input] of cases) {
    const result = judgeMigrations(input as never);
    expect(result.status, label).toBe('unknown');
    expect(typeof (result as { reason?: unknown }).reason, label).toBe(
      'string',
    );
    expect(Object.keys(result).sort(), label).toEqual(['reason', 'status']);
  }
});

function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WRANGLER_SEND_METRICS: 'false',
  };
  for (const key of Object.keys(env))
    if (key.startsWith('CLOUDFLARE_')) delete env[key];
  return env;
}

function run(args: string[]) {
  const result = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    env: cleanEnv(),
    timeout: 120_000,
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function wrangler(args: string[]) {
  const result = run(['node_modules/wrangler/bin/wrangler.js', ...args]);
  expect(result.code, result.stdout + result.stderr).toBe(0);
}

test('진입점은 임시 D1에서 0개 → 일부 → 전부 → 재실행을 판정한다', async () => {
  test.setTimeout(180_000);
  const temporary = await mkdtemp(join(tmpdir(), 'whenwemeet-migrations-'));
  const state = join(temporary, 'state');
  try {
    // README's root command (#20 seam 3): built config, isolated local D1,
    // and no Cloudflare credentials.
    const status = () =>
      run(['scripts/migration-status.mjs', '--local', '--persist-to', state]);
    expect(status()).toMatchObject({
      code: 2,
      stdout: `migration-status: pending ${repo.join(' ')}\n`,
    });

    // Apply only 0000–0001 through a copy of the built config.
    const config = JSON.parse(
      await readFile('dist/server/wrangler.json', 'utf8'),
    ) as { d1_databases: { migrations_dir: string }[] };
    const partial = join(temporary, 'partial');
    await mkdir(partial);
    for (const name of repo.slice(0, 2))
      await writeFile(
        join(partial, name),
        await readFile(join('drizzle', name)),
      );
    config.d1_databases[0].migrations_dir = resolve(partial);
    const partialConfig = join(temporary, 'partial.wrangler.json');
    await writeFile(partialConfig, JSON.stringify(config));
    const apply = (configPath: string) =>
      wrangler([
        'd1',
        'migrations',
        'apply',
        'DB',
        '--local',
        '--config',
        configPath,
        '--persist-to',
        state,
      ]);
    apply(partialConfig);
    expect(status()).toMatchObject({
      code: 2,
      stdout: 'migration-status: pending 0002_push_subscriptions.sql\n',
    });

    apply('dist/server/wrangler.json');
    expect(status()).toMatchObject({
      code: 0,
      stdout: 'migration-status: none\n',
    });
    expect(status()).toMatchObject({
      code: 0,
      stdout: 'migration-status: none\n',
    });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test('진입점은 판정 불가를 한 줄과 종료 코드 1로 구별한다', async () => {
  for (const args of [
    [],
    ['--local'],
    ['--remote', '--local'],
    ['--remote', '--persist-to', 'x'],
    ['--local', '--persist-to'],
    ['--local', '--persist-to', 'x', '--extra'],
  ]) {
    const result = run(['scripts/migration-status.mjs', ...args]);
    expect(result.code, args.join(' ')).toBe(1);
    expect(result.stdout, args.join(' ')).toMatch(
      /^migration-status: unknown [^\n]+\n$/,
    );
  }
});
