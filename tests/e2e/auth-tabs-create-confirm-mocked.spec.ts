import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Room } from '../../lib/meeting';

// #39, mocked: every /api/meeting request is answered here and never reaches
// the test server, so the shared login/sign-up attempt budget does not grow.
// displayPin is a static screen value, not an account credential. Test 1 sends
// it in a mocked login POST body, so a kept trace or HTML report carries it in
// that body and in input values (static fixture exception, #39 decision). It is
// typed one key at a time so no step title carries the whole value.
const displayPin = '2580';
const failure = '확인용 실패';

async function mockMeeting(page: Page, user: string, rooms: Room[] = []) {
  const posts: Record<string, unknown>[] = [];
  let snapshot = { user, rooms };
  let holdNext = false;
  let release = () => {};
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: snapshot });
      return;
    }
    posts.push(route.request().postDataJSON());
    if (holdNext) {
      holdNext = false;
      await new Promise<void>((resolve) => (release = resolve));
    }
    await route.fulfill({ status: 400, json: { error: failure } });
  });
  return {
    posts,
    setRooms: (next: Room[]) => (snapshot = { user, rooms: next }),
    // The next POST waits for release().
    hold: () => (holdNext = true),
    release: () => release(),
  };
}

// Two animation frames: a render that a key press scheduled has committed.
const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );

async function typePin(pin: Locator) {
  for (const key of displayPin) await pin.press(key);
}

function loginScreen(page: Page) {
  return {
    loginTab: page.getByRole('tab', { name: '로그인', exact: true }),
    signupTab: page.getByRole('tab', { name: '회원가입', exact: true }),
    id: page.getByLabel('아이디', { exact: true }),
    nick: page.getByPlaceholder('친구들이 알아볼 수 있는 이름'),
    pin: page.getByLabel('숫자 4자리 비밀번호', { exact: true }),
    toggle: page.getByRole('button', { name: '비밀번호 보기', exact: true }),
  };
}

async function expectSelected(page: Page, signup: boolean) {
  const { loginTab, signupTab, nick } = loginScreen(page);
  await expect(signupTab).toHaveAttribute('aria-selected', String(signup));
  await expect(loginTab).toHaveAttribute('aria-selected', String(!signup));
  await expect(signupTab).toHaveAttribute('tabindex', signup ? '0' : '-1');
  await expect(loginTab).toHaveAttribute('tabindex', signup ? '-1' : '0');
  await expect(page.getByRole('tabpanel')).toHaveAccessibleName(
    signup ? '회원가입' : '로그인',
  );
  await expect(nick).toHaveCount(signup ? 1 : 0);
  const cta = signup ? '회원가입' : '로그인';
  await expect(
    page.getByRole('button', { name: cta, exact: true }),
  ).toHaveCount(1);
}

test('로그인·회원가입 탭은 선택과 닉네임 칸을 바꾸고 아이디·닉네임만 남긴다', async ({
  page,
}) => {
  const { posts } = await mockMeeting(page, '');
  await page.goto('/');
  const { loginTab, signupTab, id, nick, pin, toggle } = loginScreen(page);
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.getByRole('tablist')).toHaveAccessibleName(
    '로그인 또는 회원가입',
  );
  await expectSelected(page, false);

  await id.fill('tab-user');
  await typePin(pin);
  await toggle.click();
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('main .error')).toHaveText(failure);
  expect(posts.length).toBe(1);

  await signupTab.click();
  await expectSelected(page, true);
  await expect(id).toHaveValue('tab-user');
  await expect(pin).toHaveValue('');
  await expect(pin).toHaveAttribute('type', 'password');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('main .error')).toHaveCount(0);

  await nick.fill('탭 닉네임');
  await typePin(pin);
  await toggle.click();
  await loginTab.click();
  await expectSelected(page, false);
  await expect(id).toHaveValue('tab-user');
  await expect(pin).toHaveValue('');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await signupTab.click();
  await expect(nick).toHaveValue('탭 닉네임');
  // The selected tab does nothing.
  await signupTab.click();
  await expectSelected(page, true);
  await expect(nick).toHaveValue('탭 닉네임');
  expect(posts.length).toBe(1);
});

