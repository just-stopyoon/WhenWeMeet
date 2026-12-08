import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, newRoom, type Room } from '../lib/meeting';
import {
  PERIOD_DAYS,
  ROOM_SIZE,
  addLinkError,
  addRegionError,
  createRoomError,
  expiresOn,
  isEnded,
  isSelectableDate,
  koreanToday,
  linkUrlError,
  millisecondsUntilKoreanMidnight,
  regionVoteError,
  regionVoteLimit,
  regionVoteOptions,
} from '../lib/room-rules';

const fallback = '지금은 이 작업을 할 수 없어요.';
const staleVote = '마감되었거나 지난 회차의 투표예요. 새로 확인해 주세요.';
const badSettings = '모임 설정을 확인해 주세요.';
const badPeriod = '기간은 7~31일로 선택해 주세요.';
const regionClosed = '1차 지역 투표가 마감되어 추가할 수 없어요.';
const emptyRegion = '지역을 입력해 주세요.';
const duplicateRegion = '이미 있는 지역이에요.';
const badLink = '올바른 http 또는 https 링크를 입력해 주세요.';
const duplicateLink = '이미 추가한 링크예요.';
const noTimes = '시간대를 하나 이상 골라 주세요.';

function room(): Room {
  return {
    ...newRoom(
      '친구 모임',
      '방장',
      '2026-09-22',
      '2026-10-12',
      2,
      'all',
      'room-1',
    ),
    members: ['방장', '친구'],
    attendees: ['방장', '친구'],
    regions: ['A', 'B', 'C'],
    stage: 'region',
  };
}

void test('만료일은 약속일 이틀 뒤, 약속일이 없으면 기간 끝 다음 날이다', () => {
  const current = room();
  assert.equal(expiresOn(current), '2026-10-13');
  assert.equal(
    expiresOn({ ...current, date: '2026-10-01|저녁' }),
    '2026-10-03',
  );
});

void test('만료일 전날까지 열려 있고 만료일과 closed는 끝난 모임이다', () => {
  const current = room();
  assert.equal(isEnded(current, '2026-10-12'), false);
  assert.equal(isEnded(current, '2026-10-13'), true);
  const dated = { ...current, date: '2026-10-01|점심' };
  assert.equal(isEnded(dated, '2026-10-02'), false);
  assert.equal(isEnded(dated, '2026-10-03'), true);
  assert.equal(isEnded({ ...current, stage: 'closed' }, '2026-09-22'), true);
});

void test('수동 날짜와 기존에 선택한 슬롯에도 오늘 이후의 기간 제한을 적용한다', () => {
  const current = room();
  assert.equal(isSelectableDate(current, '2026-10-01', '2026-10-02'), false);
  assert.equal(isSelectableDate(current, '2026-10-02', '2026-10-02'), true);
  assert.equal(isSelectableDate(current, '2026-10-13', '2026-10-02'), false);
});

void test('오늘이 기간 시작보다 이르면 기간 시작부터 끝까지 고를 수 있다', () => {
  const current = room();
  assert.equal(isSelectableDate(current, '2026-09-21', '2026-09-20'), false);
  assert.equal(isSelectableDate(current, '2026-09-22', '2026-09-20'), true);
  assert.equal(isSelectableDate(current, '2026-10-12', '2026-09-20'), true);
  assert.equal(isSelectableDate(current, '2026-10-13', '2026-09-20'), false);
});

void test('한국 자정과 연도 경계에서 날짜와 다음 갱신 시각을 계산한다', () => {
  const before = new Date('2026-12-31T14:59:59.000Z');
  const midnight = new Date('2026-12-31T15:00:00.000Z');
  assert.equal(koreanToday(before), '2026-12-31');
  assert.equal(millisecondsUntilKoreanMidnight(before), 1000);
  assert.equal(koreanToday(midnight), '2027-01-01');
  assert.equal(millisecondsUntilKoreanMidnight(midnight), 86_400_000);
});

void test('1차는 전체 후보에서 2개까지, 재투표는 동률 후보에서 1개를 고른다', () => {
  const current = room();
  assert.deepEqual(regionVoteOptions(current), ['A', 'B', 'C']);
  assert.equal(regionVoteLimit(current), 2);
  const runoff = { ...current, round: 2, tied: ['A', 'B'] };
  assert.deepEqual(regionVoteOptions(runoff), ['A', 'B']);
  assert.equal(regionVoteLimit(runoff), 1);
  assert.deepEqual(regionVoteOptions({ ...current, round: 2 }), []);
});

