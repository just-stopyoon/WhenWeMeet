import type { Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test, expect } from '../support/fixtures';
import { AnalyticsTag } from '../../components/analytics-tag';

const none = {
  headLoader: 0,
  headSetup: 0,
  loader: 0,
  setup: 0,
  src: null,
  async: null,
};
const once1 = {
  headLoader: 1,
  headSetup: 1,
  loader: 1,
  setup: 1,
  src: 'https://www.googletagmanager.com/gtag/js?id=G-R553VVDCZ4',
  async: true,
};

// Counts the GA4 tag with the browser's HTML parser: the gtag.js loader and
// our inline setup script, in <head> and anywhere in the document.
function tags(page: Page, html: string) {
  return page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const loader = 'script[src^="https://www.googletagmanager.com/gtag/js"]';
    const setup = 'script#when-meet-analytics';
    const found = doc.querySelector(loader);
    return {
      headLoader: doc.head.querySelectorAll(loader).length,
      headSetup: doc.head.querySelectorAll(setup).length,
      loader: doc.querySelectorAll(loader).length,
      setup: doc.querySelectorAll(setup).length,
      src: found?.getAttribute('src') ?? null,
      async: found ? found.hasAttribute('async') : null,
    };
  }, html);
}

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, 'close');
  return port;
}

// Same shape as scripts/test-server.mjs stopChild: the group may already be
// gone (ESRCH), and a Wrangler that ignores SIGTERM gets SIGKILL after 8s.
async function stop(child: ChildProcess, exited: Promise<unknown>) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null)
    return;
  const kill = (signal: NodeJS.Signals) => {
    try {
      process.kill(-child.pid!, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  };
  kill('SIGTERM');
  const timer = new AbortController();
  const ended = await Promise.race([
    exited.then(() => true),
    delay(8_000, false, { signal: timer.signal }).catch(() => true),
  ]);
  timer.abort();
  if (!ended) {
    kill('SIGKILL');
    await exited;
  }
}

// Serves the build the test server just made (dist/) with a second local
// Wrangler whose upstream is the production host, so the real app/layout.tsx
// renders as on whenmeet.net. Local only: no Cloudflare account, own D1 dir.
async function servedAsProduction(paths: string[]) {
  const temporary = await mkdtemp(join(tmpdir(), 'whenwemeet-ga4-'));
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    BROWSER: 'none',
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_WRITE_LOGS: 'false',
    WRANGLER_LOG_PATH: join(temporary, 'logs'),
    WRANGLER_REGISTRY_PATH: join(temporary, 'registry'),
    MINIFLARE_REGISTRY_PATH: join(temporary, 'registry'),
  };
  for (const key of Object.keys(env))
    if (key.startsWith('CLOUDFLARE_')) delete env[key];
  const child = spawn(
    process.execPath,
    [
      'node_modules/wrangler/bin/wrangler.js',
      'dev',
      '--config',
      'dist/server/wrangler.json',
      '--local',
      '--local-upstream',
      'whenmeet.net',
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--persist-to',
      join(temporary, 'state'),
      '--inspector-port',
      '0',
      '--show-interactive-dev-session=false',
    ],
    {
      detached: true,
      stdio: 'ignore',
      env,
    },
  );
  const exited = once(child, 'exit');
  try {
    const origin = `http://127.0.0.1:${port}`;
    for (let attempt = 0; ; attempt++) {
      expect(child.exitCode, 'production-host Wrangler exited').toBeNull();
      expect(attempt, 'production-host Wrangler not ready').toBeLessThan(300);
      try {
        if ((await fetch(origin)).status === 200) break;
      } catch {
        // Not listening yet.
      }
      await delay(200);
    }
    const pages: Record<string, { status: number; html: string }> = {};
    for (const path of paths) {
      const response = await fetch(origin + path);
      pages[path] = { status: response.status, html: await response.text() };
    }
    return pages;
  } finally {
    try {
      await stop(child, exited);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
}

test('테스트 서버 HTML에는 GA4 태그가 없다', async ({ request, page }) => {
  // Local Wrangler ignores the client Host (scripts/test-server.mjs), so even
  // a production Host header must not tag the test server.
  for (const headers of [undefined, { host: 'whenmeet.net' }]) {
    const response = await request.get('/', { headers });
    expect(response.status()).toBe(200);
    expect(await tags(page, await response.text())).toEqual(none);
  }
});

test('운영 호스트로 서빙한 HTML 머리에는 GA4 태그가 정확히 한 번 들어간다', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const served = await servedAsProduction(['/']);
  expect(served['/'].status).toBe(200);
  expect(await tags(page, served['/'].html)).toEqual(once1);
});

// The head fragment alone, for host spellings a local server cannot pose as.
test('머리 조각은 운영 호스트 표기에서만 태그를 한 번 넣는다', async ({
  page,
}) => {
  const head = (host: unknown) =>
    '<!doctype html>' +
    renderToStaticMarkup(
      createElement(
        'html',
        null,
        createElement('head', null, createElement(AnalyticsTag, { host })),
        createElement('body'),
      ),
    );
  for (const host of ['whenmeet.net', 'WHENMEET.NET', 'whenmeet.net:443']) {
    expect(await tags(page, head(host)), host).toEqual(once1);
  }
  for (const host of [
    'localhost:4317',
    '127.0.0.1:4317',
    'whenmeet.someone.workers.dev',
    null,
  ]) {
    expect(await tags(page, head(host)), String(host)).toEqual(none);
  }
});
