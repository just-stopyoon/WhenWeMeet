import { expect, test, type Page, type Route } from '@playwright/test';
import type { Room } from '../../lib/meeting';
import type {
  MeetingRequest,
  MeetingSnapshot,
} from '../../lib/meeting-contract';

// Explicit snapshots isolate client synchronization. Existing API/D1 tests
// verify persistence; no production reducer produces these mock responses.
const user = '방장';
const frozenTime = '2026-10-05T03:00:00.000Z';

function roomSnapshot(overrides: Partial<Room> = {}): Room {
  return {
    id: 'sync-room',
    code: 'SYNC00000001',
    title: '동기화 회귀 모임',
    start: '2026-10-05',
    end: '2026-10-18',
    size: 2,
    mode: 'all',
    host: user,
    members: [user, '친구'],
    responses: {
      [user]: ['2026-10-06|점심'],
      친구: ['2026-10-06|점심'],
    },
    stage: 'region',
    regions: ['연남', '문래'],
    votes: {},
    round: 1,
    regionRevision: 2,
    attendees: [user, '친구'],
    date: '2026-10-06|점심',
    confirmations: {},
    links: [],
    emails: {},
    ...overrides,
  };
}

async function pauseBeforeLoad(page: Page) {
  await page.clock.install({ time: new Date(Date.parse(frozenTime) - 1000) });
  await page.clock.pauseAt(new Date(frozenTime));
}

async function openRoom(page: Page, room: Room) {
  await page.goto('/');
  await page
    .getByRole('button')
    .filter({
      has: page.getByRole('heading', { name: room.title, exact: true }),
    })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

async function advanceToPoll(page: Page, milliseconds = 4000) {
  const received = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/meeting' &&
      response.request().method() === 'GET',
  );
  await page.clock.runFor(milliseconds);
  const response = await received;
  expect(response.status()).toBe(200);
  expect(await response.finished()).toBeNull();
}

async function submitAndWait(
  page: Page,
  submit: () => Promise<unknown>,
  payload: MeetingRequest,
  status: number,
) {
  const received = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/meeting' &&
      response.request().method() === 'POST',
  );
  await submit();
  const response = await received;
  expect(response.request().postDataJSON()).toEqual(payload);
  expect(response.status()).toBe(status);
  expect(await response.finished()).toBeNull();
  await expect(page.locator('.app-shell')).toHaveAttribute(
    'aria-busy',
    'false',
  );
}

test('입력 재렌더는 초기 GET을 반복하거나 4초 폴링 주기를 늦추지 않는다', async ({
  page,
}) => {
  const room = roomSnapshot();
  let gets = 0;
  const posts: unknown[] = [];
  await pauseBeforeLoad(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      await route.fulfill({
        status: 400,
        json: { error: '예상하지 않은 저장' },
      });
      return;
    }
    gets++;
    await route.fulfill({ json: { user, rooms: [room] } });
  });
  await openRoom(page, room);
  await page
    .getByRole('button', { name: '다른 지역 추가하기', exact: true })
    .click();
  const input = page
    .getByRole('dialog')
    .getByLabel('지역 이름', { exact: true });
  expect(gets).toBe(1);

  await page.clock.runFor(2000);
  await input.fill('작성 중');
  await expect(input).toHaveValue('작성 중');
  expect(gets).toBe(1);
  await page.clock.runFor(1999);
  await input.fill('작성 중인 지역');
  await expect(input).toHaveValue('작성 중인 지역');
  expect(gets).toBe(1);
  await advanceToPoll(page, 1);
  expect(gets).toBe(2);
  await expect(input).toHaveValue('작성 중인 지역');

  await page.clock.runFor(3999);
  await input.fill('입력은 계속 보존');
  expect(gets).toBe(2);
  await advanceToPoll(page, 1);
  expect(gets).toBe(3);
  await expect(input).toHaveValue('입력은 계속 보존');
  expect(posts).toEqual([]);
});

