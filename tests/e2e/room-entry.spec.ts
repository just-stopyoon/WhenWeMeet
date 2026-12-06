import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import {
  action,
  createRoom,
  expect,
  getRoom,
  postAction,
  test,
  uniqueTitle,
  type Room,
} from '../support/fixtures';

// /?room= entry from a notification click (issue #14 T4, decision S3). Real
// API/D1 only: the member check is the server's room list.
const goneToast = '종료되었거나 더 이상 참여 중인 모임이 아니에요.';

async function expectRoomOpened(page: Page, room: Room) {
  await expect(page.locator('header b')).toHaveText(room.title);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
}

async function expectHomeWithToast(page: Page) {
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '우리 언제 만날까요?',
  );
  await expect(page.locator('.toast')).toHaveText(goneToast);
  await expect(page).toHaveURL(/\/$/);
}

test('/?room= 진입은 내 모임이면 그 모임을 열고 URL을 정리한다', async ({
  page,
  context,
  accounts,
}) => {
  const [host] = accounts;
  let room: Room | undefined;
  try {
    room = await createRoom(host, { title: uniqueTitle('알림 진입 멤버') });
    await context.addCookies(host.storageState.cookies);
    await page.goto(`/?room=${room.id}`);
    await expectRoomOpened(page, room);
  } finally {
    if (room) await action(host, { type: 'close', roomId: room.id });
  }
});

test('/?room= 진입은 나간·종료된·없는 모임이면 홈과 기존 토스트를 보인다', async ({
  page,
  context,
  accounts,
}) => {
  const [host, guest] = accounts;
  let left: Room | undefined;
  let closed: Room | undefined;
  try {
    left = await createRoom(host, { title: uniqueTitle('알림 진입 나감') });
    await action(guest, { type: 'join', code: left.code });
    const leave = await postAction(guest, {
      type: 'remove',
      roomId: left.id,
      member: guest.name,
    });
    expect(leave.status()).toBe(200);
    closed = await createRoom(host, { title: uniqueTitle('알림 진입 종료') });
    await action(guest, { type: 'join', code: closed.code });
    await action(host, { type: 'close', roomId: closed.id });
    expect((await getRoom(host, left.id)).members).toEqual([host.name]);

    await context.addCookies(guest.storageState.cookies);
    for (const id of [left.id, closed.id, `missing-${randomUUID()}`]) {
      await page.goto(`/?room=${encodeURIComponent(id)}`);
      await expectHomeWithToast(page);
      await expect(page.locator('header b')).toHaveText('언제 만날래');
    }
  } finally {
    if (left) await action(host, { type: 'close', roomId: left.id });
  }
});

test('로그인 전 /?room= 진입은 첫 조회 실패·재시도 동안 보관했다가 로그인 뒤 그 모임을 연다', async ({
  page,
  accounts,
}) => {
  const [host] = accounts;
  let room: Room | undefined;
  let initialFailed = false;
  try {
    room = await createRoom(host, { title: uniqueTitle('알림 진입 로그인') });
    await page.route('**/api/meeting', async (route) => {
      if (route.request().method() === 'GET' && !initialFailed) {
        initialFailed = true;
        await route.fulfill({ status: 503, json: { error: '첫 조회만 실패' } });
      } else await route.continue();
    });
    await page.goto(`/?room=${room.id}`);
    await page
      .getByRole('button', { name: '다시 연결하기', exact: true })
      .click();
    await expect(page.getByLabel('아이디', { exact: true })).toBeVisible();
    expect(new URL(page.url()).searchParams.get('room')).toBe(room.id);
    await page.getByLabel('아이디', { exact: true }).fill(host.name);
    await page
      .getByLabel('숫자 4자리 비밀번호', { exact: true })
      .fill(host.pin);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await expectRoomOpened(page, room);
    expect(initialFailed).toBe(true);
  } finally {
    if (room) await action(host, { type: 'close', roomId: room.id });
  }
});

