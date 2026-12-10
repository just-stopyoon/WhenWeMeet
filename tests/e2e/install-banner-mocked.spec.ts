import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Room } from '../../lib/meeting';

// #47 Android and #48 iPhone install banner, mocked: every /api/meeting request is answered
// here, so no sign-up or login is spent. The fake beforeinstallprompt is only
// prepared by the init script; the test fires it on a screen where the app's
// listener is already attached (#46 "가짜 이벤트 공급 순서"): on the first home,
// then 새 모임 만들기 → 내 모임으로 re-enters home. A reload drops the held
// event, so every new document gets a new one the same way.

const android =
  'Mozilla/5.0 (Linux; Android 14; SM-G998N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const kakaoAndroid = `${android};KAKAOTALK 2410900;`;
const iphoneSafari =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const key = 'wwm-install-banner-dismissed';
const day = 24 * 60 * 60 * 1000;
const title = '홈 화면에 앱으로 추가해 보세요';

// The room is active on whatever day the tests run (#46 final review 2): a
// fixed end date drops it from home after that day. Korean dates, as the app
// uses.
const runAt = Date.now();
const koreanDate = (at: number) =>
  new Date(at + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
const room: Room = {
  title: '배너 모임',
  start: koreanDate(runAt),
  end: koreanDate(runAt + 11 * day),
  size: 4,
  mode: 'most',
  id: 'banner-room',
  code: 'BANNERROOM01',
  host: '방장',
  members: ['방장'],
  responses: {},
  stage: 'schedule',
  regions: [],
  votes: {},
  round: 1,
  regionRevision: 0,
  attendees: [],
  confirmations: {},
  links: [],
  emails: {},
};

type Outcome = 'accepted' | 'dismissed' | 'error';
type Fake = {
  // Fires a new cancelable event; returns its defaultPrevented.
  fire: () => boolean;
  prompts: number;
  // Resolves the userChoice of the nth fired event (default: the last one).
  // 'error' rejects the userChoice (a failed result).
  choose: (outcome: Outcome, nth?: number) => void;
  choices: ((outcome: Outcome) => void)[];
  // Set when a result was delivered from inside the banner's insertion.
  choseOnBanner: boolean;
  // How many times the app read a result's outcome: the app decides right
  // after the read, in the same synchronous step.
  outcomeReads: number;
  installedFired: boolean;
};
type Setup = {
  // display-mode: standalone matches.
  standalone: boolean;
  // iOS navigator.standalone is true.
  iosStandalone?: boolean;
  block: '' | 'read' | 'write';
  // Stored "closed at" value put in place before storage is blocked.
  // A string as is, or a time relative to the page clock.
  preset?: string | { fromNow: number };
  // Dispatch appinstalled as soon as the banner is inserted, before React
  // runs the banner's effects.
  installedOnBanner?: boolean;
};

function prepare({
  standalone,
  iosStandalone,
  block,
  preset,
  installedOnBanner,
}: Setup) {
  const fake: Fake = {
    prompts: 0,
    outcomeReads: 0,
    installedFired: false,
    choseOnBanner: false,
    choices: [],
    choose(outcome, nth) {
      fake.choices[nth ?? fake.choices.length - 1](outcome);
    },
    fire() {
      const userChoice = new Promise<{ outcome: string }>((done, fail) =>
        fake.choices.push((outcome) =>
          outcome === 'error'
            ? fail(new Error('userChoice failed'))
            : done({
                get outcome() {
                  fake.outcomeReads++;
                  return outcome;
                },
              }),
        ),
      );
      const event = Object.assign(
        new Event('beforeinstallprompt', { cancelable: true }),
        {
          userChoice,
          prompt: () => {
            fake.prompts++;
            return (window as unknown as { failPrompt?: boolean }).failPrompt
              ? Promise.reject(new Error('prompt failed'))
              : Promise.resolve();
          },
        },
      );
      window.dispatchEvent(event);
      return event.defaultPrevented;
    },
  };
  (window as unknown as { fakeInstall: Fake }).fakeInstall = fake;
  // The push prompt after a create would cover the screens.
  localStorage.setItem('wwm-push-prompt-later', '1');
  if (preset !== undefined)
    localStorage.setItem(
      'wwm-install-banner-dismissed',
      typeof preset === 'string' ? preset : String(Date.now() + preset.fromNow),
    );
  if (installedOnBanner)
    new MutationObserver((_, observer) => {
      if (!document.querySelector('.install-banner')) return;
      observer.disconnect();
      fake.installedFired = true;
      window.dispatchEvent(new Event('appinstalled'));
    }).observe(document, { childList: true, subtree: true });
  if (standalone) {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      const list = original(query);
      return query === '(display-mode: standalone)'
        ? Object.defineProperty(list, 'matches', { value: true })
        : list;
    };
  }
  if (iosStandalone)
    Object.defineProperty(Navigator.prototype, 'standalone', { value: true });
  // Throws only for the banner's key, on read or on write.
  if (block) {
    const method = block === 'read' ? 'getItem' : 'setItem';
    const { value } = Object.getOwnPropertyDescriptor(
      Storage.prototype,
      method,
    ) as { value: (this: Storage, ...args: string[]) => unknown };
    Object.defineProperty(Storage.prototype, method, {
      configurable: true,
      value(this: Storage, ...args: string[]) {
        if (args[0] === 'wwm-install-banner-dismissed')
          throw new DOMException('blocked', 'SecurityError');
        return value.apply(this, args);
      },
    });
  }
}

