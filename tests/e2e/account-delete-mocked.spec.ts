import { createECDH, randomBytes } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Room } from '../../lib/meeting';
import type { MeetingSnapshot } from '../../lib/meeting-contract';

// Issue #36 E1·E3·E5·F3, mocked: every /api/meeting answer comes from here,
// so nothing reaches the server's sign-in limit. Real API/D1 flows (wrong PIN,
// another device, a background tab) are in account-delete.spec.ts. PIN is a
// fixed fixture value the mock never checks; requests and inputs are compared
// with it only as booleans.

const PIN = '2968';
const user = 'deleter';
const friend = 'friend';
const frozenTime = '2026-10-04T03:00:00.000Z';
const changedText = '로그인한 계정이 바뀌었어요. 다시 확인해 주세요.';
const wrongPin = '비밀번호를 확인해 주세요.';
const conflict = '다른 친구가 제출 중이에요. 한 번 더 시도해 주세요.';
const masked = '저장하지 못했어요. 다시 시도해 주세요.';
const lost = '연결하지 못했어요. 다시 시도해 주세요.';
const signInAgain = '다시 로그인해 주세요.';
const unconfirmed =
  '탈퇴 결과를 확인하지 못했어요. 다시 로그인해 확인해 주세요.';
const loginTitle = '우리 언제 만날까요?';

function room(id: string, overrides: Partial<Room> = {}): Room {
  return {
    id,
    code: `CODE${id.toUpperCase().padEnd(8, '0')}`.slice(0, 12),
    title: `${id} 모임`,
    start: '2026-10-04',
    end: '2026-10-17',
    size: 3,
    mode: 'all',
    host: user,
    members: [user, friend],
    responses: {},
    stage: 'schedule',
    regions: [],
    votes: {},
    round: 1,
    regionRevision: 0,
    attendees: [],
    date: '',
    confirmations: {},
    links: [],
    emails: {},
    ...overrides,
  };
}
const signedIn = (rooms: Room[] = [room('kept')]): MeetingSnapshot => ({
  user,
  nickname: user,
  rooms,
});

type Answer = { status: number; json?: unknown; body?: string } | 'abort';
type Post = { type: string; account?: unknown; pin?: unknown };
type Api = {
  snapshot: MeetingSnapshot;
  // When set, GET answers this raw JSON text instead of the snapshot.
  getBody?: string;
  gets: number;
  posts: Post[];
  answers: Partial<Record<string, Answer>>;
  holds: Partial<Record<string, Promise<void>>>;
};

// One page's /api/meeting: GET answers the snapshot current when the request
// arrived (then waits on holds.GET), POST records the body and answers its type.
async function mockApi(page: Page, snapshot: MeetingSnapshot) {
  const api: Api = { snapshot, gets: 0, posts: [], answers: {}, holds: {} };
  await page.clock.install({ time: new Date(Date.parse(frozenTime) - 1000) });
  await page.clock.pauseAt(new Date(frozenTime));
  await page.route('**/api/meeting', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      api.gets++;
      const json = api.snapshot;
      const body = api.getBody;
      await api.holds.GET;
      if (body !== undefined)
        return route.fulfill({ contentType: 'application/json', body });
      return route.fulfill({ json });
    }
    const body = request.postDataJSON() as Post;
    api.posts.push(body);
    await api.holds[body.type];
    const answer = api.answers[body.type] ?? {
      status: 400,
      json: { error: '예상하지 않은 저장' },
    };
    if (answer === 'abort') return route.abort();
    if (answer.body !== undefined)
      return route.fulfill({
        status: answer.status,
        contentType: 'application/json',
        body: answer.body,
      });
    return route.fulfill({ status: answer.status, json: answer.json });
  });
  return api;
}

function hold(api: Api, key: string) {
  let release = () => {};
  api.holds[key] = new Promise<void>((resolve) => {
    release = () => {
      delete api.holds[key];
      resolve();
    };
  });
  return () => release();
}

const types = (api: Api) => api.posts.map((post) => post.type);
const deletions = (api: Api) =>
  api.posts.filter((post) => post.type === 'deleteAccount');