test('로그인 전 /?room= 진입 뒤 그 모임에 없는 계정으로 회원가입하면 홈과 토스트를 보인다', async ({
  page,
  accounts,
}) => {
  const [host] = accounts;
  let room: Room | undefined;
  try {
    room = await createRoom(host, { title: uniqueTitle('알림 진입 가입') });
    await page.goto(`/?room=${room.id}`);
    await page.getByRole('button', { name: '처음이에요 · 회원가입' }).click();
    await page
      .getByPlaceholder('친구들이 알아볼 수 있는 이름')
      .fill('알림 진입');
    await page
      .getByLabel('아이디', { exact: true })
      .fill(`entry${randomUUID().replaceAll('-', '').slice(0, 10)}`);
    await page.getByLabel('숫자 4자리 비밀번호', { exact: true }).fill('0123');
    await page.getByRole('button', { name: '회원가입', exact: true }).click();
    await expectHomeWithToast(page);
  } finally {
    if (room) await action(host, { type: 'close', roomId: room.id });
  }
});

test('/?join=과 /?room=이 함께 있으면 참가 화면이 우선이다', async ({
  page,
  context,
  accounts,
}) => {
  const [host, guest] = accounts;
  let invited: Room | undefined;
  let member: Room | undefined;
  try {
    invited = await createRoom(host, { title: uniqueTitle('알림 진입 초대') });
    member = await createRoom(guest, { title: uniqueTitle('알림 진입 내 방') });
    await context.addCookies(guest.storageState.cookies);
    await page.goto(`/?join=${invited.code}&room=${member.id}`);
    await expect(page.getByLabel('초대 코드', { exact: true })).toHaveValue(
      invited.code,
    );
    await expect(page.locator('header b')).toHaveText('모임 참가');
    await expect(page.locator('.toast')).toHaveCount(0);
  } finally {
    if (invited) await action(host, { type: 'close', roomId: invited.id });
    if (member) await action(guest, { type: 'close', roomId: member.id });
  }
});

// No kept entry: logging out goes back to the login tab and clears a join code
// left in the form (#34 D1). The test server allows 50 sign-in or
// sign-up attempts per IP in 15 minutes (and 10 per account name); this test
// uses two.
test('보관한 진입 없이 로그아웃하면 로그인 탭으로 가고 폼에 남았던 참가 코드를 비운다', async ({
  page,
  context,
  baseURL,
  accounts,
}) => {
  const [, guest] = accounts;
  // A separate session, so logging out keeps the shared fixture session.
  const login = await context.request.post('/api/meeting', {
    headers: { Origin: new URL(baseURL!).origin },
    data: { type: 'login', name: guest.name, pin: guest.pin },
  });
  expect(login.status()).toBe(200);
  await page.goto('/');
  await page.getByRole('button', { name: '코드로 참가' }).click();
  await page.getByLabel('초대 코드', { exact: true }).fill('OLDCODE00000');
  await page.getByRole('button', { name: '내 모임으로', exact: true }).click();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '로그아웃' })
    .click();
  await expect(page.getByLabel('아이디', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '반가워요!',
  );
  await page.getByLabel('아이디', { exact: true }).fill(guest.name);
  await page.getByLabel('숫자 4자리 비밀번호', { exact: true }).fill(guest.pin);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.getByRole('button', { name: '코드로 참가' }).click();
  await expect(page.getByLabel('초대 코드', { exact: true })).toHaveValue('');
});