type Mock = { gets: number; user: string; rooms: Room[]; hold?: Promise<void> };

async function mockMeeting(page: Page, mock: Mock, setup: Partial<Setup> = {}) {
  const options: Setup = { standalone: false, block: '', ...setup };
  await page.addInitScript(prepare, options);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() !== 'GET') return route.abort();
    mock.gets++;
    if (mock.hold) await mock.hold;
    await route.fulfill({ json: { user: mock.user, rooms: mock.rooms } });
  });
}

const fire = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { fakeInstall: Fake }).fakeInstall.fire(),
  );
const prompts = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { fakeInstall: Fake }).fakeInstall.prompts,
  );
const choose = (page: Page, outcome: Outcome, nth?: number) =>
  page.evaluate(
    ([o, n]) =>
      (window as unknown as { fakeInstall: Fake }).fakeInstall.choose(o, n),
    [outcome, nth] as const,
  );
const fake = <K extends keyof Fake>(page: Page, name: K) =>
  page.evaluate(
    (n) => (window as unknown as { fakeInstall: Fake }).fakeInstall[n],
    name,
  ) as Promise<Fake[K]>;
const stored = (page: Page) =>
  page.evaluate((k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return 'unreadable';
    }
  }, key);

const pageNow = (page: Page) => page.evaluate(() => Date.now());
// The stored close time is the page clock at the click or refusal: not
// before `since` (read just before it) and not after now.
async function expectStoredSince(page: Page, since: number) {
  const at = Number(await stored(page));
  expect(at).toBeGreaterThanOrEqual(since);
  expect(at).toBeLessThanOrEqual(await pageNow(page));
}

// Visible, and the text node is exactly the source text (no whitespace
// normalising).
async function expectExactText(element: Locator, text: string) {
  await expect(element).toBeVisible();
  expect(await element.textContent()).toBe(text);
}

const banner = (page: Page) => page.getByRole('group', { name: title });
// Any kind of banner: for places where none may be shown.
const anyBanner = (page: Page) => page.locator('.install-banner');
const installButton = (page: Page) =>
  banner(page).getByRole('button', { name: '설치하기', exact: true });
const closeButton = (page: Page) =>
  banner(page).getByRole('button', { name: '닫기', exact: true });
