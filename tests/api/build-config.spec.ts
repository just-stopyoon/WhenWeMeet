import { access, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { test, expect } from '../support/fixtures';

// The test server builds before this project runs, so dist/ is this run's build.
const configPath = 'dist/server/wrangler.json';

type D1Database = {
  binding?: unknown;
  database_name?: unknown;
  database_id?: unknown;
  migrations_dir?: unknown;
};
type WorkersConfig = {
  account_id?: unknown;
  workers_dev?: unknown;
  routes?: unknown;
  d1_databases?: D1Database[];
};

async function builtConfig(): Promise<WorkersConfig> {
  return JSON.parse(await readFile(configPath, 'utf8')) as WorkersConfig;
}

test('빌드된 Workers 설정은 실제 D1과 커스텀 도메인만 배포한다', async () => {
  const config = await builtConfig();

  expect(config.d1_databases).toHaveLength(1);
  const [database] = config.d1_databases ?? [];
  expect(database.binding).toBe('DB');
  expect(database.database_name).toBe('whenwemeet-db');
  expect(database.database_id).toBe('dcff7023-4458-4814-b7a3-42581b6c0ade');
  // Wrangler resolves migrations_dir against the generated config's folder.
  expect(typeof database.migrations_dir).toBe('string');
  // An absolute path would only resolve on the machine that built it.
  expect(isAbsolute(database.migrations_dir as string)).toBe(false);
  expect(resolve(dirname(configPath), database.migrations_dir as string)).toBe(
    resolve('drizzle'),
  );

  expect(config.routes).toEqual([
    { pattern: 'whenmeet.net', custom_domain: true },
  ]);
  expect(config.workers_dev).toBe(false);
  // The account ID is an Actions secret, never in the repository (#20 Q21).
  expect(config.account_id).toBeUndefined();
});

test('빌드 결과에 Sites 메타데이터가 남지 않는다', async () => {
  await expect(access('dist/.openai')).rejects.toMatchObject({
    code: 'ENOENT',
  });
});