// This device's push registration, replaced before the app starts: either an
// existing subscription (logout-style removal is counted) or none yet.
type DeviceOptions = { existing: boolean; p256dh: string; auth: string };
function installDevice(options: DeviceOptions) {
  const control = {
    unsubscribes: 0,
    subscription: null as unknown,
  };
  (window as unknown as { __device: typeof control }).__device = control;
  Object.defineProperty(Notification, 'permission', {
    configurable: true,
    get: () => 'default',
  });
  const make = (key: ArrayBuffer | null) => {
    const subscription = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/e36-mocked',
      expirationTime: null,
      options: { userVisibleOnly: true, applicationServerKey: key },
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/e36-mocked',
        expirationTime: null,
        keys: { p256dh: options.p256dh, auth: options.auth },
      }),
      unsubscribe: () => {
        control.unsubscribes++;
        if (control.subscription === subscription) control.subscription = null;
        return Promise.resolve(true);
      },
    };
    return subscription;
  };
  if (options.existing) control.subscription = make(null);
  const registration = {
    scope: location.origin + '/',
    pushManager: {
      getSubscription: () => Promise.resolve(control.subscription),
      subscribe: (init: { applicationServerKey: Uint8Array }) =>
        Promise.resolve(
          (control.subscription = make(
            new Uint8Array(init.applicationServerKey).buffer,
          )),
        ),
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

function serverKey() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return ecdh.getPublicKey().toString('base64url');
}

async function openApp(page: Page, existing = true) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  await page.addInitScript(installDevice, {
    existing,
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

const unsubscribes = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __device: { unsubscribes: number } }).__device
        .unsubscribes,
  );

async function openAccountSheet(page: Page) {
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('내 계정');
  return dialog;
}
async function openDeleteSheet(page: Page) {
  const dialog = await openAccountSheet(page);
  await dialog.getByRole('button', { name: '회원 탈퇴', exact: true }).click();
  await expect(dialog).toHaveAccessibleName('회원 탈퇴');
  return dialog;
}
const pinOf = (dialog: Locator) =>
  dialog.getByLabel('숫자 4자리 비밀번호', { exact: true });
const submitOf = (dialog: Locator) =>
  dialog.getByRole('button', { name: '탈퇴하기', exact: true });
// Booleans only: a failure must not print the PIN.
const keepsPin = async (dialog: Locator) =>
  expect((await pinOf(dialog).inputValue()) === PIN).toBe(true);

async function expectLoginScreen(page: Page) {
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toContainText(loginTitle);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('아이디', { exact: true })).toHaveValue('');
  await expect(
    page.getByLabel('숫자 4자리 비밀번호', { exact: true }),
  ).toHaveValue('');
}
const toast = (page: Page) => page.locator('output.toast');
const logoutOf = (dialog: Locator) =>
  dialog.getByRole('button', { name: '로그아웃', exact: true });
const rowOf = (dialog: Locator) =>
  dialog.getByRole('button', { name: '회원 탈퇴', exact: true });

// C4·C5 close the sheet with Escape or a real tap on 닫기: a running save
// makes the app's buttons ignore the pointer, but not this one.
const closeWays = ['Escape', '닫기 탭'] as const;
async function closeDeleteSheet(
  page: Page,
  dialog: Locator,
  way: (typeof closeWays)[number],
) {
  if (way === 'Escape') await page.keyboard.press('Escape');
  else await dialog.getByRole('button', { name: '닫기', exact: true }).tap();
  await expect(dialog).toHaveAccessibleName('내 계정');
  await expect(rowOf(dialog)).toBeFocused();
}
// Opened again: the PIN typed before is gone and hidden.
async function expectFreshSheet(page: Page) {
  const dialog = await openDeleteSheet(page);
  await expect(pinOf(dialog)).toHaveValue('');
  await expect(pinOf(dialog)).toHaveAttribute('type', 'password');
}

