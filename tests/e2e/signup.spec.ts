import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('회원가입 항목과 로그인 항목을 구분하고 입력창 서체를 적용한다', async ({
  page,
}) => {
  const posts: unknown[] = [];
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { user: '', rooms: [] } });
    posts.push(route.request().postDataJSON());
    return route.fulfill({
      json: { user: 'my-id', nickname: '내 닉네임', rooms: [] },
    });
  });
  await page.goto('/');
  await expect(page.getByLabel('아이디', { exact: true })).toBeVisible();
  await expect(
    page.getByPlaceholder('친구들이 알아볼 수 있는 이름'),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '처음이에요 · 회원가입' }).click();
  await page.getByLabel('아이디', { exact: true }).fill('my-id');
  await page.getByPlaceholder('친구들이 알아볼 수 있는 이름').fill('내 닉네임');
  await page.getByLabel('숫자 4자리 비밀번호', { exact: true }).fill('0123');
  const styles = await page
    .getByLabel('아이디', { exact: true })
    .evaluate((input) => ({
      value: getComputedStyle(input).fontWeight,
      placeholder: getComputedStyle(input, '::placeholder').fontWeight,
      line:
        parseFloat(getComputedStyle(input).lineHeight) /
        parseFloat(getComputedStyle(input).fontSize),
      spacing:
        parseFloat(getComputedStyle(input).letterSpacing) /
        parseFloat(getComputedStyle(input).fontSize),
      family: getComputedStyle(input).fontFamily,
    }));
  expect(styles.value).toBe('600');
  expect(styles.placeholder).toBe('500');
  expect(styles.line).toBeCloseTo(1.5);
  expect(styles.spacing).toBeCloseTo(-0.025);
  expect(styles.family).toContain('Pretendard');
  await expect(
    page.getByRole('img', { name: '언제 만날래', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '회원가입', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '내 닉네임님',
  );
  expect(posts).toEqual([
    { type: 'signup', name: 'my-id', nickname: '내 닉네임', pin: '0123' },
  ]);
});

// Real API/D1, one sign-up attempt (the test server allows 50 sign-in or
// sign-up attempts per IP in 15 minutes). PIN checks are booleans only (#34 E1).
test('회원가입 뒤 로그아웃하면 로그인 탭과 빈 입력으로 돌아간다', async ({
  page,
}) => {
  const id = `reset${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const nickname = '초기화 확인';
  const pin = String(1000 + Math.floor(Math.random() * 9000));
  const idField = page.getByLabel('아이디', { exact: true });
  const pinField = page.getByLabel('숫자 4자리 비밀번호', { exact: true });
  const nickField = page.getByPlaceholder('친구들이 알아볼 수 있는 이름');
  await page.goto('/');
  await page.getByRole('button', { name: '처음이에요 · 회원가입' }).click();
  await idField.fill(id);
  await nickField.fill(nickname);
  await pinField.fill(pin);
  await page.getByRole('button', { name: '회원가입', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    `${nickname}님`,
  );
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page
    .getByRole('dialog', { name: '내 계정', exact: true })
    .getByRole('button', { name: '로그아웃', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toContainText('반가워요!');
  await expect(heading).toBeFocused();
  await expect(idField).toHaveValue('');
  await expect
    .poll(() =>
      pinField.evaluateAll((fields) =>
        fields.map((field) => (field as HTMLInputElement).value === ''),
      ),
    )
    .toEqual([true]);
  await expect(page.locator('main .error')).toHaveCount(0);
  await page.getByRole('button', { name: '처음이에요 · 회원가입' }).click();
  await expect(nickField).toHaveValue('');
});

// #34 T1–T3·T6–T8, mocked: the show-PIN toggle in both tabs. displayPin matches
// the screenshot value and is not an account credential.
const displayPin = '0739';

test('비밀번호 보기 토글은 두 탭에서 가림·보임을 바꾸고 포커스·입력값·Tab 순서를 지킨다', async ({
  page,
}) => {
  let posts = 0;
  await page.route('**/api/meeting', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { user: '', rooms: [] } });
      return;
    }
    posts++;
    await route.fulfill({ status: 400, json: { error: '확인용 실패' } });
  });
  await page.goto('/');
  const pin = page.getByLabel('숫자 4자리 비밀번호', { exact: true });
  const toggle = page.getByRole('button', {
    name: '비밀번호 보기',
    exact: true,
  });
  const expectShown = async (shown: boolean) => {
    await expect(pin).toHaveAttribute('type', shown ? 'text' : 'password');
    await expect(toggle).toHaveAttribute('aria-pressed', String(shown));
    await expect(
      toggle.locator(shown ? 'svg.lucide-eye-off' : 'svg.lucide-eye'),
    ).toHaveCount(1);
  };
  for (const signup of [false, true]) {
    const switchName = signup
      ? '이미 계정이 있어요 · 로그인'
      : '처음이에요 · 회원가입';
    if (signup) {
      await expectShown(true);
      await page
        .getByRole('button', { name: '처음이에요 · 회원가입', exact: true })
        .click();
      await expect(pin).toHaveValue('');
      await page
        .getByPlaceholder('친구들이 알아볼 수 있는 이름')
        .fill('보기 확인');
    }
    await expectShown(false);
    await page.getByLabel('아이디', { exact: true }).fill('toggle-user');
    await pin.fill(displayPin);
    await toggle.click();
    await expectShown(true);
    await expect(toggle).toBeFocused();
    await toggle.press('Space');
    await expectShown(false);
    await expect(toggle).toBeFocused();
    await toggle.press('Enter');
    await expectShown(true);
    await expect(toggle).toBeFocused();
    await expect(pin).toHaveValue(displayPin);
    expect(posts).toBe(signup ? 1 : 0);

    await pin.focus();
    await page.keyboard.press('Tab');
    await expect(toggle).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: switchName, exact: true }),
    ).toBeFocused();

    await pin.press('Enter');
    await expect(page.locator('main .error')).toHaveText('확인용 실패');
    expect(posts).toBe(signup ? 2 : 1);
  }
});