test('지연 POST 중에는 추가 POST와 폴링을 막고 실패 후 재시도와 폴링을 재개한다', async ({
  page,
}) => {
  const initial = roomSnapshot({
    stage: 'confirm',
    confirmations: { 친구: true },
    attendees: ['친구'],
  });
  const saved = roomSnapshot({
    confirmations: { [user]: true, 친구: true },
  });
  let current = initial;
  let gets = 0;
  const posts: unknown[] = [];
  const held: Route[] = [];
  await pauseBeforeLoad(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      gets++;
      await route.fulfill({ json: { user, rooms: [current] } });
      return;
    }
    posts.push(route.request().postDataJSON());
    if (posts.length === 1) held.push(route);
    else {
      current = saved;
      await route.fulfill({ json: { room: saved } });
    }
  });
  await openRoom(page, initial);
  const yes = page.getByRole('button', { name: '갈 수 있어요', exact: true });
  const no = page.getByRole('button', { name: '이번엔 어려워요', exact: true });
  const payload: MeetingRequest = {
    type: 'confirm',
    roomId: initial.id,
    value: true,
    regionRevision: 2,
  };
  await yes.click();
  await expect.poll(() => held.length).toBe(1);
  await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'true');
  await expect(no).toBeEnabled();
  // Reach the real event handler despite the saving overlay's pointer guard,
  // so this checks the hook's pending guard rather than CSS alone.
  await no.evaluate((button) => {
    if (!(button instanceof HTMLButtonElement))
      throw new Error('Expected a button.');
    button.click();
    button.click();
  });
  // The initial GET's 30-second timeout must never cancel a normal POST.
  await page.clock.runFor(31_000);
  expect(posts).toEqual([payload]);
  expect(gets).toBe(1);
  await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'true');

  const failed = page.waitForResponse(
    (response) => response.request() === held[0].request(),
  );
  await held[0].fulfill({
    status: 400,
    json: { error: '잠시 후 다시 제출해 주세요.' },
  });
  expect(await (await failed).finished()).toBeNull();
  await expect(page.locator('.app-shell')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await expect(page.getByRole('status')).toHaveText(
    '잠시 후 다시 제출해 주세요.',
  );
  await expect(
    page.getByRole('heading', { name: '이날, 함께할 수 있나요?' }),
  ).toBeVisible();
  await expect(yes).toHaveAttribute('aria-pressed', 'false');

  await submitAndWait(page, () => yes.click(), payload, 200);
  expect(posts).toEqual([payload, payload]);
  await expect(
    page.getByRole('heading', { name: '어디에서 만날까요?' }),
  ).toBeVisible();
  await advanceToPoll(page);
  expect(gets).toBe(2);
  await expect(
    page.getByRole('heading', { name: '어디에서 만날까요?' }),
  ).toBeVisible();
});

test('로그인과 로그아웃 실패는 기존 세션을 유지하고 성공한 재시도에만 세션을 교체한다', async ({
  page,
}) => {
  const room = roomSnapshot();
  let snapshot: MeetingSnapshot = { user: '', rooms: [] };
  let gets = 0;
  const posts: unknown[] = [];
  const login: MeetingRequest = { type: 'login', name: user, pin: '1234' };
  const logout: MeetingRequest = { type: 'logout' };
  await pauseBeforeLoad(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      gets++;
      await route.fulfill({ json: snapshot });
      return;
    }
    posts.push(route.request().postDataJSON());
    if (posts.length === 1)
      await route.fulfill({
        status: 400,
        json: { error: '로그인을 다시 시도해 주세요.' },
      });
    else if (posts.length === 2) {
      snapshot = { user, rooms: [room] };
      await route.fulfill({ json: snapshot });
    } else if (posts.length === 3)
      await route.fulfill({
        status: 400,
        json: { error: '로그아웃을 다시 시도해 주세요.' },
      });
    else if (posts.length === 4) {
      snapshot = { user: '', rooms: [] };
      await route.fulfill({ json: {} });
    } else
      await route.fulfill({
        status: 400,
        json: { error: '예상하지 않은 저장' },
      });
  });
  await page.goto('/');
  const nickname = page.getByLabel('아이디', { exact: true });
  const pin = page.getByLabel('숫자 4자리 비밀번호', { exact: true });
  const start = page.getByRole('button', { name: '로그인', exact: true });
  await nickname.fill(user);
  await pin.fill('1234');
  await submitAndWait(page, () => start.click(), login, 400);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '우리 언제 만날까요?',
  );
  await expect(nickname).toHaveValue(user);
  await expect(pin).toHaveValue('1234');
  await page.clock.runFor(8000);
  expect(gets).toBe(1);

  await submitAndWait(page, () => start.click(), login, 200);
  const roomCard = page.getByRole('button').filter({
    has: page.getByRole('heading', { name: room.title, exact: true }),
  });
  await expect(roomCard).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    `${user}님`,
  );
  await advanceToPoll(page);
  expect(gets).toBe(2);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '내 계정', exact: true });
  const signOut = dialog.getByRole('button', {
    name: '로그아웃',
    exact: true,
  });
  await submitAndWait(page, () => signOut.click(), logout, 400);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`${user}님으로 이용 중이에요.`);
  await expect(dialog.getByRole('alert')).toHaveText(
    '로그아웃을 다시 시도해 주세요.',
  );
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(roomCard).toBeVisible();
  await advanceToPoll(page);
  expect(gets).toBe(3);

  await page.getByRole('button', { name: '설정', exact: true }).click();
  await submitAndWait(page, () => signOut.click(), logout, 200);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '우리 언제 만날까요?',
  );
  await expect(roomCard).toHaveCount(0);
  await expect(pin).toHaveValue('');
  await page.clock.runFor(8000);
  expect(gets).toBe(3);
  expect(posts).toEqual([login, login, logout, logout]);
});