// E1: the sheet text for the four count inputs (G9·G10). Ended rooms are
// left out of the counts like the home list.
for (const [label, rooms, lines] of [
  ['모임 없음', [], []],
  [
    '방장 위임만',
    [room('handed')],
    [
      '참여 중인 모임 1개에서 나가고 제출한 표가 삭제돼요.',
      '방장인 모임 1개는 가장 먼저 들어온 친구에게 넘어가요.',
    ],
  ],
  [
    '혼자 있는 모임 삭제만',
    [room('alone', { members: [user] })],
    [
      '참여 중인 모임 1개에서 나가고 제출한 표가 삭제돼요.',
      '혼자 있는 모임 1개는 사라져요.',
    ],
  ],
  [
    '위임과 삭제 둘 다',
    [
      room('handed'),
      room('alone', { members: [user] }),
      room('member', { host: friend, members: [friend, user] }),
      room('closed', { stage: 'closed', members: [user] }),
    ],
    [
      '참여 중인 모임 3개에서 나가고 제출한 표가 삭제돼요.',
      '방장인 모임 1개는 가장 먼저 들어온 친구에게 넘어가요.',
      '혼자 있는 모임 1개는 사라져요.',
    ],
  ],
] as const)
  test(`E1 탈퇴 시트(${label})는 정해진 안내와 비밀번호 입력, 가려지지 않은 탈퇴하기를 보인다`, async ({
    page,
  }) => {
    const api = await mockApi(page, signedIn([...rooms]));
    await openApp(page);
    const dialog = await openDeleteSheet(page);
    expect(await dialog.locator(':scope > p').allInnerTexts()).toEqual([
      '탈퇴하면 계정과 닉네임이 바로 지워지고 되돌릴 수 없어요.',
      ...lines,
    ]);
    const pin = pinOf(dialog);
    await expect(pin).toHaveAttribute('type', 'password');
    await expect(pin).toHaveAttribute('inputmode', 'numeric');
    await expect(submitOf(dialog)).toBeDisabled();
    await pin.fill(PIN);
    await expect(submitOf(dialog)).toBeEnabled();
    await expect(submitOf(dialog)).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    expect(api.posts).toEqual([]);
  });

test('E1 탈퇴 시트는 입력칸에 포커스를 두고 Tab·보기 토글·Escape·닫기가 요청 없이 동작한다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  const pin = pinOf(dialog);
  await expect(pin).toBeFocused();
  await expect(pin).toHaveValue('');
  await pin.fill(PIN);
  const toggle = dialog.getByRole('button', {
    name: '비밀번호 보기',
    exact: true,
  });
  await page.keyboard.press('Tab');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(pin).toHaveAttribute('type', 'text');
  await page.keyboard.press('Tab');
  await expect(submitOf(dialog)).toBeFocused();

  // Escape goes back to "내 계정" on the row that opened the sheet.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveAccessibleName('내 계정');
  const row = dialog.getByRole('button', { name: '회원 탈퇴', exact: true });
  await expect(row).toBeFocused();
  // Opened again: empty and hidden.
  await row.press('Enter');
  await expect(dialog).toHaveAccessibleName('회원 탈퇴');
  await expect(pin).toBeFocused();
  await expect(pin).toHaveValue('');
  await expect(pin).toHaveAttribute('type', 'password');
  await pin.fill(PIN);
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(dialog).toHaveAccessibleName('내 계정');
  await expect(row).toBeFocused();
  // Escape on "내 계정" closes everything as before.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '설정', exact: true }),
  ).toBeFocused();
  expect(api.posts).toEqual([]);
  expect(await unsubscribes(page)).toBe(0);
});

test('C1 200이면 이 기기 알림을 풀고 로그인 화면 제목으로 가며 앞서 시작한 조회는 버린다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  // A poll that started before the deletion answers after it.
  const releaseGet = hold(api, 'GET');
  await page.clock.runFor(4000);
  await expect.poll(() => api.gets).toBe(2);
  api.answers.deleteAccount = { status: 200, json: {} };
  await submitOf(dialog).click();
  await expectLoginScreen(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(toast(page)).toHaveText('탈퇴했어요.');
  const late = page.waitForResponse(
    (response) => response.request().method() === 'GET',
  );
  releaseGet();
  await late;
  await page.clock.runFor(32);
  await expectLoginScreen(page);
  await page.clock.runFor(8000);
  expect(api.gets).toBe(2);
  expect(types(api)).toEqual(['deleteAccount']);
  const [sent] = deletions(api);
  expect(sent.account === user && sent.pin === PIN).toBe(true);
  expect(await unsubscribes(page)).toBe(1);
});

