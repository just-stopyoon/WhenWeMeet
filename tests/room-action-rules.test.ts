// 동작 고정 테스트(#25 티켓 ①): 서버 경로 applyAction의 판정 문구와 결과 상태.
// 행 이름은 #25 "기대 동작 표"의 A번호다. room-rules를 import하지 않아 기준 커밋에서도 돈다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, newRoom, type Room } from '../lib/meeting';
import { applyAction, type UnvalidatedAction } from '../lib/room-actions';

const DEFAULT = '지금은 이 작업을 할 수 없어요.';
const ENDED = '종료된 모임이에요.';
const STALE_VOTE = '마감되었거나 지난 회차의 투표예요. 새로 확인해 주세요.';
const REGION_CLOSED =
  '1차 지역 투표가 마감되기 전까지만 후보를 추가할 수 있어요.';
const DUPLICATE_LINK = '이미 추가한 링크예요.';
const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const members = ['방장', '친구', '다른친구'];
function room(overrides: Partial<Room> = {}): Room {
  return {
    ...newRoom(
      '고정 모임',
      '방장',
      '2099-01-01',
      '2099-01-14',
      3,
      'all',
      'fixed',
    ),
    members: [...members],
    attendees: ['방장', '친구'],
    date: '2099-01-01|점심',
    stage: 'region',
    ...overrides,
  };
}
const rejects = (
  source: Room,
  user: string,
  action: UnvalidatedAction,
  message: string,
) => assert.throws(() => applyAction(source, user, action), { message });
const vote = (choices: unknown, extra: Partial<UnvalidatedAction> = {}) => ({
  type: 'vote',
  choices,
  round: 1,
  regionRevision: 0,
  ...extra,
});
const link = (fields: Record<string, unknown> = {}) => ({
  type: 'addLink',
  url: 'https://example.com/place',
  name: '장소',
  category: 'food',
  ...fields,
});

void test('A1 closed인 모임에는 어떤 작업이든 종료 문구로 거절한다', () => {
  const closed = room({ stage: 'closed' });
  for (const action of [
    { type: 'join' },
    { type: 'close' },
    vote(['연남']),
    { type: 'region', name: '새 지역' },
    link(),
    { type: 'unknown' },
  ])
    rejects(closed, '방장', action, ENDED);
  rejects(closed, '외부인', { type: 'join' }, ENDED);
});

void test('A2 만료 경계: 약속일 어제·기간 끝 오늘은 허용, 약속일 그제·기간 끝 어제는 거절', () => {
  const now = today();
  const dated = (date: string) =>
    room({
      stage: 'final',
      start: addDays(date, -7),
      end: addDays(date, 7),
      date: `${date}|점심`,
      region: '연남',
    });
  const undated = (end: string) =>
    room({
      stage: 'schedule',
      start: addDays(end, -7),
      end,
      date: undefined,
      attendees: [],
    });
  assert.equal(
    applyAction(dated(addDays(now, -1)), '방장', { type: 'close' }).stage,
    'closed',
  );
  rejects(dated(addDays(now, -2)), '방장', { type: 'close' }, ENDED);
  assert.equal(
    applyAction(undated(now), '방장', { type: 'close' }).stage,
    'closed',
  );
  rejects(undated(addDays(now, -1)), '방장', { type: 'close' }, ENDED);
});

void test('A3 date: 오늘 이전·기간 밖 날짜는 기본 문구로 거절한다', () => {
  const now = today();
  const source = room({
    stage: 'date',
    start: addDays(now, -3),
    end: addDays(now, 10),
    date: undefined,
    attendees: [],
  });
  for (const date of [
    addDays(now, -1),
    addDays(now, -3),
    addDays(now, -4),
    addDays(now, 11),
  ])
    rejects(source, '방장', { type: 'date', slot: `${date}|점심` }, DEFAULT);
  // 오늘 이후지만 기간 시작 전날. manual로 참석자 2명 검사를 비켜 시작 검사만 남긴다.
  rejects(
    room({
      stage: 'date',
      start: addDays(now, 2),
      end: addDays(now, 15),
      date: undefined,
      attendees: [],
    }),
    '방장',
    { type: 'date', slot: `${addDays(now, 1)}|점심`, manual: true },
    DEFAULT,
  );
});