test('인증된 초대 진입은 초기 GET 시작 시 캡처한 코드를 응답 이후에도 사용한다', async ({
  page,
}) => {
  const held: Route[] = [];
  const posts: unknown[] = [];
  await pauseBeforeLoad(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') held.push(route);
    else {
      posts.push(route.request().postDataJSON());
      await route.fulfill({
        status: 400,
        json: { error: '예상하지 않은 저장' },
      });
    }
  });
  await page.goto('/?join=abc123def456');
  await expect.poll(() => held.length).toBe(1);
  await page.evaluate(() => {
    window.history.replaceState(null, '', '/?join=changed00000');
  });
  const received = page.waitForResponse(
    (response) => response.request() === held[0].request(),
  );
  await held[0].fulfill({ json: { user, rooms: [] } });
  expect(await (await received).finished()).toBeNull();

  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '초대 코드를 입력해요',
  );
  await expect(page.getByLabel('초대 코드', { exact: true })).toHaveValue(
    'ABC123DEF456',
  );
  await expect(
    page.getByRole('button', { name: '모임 참가하기', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('아이디', { exact: true })).toHaveCount(0);
  expect(held).toHaveLength(1);
  expect(posts).toEqual([]);
});

test('로그아웃 버튼을 같은 틱에 두 번 눌러도 logout을 한 번만 보낸다', async ({
  page,
}) => {
  const room = roomSnapshot();
  const posts: unknown[] = [];
  // The release exists before the route can hold anything.
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let arrived = () => {};
  const held = new Promise<void>((resolve) => (arrived = resolve));
  await pauseBeforeLoad(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { user, rooms: [room] } });
      return;
    }
    posts.push(route.request().postDataJSON());
    if (posts.length === 1) {
      arrived();
      await released;
    }
    await route.fulfill({ json: {} }).catch(() => {});
  });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: '설정', exact: true }).click();
    await page
      .getByRole('dialog', { name: '내 계정', exact: true })
      .getByRole('button', { name: '로그아웃', exact: true })
      .evaluate((button: HTMLElement) => {
        button.click();
        button.click();
      });
    await held;
    expect(posts).toEqual([{ type: 'logout' }]);
    release();
    await expect(page.getByLabel('아이디', { exact: true })).toBeVisible();
    await page.clock.runFor(8000);
    await expect(page.locator('.app-shell')).toHaveAttribute(
      'aria-busy',
      'false',
    );
    expect(posts).toEqual([{ type: 'logout' }]);
  } finally {
    release();
  }
});

// #34 E3·E3c: a poll that answers signed out resets the login form once.
// Mock values only (not account credentials).
const resetUser = 'reset-user';
const resetNick = '초기화 닉네임';
const resetPin = '0123';
const resetCode = 'RESET0000001';

async function expectFirstLoginScreen(page: Page) {
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '반가워요!',
  );
  await expect(page.getByLabel('아이디', { exact: true })).toHaveValue('');
  await expect
    .poll(() =>
      page
        .getByLabel('숫자 4자리 비밀번호', { exact: true })
        .evaluateAll((fields) =>
          fields.map((field) => (field as HTMLInputElement).value === ''),
        ),
    )
    .toEqual([true]);
  await expect(page.locator('main .error')).toHaveCount(0);
  await page.getByRole('button', { name: '처음이에요 · 회원가입' }).click();
  await expect(
    page.getByPlaceholder('친구들이 알아볼 수 있는 이름'),
  ).toHaveValue('');
  await page
    .getByRole('button', { name: '이미 계정이 있어요 · 로그인' })
    .click();
}