test('C3 탈퇴하기 연타와 Enter는 요청을 한 번만 보낸다', async ({ page }) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  const release = hold(api, 'deleteAccount');
  api.answers.deleteAccount = { status: 400, json: { error: wrongPin } };
  await submitOf(dialog).dblclick();
  await expect.poll(() => deletions(api).length).toBe(1);
  await expect(submitOf(dialog)).toBeDisabled();
  await pinOf(dialog).press('Enter');
  release();
  await expect(dialog.getByRole('alert')).toHaveText(wrongPin);
  expect(deletions(api)).toHaveLength(1);
});

// C2·C4: a save already running (turning notifications on) is waited for.
async function startRunningSave(page: Page, api: Api) {
  api.snapshot = { ...signedIn(), pushPublicKey: serverKey() };
  await openApp(page, false);
  const dialog = await openAccountSheet(page);
  const enable = dialog.getByRole('button', { name: '알림 켜기' });
  await expect(enable).toBeEnabled();
  const release = hold(api, 'pushSubscribe');
  api.answers.pushSubscribe = { status: 200, json: {} };
  await enable.click();
  await expect.poll(() => types(api)).toEqual(['pushSubscribe']);
  await expect(page.locator('output.sync-status')).toBeVisible();
  // Buttons ignore the pointer while a save runs; the click event still works.
  await dialog
    .getByRole('button', { name: '회원 탈퇴', exact: true })
    .dispatchEvent('click');
  await expect(dialog).toHaveAccessibleName('회원 탈퇴');
  await pinOf(dialog).fill(PIN);
  await pinOf(dialog).press('Enter');
  return { dialog, release };
}

test('C2 저장 중에 제출하면 그 저장이 끝난 뒤 탈퇴 요청을 한 번 보낸다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  const { release } = await startRunningSave(page, api);
  await page.clock.runFor(1000);
  expect(types(api)).toEqual(['pushSubscribe']);
  api.answers.deleteAccount = { status: 200, json: {} };
  release();
  await expectLoginScreen(page);
  await expect(toast(page)).toHaveText('탈퇴했어요.');
  expect(types(api)).toEqual(['pushSubscribe', 'deleteAccount']);
  expect(await unsubscribes(page)).toBe(1);
});

for (const way of closeWays)
  test(`C4 저장을 기다리는 동안 ${way}로 닫으면 탈퇴 요청을 보내지 않고 PIN을 버린다`, async ({
    page,
  }) => {
    const api = await mockApi(page, signedIn());
    const { dialog, release } = await startRunningSave(page, api);
    await closeDeleteSheet(page, dialog, way);
    // Reserved until the save ends: logging out waits too.
    await expect(logoutOf(dialog)).toBeDisabled();
    release();
    await expect(page.locator('output.sync-status')).toHaveCount(0);
    await page.clock.runFor(1000);
    expect(types(api)).toEqual(['pushSubscribe']);
    await expect(dialog).toHaveAccessibleName('내 계정');
    await expect(toast(page)).toHaveCount(0);
    await expect(logoutOf(dialog)).toBeEnabled();
    expect(await unsubscribes(page)).toBe(0);
    await page.keyboard.press('Escape');
    await expectFreshSheet(page);
  });

for (const way of closeWays)
  test(`C5 보낸 뒤 ${way}로 닫으면 요청은 그대로 끝나고 오류는 토스트로 보인다`, async ({
    page,
  }) => {
    const api = await mockApi(page, signedIn());
    await openApp(page);
    const dialog = await openDeleteSheet(page);
    await pinOf(dialog).fill(PIN);
    const release = hold(api, 'deleteAccount');
    api.answers.deleteAccount = { status: 400, json: { error: wrongPin } };
    await submitOf(dialog).click();
    await expect.poll(() => deletions(api).length).toBe(1);
    await closeDeleteSheet(page, dialog, way);
    await expect(logoutOf(dialog)).toBeDisabled();
    release();
    await expect(toast(page)).toHaveText(wrongPin);
    await expect(dialog).toHaveAccessibleName('내 계정');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expect(logoutOf(dialog)).toBeEnabled();
    expect(types(api)).toEqual(['deleteAccount']);
    expect(await unsubscribes(page)).toBe(0);
    await page.keyboard.press('Escape');
    await expectFreshSheet(page);
  });