void test('A4 vote: 단계·참석자·round·regionRevision이 다르면 지난 회차 문구로 거절한다', () => {
  rejects(room({ stage: 'tie' }), '방장', vote(['연남']), STALE_VOTE);
  rejects(room({ stage: 'final' }), '방장', vote(['연남']), STALE_VOTE);
  rejects(room(), '다른친구', vote(['연남']), STALE_VOTE);
  rejects(
    room({ attendees: ['친구', '다른친구'] }),
    '방장',
    vote(['연남']),
    STALE_VOTE,
  );
  rejects(room(), '방장', vote(['연남'], { round: 2 }), STALE_VOTE);
  rejects(room(), '방장', vote(['연남'], { round: '1' }), STALE_VOTE);
  rejects(room(), '방장', vote(['연남'], { regionRevision: 1 }), STALE_VOTE);
  rejects(
    room({ regionRevision: 2 }),
    '방장',
    vote(['연남'], { regionRevision: undefined }),
    STALE_VOTE,
  );
});

void test('A5 vote: 0개·1차 3개·재투표 2개·중복·후보 밖·배열 아님은 기본 문구로 거절한다', () => {
  rejects(room(), '방장', vote([]), DEFAULT);
  rejects(room(), '방장', vote(['연남', '건대, 성수', '잠실, 송파']), DEFAULT);
  rejects(room(), '방장', vote(['연남', '연남']), DEFAULT);
  rejects(room(), '방장', vote(['없는 지역']), DEFAULT);
  for (const choices of [null, '연남', 1, { 0: '연남' }, undefined])
    rejects(room(), '방장', vote(choices), DEFAULT);
  const runoff = room({ round: 2, tied: ['연남', '건대, 성수'] });
  rejects(runoff, '방장', vote(['연남', '건대, 성수'], { round: 2 }), DEFAULT);
  rejects(runoff, '방장', vote(['잠실, 송파'], { round: 2 }), DEFAULT);
});

void test('A6 vote: 재투표인데 tied가 없는 모임에 한 개를 고르면 지금은 JS 예외가 나간다', () => {
  assert.throws(
    () => applyAction(room({ round: 2 }), '방장', vote(['A'], { round: 2 })),
    {
      name: 'TypeError',
      message: "Cannot read properties of undefined (reading 'includes')",
    },
  );
});

void test('A7 region: region 단계가 아니거나 1차가 아니면 마감 문구로 거절한다', () => {
  for (const source of [
    room({ stage: 'confirm' }),
    room({ stage: 'tie' }),
    room({ stage: 'final' }),
    room({ round: 2, tied: ['연남', '건대, 성수'] }),
  ])
    rejects(source, '친구', { type: 'region', name: '새 지역' }, REGION_CLOSED);
});

void test('A8 region: 이름이 문자열이 아니면 기본 문구로 거절한다', () => {
  for (const name of [1, null, ['새 지역'], undefined, { trim: '' }])
    rejects(room(), '친구', { type: 'region', name }, DEFAULT);
});

void test('A9 region: trim하면 빈 이름은 기본 문구로 거절한다', () => {
  for (const name of ['', ' ', '\t\n', ' '.repeat(25)])
    rejects(room(), '친구', { type: 'region', name }, DEFAULT);
});

void test('A10 region: trim 전 25자를 넘는 새 이름은 기본 문구로 거절한다', () => {
  rejects(room(), '친구', { type: 'region', name: '가'.repeat(26) }, DEFAULT);
  rejects(
    room(),
    '친구',
    { type: 'region', name: ` ${'가'.repeat(25)}` },
    DEFAULT,
  );
  const added = applyAction(room(), '친구', {
    type: 'region',
    name: '가'.repeat(25),
  });
  assert.equal(added.regions.at(-1), '가'.repeat(25));
});

void test('A11 region: trim한 이름이 이미 후보에 있으면 기본 문구로 거절한다', () => {
  for (const name of ['연남', ' 연남 ', '홍대, 신촌'])
    rejects(room(), '친구', { type: 'region', name }, DEFAULT);
});

