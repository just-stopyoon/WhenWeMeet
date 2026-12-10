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

// The iPhone add-to-home path, shared by the banner and the push notice so
// both read the same (#46 Q5 보완: true whether Share is shown or under ⋯).
export const iphoneAddPath = '공유 메뉴에서 ‘홈 화면에 추가’를 눌러 주세요.';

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

// Rule 5: iPhone Chrome (CriOS), or Safari that is not Chrome, Firefox or
// Edge (#46 Q4'). iPad sends a desktop UA and is not here.
const isIphoneBrowser = (ua: string) =>
  ua.includes('iPhone') &&
  (ua.includes('CriOS') ||
    (ua.includes('Safari') &&
      !['CriOS', 'FxiOS', 'EdgiOS'].some((token) => ua.includes(token))));

// (나) The first matching row wins.
export function installBannerKind({
  ua,
  standalone,
  dismissedAt,
  now,
  hasEvent,
}: InstallBannerInput): 'android' | 'ios' | null {
  if (isStandalone(standalone)) return null;
  if (isRecentDismissal(dismissedAt, now)) return null;
  if (isInApp(ua)) return null;
  if (ua.includes('Android') && hasEvent) return 'android';
  if (isIphoneBrowser(ua)) return 'ios';
  return null;
}
