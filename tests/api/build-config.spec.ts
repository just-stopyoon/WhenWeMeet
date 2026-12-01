import { access, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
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
  workers_dev?: unknown;
  routes?: unknown;
  d1_databases?: D1Database[];
};

async function builtConfig(): Promise<WorkersConfig> {
  return JSON.parse(await readFile(configPath, 'utf8')) as WorkersConfig;
}

test('built Workers config deploys the real D1 and domain only', async () => {
  const config = await builtConfig();

  expect(config.d1_databases).toHaveLength(1);
  const [database] = config.d1_databases ?? [];
  expect(database.binding).toBe('DB');
  expect(database.database_name).toBe('whenwemeet-db');
  expect(database.database_id).toBe('dcff7023-4458-4814-b7a3-42581b6c0ade');
  // Wrangler resolves migrations_dir against the generated config's folder.
  expect(typeof database.migrations_dir).toBe('string');
  expect(resolve(dirname(configPath), database.migrations_dir as string)).toBe(
    resolve('drizzle'),
  );

  expect(config.routes).toEqual([
    { pattern: 'whenmeet.net', custom_domain: true },
  ]);
  expect(config.workers_dev).toBe(false);
});

test('build leaves no Sites metadata behind', async () => {
  await expect(access('dist/.openai')).rejects.toThrow();
});
