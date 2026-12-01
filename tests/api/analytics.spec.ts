import type { Page } from '@playwright/test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test, expect } from '../support/fixtures';
import { AnalyticsTag } from '../../components/analytics-tag';

const none = { headLoader: 0, headSetup: 0, loader: 0, setup: 0, src: null };

// Counts the GA4 tag with the browser's HTML parser: the gtag.js loader and
// our inline setup script, in <head> and anywhere in the document.
function tags(page: Page, html: string) {
  return page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const loader = 'script[src^="https://www.googletagmanager.com/gtag/js"]';
    const setup = 'script#when-meet-analytics';
    return {
      headLoader: doc.head.querySelectorAll(loader).length,
      headSetup: doc.head.querySelectorAll(setup).length,
      loader: doc.querySelectorAll(loader).length,
      setup: doc.querySelectorAll(setup).length,
      src: doc.querySelector(loader)?.getAttribute('src') ?? null,
    };
  }, html);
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

// The served head cannot pose as production locally, so this renders the
// head fragment the layout uses with the host as input (#20 seam 5 ③).
test('운영 호스트 머리에는 GA4 태그가 정확히 한 번 들어간다', async ({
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
  for (const host of ['whenmeet.net', 'WHENMEET.NET']) {
    expect(await tags(page, head(host)), host).toEqual({
      headLoader: 1,
      headSetup: 1,
      loader: 1,
      setup: 1,
      src: 'https://www.googletagmanager.com/gtag/js?id=G-R553VVDCZ4',
    });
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