const create = (page: Page) =>
  page.getByRole('button', { name: '새 모임 만들기', exact: true });

async function home(page: Page) {
  await expect(create(page)).toBeVisible();
  await expect(page.locator('.home-summary')).toBeVisible();
}

// Create screen and back: a new home entry.
async function reenter(page: Page) {
  await create(page).click();
  await expect(page.getByLabel('모임 이름', { exact: true })).toBeVisible();
  await expect(anyBanner(page)).toHaveCount(0);
  await page.getByRole('button', { name: '내 모임으로' }).click();
  await home(page);
}

// First home → event (taken) → re-entry, on a new document.
async function openWithEvent(page: Page) {
  await page.goto('/');
  await home(page);
  expect(await fire(page)).toBe(true);
  await reenter(page);
}

// Above the 다가오는 모임 card, below the title, clear of the fixed bottom
// button, and no horizontal overflow.
async function expectPlaced(page: Page, group: Locator) {
  const rect = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  };
  const box = (selector: string) =>
    page.locator(selector).first().evaluate(rect);
  const own = await group.evaluate(rect);
  expect(own.top).toBeGreaterThanOrEqual((await box('.heading')).bottom);
  expect(own.bottom).toBeLessThanOrEqual((await box('.home-summary')).top);
  const fixed = await box('.bottom-action');
  expect(own.bottom <= fixed.top || own.top >= fixed.bottom).toBe(true);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

test.describe('설치 이벤트 인수', () => {
  for (const [name, ua, expected] of [
    ['Android Chrome', android, true],
    ['데스크톱 기본', undefined, false],
    ['카카오톡 Android', kakaoAndroid, false],
  ] as const) {
    test.describe(name, () => {
      if (ua) test.use({ userAgent: ua });
      test(`로그인 화면에서 받은 이벤트의 defaultPrevented는 ${expected}다`, async ({
        page,
      }) => {
        await mockMeeting(page, { gets: 0, user: '', rooms: [] });
        await page.goto('/');
        await expect(
          page.getByRole('tab', { name: '로그인', exact: true }),
        ).toBeVisible();
        await expect(anyBanner(page)).toHaveCount(0);
        expect(await fire(page)).toBe(expected);
      });
    });
  }
});

test.describe('데스크톱 기본 UA', () => {
  test('홈에서 이벤트를 받고 다시 들어와도 배너가 없다', async ({ page }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await page.goto('/');
    await home(page);
    expect(await fire(page)).toBe(false);
    await reenter(page);
    await expect(anyBanner(page)).toHaveCount(0);
  });
});

