import { expect, test, type Page } from '@playwright/test';
import { labelDate, type Room, type TimeOfDay } from '../../lib/meeting';

// #42 일정·날짜 화면이 모임의 시간대(1–3개)만 그린다. Every /api/meeting
// request is answered here, so no sign-up or login is spent.
const user = '방장';
const today = '2026-10-05';
const day = '2026-10-06';
const cases: TimeOfDay[][] = [
  ['아침'],
  ['점심', '저녁'],
  ['아침', '점심', '저녁'],
];

function roomSnapshot(times: TimeOfDay[], overrides: Partial<Room> = {}): Room {
  return {
    id: 'times-view-room',
    code: 'TIMESVIEW001',
    title: '시간대 화면',
    start: today,
    end: '2026-10-18',
    size: 3,
    mode: 'most',
    times,
    host: user,
    members: [user, '친구', '동생'],
    responses: {},
    stage: 'schedule',
    regions: [],
    votes: {},
    round: 1,
    regionRevision: 0,
    attendees: [],
    links: [],
    emails: {},
    ...overrides,
  };
}

async function openRoom(page: Page, room: Room) {
  await page.clock.setFixedTime(new Date(today + 'T12:00:00+09:00'));
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { user, rooms: [room] } });
      return;
    }
    await route.fulfill({ status: 400, json: { error: '시험에서 막은 요청' } });
  });
  await page.goto('/');
  await page
    .getByRole('button')
    .filter({
      has: page.getByRole('heading', { name: room.title, exact: true }),
    })
    .click();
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

// R6: one row of buttons, each [icon · check] over a one-line name.
async function expectTimeLayout(page: Page, row = '.slot-panel .slot-buttons') {
  const buttons = await page.locator(row + ' button').evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = (selector: string) =>
        node
          .querySelector(selector)!
          .getBoundingClientRect()
          .toJSON() as DOMRect;
      const name = node.querySelector('b')!;
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return {
        // 칸의 안쪽(테두리·padding 안) 오른쪽 끝
        contentRight:
          rect.right -
          parseFloat(style.borderRightWidth) -
          parseFloat(style.paddingRight),
        button: rect.toJSON() as DOMRect,
        icon: box('svg'),
        check: box('.slot-check'),
        name: box('b'),
        font: parseFloat(getComputedStyle(name).fontSize),
      };
    }),
  );
  expect(new Set(buttons.map((b) => b.button.top)).size).toBe(1);
  for (let i = 1; i < buttons.length; i++)
    expect(buttons[i].button.left).toBeGreaterThanOrEqual(
      buttons[i - 1].button.right,
    );
  for (const { button, contentRight, icon, check, name, font } of buttons) {
    expect(button.height).toBeLessThanOrEqual(85);
    expect(
      Math.abs(icon.top + icon.height / 2 - (check.top + check.height / 2)),
    ).toBeLessThan(1);
    expect(icon.right).toBeLessThanOrEqual(check.left);
    expect(check.right).toBeLessThanOrEqual(contentRight + 0.5);
    expect(name.right).toBeLessThanOrEqual(contentRight + 0.5);
    expect(check.width).toBeCloseTo(18, 1);
    expect(check.height).toBeCloseTo(18, 1);
    expect(name.top).toBeGreaterThanOrEqual(icon.bottom - 0.5);
    expect(name.height).toBeLessThan(font * 2);
  }
  await noOverflow(page);
}