void test('재투표에서는 동률 후보 하나만 고를 수 있다', () => {
  const current = room();
  const runoff = { ...current, round: 2, tied: ['A', 'B'], votes: {} };
  assert.equal(regionVoteError(runoff, '친구', ['B']) === undefined, true);
  assert.equal(
    regionVoteError(runoff, '친구', ['A', 'B']) === undefined,
    false,
  );
  assert.equal(regionVoteError(runoff, '친구', ['C']) === undefined, false);
});

void test('비참석자는 지역 투표를 할 수 없다', () => {
  const spectator = { ...room(), attendees: ['방장'] };
  assert.equal(regionVoteError(spectator, '친구', ['A']) === undefined, false);
});

void test('빈 결선 후보와 중복 선택은 제출할 수 없다', () => {
  const current = room();
  assert.equal(regionVoteError(current, '친구', []) === undefined, false);
  assert.equal(
    regionVoteError(current, '친구', ['A', 'A']) === undefined,
    false,
  );
  assert.equal(
    regionVoteError({ ...current, round: 2, tied: [] }, '친구', ['A']) ===
      undefined,
    false,
  );
  assert.equal(
    regionVoteError({ ...current, stage: 'tie' }, '친구', ['A']) === undefined,
    false,
  );
});

const voteErrors: [string, Room, string, unknown, string | undefined][] = [
  ['1차 2개', room(), '친구', ['A', 'C'], undefined],
  ['1차 3개', room(), '친구', ['A', 'B', 'C'], fallback],
  ['1차 0개', room(), '친구', [], fallback],
  ['1차 중복', room(), '친구', ['A', 'A'], fallback],
  [
    '재투표 1개',
    { ...room(), round: 2, tied: ['A', 'B'] },
    '친구',
    ['B'],
    undefined,
  ],
  [
    '재투표 2개',
    { ...room(), round: 2, tied: ['A', 'B'] },
    '친구',
    ['A', 'B'],
    fallback,
  ],
  [
    '재투표 동률 밖',
    { ...room(), round: 2, tied: ['A', 'B'] },
    '친구',
    ['C'],
    fallback,
  ],
  ['후보 밖', room(), '친구', ['D'], fallback],
  ['재투표인데 tied 없음', { ...room(), round: 2 }, '친구', ['A'], fallback],
  [
    '단계가 region 아님',
    { ...room(), stage: 'final' },
    '친구',
    ['A'],
    staleVote,
  ],
  ['비참석 방장', { ...room(), attendees: ['친구'] }, '방장', ['A'], staleVote],
  [
    '비참석자에 타입이 틀린 선택',
    { ...room(), attendees: ['방장'] },
    '친구',
    null,
    staleVote,
  ],
  ['null', room(), '친구', null, fallback],
  ['undefined', room(), '친구', undefined, fallback],
  ['문자열', room(), '친구', 'A', fallback],
  ['숫자', room(), '친구', 1, fallback],
  ['객체', room(), '친구', { 0: 'A', length: 1 }, fallback],
  ['문자열 아닌 원소', room(), '친구', [1], fallback],
];
for (const [name, source, user, choices, expected] of voteErrors)
  void test(`regionVoteError: ${name}`, () => {
    assert.equal(regionVoteError(source, user, choices), expected);
  });

void test('정원은 2–10명, 기간은 7–31일이다', () => {
  assert.deepEqual(ROOM_SIZE, { min: 2, max: 10 });
  assert.deepEqual(PERIOD_DAYS, { min: 7, max: 31 });
});

