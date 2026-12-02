// 동작 고정 테스트(#25 티켓 ①): 화면 미리 검사 함수의 판정.
// 연결 부분(import와 호출 함수)만 티켓 ②에서 room-rules로 바꾼다. 기대값 표는 S16 행만 바뀐다(D12).
// ── 연결 부분 ──
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newRoom, type Room } from '../lib/meeting';
import {
  isSelectableDate,
  koreanToday,
  millisecondsUntilKoreanMidnight,
  regionVoteOptions,
  validRegionVote,
} from '../lib/meeting-view';

const selectable = (room: Room, date: string, today: string) =>
  isSelectableDate(room, date, today);
const canVote = (room: Room, user: string, choices: unknown) =>
  validRegionVote(room, user, choices as string[]);
const options = (room: Room) => regionVoteOptions(room);
const todayAt = (now: Date) => koreanToday(now);
const untilMidnight = (now: Date) => millisecondsUntilKoreanMidnight(now);
// ── 연결 부분 끝 ──

function room(overrides: Partial<Room> = {}): Room {
  return {
    ...newRoom(
      '화면 모임',
      '방장',
      '2026-09-22',
      '2026-10-12',
      3,
      'all',
      'view',
    ),
    members: ['방장', '친구', '다른친구'],
    attendees: ['방장', '친구'],
    regions: ['A', 'B', 'C'],
    stage: 'region',
    ...overrides,
  };
}
const runoff = (overrides: Partial<Room> = {}) =>
  room({ round: 2, tied: ['A', 'B'], ...overrides });

const selectableCases: [string, string, string, boolean][] = [
  ['오늘 이전(기간 안)', '2026-10-01', '2026-10-02', false],
  ['오늘', '2026-10-02', '2026-10-02', true],
  ['기간 끝', '2026-10-12', '2026-10-02', true],
  ['기간 끝 다음 날', '2026-10-13', '2026-10-02', false],
  ['기간 시작(오늘이 더 이름)', '2026-09-22', '2026-09-20', true],
  ['기간 시작 전날', '2026-09-21', '2026-09-20', false],
];
for (const [name, date, today, expected] of selectableCases)
  void test(`S11 isSelectableDate: ${name}`, () => {
    assert.equal(selectable(room(), date, today), expected);
  });

const optionCases: [string, Room, string[]][] = [
  ['1차는 전체 후보', room(), ['A', 'B', 'C']],
  ['재투표는 동률 후보', runoff(), ['A', 'B']],
  ['재투표인데 tied 없음은 빈 목록', room({ round: 2 }), []],
  [
    'tie 단계 1차는 전체 후보',
    room({ stage: 'tie', tied: ['A', 'B'] }),
    ['A', 'B', 'C'],
  ],
];
for (const [name, source, expected] of optionCases)
  void test(`S9 regionVoteOptions: ${name}`, () => {
    assert.deepEqual(options(source), expected);
  });

const voteCases: [string, Room, string, unknown, boolean][] = [
  ['1차 1개', room(), '방장', ['A'], true],
  ['1차 2개', room(), '방장', ['A', 'B'], true],
  ['1차 3개', room(), '방장', ['A', 'B', 'C'], false],
  ['1차 0개', room(), '방장', [], false],
  ['1차 중복', room(), '방장', ['A', 'A'], false],
  ['1차 후보 밖', room(), '방장', ['D'], false],
  ['재투표 1개', runoff(), '친구', ['B'], true],
  ['재투표 2개', runoff(), '친구', ['A', 'B'], false],
  ['재투표 동률 밖 후보', runoff(), '친구', ['C'], false],
  ['비참석자(구성원)', room(), '다른친구', ['A'], false],
  [
    '비참석 방장',
    room({ attendees: ['친구', '다른친구'] }),
    '방장',
    ['A'],
    false,
  ],
  ['tie 단계', room({ stage: 'tie', tied: ['A', 'B'] }), '방장', ['A'], false],
  ['final 단계', room({ stage: 'final' }), '방장', ['A'], false],
  ['재투표인데 tied 없음', room({ round: 2 }), '방장', ['A'], false],
  ['배열 아님(숫자)', room(), '방장', 1, false],
  ['배열 아님(객체)', room(), '방장', {}, false],
  ['비참석자에 null', room(), '다른친구', null, false],
];
for (const [name, source, user, choices, expected] of voteCases)
  void test(`S9 validRegionVote: ${name}`, () => {
    assert.equal(canVote(source, user, choices), expected);
  });

const typeErrorCases: [string, unknown, string][] = [
  ['null', null, "Cannot read properties of null (reading 'length')"],
  [
    'undefined',
    undefined,
    "Cannot read properties of undefined (reading 'length')",
  ],
  ['문자열', 'A', 'choices.every is not a function'],
];
for (const [name, choices, message] of typeErrorCases)
  void test(`S16 validRegionVote: 참석자의 배열 아닌 선택(${name})은 지금 예외를 던진다`, () => {
    assert.throws(() => canVote(room(), '방장', choices), {
      name: 'TypeError',
      message,
    });
  });

const clockCases: [string, string, string, number][] = [
  ['한국 자정 1초 전', '2026-12-31T14:59:59.000Z', '2026-12-31', 1000],
  [
    '한국 자정(연도 경계)',
    '2026-12-31T15:00:00.000Z',
    '2027-01-01',
    86_400_000,
  ],
  [
    'UTC 자정은 한국 09:00',
    '2026-10-01T00:00:00.000Z',
    '2026-10-01',
    54_000_000,
  ],
  [
    '윤년 2월 말 한국 23:30',
    '2028-02-29T14:30:00.000Z',
    '2028-02-29',
    1_800_000,
  ],
];
for (const [name, iso, expectedDay, expectedMs] of clockCases)
  void test(`S15 koreanToday·millisecondsUntilKoreanMidnight: ${name}`, () => {
    const now = new Date(iso);
    assert.equal(todayAt(now), expectedDay);
    assert.equal(untilMidnight(now), expectedMs);
  });