test('세션이 끊긴 폴링은 가입 탭·입력·참가 코드·오류를 비운 로그인 화면으로 한 번 되돌린다', async ({
  page,
}) => {
  const signedIn = { user: resetUser, nickname: resetNick, rooms: [] };
  let answer: 'user' | 'anonymous' = 'user';
  let session = false;
  const posts: string[] = [];
  await pauseBeforeLoad(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        json: session && answer === 'user' ? signedIn : { user: '', rooms: [] },
      });
      return;
    }
    const type = String(
      (route.request().postDataJSON() as { type: unknown }).type,
    );
    posts.push(type);
    if (type === 'signup' || type === 'login') {
      session = true;
      await route.fulfill({ json: signedIn });
    } else if (type === 'join')
      await route.fulfill({ status: 400, json: { error: '참가 코드 오류' } });
    else
      await route.fulfill({
        status: 400,
        json: { error: '예상하지 않은 저장' },
      });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '처음이에요 · 회원가입' }).click();
  await page.getByLabel('아이디', { exact: true }).fill(resetUser);
  await page.getByPlaceholder('친구들이 알아볼 수 있는 이름').fill(resetNick);
  await page.getByLabel('숫자 4자리 비밀번호', { exact: true }).fill(resetPin);
  await page.getByRole('button', { name: '회원가입', exact: true }).click();
  await page.getByRole('button', { name: '코드로 참가' }).click();
  await page.getByLabel('초대 코드', { exact: true }).fill(resetCode);
  await page
    .getByRole('button', { name: '모임 참가하기', exact: true })
    .click();
  await expect(page.locator('main .error')).toHaveText('참가 코드 오류');

  // A list that still has the user keeps the join screen as it was.
  await advanceToPoll(page);
  await expect(page.locator('header b')).toHaveText('모임 참가');
  await expect(page.getByLabel('초대 코드', { exact: true })).toHaveValue(
    resetCode,
  );
  await expect(page.locator('main .error')).toHaveText('참가 코드 오류');

  answer = 'anonymous';
  await advanceToPoll(page);
  await expectFirstLoginScreen(page);

  answer = 'user';
  await page.getByLabel('아이디', { exact: true }).fill(resetUser);
  await page.getByLabel('숫자 4자리 비밀번호', { exact: true }).fill(resetPin);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    `${resetNick}님`,
  );
  await page.getByRole('button', { name: '코드로 참가' }).click();
  await expect(page.getByLabel('초대 코드', { exact: true })).toHaveValue('');
  expect(posts).toEqual(['signup', 'join', 'login']);
});

test('설정 시트가 열린 채 세션이 끊기면 시트를 닫고 로그인 입력을 비운다', async ({
  page,
}) => {
  const signedIn = { user: resetUser, nickname: resetNick, rooms: [] };
  let session = false;
  let answer: 'user' | 'anonymous' = 'user';
  await pauseBeforeLoad(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        json: session && answer === 'user' ? signedIn : { user: '', rooms: [] },
      });
      return;
    }
    session = true;
    await route.fulfill({ json: signedIn });
  });
  await page.goto('/');
  await page.getByLabel('아이디', { exact: true }).fill(resetUser);
  await page.getByLabel('숫자 4자리 비밀번호', { exact: true }).fill(resetPin);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(
    page.getByRole('dialog', { name: '내 계정', exact: true }),
  ).toBeVisible();
  answer = 'anonymous';
  await advanceToPoll(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectFirstLoginScreen(page);
});

test('다른 사용자의 목록을 받은 폴링은 로그인 화면으로 가지 않고 그 사용자로 바뀐다', async ({
  page,
}) => {
  let user = { user: resetUser, nickname: resetNick, rooms: [] };
  await pauseBeforeLoad(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') await route.fulfill({ json: user });
    else
      await route.fulfill({
        status: 400,
        json: { error: '예상하지 않은 저장' },
      });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    `${resetNick}님`,
  );
  user = { user: 'other-user', nickname: '다른 사람', rooms: [] };
  await advanceToPoll(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '다른 사람님',
  );
  await expect(page.getByLabel('아이디', { exact: true })).toHaveCount(0);
});

