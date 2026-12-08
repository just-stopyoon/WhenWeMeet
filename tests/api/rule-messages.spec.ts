// 동작 고정 테스트(#25 티켓 ①): POST /api/meeting의 생성·링크 주소 판정 문구(workerd 실제 응답).
// 행 이름은 #25 "기대 동작 표"의 A번호다. 공유 계정의 요청 제한(계정별 15분 300회) 때문에 세 계정에 나눠 보낸다.
import {
  test,
  expect,
  action,
  addDays,
  getRoom,
  postRawAction,
  prepareRoom,
  today,
  uniqueTitle,
  type Room,
  type TestAccount,
} from '../support/fixtures';

const SETTINGS = '모임 설정을 확인해 주세요.';
const PERIOD = '기간은 7~31일로 선택해 주세요.';

const createPayload = (input: Record<string, unknown>) => {
  const start = today();
  return {
    type: 'create',
    title: uniqueTitle('고정 생성'),
    start,
    end: addDays(start, 13),
    size: 3,
    mode: 'all',
    ...input,
  };
};
async function expectMessage(
  account: TestAccount,
  payload: unknown,
  message: string,
) {
  const response = await postRawAction(account, payload);
  expect(response.status(), JSON.stringify(payload)).toBe(400);
  expect(await response.json(), JSON.stringify(payload)).toEqual({
    error: message,
  });
}
// 생성 응답 전체. id·code는 형식을 먼저 단언한 뒤 받은 값으로 채운다.
function expectCreated(
  room: Room,
  host: TestAccount,
  fields: Pick<Room, 'title' | 'start' | 'end' | 'size' | 'mode'>,
) {
  expect(room.id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  expect(room.code).toMatch(/^[0-9A-F]{12}$/);
  expect(room).toEqual({
    id: room.id,
    code: room.code,
    ...fields,
    times: ['점심', '저녁'],
    host: host.name,
    members: [host.name],
    memberNames: { [host.name]: host.name },
    responses: {},
    stage: 'schedule',
    regions: [
      '홍대, 신촌',
      '건대, 성수',
      '잠실, 송파',
      '강남, 역삼',
      '압구정, 로데오',
      '이태원, 한남',
      '용산, 삼각지',
      '신사, 논현',
      '명동, 을지로',
      '합정, 망원',
      '연남',
    ],
    votes: {},
    round: 1,
    attendees: [],
    links: [],
    emails: {},
  });
}
// 요청을 세 계정에 돌려 가며 보낸다.
const pick = (accounts: readonly TestAccount[], index: number) =>
  accounts[index % accounts.length];

test('A19 create: 필드가 틀리면 설정 문구로 거절한다', async ({ accounts }) => {
  const start = today();
  const invalid: Record<string, unknown>[] = [
    { title: 123 },
    { title: null },
    { title: '' },
    { title: '   ' },
    { title: '가'.repeat(61) },
    { title: ' ' + '가'.repeat(60) },
    { start: undefined },
    { start: '2099/01/01', end: '2099/01/14' },
    { end: 20990114 },
    { start: '2099-1-01', end: '2099-01-14' },
    { end: '2099/01/14' },
    { end: '2099-1-14' },
    { start: addDays(start, -1), end: addDays(start, 12) },
    { size: '3' },
    { size: 2.5 },
    { size: 1 },
    { size: 11 },
    { size: null },
    { mode: 'unknown' },
    { mode: undefined },
  ];
  for (const [index, input] of invalid.entries())
    await expectMessage(pick(accounts, index), createPayload(input), SETTINGS);
});

test('A20 create: 기간 6일·32일·끝이 시작보다 앞서면 기간 문구로 거절한다', async ({
  accounts,
}) => {
  const start = today();
  for (const [index, end] of [
    addDays(start, 5),
    addDays(start, 31),
    addDays(start, -1),
  ].entries())
    await expectMessage(
      pick(accounts, index),
      createPayload({ start, end }),
      PERIOD,
    );
});

test('A21 create: 정원 2·10, 기간 7·31일, 시작이 오늘이면 생성된다', async ({
  accounts,
}) => {
  const start = today();
  const cases: [TestAccount, number, string][] = [
    [accounts[0], 2, addDays(start, 6)],
    [accounts[1], 10, addDays(start, 30)],
  ];
  for (const [account, size, end] of cases) {
    const title = uniqueTitle('고정 경계');
    const room = await action(account, {
      type: 'create',
      title,
      start,
      end,
      size,
      mode: 'most',
    });
    try {
      expectCreated(room, account, { title, start, end, size, mode: 'most' });
    } finally {
      await action(account, { type: 'close', roomId: room.id });
    }
  }
});

test('A22 create: 필드와 기간이 함께 틀리면 설정 문구가 먼저다', async ({
  accounts,
}) => {
  const start = today();
  for (const [index, input] of [
    { size: 1, end: addDays(start, 5) },
    { title: '', end: addDays(start, 31) },
    { mode: 'x', end: addDays(start, -1) },
  ].entries())
    await expectMessage(pick(accounts, index), createPayload(input), SETTINGS);
});

test('A26 create: 정규식에는 맞지만 달력에 없는 날짜도 지금은 받는다', async ({
  accounts,
}) => {
  // 일수는 lib/meeting의 daysBetween이 Date 넘김(2월 30일 → 3월 2일)으로 센다.
  const created: [TestAccount, string, string][] = [
    [accounts[2], '2099-02-30', '2099-03-08'],
    [accounts[0], '2099-02-29', '2099-03-07'],
  ];
  for (const [account, start, end] of created) {
    const title = uniqueTitle('고정 달력');
    const room = await action(account, {
      type: 'create',
      title,
      start,
      end,
      size: 3,
      mode: 'all',
    });
    try {
      expectCreated(room, account, { title, start, end, size: 3, mode: 'all' });
    } finally {
      await action(account, { type: 'close', roomId: room.id });
    }
  }
  await expectMessage(
    accounts[1],
    createPayload({ start: '2099-02-30', end: '2099-03-04' }),
    PERIOD,
  );
});

// 방장은 accounts[1]이다. 생성 요청이 한 계정에 몰리지 않게 한다.
async function finalRoom(
  accounts: readonly TestAccount[],
): Promise<{ room: Room; host: TestAccount }> {
  const [, host] = accounts;
  const ordered = [host, ...accounts.filter((account) => account !== host)];
  const prepared = await prepareRoom(ordered, { start: addDays(today(), 1) });
  const room = await action(host, {
    type: 'date',
    roomId: prepared.id,
    slot: `${prepared.start}|점심`,
  });
  await Promise.all(
    ordered.map((account) =>
      action(account, {
        type: 'vote',
        roomId: room.id,
        choices: ['연남'],
        round: room.round,
        regionRevision: room.regionRevision ?? 0,
      }),
    ),
  );
  const final = await getRoom(host, room.id);
  expect(final.stage).toBe('final');
  return { room: final, host };
}
const linkPayload = (room: Room, url: string) => ({
  type: 'addLink',
  roomId: room.id,
  url,
  name: '고정 링크',
  category: 'food',
});

test('A15 addLink: URL 파싱 실패는 링크 문구로 거절한다', async ({
  accounts,
}) => {
  const { room, host } = await finalRoom(accounts);
  try {
    const author = accounts[2];
    for (const url of ['abc', '', 'http://'])
      await expectMessage(
        author,
        linkPayload(room, url),
        '올바른 http 또는 https 링크를 입력해 주세요.',
      );
    expect((await getRoom(author, room.id)).links).toEqual([]);
  } finally {
    await action(host, { type: 'close', roomId: room.id });
  }
});

test('A16 addLink: http(s)가 아닌 주소는 링크 문구로 거절한다', async ({
  accounts,
}) => {
  const { room, host } = await finalRoom(accounts);
  try {
    const author = accounts[0];
    for (const url of ['javascript:alert(1)', 'ftp://example.com/x'])
      await expectMessage(
        author,
        linkPayload(room, url),
        '올바른 http 또는 https 링크를 입력해 주세요.',
      );
    expect((await getRoom(author, room.id)).links).toEqual([]);
  } finally {
    await action(host, { type: 'close', roomId: room.id });
  }
});