test('탭 목록에서 좌우 화살표로 다른 탭으로 옮기며 선택한다', async ({
  page,
}) => {
  await mockMeeting(page, '');
  await page.goto('/');
  const { loginTab, signupTab } = loginScreen(page);
  await loginTab.click();
  await expect(loginTab).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(signupTab).toBeFocused();
  await expectSelected(page, true);
  await page.keyboard.press('ArrowLeft');
  await expect(loginTab).toBeFocused();
  await expectSelected(page, false);
  await page.keyboard.press('ArrowLeft');
  await expect(signupTab).toBeFocused();
  await expectSelected(page, true);
});

test('동작 줄이기에서는 알약 이동과 닉네임 칸 펼침이 꺼진다', async ({
  page,
}) => {
  await mockMeeting(page, '');
  await page.goto('/');
  const { loginTab, signupTab } = loginScreen(page);
  const motion = () =>
    page.evaluate(() => ({
      pill: getComputedStyle(document.querySelector('.auth-tab-pill')!)
        .transitionDuration,
      nick: getComputedStyle(document.querySelector('.auth-nick')!)
        .animationName,
    }));
  await signupTab.click();
  expect(await motion()).toEqual({ pill: '0.2s', nick: 'auth-field-open' });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loginTab.click();
  await signupTab.click();
  await expectSelected(page, true);
  expect(await motion()).toEqual({ pill: '0s', nick: 'none' });
});

const locked = [
  '만든 뒤에는 이름을 바꿀 수 없어요',
  '만든 뒤에는 인원수를 바꿀 수 없어요',
  '만든 뒤에는 기간을 바꿀 수 없어요',
  '만든 뒤에는 시간대를 바꿀 수 없어요',
  '만든 뒤에는 기준을 바꿀 수 없어요',
];

async function openCreate(page: Page) {
  await page.goto('/');
  await page
    .getByRole('button', { name: '새 모임 만들기', exact: true })
    .click();
  await expect(page.getByLabel('모임 이름', { exact: true })).toBeVisible();
}

test('모임 만들기의 바꿀 수 없는 다섯 칸 아래에 빨간 안내가 있다', async ({
  page,
}) => {
  await mockMeeting(page, '방장');
  await openCreate(page);
  const notes = page.locator('.locked-note');
  await expect(notes).toHaveText(locked);
  for (const color of await notes.evaluateAll((all) =>
    all.map((note) => getComputedStyle(note).color),
  ))
    expect(color).toBe('rgb(223, 66, 66)');
  await expect(
    page.getByText('만든 뒤에는 인원수를 바꿀 수 없어요.', { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByLabel('모임 이름', { exact: true }),
  ).toHaveAccessibleDescription(locked[0]);
});

test('모임 만들기는 확인 시트를 거쳐 요청하고 취소하면 입력을 지킨다', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T03:00:00.000Z'));
  const mock = await mockMeeting(page, '방장');
  const { posts } = mock;
  await openCreate(page);
  const title = page.getByLabel('모임 이름', { exact: true });
  const cta = page.getByRole('button', { name: '모임 만들기', exact: true });
  const dialog = page.getByRole('dialog');
  await title.fill('확인 시트 모임');
  await page.getByRole('button', { name: '인원 늘리기' }).click();
  await page.getByRole('button', { name: '가장 많이 모일 수 있는 날' }).click();

  const open = async () => {
    await cta.click();
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toHaveAccessibleName('이대로 모임을 만들까요?');
    expect(posts).toHaveLength(0);
  };
  await open();
  await expect(dialog.locator('dt')).toHaveText([
    '모임 이름',
    '인원',
    '기간',
    '시간대',
    '날짜 기준',
  ]);
  await expect(dialog.locator('dd')).toHaveText([
    '확인 시트 모임',
    '나를 포함해 6명',
    '12월 8일 (화) – 12월 21일 (월)',
    '점심·저녁',
    '가장 많이 모일 수 있는 날',
  ]);
  await expect(dialog).toContainText('만든 뒤에는 아래 항목을 바꿀 수 없어요.');
  expect(
    await dialog.evaluate((node) => node.contains(document.activeElement)),
  ).toBe(true);

  const cancels: [string, () => Promise<void>][] = [
    ['Escape', () => page.keyboard.press('Escape')],
    ['닫기', () => dialog.getByRole('button', { name: '닫기' }).click()],
    [
      '다시 볼게요',
      () => dialog.getByRole('button', { name: '다시 볼게요' }).click(),
    ],
  ];
  for (const [label, cancel] of cancels) {
    await test.step(label, async () => {
      if (label !== 'Escape') await open();
      await cancel();
      await expect(dialog).toHaveCount(0);
      await expect(cta).toBeFocused();
      expect(posts).toHaveLength(0);
      await expect(title).toHaveValue('확인 시트 모임');
      await expect(page.locator('.stepper strong')).toHaveText('6명');
    });
  }

  // Q7: the sheet closes before the answer; while it is pending the CTA has
  // focus and a key press does not reopen the sheet.
  await open();
  mock.hold();
  await dialog.getByRole('button', { name: '이대로 만들기' }).click();
  await expect.poll(() => posts.length).toBe(1);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'true');
  await expect(cta).toBeFocused();
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press(key);
    await settle(page);
    await expect(dialog).toHaveCount(0);
  }
  expect(posts).toHaveLength(1);
  mock.release();
  await expect(page.locator('main .error')).toHaveText(failure);
  await expect(page.locator('output.toast')).toHaveText(failure);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.app-shell')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  expect(posts).toEqual([
    {
      type: 'create',
      title: '확인 시트 모임',
      start: '2026-12-08',
      end: '2026-12-21',
      size: 6,
      mode: 'most',
      times: ['점심', '저녁'],
    },
  ]);
});

