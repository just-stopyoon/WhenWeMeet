import { expect, test, type Page } from '@playwright/test';
import type { Room } from '../../lib/meeting';
import type { MeetingRequest } from '../../lib/meeting-contract';

type CreateRequest = Extract<MeetingRequest, { type: 'create' }>;

// #42 만들기 화면의 시간대 항목. Every /api/meeting request is answered here,
// so no sign-up or login is spent.
async function mockCreate(page: Page) {
  const posts: Record<string, unknown>[] = [];
  let rooms: Room[] = [];
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { user: '방장', rooms } });
      return;
    }
    const body = route.request().postDataJSON() as CreateRequest;
    posts.push(body);
    const room: Room = {
      title: body.title,
      start: body.start,
      end: body.end,
      size: body.size,
      mode: body.mode,
      times: body.times && [...body.times],
      id: 'times-room',
      code: 'TIMESROOM001',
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
    rooms = [room];
    await route.fulfill({ json: { room } });
  });
  return posts;
}

async function openCreate(page: Page) {
  // The push prompt after a create would cover the room screen.
  await page.addInitScript(() =>
    localStorage.setItem('wwm-push-prompt-later', '1'),
  );
  await page.goto('/');
  await page
    .getByRole('button', { name: '새 모임 만들기', exact: true })
    .click();
  await expect(page.getByLabel('모임 이름', { exact: true })).toBeVisible();
}

function timeButtons(page: Page) {
  const group = page.getByRole('group', {
    name: '어느 시간대에 만날까요?',
    exact: true,
  });
  return {
    group,
    all: group.getByRole('button'),
    of: (name: string) => group.getByRole('button', { name, exact: true }),
  };
}

async function expectPressed(page: Page, pressed: Record<string, boolean>) {
  const { all, of } = timeButtons(page);
  await expect(all).toHaveText(['아침', '점심', '저녁']);
  for (const [name, on] of Object.entries(pressed))
    await expect(of(name)).toHaveAttribute('aria-pressed', String(on));
}

async function noOverflow(page: Page) {
  const sizes = await page.evaluate(() => ({
    content: Math.max(
      document.documentElement.scrollWidth,
      document.body.scrollWidth,
    ),
    viewport: window.innerWidth,
  }));
  expect(sizes.content).toBeLessThanOrEqual(sizes.viewport);
}

test('시간대 항목은 기간 아래에서 점심·저녁이 켜진 채 시작하고 아이콘을 붙인다', async ({
  page,
}) => {
  await mockCreate(page);
  await openCreate(page);
  const { group, of } = timeButtons(page);
  await expectPressed(page, { 아침: false, 점심: true, 저녁: true });
  await expect(page.locator('.locked-note')).toHaveText([
    '만든 뒤에는 이름을 바꿀 수 없어요',
    '만든 뒤에는 인원수를 바꿀 수 없어요',
    '만든 뒤에는 기간을 바꿀 수 없어요',
    '만든 뒤에는 시간대를 바꿀 수 없어요',
    '만든 뒤에는 기준을 바꿀 수 없어요',
  ]);
  // 기간 → 시간대 → 기준, in document order.
  const order = await page.evaluate(() => {
    const field = (text: string) =>
      [...document.querySelectorAll('main .field')].findIndex((node) =>
        node.textContent?.startsWith(text),
      );
    return [
      field('언제쯤 만날까요?'),
      field('어느 시간대에 만날까요?'),
      field('날짜를 정하는 기준'),
    ];
  });
  expect(order[0]).toBeGreaterThanOrEqual(0);
  expect(order[1]).toBe(order[0] + 1);
  expect(order[2]).toBe(order[1] + 1);
  for (const [name, icon] of [
    ['아침', 'lucide-sunrise'],
    ['점심', 'lucide-sun'],
    ['저녁', 'lucide-moon'],
  ])
    await expect(of(name).locator('svg').first()).toHaveClass(
      new RegExp(`\\b${icon}\\b`),
    );
  // 아침·점심 yellow, 저녁 gray (R10); the name does not take .field's gray.
  for (const [name, color] of [
    ['아침', 'rgb(227, 173, 50)'],
    ['점심', 'rgb(227, 173, 50)'],
    ['저녁', 'rgb(161, 174, 187)'],
  ])
    await expect(of(name).locator('svg').first()).toHaveCSS('color', color);
  await expect(of('아침').locator('b')).toHaveCSS('color', 'rgb(25, 31, 40)');
  // Same part as the 일정 화면 buttons.
  await expect(group).toHaveClass(/\bslot-buttons\b/);
  await noOverflow(page);
});

test('고른 시간대는 시간 순서로 확인 시트와 만들기 요청에 담기고 만든 뒤에도 남는다', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T03:00:00.000Z'));
  const posts = await mockCreate(page);
  await openCreate(page);
  const { of } = timeButtons(page);
  await page.getByLabel('모임 이름', { exact: true }).fill('아침 모임');
  // 저녁 off first, then 아침 on: the state must still read 아침 → 점심.
  await of('저녁').click();
  await of('아침').click();
  await expectPressed(page, { 아침: true, 점심: true, 저녁: false });

  const cta = page.getByRole('button', { name: '모임 만들기', exact: true });
  const dialog = page.getByRole('dialog');
  // Escape closes the sheet; the choice stays and focus returns to the CTA.
  await cta.click();
  await expect(dialog).toHaveAccessibleName('이대로 모임을 만들까요?');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(cta).toBeFocused();
  await expectPressed(page, { 아침: true, 점심: true, 저녁: false });

  await cta.click();
  await expect(dialog).toHaveAccessibleName('이대로 모임을 만들까요?');
  await expect(dialog.locator('dt')).toHaveText([
    '모임 이름',
    '인원',
    '기간',
    '시간대',
    '날짜 기준',
  ]);
  await expect(dialog.locator('dd')).toHaveText([
    '아침 모임',
    '나를 포함해 5명',
    '12월 8일 (화) – 12월 21일 (월)',
    '아침·점심',
    '모두 가능한 날',
  ]);
  await noOverflow(page);
  expect(posts).toHaveLength(0);

  await dialog.getByRole('button', { name: '이대로 만들기' }).click();
  await expect(
    page.getByRole('heading', { name: '우리, 언제 시간 돼요?', exact: true }),
  ).toBeVisible();
  expect(posts).toEqual([
    {
      type: 'create',
      title: '아침 모임',
      start: '2026-12-08',
      end: '2026-12-21',
      size: 5,
      mode: 'all',
      times: ['아침', '점심'],
    },
  ]);

  await page.getByRole('button', { name: '내 모임으로', exact: true }).click();
  await page
    .getByRole('button', { name: '새 모임 만들기', exact: true })
    .click();
  await expectPressed(page, { 아침: true, 점심: true, 저녁: false });
});

test('시간대를 모두 끄면 확인 시트 없이 폼 아래에 오류를 보이고 요청하지 않는다', async ({
  page,
}) => {
  const posts = await mockCreate(page);
  await openCreate(page);
  const { of } = timeButtons(page);
  await page.getByLabel('모임 이름', { exact: true }).fill('시간대 없는 모임');
  await of('점심').click();
  await of('저녁').click();
  await expectPressed(page, { 아침: false, 점심: false, 저녁: false });
  await page.getByRole('button', { name: '모임 만들기', exact: true }).click();
  await expect(page.locator('main .error')).toHaveText(
    '시간대를 하나 이상 골라 주세요.',
  );
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(posts).toHaveLength(0);
});
