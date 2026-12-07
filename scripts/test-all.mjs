// `npm run test:all`: node unit tests once, then two Playwright bundles in
// turn, each with its own test server and isolated D1 on 127.0.0.1:4317. Each
// bundle gets its own shared-IP login budget (lib/account-store.ts) and keeps
// its report, server log and failure files in test-artifacts/<bundle>/.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const artifacts = join(root, 'test-artifacts');
const bundles = [
  { name: 'main', projects: ['api', 'chromium-360', 'chromium-430'] },
  {
    name: 'account-delete',
    projects: [
      'api-account-delete',
      'chromium-360-account-delete',
      'chromium-430-account-delete',
    ],
  },
];
// Default locations written by Playwright and scripts/test-server.mjs; tests
// read test-artifacts/server.log while their bundle runs.
const outputs = [
  join(artifacts, 'server.log'),
  join(artifacts, 'server.json'),
  join(artifacts, 'results.json'),
  join(root, 'test-results'),
  join(root, 'playwright-report'),
];
let stopped;
// Ctrl+C reaches the child process group directly; only stop starting more.
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => (stopped = signal));

const run = (command, args) =>
  new Promise((resolve) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit' });
    child.once('error', () => resolve(1));
    child.once('close', (code) => resolve(code ?? 1));
  });

const unit = await run(process.execPath, [join(root, 'scripts/test.mjs')]);
if (unit !== 0 || stopped) process.exit(unit || 1);

for (const bundle of bundles)
  await rm(join(artifacts, bundle.name), { recursive: true, force: true });
let failed = false;
for (const bundle of bundles) {
  if (stopped) break;
  for (const path of outputs) await rm(path, { recursive: true, force: true });
  console.log(
    `\n[test:all] Playwright ${bundle.name}: ${bundle.projects.join(', ')}`,
  );
  const code = await run(join(root, 'node_modules/.bin/playwright'), [
    'test',
    ...bundle.projects.map((project) => `--project=${project}`),
  ]);
  const target = join(artifacts, bundle.name);
  await mkdir(target, { recursive: true });
  for (const path of outputs)
    if (existsSync(path)) await rename(path, join(target, basename(path)));
  console.log(
    `[test:all] Playwright ${bundle.name} exit ${code}, files in test-artifacts/${bundle.name}/`,
  );
  if (code !== 0) failed = true;
}
process.exit(stopped ? (stopped === 'SIGINT' ? 130 : 143) : failed ? 1 : 0);
