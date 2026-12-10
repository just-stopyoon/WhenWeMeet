// Install banner rules (#46 "두 단계: 이벤트 인수와 배너 판정", #47). Pure:
// the browser values come in as arguments; hooks/use-install-banner.ts reads
// them.

// `display-mode: standalone` and iOS `navigator.standalone`.
export type Standalone = { displayMode: boolean; iosStandalone: boolean };
export type InstallBannerInput = {
  ua: string;
  standalone: Standalone;
  // The stored "closed at" time; anything but a finite number is not closed.
  dismissedAt: unknown;
  now: number;
  hasEvent: boolean;
};

export const installDismissMs = 14 * 24 * 60 * 60 * 1000;
// Case-sensitive substrings (#46 Q4). Unverified against real app UAs.
export const inAppTokens: readonly string[] = [
  'KAKAOTALK',
  'NAVER(inapp',
  'Instagram',
  'FBAN',
  'FBAV',
  'Line/',
  'DaumApps',
  '; wv)',
];

const isStandalone = (s: Standalone) => s.displayMode || s.iosStandalone;
const isInApp = (ua: string) => inAppTokens.some((token) => ua.includes(token));

// Rule 2: a finite closed time within the last 14 days. Anything else
// (future, NaN, ±Infinity, not a number, none) is not closed.
export function isRecentDismissal(
  dismissedAt: unknown,
  now: number,
): dismissedAt is number {
  return (
    typeof dismissedAt === 'number' &&
    Number.isFinite(dismissedAt) &&
    0 <= now - dismissedAt &&
    now - dismissedAt < installDismissMs
  );
}

// (가) Only these keep the event (preventDefault); everywhere else the
// browser's own install UI stays as it is.
export function shouldTakeInstallEvent(ua: string, standalone: Standalone) {
  return ua.includes('Android') && !isInApp(ua) && !isStandalone(standalone);
}

// (나) The first matching row wins. Rule 5 (iPhone) comes with #48.
export function installBannerKind({
  ua,
  standalone,
  dismissedAt,
  now,
  hasEvent,
}: InstallBannerInput): 'android' | null {
  if (isStandalone(standalone)) return null;
  if (isRecentDismissal(dismissedAt, now)) return null;
  if (isInApp(ua)) return null;
  if (ua.includes('Android') && hasEvent) return 'android';
  return null;
}
