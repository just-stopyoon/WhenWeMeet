import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Seam 4 (issue #42): direct SQL on the test server's isolated local D1.
// Moved from tests/api/account-delete.spec.ts unchanged.
export type Row = Record<string, unknown>;

export const serverLog = join(process.cwd(), 'test-artifacts', 'server.log');
export const sq = (value: string) => `'${value.replaceAll("'", "''")}'`;

// This run's D1 (scripts/test-server.mjs records its directory first).
export function d1(sql: string): Row[][] {
  const directory = readFileSync(serverLog, 'utf8').match(
    /^Isolated D1 directory: (.+)$/m,
  )?.[1];
  if (!directory) throw new Error('Test server D1 directory is missing.');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_WRITE_LOGS: 'false',
    WRANGLER_LOG_PATH: join(directory, 'account-delete-logs'),
    WRANGLER_REGISTRY_PATH: join(directory, 'account-delete-registry'),
  };
  for (const key of Object.keys(env))
    if (key.startsWith('CLOUDFLARE_')) delete env[key];
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/wrangler/bin/wrangler.js',
      'd1',
      'execute',
      'DB',
      '--local',
      '--config',
      'dist/server/wrangler.json',
      '--persist-to',
      join(directory, 'state'),
      '--command',
      sql,
      '--json',
    ],
    { encoding: 'utf8', env },
  );
  if (result.status !== 0)
    throw new Error(`d1 execute failed (${String(result.status)}).`);
  return (JSON.parse(result.stdout) as { results: Row[] }[]).map(
    (statement) => statement.results,
  );
}