test.describe('Android', () => {
  test.use({ userAgent: android });

  test('배너 문구·버튼·Tab 순서와 배치', async ({ page }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await openWithEvent(page);
    await expect(banner(page)).toBeVisible();
    await expectExactText(banner(page).locator('b'), title);
    await expectExactText(
      banner(page).locator('p'),
      '주소창 없이 바로 열 수 있어요.',
    );
    await expect(banner(page).getByRole('button')).toHaveText(['설치하기', '']);
    await expect(closeButton(page)).toBeVisible();
    await installButton(page).focus();
    await page.keyboard.press('Tab');
    await expect(closeButton(page)).toBeFocused();
    await expectPlaced(page, banner(page));
  });

  test('최초 조회 전에 온 이벤트로 첫 홈에 배너가 보인다', async ({ page }) => {
    let release = () => {};
    const mock: Mock = {
      gets: 0,
      user: '방장',
      rooms: [room],
      hold: new Promise<void>((done) => (release = done)),
    };
    await mockMeeting(page, mock);
    await page.goto('/');
    // The held GET comes from the app's own code, so its listener is on.
    await expect.poll(() => mock.gets).toBe(1);
    await expect(page.getByText('모임을 준비하고 있어요')).toBeVisible();
    expect(await fire(page)).toBe(true);
    release();
    await home(page);
    await expect(banner(page)).toBeVisible();
  });

  test('홈에 머무는 동안 온 이벤트는 다음 홈 진입까지 배너를 끼우지 않는다', async ({
    page,
  }) => {
    const mock: Mock = { gets: 0, user: '방장', rooms: [room] };
    await mockMeeting(page, mock);
    await page.goto('/');
    await home(page);
    expect(await fire(page)).toBe(true);
    await expect(anyBanner(page)).toHaveCount(0);
    // One poll whose answer changes the screen, applied before the check.
    mock.rooms = [{ ...room, title: '배너 모임 갱신' }];
    await expect(page.getByText('배너 모임 갱신')).toBeVisible({
      timeout: 10_000,
    });
    await expect(anyBanner(page)).toHaveCount(0);
    // Settings sheet open and close.
    await page.getByRole('button', { name: '설정', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(anyBanner(page)).toHaveCount(0);
    // Tab hidden and back.
    for (const state of ['hidden', 'visible'])
      await page.evaluate((s) => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => s,
        });
        document.dispatchEvent(new Event('visibilitychange'));
      }, state);
    await expect(anyBanner(page)).toHaveCount(0);
    await reenter(page);
    await expect(banner(page)).toBeVisible();
  });

  test('설치하기는 설치 창을 한 번 띄우고 수락하면 저장 없이 사라진다', async ({
    page,
  }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await openWithEvent(page);
    await installButton(page).click();
    await expect.poll(() => prompts(page)).toBe(1);
    // A second press while the result is pending.
    await expect(installButton(page)).toBeDisabled();
    await installButton(page).click({ force: true });
    expect(await prompts(page)).toBe(1);
    await choose(page, 'accepted');
    await expect(anyBanner(page)).toHaveCount(0);
    expect(await stored(page)).toBeNull();
    expect(await prompts(page)).toBe(1);
  });

  test('설치 창에서 거절하면 저장되고 새 문서에서 새 이벤트를 받아도 없다', async ({
    page,
  }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await openWithEvent(page);
    await installButton(page).click();
    await expect.poll(() => prompts(page)).toBe(1);
    const since = await pageNow(page);
    await choose(page, 'dismissed');
    // Stored by the time the app has read the result (control for the late
    // refusal test below).
    await expect.poll(() => fake(page, 'outcomeReads')).toBe(1);
    await expectStoredSince(page, since);
    await expect(anyBanner(page)).toHaveCount(0);
    await openWithEvent(page);
    await expect(anyBanner(page)).toHaveCount(0);
  });

  test('설치 창을 띄우지 못하면 저장 없이 사라진다', async ({ page }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await openWithEvent(page);
    await page.evaluate(() => {
      (window as unknown as { failPrompt: boolean }).failPrompt = true;
    });
    await installButton(page).click();
    await expect(anyBanner(page)).toHaveCount(0);
    expect(await prompts(page)).toBe(1);
    expect(await stored(page)).toBeNull();
  });

  test('appinstalled 뒤 늦은 거절은 저장하지 않고 다시 들어와도 없다', async ({
    page,
  }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await openWithEvent(page);
    await installButton(page).click();
    await expect.poll(() => prompts(page)).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(anyBanner(page)).toHaveCount(0);
    await choose(page, 'dismissed');
    await expect.poll(() => fake(page, 'outcomeReads')).toBe(1);
    expect(await stored(page)).toBeNull();
    // A new event in this document is not taken either.
    expect(await fire(page)).toBe(false);
    await reenter(page);
    await expect(anyBanner(page)).toHaveCount(0);
  });

  test('appinstalled는 보이는 배너를 바로 숨긴다', async ({ page }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await openWithEvent(page);
    await expect(banner(page)).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(anyBanner(page)).toHaveCount(0);
    await reenter(page);
    await expect(anyBanner(page)).toHaveCount(0);
  });

  test('X로 닫으면 코드로 참가로 포커스가 가고 14일 동안 없다', async ({
    page,
  }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await openWithEvent(page);
    const since = await pageNow(page);
    await closeButton(page).click();
    await expect(anyBanner(page)).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: '코드로 참가' }),
    ).toBeFocused();
    await expectStoredSince(page, since);
    await openWithEvent(page);
    await expect(anyBanner(page)).toHaveCount(0);
    for (const [days, visible] of [
      [13, false],
      [15, true],
    ] as const) {
      // Days before the page clock, not the test runner's.
      await page.evaluate(
        ([k, ago]) => localStorage.setItem(k, String(Date.now() - ago)),
        [key, days * day] as const,
      );
      await openWithEvent(page);
      if (visible) await expect(banner(page)).toBeVisible();
      else await expect(anyBanner(page)).toHaveCount(0);
    }
  });

  for (const [name, preset] of [
    ['Infinity', 'Infinity'],
    ['내일', { fromNow: day }],
    ['NaN', 'NaN'],
  ] as const)
    test(`저장값이 ${name}이고 쓰기만 막혀도 X 뒤 그 문서에서는 숨김이 유지된다`, async ({
      page,
    }) => {
      await mockMeeting(
        page,
        { gets: 0, user: '방장', rooms: [room] },
        { block: 'write', preset },
      );
      await openWithEvent(page);
      await expect(banner(page)).toBeVisible();
      await closeButton(page).click();
      await expect(anyBanner(page)).toHaveCount(0);
      expect(await fire(page)).toBe(true);
      await reenter(page);
      await expect(anyBanner(page)).toHaveCount(0);
    });

  test('첫 판정 뒤 구독 전에 온 appinstalled도 그 홈의 배너를 숨긴다', async ({
    page,
  }) => {
    let release = () => {};
    const mock: Mock = {
      gets: 0,
      user: '방장',
      rooms: [room],
      hold: new Promise<void>((done) => (release = done)),
    };
    await mockMeeting(page, mock, { installedOnBanner: true });
    await page.goto('/');
    await expect.poll(() => mock.gets).toBe(1);
    expect(await fire(page)).toBe(true);
    release();
    await home(page);
    // Reached: the banner was inserted and appinstalled went out at once.
    await expect.poll(() => fake(page, 'installedFired')).toBe(true);
    await expect(anyBanner(page)).toHaveCount(0);
  });

  test('설치 결과를 기다리는 중 다시 들어온 홈도 대기와 거절을 따른다', async ({
    page,
  }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await openWithEvent(page);
    await installButton(page).click();
    await expect.poll(() => prompts(page)).toBe(1);
    // Leave home, take a new event, come back.
    await create(page).click();
    await expect(page.getByLabel('모임 이름', { exact: true })).toBeVisible();
    expect(await fire(page)).toBe(true);
    await page.getByRole('button', { name: '내 모임으로' }).click();
    await home(page);
    await expect(installButton(page)).toBeDisabled();
    // The first event's refusal arrives.
    const since = await pageNow(page);
    await choose(page, 'dismissed', 0);
    await expect.poll(() => fake(page, 'outcomeReads')).toBe(1);
    await expectStoredSince(page, since);
    await expect(anyBanner(page)).toHaveCount(0);
    expect(await prompts(page)).toBe(1);
  });

  for (const block of ['read', 'write'] as const)
    test(`저장소 ${block === 'read' ? '읽기' : '쓰기'} 예외에도 X 뒤 그 문서에서는 숨김이 유지된다`, async ({
      page,
    }) => {
      await mockMeeting(
        page,
        { gets: 0, user: '방장', rooms: [room] },
        { block },
      );
      await openWithEvent(page);
      await expect(banner(page)).toBeVisible();
      await closeButton(page).click();
      await expect(anyBanner(page)).toHaveCount(0);
      expect(await fire(page)).toBe(true);
      await reenter(page);
      await expect(anyBanner(page)).toHaveCount(0);
    });

  // #47 re-review: a pending prompt from an earlier home, a new event taken
  // on the room screen, and a poll that removes the room brings home back.
  // That home comes from a fetch (not a click), so React runs its effects in
  // a later task: a result delivered from the banner's insertion (a
  // MutationObserver microtask) lands between the first decision and the
  // subscription. Each order is fixed per result.
  async function pendingInRoom(page: Page) {
    await openWithEvent(page);
    await installButton(page).click();
    await expect.poll(() => prompts(page)).toBe(1);
    await page.getByRole('button', { name: /배너 모임/ }).click();
    await expect(page.locator('header b')).toHaveText('배너 모임');
    await expect(anyBanner(page)).toHaveCount(0);
    expect(await fire(page)).toBe(true);
  }
  // The next poll has no room: the app goes home on its own.
  const roomGone = (mock: Mock) => (mock.rooms = []);
  const expectStored = async (page: Page, outcome: Outcome, since: number) =>
    outcome === 'dismissed'
      ? expectStoredSince(page, since)
      : expect(await stored(page)).toBeNull();

  for (const outcome of ['dismissed', 'accepted', 'error'] as const) {
    test(`이전 설치 결과(${outcome})가 새 홈의 첫 판정과 구독 사이에 와도 그 홈의 배너를 숨긴다`, async ({
      page,
    }) => {
      const mock: Mock = { gets: 0, user: '방장', rooms: [room] };
      await mockMeeting(page, mock);
      await pendingInRoom(page);
      const since = await pageNow(page);
      await page.evaluate((o) => {
        const fake = (window as unknown as { fakeInstall: Fake }).fakeInstall;
        new MutationObserver((_, observer) => {
          if (!document.querySelector('.install-banner')) return;
          observer.disconnect();
          fake.choseOnBanner = true;
          fake.choose(o, 0);
        }).observe(document, { childList: true, subtree: true });
      }, outcome);
      roomGone(mock);
      await home(page);
      // Reached: the new home inserted a banner and the result went out then.
      await expect.poll(() => fake(page, 'choseOnBanner')).toBe(true);
      await expect(anyBanner(page)).toHaveCount(0);
      await expectStored(page, outcome, since);
      expect(await prompts(page)).toBe(1);
    });

    test(`이전 설치 결과(${outcome})가 새 홈의 구독 뒤에 와도 그 홈의 배너를 숨긴다`, async ({
      page,
    }) => {
      const mock: Mock = { gets: 0, user: '방장', rooms: [room] };
      await mockMeeting(page, mock);
      await pendingInRoom(page);
      roomGone(mock);
      await home(page);
      await expect(installButton(page)).toBeDisabled();
      const since = await pageNow(page);
      await choose(page, outcome, 0);
      await expect(anyBanner(page)).toHaveCount(0);
      await expectStored(page, outcome, since);
      expect(await prompts(page)).toBe(1);
    });

    test(`이전 설치 결과(${outcome})가 새 홈 전에 끝났으면 그 홈은 결과가 아니라 새 판정을 따른다`, async ({
      page,
    }) => {
      const mock: Mock = { gets: 0, user: '방장', rooms: [room] };
      await mockMeeting(page, mock);
      await pendingInRoom(page);
      // Delivered before the poll brings home back.
      const since = await pageNow(page);
      await choose(page, outcome, 0);
      await expectStored(page, outcome, since);
      roomGone(mock);
      await home(page);
      if (outcome === 'dismissed') await expect(anyBanner(page)).toHaveCount(0);
      else {
        // The new event taken on the room screen is still usable.
        await expect(banner(page)).toBeVisible();
        await expect(installButton(page)).toBeEnabled();
      }
    });
  }

  test('홈 화면 앱(standalone)에서는 없다', async ({ page }) => {
    await mockMeeting(
      page,
      { gets: 0, user: '방장', rooms: [room] },
      { standalone: true },
    );
    await page.goto('/');
    await home(page);
    expect(await fire(page)).toBe(false);
    await reenter(page);
    await expect(anyBanner(page)).toHaveCount(0);
  });

  test('모임이 0개인 홈에도 보인다', async ({ page }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [] });
    await openWithEvent(page);
    await expect(banner(page)).toBeVisible();
  });

  test('홈 밖(참가·모임 화면)에는 없다', async ({ page }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await openWithEvent(page);
    await expect(banner(page)).toBeVisible();
    await page.getByRole('button', { name: '코드로 참가' }).click();
    await expect(page.locator('header b')).toHaveText('모임 참가');
    await expect(anyBanner(page)).toHaveCount(0);
    await page.getByRole('button', { name: '내 모임으로' }).click();
    await home(page);
    await page.getByRole('button', { name: /배너 모임/ }).click();
    await expect(page.locator('header b')).toHaveText('배너 모임');
    await expect(anyBanner(page)).toHaveCount(0);
  });
});