// G11 after C5: the sheet was closed completely before the 200 arrived.
test('C5→C1 시트를 모두 닫은 뒤 성공해도 로그인 화면 제목으로 포커스가 간다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  const release = hold(api, 'deleteAccount');
  api.answers.deleteAccount = { status: 200, json: {} };
  await submitOf(dialog).click();
  await expect.poll(() => deletions(api).length).toBe(1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '설정', exact: true }),
  ).toBeFocused();
  release();
  await expectLoginScreen(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(toast(page)).toHaveText('탈퇴했어요.');
  expect(await unsubscribes(page)).toBe(1);
});

// F3 retry (review 7): the same sheet resubmits the kept PIN, now answered
// 200, with no further check GET.
async function retrySucceeds(page: Page, api: Api, dialog: Locator) {
  const gets = api.gets;
  api.answers.deleteAccount = { status: 200, json: {} };
  await submitOf(dialog).click();
  await expectLoginScreen(page);
  await expect(toast(page)).toHaveText('탈퇴했어요.');
  expect(deletions(api)).toHaveLength(2);
  expect(api.gets).toBe(gets);
  expect(await unsubscribes(page)).toBe(1);
}

// C6 (F3 400): the sheet keeps the PIN and shows the server's text.
for (const message of [
  wrongPin,
  '아이디는 1~20자, 비밀번호는 숫자 4자리로 입력해 주세요.',
  '시도가 너무 많아요. 15분 후 다시 시도해 주세요.',
])
  test(`C6 400 "${message}"은 시트에 문구를 보이고 입력값과 포커스를 입력칸에 둔다`, async ({
    page,
  }) => {
    const api = await mockApi(page, signedIn());
    await openApp(page);
    const dialog = await openDeleteSheet(page);
    await pinOf(dialog).fill(PIN);
    api.answers.deleteAccount = { status: 400, json: { error: message } };
    await submitOf(dialog).click();
    await expect(dialog.getByRole('alert')).toHaveText(message);
    await expect(dialog).toHaveAccessibleName('회원 탈퇴');
    await expect(pinOf(dialog)).toBeFocused();
    await keepsPin(dialog);
    await expect(toast(page)).toHaveCount(0);
    expect(api.gets).toBe(1);
    expect(deletions(api)).toHaveLength(1);
    expect(await unsubscribes(page)).toBe(0);
    await retrySucceeds(page, api, dialog);
  });

test('C7 서버가 계정이 바뀌었다고 거절하면 시트를 닫고 안내한다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  api.answers.deleteAccount = { status: 400, json: { error: changedText } };
  await submitOf(dialog).click();
  await expect(toast(page)).toHaveText(changedText);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    `${user}님`,
  );
  expect(api.gets).toBe(1);
  expect(await unsubscribes(page)).toBe(0);
});

// §4 as corrected after review (high 1): the owner is the account on screen
// when the sheet opens. A poll that shows another account closes the sheet
// and drops the typed PIN and its visibility without any request.
test('C7 시트를 연 뒤 폴링이 다른 계정을 보이면 입력한 PIN과 보기 상태를 버리고 시트를 닫는다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  await dialog
    .getByRole('button', { name: '비밀번호 보기', exact: true })
    .click();
  await expect(pinOf(dialog)).toHaveAttribute('type', 'text');
  api.snapshot = { user: friend, nickname: friend, rooms: [] };
  await page.clock.runFor(4000);
  await expect(toast(page)).toHaveText(changedText);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    `${friend}님`,
  );
  await expectFreshSheet(page);
  expect(api.posts).toEqual([]);
  expect(await unsubscribes(page)).toBe(0);
});

test('C7 시트를 연 뒤 폴링이 익명이면 PIN을 버리고 요청 없이 로그인 화면으로 간다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  api.snapshot = { user: '', rooms: [] };
  await page.clock.runFor(4000);
  await expectLoginScreen(page);
  await expect(toast(page)).toHaveCount(0);
  expect(api.posts).toEqual([]);
  expect(await unsubscribes(page)).toBe(0);
});