// #34 E3b: the poll does not lock a GET in flight, so the 4s and 8s ticks can
// both answer signed out. Only the first answer resets; typing in between is kept.
// The page clock is paused, so "processed" is read from completed JSON reads
// plus MessageChannel turns (not faked by the clock) for React to commit.
type JsonReads = { jsonReads: number };
async function countJsonReads(page: Page) {
  await page.addInitScript(() => {
    const read = Reflect.get(Response.prototype, 'json') as (
      this: Response,
    ) => Promise<unknown>;
    const state = window as unknown as JsonReads;
    state.jsonReads = 0;
    Response.prototype.json = async function (this: Response) {
      const data: unknown = await read.call(this);
      state.jsonReads++;
      return data;
    };
  });
}
const jsonReads = (page: Page) =>
  page.evaluate(() => (window as unknown as JsonReads).jsonReads);
async function settleAfterRead(page: Page, reads: number) {
  await expect.poll(() => jsonReads(page)).toBeGreaterThanOrEqual(reads);
  for (let turn = 0; turn < 3; turn++)
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => resolve();
          channel.port2.postMessage(null);
        }),
    );
}

for (const first of [0, 1]) {
  test(`겹친 익명 GET 두 건은 ${first === 0 ? '먼저 보낸' : '나중에 보낸'} 응답에서만 초기화하고 그 사이 입력을 지우지 않는다`, async ({
    page,
  }) => {
    const signedIn = { user: resetUser, nickname: resetNick, rooms: [] };
    const held: Route[] = [];
    let session = false;
    await pauseBeforeLoad(page);
    await countJsonReads(page);
    await page.route('**/api/meeting', async (route) => {
      if (route.request().method() !== 'GET') {
        session = true;
        await route.fulfill({ json: signedIn });
      } else if (!session)
        await route.fulfill({ json: { user: '', rooms: [] } });
      else held.push(route);
    });
    await page.goto('/');
    await page.getByLabel('아이디', { exact: true }).fill(resetUser);
    await page
      .getByLabel('숫자 4자리 비밀번호', { exact: true })
      .fill(resetPin);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      `${resetNick}님`,
    );
    await page.clock.runFor(4000);
    await expect.poll(() => held.length).toBe(1);
    await page.clock.runFor(4000);
    await expect.poll(() => held.length).toBe(2);

    const answer = async (route: Route) => {
      const reads = await jsonReads(page);
      await route.fulfill({ json: { user: '', rooms: [] } });
      await settleAfterRead(page, reads + 1);
    };
    await answer(held[first]);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      '반가워요!',
    );
    const idField = page.getByLabel('아이디', { exact: true });
    await expect(idField).toHaveValue('');
    await idField.fill('typed-again');
    await answer(held[1 - first]);
    await expect(idField).toHaveValue('typed-again');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      '반가워요!',
    );
    expect(held).toHaveLength(2);
  });
}

// #34 T4·E6, mocked: failures keep the tab, values and the shown PIN; a
// successful sign-in then logout comes back hidden. displayPin matches the
// screenshot value and is not an account credential.
const displayPin = '0739';