// An empty join key still means "join and room together": room is dropped
// (S3, issue #14 T4 final review).
test('/?join=(빈 값)과 /?room=이 함께 있으면 room을 버리고 모임을 열지 않는다', async ({
  page,
  context,
  accounts,
}) => {
  const [host] = accounts;
  let room: Room | undefined;
  try {
    room = await createRoom(host, { title: uniqueTitle('빈 초대 키 진입') });
    await context.addCookies(host.storageState.cookies);
    await page.goto(`/?join=&room=${room.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      '우리 언제 만날까요?',
    );
    await expect(
      page.getByRole('heading', { name: room.title, exact: true }),
    ).toBeVisible();
    await expect(page.locator('header b')).toHaveText('언제 만날래');
    await expect(page.locator('.toast')).toHaveCount(0);
  } finally {
    if (room) await action(host, { type: 'close', roomId: room.id });
  }
});

// A room the home list can show but the room screen cannot open (votes
// missing) is not opened by the entry: home and the existing toast instead
// (issue #14 T4 final review). Mocked list: the server never sends this.
test('/?room= 대상 모임이 방 화면에서 읽는 필드가 없으면 열지 않고 홈과 기존 토스트를 보인다', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const damaged = {
    id: 'damaged-room',
    code: 'DAMAGED00000',
    title: '필드가 빠진 모임',
    stage: 'schedule',
    host: 'entry-user',
    members: ['entry-user'],
    responses: {},
    start: '2099-01-01',
    end: '2099-01-20',
    size: 2,
    mode: 'all',
    regions: [],
    round: 1,
    attendees: [],
    links: [],
    emails: {},
  };
  await page.route('**/api/meeting', (route) =>
    route.fulfill({
      json: { user: 'entry-user', nickname: '진입', rooms: [damaged] },
    }),
  );
  await page.goto('/?room=damaged-room');
  await expect(page.locator('.toast')).toHaveText(goneToast);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '우리 언제 만날까요?',
  );
  await expect(
    page.getByRole('heading', { name: damaged.title, exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  expect(errors).toEqual([]);
});

// A kept entry survives a failed sign-in and is used only once (issue #30).
// Mocked list in one document: no reload between the steps.
const keptRoom = {
  id: 'kept-room',
  code: 'KEPTROOM0000',
  title: '보관한 진입 모임',
  stage: 'schedule',
  host: 'entry-user',
  members: ['entry-user', 'friend'],
  responses: {},
  start: '2099-01-01',
  end: '2099-01-20',
  size: 2,
  mode: 'all',
  regions: [],
  votes: {},
  round: 1,
  attendees: [],
  links: [],
  emails: {},
};
const keptList = { user: 'entry-user', nickname: '진입', rooms: [keptRoom] };

// The 4-second poll would answer signed out (the GET mock) between the steps;
// a paused clock keeps it from running before the first goto.
async function pauseClock(page: Page) {
  await page.clock.install({ time: new Date('2026-12-04T02:59:59.000Z') });
  await page.clock.pauseAt(new Date('2026-12-04T03:00:00.000Z'));
}

async function signIn(page: Page) {
  await page.getByLabel('아이디', { exact: true }).fill('entry-user');
  await page.getByLabel('숫자 4자리 비밀번호', { exact: true }).fill('0123');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
}

test('로그인 전 /?room= 진입은 로그인 실패 뒤에도 보관했다가 다음 로그인 성공 때 그 모임을 연다', async ({
  page,
}) => {
  const posts: unknown[] = [];
  await pauseClock(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { user: '', rooms: [] } });
      return;
    }
    posts.push((route.request().postDataJSON() as { type: string }).type);
    if (posts.length === 1)
      await route.fulfill({
        status: 400,
        json: { error: '로그인을 다시 시도해 주세요.' },
      });
    else await route.fulfill({ json: keptList });
  });
  await page.goto(`/?room=${keptRoom.id}`);
  await expect(page.getByLabel('아이디', { exact: true })).toBeVisible();
  await signIn(page);
  await expect(page.getByRole('alert')).toHaveText(
    '로그인을 다시 시도해 주세요.',
  );
  expect(new URL(page.url()).searchParams.get('room')).toBe(keptRoom.id);
  await expect(page.getByLabel('아이디', { exact: true })).toHaveValue(
    'entry-user',
  );
  await expect(
    page.getByLabel('숫자 4자리 비밀번호', { exact: true }),
  ).toHaveValue('0123');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('header b')).toHaveText(keptRoom.title);
  await expect(page).toHaveURL('/');
  expect(posts).toEqual(['login', 'login']);
});

test('보관한 /?room= 진입은 한 번만 쓰고 로그아웃 뒤 다시 로그인하면 홈을 보인다', async ({
  page,
}) => {
  const posts: unknown[] = [];
  await pauseClock(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { user: '', rooms: [] } });
      return;
    }
    const type = (route.request().postDataJSON() as { type: string }).type;
    posts.push(type);
    await route.fulfill({ json: type === 'logout' ? {} : keptList });
  });
  await page.goto(`/?room=${keptRoom.id}`);
  await signIn(page);
  await expect(page.locator('header b')).toHaveText(keptRoom.title);
  await page.getByRole('button', { name: '내 모임으로', exact: true }).click();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page
    .getByRole('dialog', { name: '내 계정', exact: true })
    .getByRole('button', { name: '로그아웃', exact: true })
    .click();
  await expect(page.getByLabel('아이디', { exact: true })).toBeVisible();
  await page.getByLabel('아이디', { exact: true }).fill('entry-user');
  await page.getByLabel('숫자 4자리 비밀번호', { exact: true }).fill('0123');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('진입님');
  await expect(page.locator('.toast')).toHaveCount(0);
  await expect(page.locator('header b')).not.toHaveText(keptRoom.title);
  await expect(page).toHaveURL('/');
  expect(posts).toEqual(['login', 'logout', 'login']);
});

// #34 E4b: a code taken from an invite link is not left behind once the join
// succeeds, so signing in again in the same tab lands on home.
test('초대 링크로 참가한 뒤 로그아웃하고 다시 로그인하면 홈을 보이고 참가 코드는 비어 있다', async ({
  page,
}) => {
  const posts: string[] = [];
  let rooms: (typeof keptRoom)[] = [];
  await pauseClock(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { user: '', rooms: [] } });
      return;
    }
    const type = (route.request().postDataJSON() as { type: string }).type;
    posts.push(type);
    if (type === 'join') {
      rooms = [keptRoom];
      await route.fulfill({ json: { room: keptRoom } });
    } else if (type === 'logout') await route.fulfill({ json: {} });
    else await route.fulfill({ json: { ...keptList, rooms } });
  });
  await page.goto(`/?join=${keptRoom.code}`);
  await signIn(page);
  await expect(page.locator('header b')).toHaveText('모임 참가');
  await expect(page.getByLabel('초대 코드', { exact: true })).toHaveValue(
    keptRoom.code,
  );
  await page
    .getByRole('button', { name: '모임 참가하기', exact: true })
    .click();
  await expect(page.locator('header b')).toHaveText(keptRoom.title);
  await page.getByRole('button', { name: '내 모임으로', exact: true }).click();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page
    .getByRole('dialog', { name: '내 계정', exact: true })
    .getByRole('button', { name: '로그아웃', exact: true })
    .click();
  await expect(page.getByLabel('아이디', { exact: true })).toHaveValue('');
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('진입님');
  await page.getByRole('button', { name: '코드로 참가' }).click();
  await expect(page.getByLabel('초대 코드', { exact: true })).toHaveValue('');
  expect(posts).toEqual(['login', 'join', 'logout', 'login']);
});

// The first replaceState(…, '/') throws once, as a browser may refuse it.
// The URL cleanup then fails after the decision (issue #30, review of T2).
async function failFirstUrlCleanup(page: Page) {
  await page.addInitScript(() => {
    const original = history.replaceState.bind(history);
    let armed = true;
    history.replaceState = (data, unused, url) => {
      if (armed && url === '/') {
        armed = false;
        throw new Error('replaceState refused');
      }
      return original(data, unused, url);
    };
  });
}

const emptyList = { user: 'entry-user', nickname: '진입', rooms: [] };

test('로그인 성공 뒤 /?room= 주소 정리가 실패해도 PIN을 비우고 아이디와 주소는 남긴다', async ({
  page,
}) => {
  const posts: unknown[] = [];
  await pauseClock(page);
  await failFirstUrlCleanup(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { user: '', rooms: [] } });
      return;
    }
    posts.push((route.request().postDataJSON() as { type: string }).type);
    await route.fulfill({ json: emptyList });
  });
  await page.goto(`/?room=${keptRoom.id}`);
  await signIn(page);
  // Booleans only: a failure must not print the PIN.
  await expect
    .poll(() =>
      page
        .getByLabel('숫자 4자리 비밀번호', { exact: true })
        .evaluateAll((fields) =>
          fields.map((field) => (field as HTMLInputElement).value === ''),
        ),
    )
    .toEqual([true]);
  await expect(page.getByLabel('아이디', { exact: true })).toHaveValue(
    'entry-user',
  );
  expect(new URL(page.url()).searchParams.get('room')).toBe(keptRoom.id);
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(posts).toEqual(['login']);
});

// #34 E10·T5, mocked: a sign-in whose URL cleanup throws stays on the login
// screen; the shown PIN goes back to hidden as well as empty. Shown again on
// that signed-in screen, the next signed-out poll hides it (E3).
test('비밀번호를 보인 채 로그인한 뒤 /?room= 주소 정리가 실패해도 비밀번호 칸은 비고 가려지며 다시 보인 채 세션이 끊기면 가린다', async ({
  page,
}) => {
  const posts: unknown[] = [];
  await pauseClock(page);
  await failFirstUrlCleanup(page);
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { user: '', rooms: [] } });
      return;
    }
    posts.push((route.request().postDataJSON() as { type: string }).type);
    await route.fulfill({ json: emptyList });
  });
  await page.goto(`/?room=${keptRoom.id}`);
  const pin = page.getByLabel('숫자 4자리 비밀번호', { exact: true });
  const toggle = page.getByRole('button', {
    name: '비밀번호 보기',
    exact: true,
  });
  await page.getByLabel('아이디', { exact: true }).fill('entry-user');
  await pin.fill('0739');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  // Booleans only: a failure must not print the PIN.
  await expect
    .poll(() =>
      pin.evaluateAll((fields) =>
        fields.map((field) => (field as HTMLInputElement).value === ''),
      ),
    )
    .toEqual([true]);
  await expect(pin).toHaveAttribute('type', 'password');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByLabel('아이디', { exact: true })).toHaveValue(
    'entry-user',
  );
  expect(new URL(page.url()).searchParams.get('room')).toBe(keptRoom.id);
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(posts).toEqual(['login']);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const polled = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/meeting' &&
      response.request().method() === 'GET',
  );
  await page.clock.runFor(4000);
  await polled;
  await expect(page.getByLabel('아이디', { exact: true })).toHaveValue('');
  await expect(pin).toHaveAttribute('type', 'password');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(posts).toEqual(['login']);
});

test('첫 조회 뒤 /?room= 주소 정리가 실패해도 다시 연결하면 그 링크를 다시 판정해 홈과 기존 토스트를 보인다', async ({
  page,
}) => {
  let gets = 0;
  await pauseClock(page);
  await failFirstUrlCleanup(page);
  await page.route('**/api/meeting', async (route) => {
    gets++;
    await route.fulfill({ json: emptyList });
  });
  await page.goto(`/?room=${keptRoom.id}`);
  await expect(
    page.getByRole('heading', { name: '서버에 연결하지 못했어요' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: '다시 연결하기', exact: true })
    .click();
  await expect(page.locator('.toast')).toHaveText(goneToast);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '우리 언제 만날까요?',
  );
  await expect(page).toHaveURL('/');
  expect(gets).toBe(2);
});