// C8 (F3 409 and a masked 400): one check GET decides.
for (const [label, answer, message] of [
  ['409', { status: 409, json: { error: conflict } }, conflict],
  ['가린 400', { status: 400, json: { error: masked } }, masked],
] as const)
  test(`C8 ${label}는 확인 조회가 같은 계정이면 목록을 갱신하고 시트에 오류를 보인다`, async ({
    page,
  }) => {
    const api = await mockApi(
      page,
      signedIn([room('kept'), room('left', { host: friend })]),
    );
    await openApp(page);
    await expect(page.getByText('left 모임')).toBeVisible();
    const dialog = await openDeleteSheet(page);
    await pinOf(dialog).fill(PIN);
    api.snapshot = signedIn([room('kept')]);
    api.answers.deleteAccount = answer;
    await submitOf(dialog).click();
    await expect(dialog.getByRole('alert')).toHaveText(message);
    await expect(pinOf(dialog)).toBeFocused();
    await keepsPin(dialog);
    expect(api.gets).toBe(2);
    // The list behind the sheet follows the check GET.
    await expect(page.getByText('left 모임')).toHaveCount(0);
    await expect(page.getByText('kept 모임')).toBeVisible();
    await expect(toast(page)).toHaveCount(0);
    expect(await unsubscribes(page)).toBe(0);
    await retrySucceeds(page, api, dialog);
  });

// Final review mid 1: a room opened and left keeps its id as the active room.
// When the deletion's cleanup took that room before a later room failed, the
// same account's check GET leaves it out; the 회원 탈퇴 sheet (an account
// sheet) stays with its PIN, focus and retry.
for (const [label, answer, message] of [
  ['409', { status: 409, json: { error: conflict } }, conflict],
  ['가린 400', { status: 400, json: { error: masked } }, masked],
] as const)
  test(`C8 ${label} 뒤 확인 조회에서 방금 들어갔던 모임이 빠져도 탈퇴 시트와 입력·포커스를 지키고 다시 시도할 수 있다`, async ({
    page,
  }) => {
    const api = await mockApi(
      page,
      signedIn([room('visited', { host: friend }), room('kept')]),
    );
    await openApp(page);
    await page.getByRole('button', { name: /visited 모임/ }).click();
    await expect(page.locator('header b')).toHaveText('visited 모임');
    await page
      .getByRole('button', { name: '내 모임으로', exact: true })
      .click();
    await expect(page.locator('main h1')).toContainText(`${user}님`);
    const dialog = await openDeleteSheet(page);
    await pinOf(dialog).fill(PIN);
    const gets = api.gets;
    api.snapshot = signedIn([room('kept')]);
    api.answers.deleteAccount = answer;
    await submitOf(dialog).click();
    await expect(dialog.getByRole('alert')).toHaveText(message);
    await expect(dialog).toHaveAccessibleName('회원 탈퇴');
    await expect(pinOf(dialog)).toBeFocused();
    await keepsPin(dialog);
    expect(api.gets).toBe(gets + 1);
    await expect(page.getByText('visited 모임')).toHaveCount(0);
    await expect(page.getByText('kept 모임')).toBeVisible();
    await expect(toast(page)).toHaveCount(0);
    expect(await unsubscribes(page)).toBe(0);
    await retrySucceeds(page, api, dialog);
  });

// Final review mid 2: the page still reads the visited room's schedule
// answers and votes on the home screen, so a check GET whose room is broken
// inside (a number for a member's answers) decides nothing and leaves the
// account, list, sheet and push as they were.
test('C8 확인 조회에서 방금 들어갔던 모임의 일정 응답이 손상됐으면 시트에 오류를 보이고 계정·목록·알림을 그대로 둔다', async ({
  page,
}) => {
  const api = await mockApi(
    page,
    signedIn([room('visited', { host: friend }), room('kept')]),
  );
  await openApp(page);
  await page.getByRole('button', { name: /visited 모임/ }).click();
  await expect(page.locator('header b')).toHaveText('visited 모임');
  await page.getByRole('button', { name: '내 모임으로', exact: true }).click();
  await expect(page.locator('main h1')).toContainText(`${user}님`);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  const gets = api.gets;
  const broken = room('visited', { host: friend });
  (broken.responses as Record<string, unknown>)[friend] = 7;
  api.snapshot = signedIn([broken, room('changed')]);
  api.answers.deleteAccount = { status: 409, json: { error: conflict } };
  await submitOf(dialog).click();
  await expect(dialog.getByRole('alert')).toHaveText(conflict);
  await expect(pinOf(dialog)).toBeFocused();
  await keepsPin(dialog);
  expect(api.gets).toBe(gets + 1);
  // Behind the sheet: the list from before the check GET.
  await expect(page.getByText('kept 모임')).toBeVisible();
  await expect(page.getByText('changed 모임')).toHaveCount(0);
  await expect(page.locator('main h1')).toContainText(`${user}님`);
  await expect(toast(page)).toHaveCount(0);
  expect(await unsubscribes(page)).toBe(0);
  await retrySucceeds(page, api, dialog);
});