// #48: no install event is needed; the banner is decided on each home entry.
test.describe('iPhone Safari', () => {
  test.use({ userAgent: iphoneSafari });
  const iphoneTitle = '홈 화면에 추가하면 앱처럼 쓸 수 있어요';
  const iphoneBanner = (page: Page) =>
    page.getByRole('group', { name: iphoneTitle });
  const iphoneClose = (page: Page) =>
    iphoneBanner(page).getByRole('button', { name: '닫기', exact: true });
  async function open(page: Page) {
    await page.goto('/');
    await home(page);
  }

  test('iPhone 문구만 보이고 설치하기는 없으며 배치가 겹치지 않는다', async ({
    page,
  }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await open(page);
    await expect(iphoneBanner(page)).toBeVisible();
    await expectExactText(iphoneBanner(page).locator('b'), iphoneTitle);
    await expectExactText(
      iphoneBanner(page).locator('p'),
      '공유 메뉴에서 ‘홈 화면에 추가’를 눌러 주세요.',
    );
    // Only the close button; no install button anywhere.
    await expect(iphoneBanner(page).getByRole('button')).toHaveText(['']);
    await expect(page.getByRole('button', { name: '설치하기' })).toHaveCount(0);
    // The positive iPhone screen: not the Android kind.
    await expect(banner(page)).toHaveCount(0);
    await expectPlaced(page, iphoneBanner(page));
    // The install event is still not taken on iPhone.
    expect(await fire(page)).toBe(false);
  });

  test('X로 닫으면 코드로 참가로 포커스가 가고 14일 동안 없다', async ({
    page,
  }) => {
    await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] });
    await open(page);
    const since = await pageNow(page);
    await iphoneClose(page).click();
    await expect(anyBanner(page)).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: '코드로 참가' }),
    ).toBeFocused();
    await expectStoredSince(page, since);
    await reenter(page);
    await expect(anyBanner(page)).toHaveCount(0);
    await open(page);
    await expect(anyBanner(page)).toHaveCount(0);
    for (const [days, visible] of [
      [13, false],
      [15, true],
    ] as const) {
      // Days before the page clock, not the test runner's.
      await page.evaluate(
        ([k, ago]) => localStorage.setItem(k, String(Date.now() - ago)),
        [key, days * day] as const,
      );
      await open(page);
      if (visible) await expect(iphoneBanner(page)).toBeVisible();
      else await expect(anyBanner(page)).toHaveCount(0);
    }
  });

  for (const block of ['read', 'write'] as const)
    test(`저장소 ${block === 'read' ? '읽기' : '쓰기'} 예외에도 X 뒤 그 문서에서는 숨김이 유지되고 새 문서에서는 다시 보인다`, async ({
      page,
    }) => {
      await mockMeeting(
        page,
        { gets: 0, user: '방장', rooms: [room] },
        { block },
      );
      await open(page);
      await expect(iphoneBanner(page)).toBeVisible();
      await iphoneClose(page).click();
      await expect(anyBanner(page)).toHaveCount(0);
      await reenter(page);
      await expect(anyBanner(page)).toHaveCount(0);
      // Storage is still blocked in the new document: nothing kept the close.
      await open(page);
      await expect(iphoneBanner(page)).toBeVisible();
      expect(await stored(page)).toBe(block === 'read' ? 'unreadable' : null);
    });

  for (const [name, setup, reached] of [
    ['navigator.standalone', { iosStandalone: true }, [false, true]],
    ['display-mode', { standalone: true }, [true, false]],
  ] as const)
    test(`홈 화면 앱(${name}만 참)에서는 없다`, async ({ page }) => {
      await mockMeeting(page, { gets: 0, user: '방장', rooms: [room] }, setup);
      await open(page);
      // Reached: exactly the one standalone input is true in the page.
      expect(
        await page.evaluate(() => [
          window.matchMedia('(display-mode: standalone)').matches,
          (navigator as Navigator & { standalone?: boolean }).standalone ===
            true,
        ]),
      ).toEqual(reached);
      await expect(anyBanner(page)).toHaveCount(0);
      await reenter(page);
      await expect(anyBanner(page)).toHaveCount(0);
    });
});

