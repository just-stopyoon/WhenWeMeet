import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  installBannerKind,
  shouldTakeInstallEvent,
  type InstallBannerInput,
} from '../lib/install-prompt';

// #47 (parent #46 "두 단계: 이벤트 인수와 배너 판정"). Rule 5 (iPhone) is #48:
// until then iPhone falls through to rule 6.
const ua = {
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; SM-G998N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  samsung:
    'Mozilla/5.0 (Linux; Android 14; SM-G998N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  androidEdge:
    'Mozilla/5.0 (Linux; Android 14; SM-G998N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0',
  androidFirefox:
    'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  androidWebView:
    'Mozilla/5.0 (Linux; Android 14; SM-G998N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
  kakaoAndroid:
    'Mozilla/5.0 (Linux; Android 14; SM-G998N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36;KAKAOTALK 2410900;',
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  kakaoIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.9.0 Safari/604.1',
  ipadDesktop:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  macChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  windowsChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};
// Independent of the product constant (#47 review 4).
const fourteenDays = 14 * 24 * 60 * 60 * 1000;
const browser = { displayMode: false, iosStandalone: false };
const now = Date.UTC(2026, 11, 10, 3, 0, 0);
const base: InstallBannerInput = {
  ua: ua.androidChrome,
  standalone: browser,
  dismissedAt: undefined,
  now,
  hasEvent: true,
};
const kind = (change: Partial<InstallBannerInput>) =>
  installBannerKind({ ...base, ...change });

void test('takes the install event on Android Chrome, Samsung Internet and Android Edge', () => {
  for (const value of [ua.androidChrome, ua.samsung, ua.androidEdge])
    assert.equal(shouldTakeInstallEvent(value, browser), true, value);
});

void test('leaves the install event alone outside Android browsers', () => {
  for (const value of [
    ua.macChrome,
    ua.windowsChrome,
    ua.ipadDesktop,
    ua.androidWebView,
    ua.kakaoAndroid,
    '',
  ])
    assert.equal(shouldTakeInstallEvent(value, browser), false, value);
});

void test('leaves the install event alone in an installed app (each standalone input alone)', () => {
  for (const standalone of [
    { displayMode: true, iosStandalone: false },
    { displayMode: false, iosStandalone: true },
  ])
    assert.equal(
      shouldTakeInstallEvent(ua.androidChrome, standalone),
      false,
      JSON.stringify(standalone),
    );
});

void test('rule 4: Android with a held event shows the Android banner', () => {
  for (const value of [ua.androidChrome, ua.samsung, ua.androidEdge])
    assert.equal(kind({ ua: value }), 'android', value);
});

void test('rule 1: standalone hides the banner (each input alone)', () => {
  assert.equal(
    kind({ standalone: { displayMode: true, iosStandalone: false } }),
    null,
  );
  assert.equal(
    kind({ standalone: { displayMode: false, iosStandalone: true } }),
    null,
  );
});

void test('rule 2: closed within 14 days hides the banner', () => {
  assert.equal(kind({ dismissedAt: now - 1000 }), null);
});

void test('rule 3: in-app browsers hide the banner', () => {
  assert.equal(kind({ ua: ua.kakaoAndroid }), null);
  assert.equal(kind({ ua: ua.androidWebView }), null);
});

void test('rule 3: each in-app token alone hides the Android banner', () => {
  assert.equal(kind({ ua: ua.androidChrome }), 'android');
  for (const token of [
    'KAKAOTALK',
    'NAVER(inapp',
    'Instagram',
    'FBAN',
    'FBAV',
    'Line/',
    'DaumApps',
    '; wv)',
  ])
    assert.equal(kind({ ua: `${ua.androidChrome} ${token}` }), null, token);
});

void test('rule 6: everything else shows nothing', () => {
  assert.equal(kind({ hasEvent: false }), null, 'Android without event');
  assert.equal(
    kind({ ua: ua.androidFirefox, hasEvent: false }),
    null,
    'Android Firefox',
  );
  for (const value of [
    ua.macChrome,
    ua.windowsChrome,
    ua.ipadDesktop,
    ua.iphoneSafari,
    ua.iphoneChrome,
    ua.kakaoIphone,
    '',
  ])
    assert.equal(kind({ ua: value }), null, value);
});

void test('order: standalone wins over an Android event', () => {
  assert.equal(
    kind({ standalone: { displayMode: true, iosStandalone: false } }),
    null,
  );
  assert.equal(kind({}), 'android');
});

void test('order: closed within 14 days wins over an Android event', () => {
  assert.equal(kind({ dismissedAt: now - fourteenDays + 1 }), null);
});

void test('order: an in-app token wins over an Android event', () => {
  assert.equal(kind({ ua: ua.kakaoAndroid, hasEvent: true }), null);
});

void test('time: the 14-day window and closed times that do not count', () => {
  const cases: [unknown, 'android' | null, string][] = [
    [now + 1, 'android', 'future +1ms'],
    [now, null, 'now'],
    [now - (fourteenDays - 1), null, '14 days - 1ms'],
    [now - fourteenDays, 'android', 'exactly 14 days'],
    [NaN, 'android', 'NaN'],
    [Infinity, 'android', 'Infinity'],
    [-Infinity, 'android', '-Infinity'],
    [String(now), 'android', 'string'],
    [null, 'android', 'null'],
    [undefined, 'android', 'none'],
  ];
  for (const [dismissedAt, expected, name] of cases)
    assert.equal(kind({ dismissedAt }), expected, name);
});