// r2 Spec 2 controls: an empty list, and a stored room that leaves out the
// optional fields, are usable answers, so the check GET applies them.
function legacyRoom() {
  const legacy: Partial<Room> = room('legacy');
  for (const key of [
    'regionRevision',
    'date',
    'confirmations',
    'memberNames',
    'region',
    'tied',
    'demo',
  ] as const)
    delete legacy[key];
  return legacy as Room;
}
for (const [label, rooms, shown] of [
  ['선택 필드를 생략한 모임', () => [legacyRoom()], 1],
  ['빈 목록', () => [], 0],
] as const)
  test(`C8 확인 조회가 같은 계정의 ${label}이면 목록에 적용한다`, async ({
    page,
  }) => {
    const api = await mockApi(page, signedIn());
    await openApp(page);
    const dialog = await openDeleteSheet(page);
    await pinOf(dialog).fill(PIN);
    api.snapshot = signedIn(rooms());
    api.answers.deleteAccount = { status: 409, json: { error: conflict } };
    await submitOf(dialog).click();
    await expect(dialog.getByRole('alert')).toHaveText(conflict);
    await keepsPin(dialog);
    await expect(page.getByText('kept 모임')).toHaveCount(0);
    await expect(page.getByText('legacy 모임')).toHaveCount(shown);
    await expect(page.locator('main h1')).toContainText(`${user}님`);
    await expect(toast(page)).toHaveCount(0);
    expect(api.gets).toBe(2);
    expect(await unsubscribes(page)).toBe(0);
  });

test('C8 409 뒤 확인 조회가 익명이면 로그인 화면으로 가고 다시 로그인을 안내한다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  api.snapshot = { user: '', rooms: [] };
  api.answers.deleteAccount = { status: 409, json: { error: conflict } };
  await submitOf(dialog).click();
  await expectLoginScreen(page);
  await expect(toast(page)).toHaveText(signInAgain);
  expect(api.gets).toBe(2);
  expect(await unsubscribes(page)).toBe(0);
});

// C9 (F3 lost answer, unreadable body, 503): the result is unknown.
test('C9 응답이 끊기고 확인 조회가 같은 계정이면 시트에 연결 오류를 보이고 입력값을 둔다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  api.answers.deleteAccount = 'abort';
  await submitOf(dialog).click();
  await expect(dialog.getByRole('alert')).toHaveText(lost);
  await keepsPin(dialog);
  await expect(toast(page)).toHaveCount(0);
  expect(api.gets).toBe(2);
  expect(await unsubscribes(page)).toBe(0);
  await retrySucceeds(page, api, dialog);
});

// F3 (review 4): a 200 whose body is not the contract's object is an unknown
// result, so one check GET decides; it never signs out on its own.
for (const [label, body] of [
  ['null', 'null'],
  ['배열', '[]'],
  ['오류 객체', '{"error":"x"}'],
  // Other requests' success bodies (r2 Spec 1): only {} means deleted.
  ['다른 요청의 room 응답', '{"room":null}'],
  ['로그인 응답', JSON.stringify(signedIn())],
] as const)
  test(`F3 200 본문이 ${label}이면 확인 조회가 같은 계정일 때 시트에 연결 오류를 보이고 알림을 풀지 않는다`, async ({
    page,
  }) => {
    const api = await mockApi(page, signedIn());
    await openApp(page);
    const dialog = await openDeleteSheet(page);
    await pinOf(dialog).fill(PIN);
    api.answers.deleteAccount = { status: 200, body };
    await submitOf(dialog).click();
    await expect(dialog.getByRole('alert')).toHaveText(lost);
    await keepsPin(dialog);
    await expect(toast(page)).toHaveCount(0);
    expect(api.gets).toBe(2);
    expect(await unsubscribes(page)).toBe(0);
    await retrySucceeds(page, api, dialog);
  });