const today = '2099-03-10';
const valid = {
  title: '친구 모임',
  start: today,
  end: addDays(today, 6),
  size: 5,
  mode: 'all',
};
const createCases: [string, Record<string, unknown>, string | undefined][] = [
  ['기본 입력', {}, undefined],
  ['정원 1', { size: 1 }, badSettings],
  ['정원 2', { size: 2 }, undefined],
  ['정원 10', { size: 10 }, undefined],
  ['정원 11', { size: 11 }, badSettings],
  ['정원 2.5', { size: 2.5 }, badSettings],
  ["정원 '3'", { size: '3' }, badSettings],
  ['정원 null', { size: null }, badSettings],
  ['정원 누락', { size: undefined }, badSettings],
  ['기간 6일', { end: addDays(today, 5) }, badPeriod],
  ['기간 7일', { end: addDays(today, 6) }, undefined],
  ['기간 31일', { end: addDays(today, 30) }, undefined],
  ['기간 32일', { end: addDays(today, 31) }, badPeriod],
  ['끝 < 시작', { end: addDays(today, -1) }, badPeriod],
  ['시작 = 어제', { start: addDays(today, -1) }, badSettings],
  ['시작 = 오늘', { start: today }, undefined],
  ['제목 빈 값', { title: '' }, badSettings],
  ['제목 공백', { title: '   ' }, badSettings],
  ['제목 60자', { title: '가'.repeat(60) }, undefined],
  ['제목 61자', { title: '가'.repeat(61) }, badSettings],
  ['제목 trim 전 61자', { title: ' ' + '가'.repeat(60) }, badSettings],
  ['제목 숫자', { title: 123 }, badSettings],
  ['제목 누락', { title: undefined }, badSettings],
  ['mode most', { mode: 'most' }, undefined],
  ['mode 틀림', { mode: 'some' }, badSettings],
  ['mode 배열', { mode: ['all'] }, badSettings],
  ['시작 형식 틀림', { start: '2099/03/10' }, badSettings],
  ['시작 null', { start: null }, badSettings],
  ['시작 누락', { start: undefined }, badSettings],
  ['시작 숫자', { start: 20990310 }, badSettings],
  ['끝 null', { end: null }, badSettings],
  ['끝 형식 틀림', { end: '2099-3-16' }, badSettings],
  ['끝 숫자', { end: 20990316 }, badSettings],
  ['필드도 기간도 틀림', { size: 11, end: addDays(today, 40) }, badSettings],
  ['시간대 없음', { times: undefined }, undefined],
  ['시간대 아침', { times: ['아침'] }, undefined],
  ['시간대 셋', { times: ['아침', '점심', '저녁'] }, undefined],
  ['시간대 순서 섞임', { times: ['저녁', '아침'] }, undefined],
  ['시간대 빈 배열', { times: [] }, noTimes],
  ['시간대 새벽', { times: ['새벽'] }, badSettings],
  ['시간대 중복', { times: ['아침', '아침'] }, badSettings],
  ['시간대 넷', { times: ['아침', '점심', '저녁', '아침'] }, badSettings],
  ['시간대 문자열', { times: '아침' }, badSettings],
  ['시간대 숫자 배열', { times: [1] }, badSettings],
  ['시간대 null', { times: null }, badSettings],
  [
    '기간 32일 + 시간대 빈 배열',
    { end: addDays(today, 31), times: [] },
    badPeriod,
  ],
  [
    '기간 32일 + 시간대 새벽',
    { end: addDays(today, 31), times: ['새벽'] },
    badSettings,
  ],
  ['정원 11 + 시간대 빈 배열', { size: 11, times: [] }, badSettings],
];
for (const [name, change, expected] of createCases)
  void test(`createRoomError: ${name}`, () => {
    assert.equal(createRoomError({ ...valid, ...change }, today), expected);
  });

const regionCases: [string, Room, unknown, string | undefined][] = [
  ['새 이름', room(), '새 지역', undefined],
  ['25자', room(), '가'.repeat(25), undefined],
  ['특수 이름', room(), '__proto__', undefined],
  ['단계가 final', { ...room(), stage: 'final' }, '새 지역', regionClosed],
  ['단계가 tie', { ...room(), stage: 'tie' }, '새 지역', regionClosed],
  [
    '재투표',
    { ...room(), round: 2, tied: ['A', 'B'] },
    '새 지역',
    regionClosed,
  ],
  ['S4 단계가 아님 + 중복', { ...room(), stage: 'final' }, 'A', regionClosed],
  ['S5 단계가 아님 + 빈 값', { ...room(), stage: 'final' }, '', regionClosed],
  ['단계가 아님 + 타입 틀림', { ...room(), stage: 'tie' }, null, regionClosed],
  ['숫자', room(), 1, fallback],
  ['null', room(), null, fallback],
  ['누락', room(), undefined, fallback],
  ['배열', room(), ['새 지역'], fallback],
  ['객체', room(), { trim: '' }, fallback],
  ['빈 값', room(), '', emptyRegion],
  ['공백', room(), ' \t\n', emptyRegion],
  ['공백 25자', room(), ' '.repeat(25), emptyRegion],
  ['A23 공백 26자', room(), ' '.repeat(26), emptyRegion],
  ['26자', room(), '가'.repeat(26), fallback],
  ['trim 전 26자', room(), ` ${'가'.repeat(25)}`, fallback],
  ['A24 중복 + 공백 25개(26자)', room(), 'A' + ' '.repeat(25), fallback],
  ['중복', room(), 'A', duplicateRegion],
  ['trim하면 중복', room(), ' A ', duplicateRegion],
];
for (const [name, source, input, expected] of regionCases)
  void test(`addRegionError: ${name}`, () => {
    assert.equal(addRegionError(source, input), expected);
  });