for (const times of cases) {
  const joined = times.join('·');

  test(`${joined} 모임의 일정 고르기는 그 시간대 칸·점·안내만 보여 준다`, async ({
    page,
  }, info) => {
    await openRoom(page, roomSnapshot(times));
    await expect(page.locator('.heading p')).toHaveText(
      `가능한 날짜의 ${joined}을 골라 주세요.`,
    );
    await expect(
      page.locator('.slot-panel .slot-buttons').getByRole('button'),
    ).toHaveText(times);
    await expect(
      page.locator('.slot-panel .section-head').getByText('복수 선택 가능', {
        exact: true,
      }),
    ).toHaveCount(times.length > 1 ? 1 : 0);
    const todayCell = page.getByRole('button', {
      name: `${labelDate(today)} 선택`,
      exact: true,
    });
    await expect(todayCell.locator('small')).toHaveText('오늘');
    await expect(todayCell.locator('.dots i')).toHaveCount(times.length);
    await expectTimeLayout(page);
    const width = info.project.use.viewport!.width;
    await page.setViewportSize({ width: Math.round(width / 1.5), height: 600 });
    await expectTimeLayout(page);
  });

  test(`${joined} 모임의 중간 결과는 그 시간대 순서로 센다`, async ({
    page,
  }) => {
    const last = times.at(-1)!;
    await openRoom(
      page,
      roomSnapshot(times, {
        responses: {
          [user]: [`${today}|${last}`],
          친구: times.map((t) => `${today}|${t}`),
        },
      }),
    );
    const counts = times.map((t) => `${t} ${t === last ? 2 : 1}명`);
    await expect(
      page.getByRole('button', {
        name: `${labelDate(today)}, ${counts.join(', ')} 가능`,
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator('main > p.helper').first()).toHaveText(
      (times.length > 1
        ? `${joined} 중 더 많은 인원이 가능한 시간대를 기준으로 표시해요. `
        : '') + '진할수록 많은 친구가 가능해요. (최대 3명)',
    );
    await expect(
      page.getByLabel('선택한 날짜의 중간 결과').locator('h4'),
    ).toHaveText(times.map((t) => `${t} · ${t === last ? 2 : 1}명 가능`));
    // 가능한 친구 시트도 모임의 시간대 순서이고, Escape로 닫으면 연 버튼으로 돌아간다.
    await page.getByRole('button', { name: '내 일정 수정하기' }).click();
    const trigger = page.getByRole('button', {
      name: '이 시간에 가능한 친구 보기',
    });
    await trigger.click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.locator('.attendee-row > b')).toHaveText(times);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test(`${joined} 모임의 날짜 후보는 시간 순서 칩과 세로 수동 선택을 보여 준다`, async ({
    page,
  }, info) => {
    const last = times.at(-1)!;
    // 마지막 시간대가 3명으로 가장 많아도 칩은 아침 → 점심 → 저녁이다.
    const all = times.map((t) => `${day}|${t}`);
    await openRoom(
      page,
      roomSnapshot(times, {
        stage: 'date',
        responses: { [user]: all, 친구: all, 동생: [`${day}|${last}`] },
      }),
    );
    const chips = page.locator('.candidate-slots button');
    await expect(chips).toHaveText(times.map((t) => `${t} 확정`));
    const help = page.getByRole('button', {
      name: `${labelDate(day)} 가능한 친구 보기`,
    });
    await help.click();
    const bubble = page.getByRole('region', { name: '시간대별 가능한 친구' });
    await expect(bubble.locator('strong')).toHaveText(
      times.map((t) => `${t} · ${t === last ? 3 : 2}명 가능`),
    );
    await page.keyboard.press('Escape');
    await expect(bubble).toHaveCount(0);
    await expect(help).toHaveAttribute('aria-expanded', 'false');
    await page.getByLabel('다른 날짜', { exact: true }).fill(day);
    const manual = page.locator('.manual-date-buttons button');
    await expect(manual).toHaveText(times.map((t) => `${t}으로 다시 확인`));
    await expect(page.locator('.manual-date .two-buttons')).toHaveCount(0);
    const width = info.project.use.viewport!.width;
    for (const size of [width, Math.round(width / 1.5)]) {
      await page.setViewportSize({ width: size, height: 900 });
      const boxes = await manual.evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().toJSON() as DOMRect),
      );
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i].top).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
        expect(boxes[i].left).toBe(boxes[0].left);
      }
      const column = await page
        .locator('.date-candidate > div:nth-child(2)')
        .evaluate((node) => node.getBoundingClientRect().right);
      const boxesOfChips = await chips.evaluateAll((nodes) =>
        nodes.map((node) => ({
          box: node.getBoundingClientRect().toJSON() as DOMRect,
          font: parseFloat(getComputedStyle(node).fontSize),
        })),
      );
      for (const { box, font } of boxesOfChips) {
        expect(box.right).toBeLessThanOrEqual(column + 0.5);
        // 칩 글자가 꺾여 좁은 열에 억지로 들어가지 않고 한 줄이다(한 줄 34px, 두 줄로 꺾이면 52px).
        expect(box.height).toBeLessThan(font * 4);
      }
      // 세 칩은 150% 확대(240·287)에서 한 줄에 다 못 들어가 다음 줄로 넘어간다.
      if (times.length === 3 && size < width)
        expect(
          new Set(boxesOfChips.map(({ box }) => box.top)).size,
        ).toBeGreaterThan(1);
      await noOverflow(page);
    }
  });
}

test('만들기 화면의 세 시간대 버튼도 같은 모양으로 한 줄에 든다', async ({
  page,
}, info) => {
  await page.route('**/api/meeting', (route) =>
    route.fulfill({ json: { user, rooms: [] } }),
  );
  await page.goto('/');
  await page
    .getByRole('button', { name: '새 모임 만들기', exact: true })
    .click();
  const group = page.getByRole('group', {
    name: '어느 시간대에 만날까요?',
    exact: true,
  });
  await group.getByRole('button', { name: '아침', exact: true }).click();
  await expect(group.getByRole('button')).toHaveText(['아침', '점심', '저녁']);
  const row = '.field .slot-buttons';
  await expectTimeLayout(page, row);
  const width = info.project.use.viewport!.width;
  await page.setViewportSize({ width: Math.round(width / 1.5), height: 600 });
  await expectTimeLayout(page, row);
});

test('참석 확인의 두 버튼은 가로 그대로다', async ({ page }) => {
  await openRoom(
    page,
    roomSnapshot(['아침', '점심', '저녁'], {
      stage: 'confirm',
      date: `${day}|아침`,
      attendees: [],
      confirmations: {},
    }),
  );
  const yes = page.getByRole('button', { name: '갈 수 있어요', exact: true });
  const no = page.getByRole('button', { name: '이번엔 어려워요', exact: true });
  await expect(yes).toBeVisible();
  const [a, b] = [(await yes.boundingBox())!, (await no.boundingBox())!];
  expect(a.y).toBe(b.y);
  expect(a.x + a.width).toBeLessThanOrEqual(b.x);
});

test('홈 안내는 아침·점심·저녁을 말한다', async ({ page }) => {
  await page.route('**/api/meeting', (route) =>
    route.fulfill({ json: { user, rooms: [] } }),
  );
  await page.goto('/');
  await expect(page.locator('.tip b')).toHaveText(
    '아침·점심·저녁으로 가볍게 정해요.',
  );
});
