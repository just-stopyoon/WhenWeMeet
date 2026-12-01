import { createElement, Fragment } from 'react';
import {
  analyticsEnabled,
  analyticsScript,
  GA_MEASUREMENT_ID,
} from '../lib/analytics';

// The GA4 tag for the document head, only for the production host.
// createElement, not JSX: tests/api render it, and Playwright's own JSX
// transform yields elements react-dom/server rejects.
export function AnalyticsTag({ host }: { host: unknown }) {
  if (!analyticsEnabled(host)) return null;
  return createElement(
    Fragment,
    null,
    createElement('script', {
      async: true,
      src: `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`,
    }),
    createElement('script', {
      id: 'when-meet-analytics',
      dangerouslySetInnerHTML: { __html: analyticsScript },
    }),
  );
}