test('비밀번호를 보인 채 실패한 로그인·가입·통신은 탭·값·보기 상태를 지키고 성공 뒤 로그아웃하면 가린다', async ({
  page,
}) => {
  const posts: string[] = [];
  const replies: ((route: Route) => Promise<void>)[] = [
    (route) => route.fulfill({ status: 400, json: { error: '로그인 실패' } }),
    (route) => route.fulfill({ status: 409, json: { error: '가입 실패' } }),
    (route) => route.abort(),
    (route) =>
      route.fulfill({
        json: { user: resetUser, nickname: resetNick, rooms: [] },
      }),
    (route) => route.fulfill({ json: {} }),
  ];
  await pauseBeforeLoad(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { user: '', rooms: [] } });
      return;
    }
    posts.push((route.request().postDataJSON() as MeetingRequest).type);
    await replies.shift()!(route);
  });
  await page.goto('/');
  const id = page.getByLabel('아이디', { exact: true });
  const nick = page.getByPlaceholder('친구들이 알아볼 수 있는 이름');
  const pin = page.getByLabel('숫자 4자리 비밀번호', { exact: true });
  const toggle = page.getByRole('button', {
    name: '비밀번호 보기',
    exact: true,
  });
  const heading = page.getByRole('heading', { level: 1 });
  const expectKept = async (signup: boolean, error: string | null) => {
    await expect(heading).toContainText(signup ? '처음 만나요!' : '반가워요!');
    await expect(id).toHaveValue(resetUser);
    if (signup) await expect(nick).toHaveValue(resetNick);
    await expect(pin).toHaveValue(displayPin);
    await expect(pin).toHaveAttribute('type', 'text');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    if (error) await expect(page.locator('main .error')).toHaveText(error);
    else await expect(page.locator('main .error')).toHaveCount(1);
    await expect(
      page.getByRole('button', {
        name: signup ? '회원가입' : '로그인',
        exact: true,
      }),
    ).toBeEnabled();
  };

  await id.fill(resetUser);
  await pin.fill(displayPin);
  await toggle.click();
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expectKept(false, '로그인 실패');

  await page
    .getByRole('button', { name: '처음이에요 · 회원가입', exact: true })
    .click();
  await nick.fill(resetNick);
  await pin.fill(displayPin);
  await toggle.click();
  await page.getByRole('button', { name: '회원가입', exact: true }).click();
  await expectKept(true, '가입 실패');
  await page.getByRole('button', { name: '회원가입', exact: true }).click();
  await expect.poll(() => posts.length).toBe(3);
  await expectKept(true, null);

  await page
    .getByRole('button', { name: '이미 계정이 있어요 · 로그인', exact: true })
    .click();
  await pin.fill(displayPin);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(heading).toContainText(`${resetNick}님`);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '로그아웃' })
    .click();
  await expect(heading).toContainText('반가워요!');
  await expect(pin).toHaveAttribute('type', 'password');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(posts).toEqual(['login', 'signup', 'signup', 'login', 'logout']);
});

// #34 review Spec 4, mocked: only the contract's anonymous user ('') ends the
// session (covered by the session-end poll test above). An answer missing user,
// or with null or a number, keeps the drafts. Such an answer also stops
// polling (no user), so each shape gets its own page.
for (const [shape, malformed] of [
  ['user 없음', { rooms: [] }],
  ['user null', { user: null, rooms: [] }],
  ['user 숫자', { user: 0, rooms: [] }],
] as const) {
  test(`${shape} 폴링 응답은 로그인 입력·오류를 지우지 않는다`, async ({
    page,
  }) => {
    const signedIn = { user: resetUser, nickname: resetNick, rooms: [] };
    let answer: unknown = { user: '', rooms: [] };
    await pauseBeforeLoad(page);
    await page.route('**/api/meeting', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ json: answer });
        return;
      }
      const type = (route.request().postDataJSON() as MeetingRequest).type;
      if (type === 'signup') await route.fulfill({ json: signedIn });
      else
        await route.fulfill({ status: 400, json: { error: '참가 코드 오류' } });
    });
    await page.goto('/');
    // The first GET answers signed out; later polls answer with the user.
    await expect(page.getByLabel('아이디', { exact: true })).toBeVisible();
    answer = signedIn;
    await page.getByRole('button', { name: '처음이에요 · 회원가입' }).click();
    await page.getByLabel('아이디', { exact: true }).fill(resetUser);
    await page.getByPlaceholder('친구들이 알아볼 수 있는 이름').fill(resetNick);
    await page
      .getByLabel('숫자 4자리 비밀번호', { exact: true })
      .fill(resetPin);
    await page.getByRole('button', { name: '회원가입', exact: true }).click();
    await page.getByRole('button', { name: '코드로 참가' }).click();
    await page.getByLabel('초대 코드', { exact: true }).fill(resetCode);
    await page
      .getByRole('button', { name: '모임 참가하기', exact: true })
      .click();
    await expect(page.locator('main .error')).toHaveText('참가 코드 오류');

    answer = malformed;
    await advanceToPoll(page);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      '처음 만나요!',
    );
    await expect(page.getByLabel('아이디', { exact: true })).toHaveValue(
      resetUser,
    );
    await expect(
      page.getByPlaceholder('친구들이 알아볼 수 있는 이름'),
    ).toHaveValue(resetNick);
    await expect(page.locator('main .error')).toHaveText('참가 코드 오류');
  });
}