// #46 final review 1: 360 and 430 at 150% zoom are CSS 240 and 287 wide
// (900 / 1.5 = 600 high). A 14-character name makes the title block tall.
const longName = '가나다라마바사아자차카타파하';
// Height cap: the 360 base banner is 95–116px; at 150% zoom the text may
// take a few more lines, but the banner must stay well inside the first
// 600px screen (40%) so the buttons are not pushed under the fixed bottom.
const zoomHeightCap = 240;
for (const width of [240, 287])
  for (const [kind, ua] of [
    ['Android', android],
    ['iPhone Safari', iphoneSafari],
  ] as const)
    test.describe(`150% 확대 CSS 폭 ${width} ${kind}`, () => {
      test.use({ userAgent: ua, viewport: { width, height: 600 } });
      test('제목·설명·버튼이 넘치지 않고 배너가 낮으며 버튼 중앙을 누르면 그 버튼이 잡힌다', async ({
        page,
      }) => {
        await mockMeeting(page, { gets: 0, user: longName, rooms: [room] });
        if (kind === 'Android') await openWithEvent(page);
        else {
          await page.goto('/');
          await home(page);
        }
        const group = anyBanner(page);
        await expect(group).toBeVisible();
        const parts = [
          group.locator('b'),
          group.locator('p'),
          group.getByRole('button', { name: '닫기', exact: true }),
        ];
        const action = group.getByRole('button', {
          name: '설치하기',
          exact: true,
        });
        if (kind === 'Android') parts.push(action);
        else await expect(action).toHaveCount(0);
        for (const part of parts) {
          await expect(part).toBeVisible();
          const [scroll, client] = await part.evaluate((el) => [
            el.scrollWidth,
            el.clientWidth,
          ]);
          expect(scroll).toBeLessThanOrEqual(client);
        }
        const height = await group.evaluate(
          (el) => el.getBoundingClientRect().height,
        );
        // Soft: a red run records the height and every hit together.
        expect.soft(height).toBeLessThanOrEqual(zoomHeightCap);
        await page.evaluate(() => window.scrollTo(0, 0));
        // The buttons' centres at scroll 0 reach the buttons themselves.
        for (const button of parts.slice(2)) {
          const hit = await button.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const at = document.elementFromPoint(
              r.left + r.width / 2,
              r.top + r.height / 2,
            );
            return !!at && el.contains(at);
          });
          expect.soft(hit).toBe(true);
        }
      });
    });