function final(): Room {
  return {
    ...room(),
    stage: 'final',
    region: 'A',
    links: [
      {
        id: 'link-1',
        author: '방장',
        url: 'https://example.com/place',
        name: '있던 곳',
        category: 'food',
      },
    ],
  };
}
const urlCases: [string, string, 'food' | 'cafe', string | undefined][] = [
  ['https', 'https://example.com/new', 'food', undefined],
  ['http', 'http://example.com', 'cafe', undefined],
  ['다른 분류의 같은 주소', 'https://example.com/place', 'cafe', undefined],
  ['파싱 실패', 'abc', 'food', badLink],
  ['빈 값', '', 'food', badLink],
  ['호스트 없음', 'http://', 'food', badLink],
  ['javascript', 'javascript:alert(1)', 'food', badLink],
  ['ftp', 'ftp://example.com/x', 'food', badLink],
  ['data', 'data:,x', 'food', badLink],
  ['같은 분류의 같은 주소', 'https://example.com/place', 'food', duplicateLink],
  ['href가 같은 주소', 'HTTPS://EXAMPLE.com/place', 'food', duplicateLink],
];
for (const [name, url, category, expected] of urlCases)
  void test(`linkUrlError: ${name}`, () => {
    assert.equal(linkUrlError(final(), url, category), expected);
  });

const link = {
  url: 'https://example.com/new',
  name: '새 곳',
  category: 'food',
};
const linkCases: [string, Room, Record<string, unknown>, string | undefined][] =
  [
    ['기본 입력', final(), {}, undefined],
    ['이름 빈 값', final(), { name: '' }, undefined],
    ['이름 120자', final(), { name: '가'.repeat(120) }, undefined],
    [
      '주소 4096자',
      final(),
      { url: 'https://example.com/' + 'a'.repeat(4076) },
      undefined,
    ],
    ['단계가 region', room(), {}, fallback],
    ['단계가 tie', { ...final(), stage: 'tie' }, {}, fallback],
    ['주소 숫자', final(), { url: 1 }, fallback],
    ['주소 배열', final(), { url: ['https://example.com/new'] }, fallback],
    ['주소 null', final(), { url: null }, fallback],
    ['주소 누락', final(), { url: undefined }, fallback],
    [
      '주소 4097자',
      final(),
      { url: 'https://example.com/' + 'a'.repeat(4077) },
      fallback,
    ],
    ['이름 숫자', final(), { name: 1 }, fallback],
    ['이름 null', final(), { name: null }, fallback],
    ['이름 배열', final(), { name: ['새 곳'] }, fallback],
    ['이름 누락', final(), { name: undefined }, fallback],
    ['이름 121자', final(), { name: '가'.repeat(121) }, fallback],
    ['분류 bar', final(), { category: 'bar' }, fallback],
    ['분류 누락', final(), { category: undefined }, fallback],
    ['분류 배열', final(), { category: ['food'] }, fallback],
    ['분류 null', final(), { category: null }, fallback],
    ['분류 숫자', final(), { category: 1 }, fallback],
    [
      'A25 분류 틀림 + 주소 틀림',
      final(),
      { category: 'bar', url: 'abc' },
      fallback,
    ],
    ['단계가 아님 + 주소 틀림', room(), { url: 'abc' }, fallback],
    ['주소 파싱 실패', final(), { url: 'abc' }, badLink],
    ['http(s) 아님', final(), { url: 'javascript:alert(1)' }, badLink],
    ['중복', final(), { url: 'https://example.com/place' }, duplicateLink],
  ];
for (const [name, source, change, expected] of linkCases)
  void test(`addLinkError: ${name}`, () => {
    assert.equal(addLinkError(source, { ...link, ...change }), expected);
  });