test('모임 이름이 비면 확인 시트 없이 폼 아래에 오류를 보인다', async ({
  page,
}) => {
  const mock = await mockMeeting(page, '방장');
  const { posts } = mock;
  await openCreate(page);
  await page.getByRole('button', { name: '모임 만들기', exact: true }).click();
  await expect(page.locator('main .error')).toHaveText(
    '모임 설정을 확인해 주세요.',
  );
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(posts).toHaveLength(0);
});

test('지난 모임의 폴링 변화는 모임 만들기 확인 시트를 닫지 않는다', async ({
  page,
}) => {
  const frozen = '2026-12-08T03:00:00.000Z';
  await page.clock.install({ time: new Date(Date.parse(frozen) - 1000) });
  await page.clock.pauseAt(new Date(frozen));
  const room: Room = {
    id: 'confirm-poll-room',
    code: 'CONFIRMPOLL1',
    title: '지난번 모임',
    start: '2026-12-08',
    end: '2026-12-21',
    size: 2,
    mode: 'all',
    host: '방장',
    members: ['방장', '친구'],
    responses: { 방장: ['2026-12-09|점심'], 친구: ['2026-12-09|점심'] },
    stage: 'region',
    regions: ['연남', '문래'],
    votes: {},
    round: 1,
    regionRevision: 1,
    attendees: ['방장', '친구'],
    date: '2026-12-09|점심',
    confirmations: {},
    links: [],
    emails: {},
  };
  const mock = await mockMeeting(page, '방장', [room]);
  await page.goto('/');
  await page.getByRole('button', { name: /지난번 모임/ }).click();
  await expect(page.locator('header b')).toHaveText('지난번 모임');
  await page.getByRole('button', { name: '내 모임으로', exact: true }).click();
  await page
    .getByRole('button', { name: '새 모임 만들기', exact: true })
    .click();
  await page.getByLabel('모임 이름', { exact: true }).fill('새 모임');
  await page.getByRole('button', { name: '모임 만들기', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('이대로 모임을 만들까요?');

  const poll = async (rooms: Room[]) => {
    mock.setRooms(rooms);
    const received = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/meeting') &&
        response.request().method() === 'GET',
    );
    await page.clock.runFor(4000);
    expect((await received).status()).toBe(200);
    await page.clock.runFor(32);
  };
  for (const [label, rooms] of [
    ['변화 없음', [room]],
    ['regionRevision 1 → 2', [{ ...room, regionRevision: 2 }]],
    ['목록에서 빠짐', []],
  ] as const)
    await test.step(label, async () => {
      await poll([...rooms]);
      await expect(dialog).toHaveCount(1);
      await expect(dialog.locator('dd').first()).toHaveText('새 모임');
    });
  expect(mock.posts).toHaveLength(0);
});
