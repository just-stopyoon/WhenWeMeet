import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  action,
  createRoom,
  type MeetingRequest,
  type TestAccount,
} from '../support/fixtures';

// Issue #36 E2·E4 (C1·C12) on the real API and D1. It runs in its own
// Playwright bundle (scripts/test-all.mjs) because the shared-IP sign-in limit
// (50 per 15 minutes) is almost used up by the main bundle. Sign-in attempts
// per run of this test: sign-up A, log-in A (second device), sign-up B, wrong
// PIN, right PIN = 5. PINs are fixed fixture values, compared only as
// booleans; the shared `accounts` fixture is not used (nothing deletes it).

const PIN = { a: '6203', aWrong: '8517', b: '7340' } as const;
const wrongPin = '비밀번호를 확인해 주세요.';
const loginTitle = '우리 언제 만날까요?';

// Letters only, so a name never holds four digits.
const accountName = (prefix: string) =>
  prefix +
  randomUUID()
    .replaceAll('-', '')
    .slice(0, 12)
    .replace(/[0-9]/g, (digit) => 'ghijklmnop'[Number(digit)]!);

async function enter(
  playwright: (typeof import('@playwright/test'))['request'],
  baseURL: string,
  body: Extract<MeetingRequest, { type: 'signup' | 'login' }>,
): Promise<TestAccount> {
  const request = await playwright.newContext({
    baseURL,
    extraHTTPHeaders: { Origin: new URL(baseURL).origin },
  });
  const response = await request.post('/api/meeting', { data: body });
  expect(response.status(), `${body.type} failed`).toBe(200);
  return {
    name: body.name,
    pin: body.pin,
    request,
    storageState: await request.storageState(),
  };
}

// This device's existing push subscription; its removal is counted.
function installDevice() {
  const control = { unsubscribes: 0 };
  (window as unknown as { __device: typeof control }).__device = control;
  Object.defineProperty(Notification, 'permission', {
    configurable: true,
    get: () => 'default',
  });
  let subscription: object | null = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/e36-real',
    expirationTime: null,
    options: { userVisibleOnly: true, applicationServerKey: null },
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/e36-real',
    }),
    unsubscribe: () => {
      control.unsubscribes++;
      subscription = null;
      return Promise.resolve(true);
    },
  };
  const registration = {
    scope: location.origin + '/',
    pushManager: {
      getSubscription: () => Promise.resolve(subscription),
      subscribe: () => Promise.reject(new Error('not in this test')),
    },
  };
  const container = navigator.serviceWorker;
  Object.defineProperty(container, 'ready', {
    configurable: true,
    get: () => Promise.resolve(registration),
  });
  container.getRegistration = () =>
    Promise.resolve(registration as unknown as ServiceWorkerRegistration);
  container.register = () =>
    Promise.resolve(registration as unknown as ServiceWorkerRegistration);
}
const unsubscribes = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __device: { unsubscribes: number } }).__device
        .unsubscribes,
  );

// The home heading greets the nickname given at sign-up.
async function signedInPage(
  context: BrowserContext,
  account: TestAccount,
  nickname: string,
) {
  await context.addCookies(account.storageState.cookies);
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    `${nickname}님`,
  );
  return page;
}
// The home heading also ends with loginTitle, so the empty ID field decides.
async function loginScreen(page: Page) {
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    loginTitle,
    { timeout: 15_000 },
  );
  const id = page.getByLabel('아이디', { exact: true });
  await expect(id).toBeVisible();
  await expect(id).toHaveValue('');
}

test('E2·E4 틀린 PIN은 그대로 두고, 맞는 PIN의 탈퇴는 이 기기·다른 기기·배경 탭과 남은 친구 화면에 반영된다', async ({
  browser,
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000);
  if (!baseURL) throw new Error('Test baseURL is required.');
  const aNick = accountName('na');
  const a = await enter(playwright.request, baseURL, {
    type: 'signup',
    name: accountName('ea'),
    nickname: aNick,
    pin: PIN.a,
  });
  const aOther = await enter(playwright.request, baseURL, {
    type: 'login',
    name: a.name,
    pin: PIN.a,
  });
  const bNick = accountName('nb');
  const b = await enter(playwright.request, baseURL, {
    type: 'signup',
    name: accountName('eb'),
    nickname: bNick,
    pin: PIN.b,
  });
  const meeting = await createRoom(a);
  await action(b, { type: 'join', code: meeting.code });

  const { viewport, isMobile, hasTouch } = test.info().project.use;
  const contextOf = () =>
    browser.newContext({ baseURL, viewport, isMobile, hasTouch });
  const deviceA = await contextOf();
  const deviceA2 = await contextOf();
  const deviceB = await contextOf();
  try {
    await deviceA.addInitScript(installDevice);
    const page = await signedInPage(deviceA, a, aNick);
    const background = await deviceA.newPage();
    await background.goto('/');
    await expect(background.getByRole('heading', { level: 1 })).toBeVisible();
    await background.evaluate(() =>
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      }),
    );
    const other = await signedInPage(deviceA2, aOther, aNick);
    const friend = await signedInPage(deviceB, b, bNick);
    await friend.getByRole('heading', { name: meeting.title }).click();
    await expect(friend.getByText('2명 입장 · 총 3명')).toBeVisible();

    // E2: a wrong PIN keeps the session, the PIN and this device's push.
    await page.getByRole('button', { name: '설정', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog
      .getByRole('button', { name: '회원 탈퇴', exact: true })
      .click();
    await expect(dialog).toHaveAccessibleName('회원 탈퇴');
    const pin = dialog.getByLabel('숫자 4자리 비밀번호', { exact: true });
    await pin.fill(PIN.aWrong);
    const submit = dialog.getByRole('button', {
      name: '탈퇴하기',
      exact: true,
    });
    await submit.click();
    await expect(dialog.getByRole('alert')).toHaveText(wrongPin);
    await expect(pin).toBeFocused();
    expect((await pin.inputValue()) === PIN.aWrong).toBe(true);
    expect(await unsubscribes(page)).toBe(0);
    const still = await a.request.get('/api/meeting');
    expect(((await still.json()) as { user: string }).user).toBe(a.name);

    // C1: the right PIN signs this device out with the success toast.
    await pin.fill(PIN.a);
    await submit.click();
    await loginScreen(page);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(page.locator('output.toast')).toHaveText('탈퇴했어요.');
    expect(await unsubscribes(page)).toBe(1);

    // C12: the other device on its next poll; no success toast there.
    await loginScreen(other);
    await expect(other.locator('output.toast')).toHaveCount(0);
    // The friend's room keeps going without the deleted member.
    await expect(friend.getByText('1명 입장 · 총 3명')).toBeVisible({
      timeout: 15_000,
    });
    const left = await b.request.get('/api/meeting');
    const [room] = (
      (await left.json()) as {
        rooms: { id: string; host: string; members: string[] }[];
      }
    ).rooms.filter((r) => r.id === meeting.id);
    expect([room?.host, room?.members]).toEqual([b.name, [b.name]]);

    // A background tab waits until it is back, then its first poll decides.
    await expect(background.getByRole('heading', { level: 1 })).toContainText(
      `${aNick}님`,
    );
    await background.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await loginScreen(background);
  } finally {
    await Promise.all([deviceA, deviceA2, deviceB].map((c) => c.close()));
    await Promise.all([a, aOther, b].map((x) => x.request.dispose()));
  }
});