// F3 (review 4): a check GET that is not a snapshot decides nothing: the
// error stays on the sheet and the account, list and push stay as they were.
for (const [label, body] of [
  ['null', 'null'],
  ['빈 객체', '{}'],
  ['목록 없는 계정', JSON.stringify({ user })],
  // Rooms the screen cannot use (r2 Spec 2).
  ['모임 null', JSON.stringify({ user, nickname: user, rooms: [null] })],
  ['빈 모임', JSON.stringify({ user, nickname: user, rooms: [{}] })],
] as const)
  test(`F3 확인 조회 본문이 ${label}이면 시트에 오류를 보이고 계정·목록·알림을 그대로 둔다`, async ({
    page,
  }) => {
    const api = await mockApi(page, signedIn());
    await openApp(page);
    const dialog = await openDeleteSheet(page);
    await pinOf(dialog).fill(PIN);
    api.getBody = body;
    api.answers.deleteAccount = { status: 409, json: { error: conflict } };
    await submitOf(dialog).click();
    await expect(dialog.getByRole('alert')).toHaveText(conflict);
    await keepsPin(dialog);
    expect(api.gets).toBe(2);
    // Behind the sheet: the same account and list.
    await expect(page.getByText('kept 모임')).toBeVisible();
    await expect(page.locator('main h1')).toContainText(`${user}님`);
    await expect(toast(page)).toHaveCount(0);
    expect(await unsubscribes(page)).toBe(0);
    await retrySucceeds(page, api, dialog);
  });

test('C9 본문을 읽지 못하고 확인 조회가 익명이면 결과를 확인하지 못했다고 안내한다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  api.snapshot = { user: '', rooms: [] };
  api.answers.deleteAccount = { status: 200, body: '{' };
  await submitOf(dialog).click();
  await expectLoginScreen(page);
  await expect(toast(page)).toHaveText(unconfirmed);
  expect(api.gets).toBe(2);
  expect(await unsubscribes(page)).toBe(0);
});

test('C9 503 뒤 확인 조회가 다른 계정이면 시트를 닫고 계정이 바뀌었다고 안내한다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  api.snapshot = { user: friend, nickname: friend, rooms: [] };
  api.answers.deleteAccount = { status: 503, json: { error: 'down' } };
  await submitOf(dialog).click();
  await expect(toast(page)).toHaveText(changedText);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    `${friend}님`,
  );
  expect(api.gets).toBe(2);
  expect(await unsubscribes(page)).toBe(0);
});

test('C10 401이면 확인 조회 없이 로그인 화면으로 가고 다시 로그인을 안내한다', async ({
  page,
}) => {
  const api = await mockApi(page, signedIn());
  await openApp(page);
  const dialog = await openDeleteSheet(page);
  await pinOf(dialog).fill(PIN);
  api.answers.deleteAccount = { status: 401, json: { error: signInAgain } };
  await submitOf(dialog).click();
  await expectLoginScreen(page);
  await expect(toast(page)).toHaveText(signInAgain);
  expect(api.gets).toBe(1);
  expect(await unsubscribes(page)).toBe(0);
});

// E5: a link whose author left the account can be deleted by the host only.
for (const host of [user, friend])
  test(`E5 작성자가 없는 링크의 삭제 버튼은 방장에게만 보인다(${host === user ? '방장' : '구성원'})`, async ({
    page,
  }) => {
    const final = room('final', {
      host,
      members: [host, host === user ? friend : user],
      stage: 'final',
      region: '연남',
      date: '2026-10-05|점심',
      links: [
        {
          id: 'orphan',
          url: 'https://example.com/orphan',
          name: '작성자 없는 장소',
          category: 'food',
        },
      ],
    });
    await mockApi(page, signedIn([final]));
    await openApp(page);
    await page.getByText('final 모임').click();
    await expect(page.getByText('작성자 없는 장소')).toBeVisible();
    await expect(
      page.getByRole('button', { name: '링크 삭제', exact: true }),
    ).toHaveCount(host === user ? 1 : 0);
  });
