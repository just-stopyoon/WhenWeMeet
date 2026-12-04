import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Room } from '../lib/meeting';
import type { MeetingSnapshot } from '../lib/meeting-contract';
import { decideEntry, isOpenableRoom, readEntry } from '../lib/room-entry';

// Moved from tests/e2e/room-entry.spec.ts (issue #30, Q5): the names are the
// e2e names verbatim. The snapshot is the e2e mock list.
const today = '2026-12-04';
const list = (...rooms: Room[]): MeetingSnapshot => ({
  user: 'entry-user',
  nickname: '진입',
  rooms,
});
// Deliberately broken rooms go through unknown (G11); valid ones stay Room.
const broken = (room: object | null) => room as unknown as Room;

const damaged = broken({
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
});
const finalRoom: Room = {
  id: 'entry-final',
  code: 'FINAL0000000',
  title: '단계별 필드 모임',
  stage: 'final',
  host: 'entry-user',
  members: ['entry-user', 'friend'],
  responses: {},
  start: '2099-01-01',
  end: '2099-01-20',
  size: 2,
  mode: 'all',
  regions: ['연남'],
  votes: { 'entry-user': ['연남'] },
  round: 1,
  attendees: ['entry-user', 'friend'],
  date: '2099-01-05|저녁',
  region: '연남',
  links: [
    {
      id: 'l1',
      url: 'https://example.com/a',
      name: '가게',
      category: 'food',
      author: 'entry-user',
    },
  ],
  emails: {},
};
const { links: _links, ...finalWithoutLinks } = finalRoom;
const { date: _date, ...finalWithoutDate } = finalRoom;
const scheduleRoom: Room = {
  id: 'entry-schedule',
  code: 'SCHEDULE0000',
  title: '일정 모임',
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

void test('/?room= 대상 모임이 방 화면에서 읽는 필드가 없으면 열지 않고 홈과 기존 토스트를 보인다', () => {
  assert.deepEqual(decideEntry(list(damaged), 'damaged-room', today), {
    gone: true,
  });
});

const stageCases: [string, Room][] = [
  ['확정 단계에 links가 없음', broken(finalWithoutLinks)],
  ['확정 단계에 date가 없음', broken(finalWithoutDate)],
  [
    '지역 투표 단계의 votes 값이 숫자',
    broken({
      ...finalRoom,
      stage: 'region',
      region: undefined,
      votes: { friend: 3 },
    }),
  ],
  [
    '확정 단계 링크가 상대 주소',
    { ...finalRoom, links: [{ ...finalRoom.links[0], url: '/a' }] },
  ],
  [
    '확정 단계 링크가 빈 문자열',
    { ...finalRoom, links: [{ ...finalRoom.links[0], url: '' }] },
  ],
  [
    '확정 단계 링크가 http(s)가 아님',
    {
      ...finalRoom,
      links: [{ ...finalRoom.links[0], url: 'javascript:alert(1)' }],
    },
  ],
  ['확정 단계 날짜가 달력에 없음', { ...finalRoom, date: '2099-99-99|저녁' }],
  ['확정 단계 날짜가 2월 30일', { ...finalRoom, date: '2099-02-30|점심' }],
];
for (const [name, room] of stageCases) {
  void test(`/?room= 대상 모임이 단계별 필수값을 갖추지 못하면(${name}) 열지 않고 홈과 기존 토스트를 보인다`, () => {
    assert.deepEqual(decideEntry(list(room), finalRoom.id, today), {
      gone: true,
    });
  });
}

void test('/?room= 대상 모임이 단계별 필수값을 갖추면 확정 단계도 연다', () => {
  const entry = decideEntry(list(finalRoom), finalRoom.id, today);
  assert.ok('open' in entry);
  assert.equal(entry.open, finalRoom);
});

// A1–A4: the first URL.
void test('readEntry는 초대 코드와 모임 링크를 따로 읽고 없으면 null이다', () => {
  assert.deepEqual(readEntry('?join=abc'), { invite: 'abc', room: null });
  assert.deepEqual(readEntry('?room=r1'), { invite: null, room: 'r1' });
  assert.deepEqual(readEntry(''), { invite: null, room: null });
});

void test('readEntry는 초대 링크와 모임 링크가 함께 오면 모임 링크를 버린다', () => {
  assert.deepEqual(readEntry('?join=ABC&room=r1'), {
    invite: 'ABC',
    room: null,
  });
});

void test('readEntry는 초대 키가 빈 값이어도 모임 링크를 버린다', () => {
  assert.deepEqual(readEntry('?join=&room=r1'), { invite: '', room: null });
});

void test('빈 모임 링크는 빈 문자열로 보관하고 id가 빈 모임이 없으면 열지 않는다', () => {
  assert.deepEqual(readEntry('?room='), { invite: null, room: '' });
  assert.deepEqual(decideEntry(list(scheduleRoom), '', today), {
    gone: true,
  });
});

// A5–A13: the decision, in the order first match → shape → member → expiry.
void test('구성원이고 열 수 있고 끝나지 않은 모임은 목록의 그 객체로 연다', () => {
  const entry = decideEntry(list(finalRoom), finalRoom.id, today);
  assert.ok('open' in entry);
  assert.equal(entry.open, finalRoom);
});

void test('구성원이 아니거나 목록에 없는 모임은 열지 않는다', () => {
  const stranger: Room = { ...scheduleRoom, members: ['friend', 'other'] };
  assert.deepEqual(decideEntry(list(stranger), stranger.id, today), {
    gone: true,
  });
  assert.deepEqual(decideEntry(list(scheduleRoom), 'missing', today), {
    gone: true,
  });
});

void test('종료된 모임은 열지 않는다', () => {
  const closed: Room = { ...scheduleRoom, stage: 'closed' };
  assert.deepEqual(decideEntry(list(closed), closed.id, today), {
    gone: true,
  });
});

void test('만료는 한국 날짜 today로 판정한다(약속일 없으면 종료일 +1일, 있으면 약속일 +2일)', () => {
  const opens = (room: Room, day: string) =>
    'open' in decideEntry(list(room), room.id, day);
  assert.equal(opens(scheduleRoom, '2099-01-20'), true);
  assert.equal(opens(scheduleRoom, '2099-01-21'), false);
  assert.equal(opens(finalRoom, '2099-01-06'), true);
  assert.equal(opens(finalRoom, '2099-01-07'), false);
});

void test('타입이 틀린 필드는 예외 없이 열지 않는다', () => {
  const { start: _start, ...withoutStart } = scheduleRoom;
  for (const room of [
    { ...scheduleRoom, members: 3 },
    { ...scheduleRoom, members: null },
    { ...scheduleRoom, members: ['entry-user', 1] },
    { ...scheduleRoom, stage: 'unknown' },
    { ...scheduleRoom, responses: [] },
    { ...scheduleRoom, regionRevision: '1' },
    { ...scheduleRoom, memberNames: { a: 1 } },
    { ...scheduleRoom, confirmations: { a: 'yes' } },
    { ...scheduleRoom, tied: 'x' },
    withoutStart,
  ])
    assert.deepEqual(
      decideEntry(list(broken(room)), scheduleRoom.id, today),
      { gone: true },
      JSON.stringify(room),
    );
});

void test('isOpenableRoom은 모임 화면이 읽는 형태만 통과시킨다', () => {
  assert.equal(isOpenableRoom(finalRoom), true);
  assert.equal(isOpenableRoom(damaged), false);
  assert.equal(isOpenableRoom(broken({ ...finalRoom, id: 1 })), false);
});

// Out of scope, pinned as is: find reads r.id on each element before a match.
void test('일치 전에 객체가 아닌 원소를 만나면 예외를 던진다', () => {
  assert.throws(() =>
    decideEntry(list(broken(null), finalRoom), finalRoom.id, today),
  );
});

void test('일치 뒤의 원소는 보지 않는다', () => {
  const entry = decideEntry(list(finalRoom, broken(null)), finalRoom.id, today);
  assert.ok('open' in entry);
  assert.equal(entry.open, finalRoom);
});

void test('같은 id가 둘이면 첫 일치로 판정한다', () => {
  const first = broken({ ...damaged, id: finalRoom.id });
  assert.deepEqual(decideEntry(list(first, finalRoom), finalRoom.id, today), {
    gone: true,
  });
});