void test('A12 region: 단계가 아니면서 빈 이름·중복이면 단계 문구가 먼저다', () => {
  for (const name of ['', '   ', '연남'])
    rejects(
      room({ stage: 'final' }),
      '친구',
      { type: 'region', name },
      REGION_CLOSED,
    );
});

void test('A13 region: __proto__ 같은 특수 이름도 후보로 추가된다', () => {
  let current = room();
  for (const name of ['__proto__', 'constructor', 'toString'])
    current = applyAction(current, '친구', { type: 'region', name });
  assert.deepEqual(current.regions, [
    ...room().regions,
    '__proto__',
    'constructor',
    'toString',
  ]);
  const trimmed = applyAction(room(), '다른친구', {
    type: 'region',
    name: '  새 지역  ',
  });
  assert.deepEqual(trimmed, {
    ...room(),
    regions: [...room().regions, '새 지역'],
  });
});

void test('A23 region: 공백 26자는 기본 문구로 거절한다', () => {
  rejects(room(), '친구', { type: 'region', name: ' '.repeat(26) }, DEFAULT);
});

void test('A24 region: 연남과 공백 24개(26자)는 기본 문구로 거절한다', () => {
  rejects(
    room(),
    '친구',
    { type: 'region', name: '연남' + ' '.repeat(24) },
    DEFAULT,
  );
});

const final = (overrides: Partial<Room> = {}) =>
  room({ stage: 'final', region: '연남', tied: ['연남'], ...overrides });

void test('A14 addLink: final 아님·url·name·분류가 틀리면 기본 문구로 거절한다', () => {
  for (const stage of ['region', 'tie', 'confirm'] as const)
    rejects(room({ stage }), '친구', link(), DEFAULT);
  for (const fields of [
    { url: 1 },
    { url: null },
    { url: undefined },
    { url: 'https://example.com/' + 'a'.repeat(4077) },
    { name: 1 },
    { name: undefined },
    { name: '가'.repeat(121) },
    { category: 'bar' },
    { category: undefined },
    { category: ['food'] },
  ])
    rejects(final(), '친구', link(fields), DEFAULT);
});

void test('A25 addLink: 분류가 틀리고 URL도 잘못되면 기본 문구다', () => {
  rejects(final(), '친구', link({ category: 'bar', url: 'abc' }), DEFAULT);
});

void test('A15 addLink: URL 파싱 실패는 지금 new URL 예외 문구가 나간다', () => {
  for (const url of ['abc', '', 'http://'])
    assert.throws(() => applyAction(final(), '친구', link({ url })), {
      name: 'TypeError',
      message: 'Invalid URL',
    });
});

void test('A16 addLink: http(s)가 아닌 주소는 기본 문구로 거절한다', () => {
  for (const url of ['javascript:alert(1)', 'ftp://example.com/x', 'data:,x'])
    rejects(final(), '친구', link({ url }), DEFAULT);
});

void test('A17 addLink: 같은 분류에 같은 href가 있으면 중복 문구로 거절한다', () => {
  const source = final({
    links: [
      {
        id: 'link-1',
        url: 'https://example.com/place',
        name: '있던 곳',
        category: 'food',
        author: '방장',
      },
    ],
  });
  for (const url of ['https://example.com/place', 'HTTPS://EXAMPLE.com/place'])
    rejects(source, '친구', link({ url }), DUPLICATE_LINK);
  const cafe = applyAction(source, '친구', link({ category: 'cafe' }));
  assert.equal(cafe.links.length, 2);
  assert.equal(cafe.links[1].category, 'cafe');
});

void test('A18 addLink: 이름이 빈 문자열이어도 추가된다', () => {
  const source = final();
  const updated = applyAction(
    source,
    '친구',
    link({ name: '', url: 'http://Example.com' }),
  );
  assert.equal(updated.links.length, 1);
  const [added] = updated.links;
  assert.match(
    added.id,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  assert.deepEqual(updated, {
    ...source,
    links: [
      {
        id: added.id,
        author: '친구',
        url: 'http://example.com/',
        name: '',
        category: 'food',
      },
    ],
  });
});
