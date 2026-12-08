import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays,
  daysBetween,
  newRoom,
  roomTimes,
  type Room,
  type TimeOfDay,
} from '../lib/meeting';
import { pushNotices } from '../lib/push-notices';
import { applyAction } from '../lib/room-actions';
import { decideEntry, isOpenableRoom } from '../lib/room-entry';
import { expiresOn, isEnded } from '../lib/room-rules';

// Issue #42 ticket 02: the server keeps the room's times and accepts only them.
const START = '2099-01-01';
const rejected = '지금은 이 작업을 할 수 없어요.';

function room(
  days: number,
  times?: TimeOfDay[],
  overrides: Partial<Room> = {},
): Room {
  return {
    ...newRoom(
      '시간대 모임',
      '방장',
      START,
      addDays(START, days - 1),
      3,
      'all',
      'room-times',
      times,
    ),
    members: ['방장', '친구', '다른친구'],
    ...overrides,
  };
}
// A room saved before ticket 02: no times key at all.
function legacy(overrides: Partial<Room> = {}): Room {
  const r = room(14, undefined, overrides);
  delete r.times;
  return r;
}
const slots = (r: Room) =>
  daysBetween(r.start, r.end).flatMap((d) =>
    roomTimes(r).map((t) => `${d}|${t}`),
  );

function expectRejected(
  source: Room,
  action: Parameters<typeof applyAction>[2],
) {
  const before = structuredClone(source);
  assert.throws(() => applyAction(source, '방장', action), {
    message: rejected,
  });
  assert.deepEqual(source, before);
}

void test('newRoom은 시간대가 없으면 점심·저녁, 있으면 TIMES 순서로 저장한다', () => {
  assert.deepEqual(room(7).times, ['점심', '저녁']);
  assert.deepEqual(room(7, ['저녁', '아침']).times, ['아침', '저녁']);
  assert.deepEqual(room(7, ['저녁', '점심', '아침']).times, [
    '아침',
    '점심',
    '저녁',
  ]);
});

void test('약속일이 아침이어도 만료일은 약속일 이틀 뒤다 (E15)', () => {
  const dated = room(14, ['아침'], { date: '2026-10-01|아침' });
  assert.equal(expiresOn(dated), '2026-10-03');
  assert.equal(isEnded(dated, '2026-10-02'), false);
  assert.equal(isEnded(dated, '2026-10-03'), true);
});

void test('아침·저녁 모임의 schedule은 아침·저녁만 받고 점심이 있으면 거절한다 (E6)', () => {
  const source = room(7, ['아침', '저녁']);
  expectRejected(source, {
    type: 'schedule',
    slots: [`${START}|아침`, `${START}|점심`],
  });
  const saved = applyAction(source, '방장', {
    type: 'schedule',
    slots: [`${START}|아침`, `${START}|저녁`],
  });
  assert.deepEqual(saved.responses['방장'], [`${START}|아침`, `${START}|저녁`]);
  assert.equal(saved.stage, 'schedule');
});

void test('schedule 상한은 일수 × 시간대 수이고 중복 칸도 센다 (E8)', () => {
  const source = room(7, ['저녁']);
  const all = slots(source);
  assert.equal(all.length, 7);
  const seven = [...all.slice(0, 6), all[0]];
  assert.deepEqual(
    applyAction(source, '방장', { type: 'schedule', slots: seven }).responses[
      '방장'
    ],
    all.slice(0, 6),
  );
  expectRejected(source, { type: 'schedule', slots: [...all, all[0]] });
});

void test('31일·세 시간대 모임은 93칸 통과, 94칸 거절 (E8b)', () => {
  const source = room(31, ['아침', '점심', '저녁']);
  const all = slots(source);
  assert.equal(all.length, 93);
  assert.equal(
    applyAction(source, '방장', { type: 'schedule', slots: all }).responses[
      '방장'
    ].length,
    93,
  );
  expectRejected(source, { type: 'schedule', slots: [...all, all[0]] });
});

void test('times 없는 31일 모임의 상한은 그대로 62다', () => {
  const source = legacy();
  const long = { ...source, end: addDays(START, 30) };
  const all = slots(long);
  assert.equal(all.length, 62);
  assert.equal(
    applyAction(long, '방장', { type: 'schedule', slots: all }).responses[
      '방장'
    ].length,
    62,
  );
  expectRejected(long, { type: 'schedule', slots: [...all, all[0]] });
});

const dateStage = (r: Room, slot: string): Room => ({
  ...r,
  stage: 'date',
  responses: { 방장: [slot], 친구: [slot], 다른친구: [] },
});

void test('아침·저녁 모임의 date는 점심을 거절하고(manual 포함) 아침은 확정한다 (E10·E11)', () => {
  const morning = `${START}|아침`;
  const source = dateStage(room(7, ['아침', '저녁']), morning);
  expectRejected(source, { type: 'date', slot: `${START}|점심` });
  expectRejected(source, {
    type: 'date',
    slot: `${START}|점심`,
    manual: true,
  });
  const saved = applyAction(source, '방장', { type: 'date', slot: morning });
  assert.equal(saved.stage, 'region');
  assert.equal(saved.date, morning);
  assert.deepEqual(saved.attendees, ['방장', '친구']);
});

void test('times 필드가 없는 모임은 아침 schedule·date를 거절하고 점심·저녁은 그대로 받는다 (E7)', () => {
  const lunch = `${START}|점심`;
  const source = legacy();
  assert.equal('times' in source, false);
  expectRejected(source, { type: 'schedule', slots: [`${START}|아침`] });
  const saved = applyAction(source, '방장', {
    type: 'schedule',
    slots: [lunch, `${START}|저녁`],
  });
  assert.deepEqual(saved.responses['방장'], [lunch, `${START}|저녁`]);
  assert.equal('times' in saved, false);

  const dating = dateStage(legacy(), lunch);
  expectRejected(dating, { type: 'date', slot: `${START}|아침`, manual: true });
  const dated = applyAction(dating, '방장', { type: 'date', slot: lunch });
  assert.equal(dated.stage, 'region');
  assert.deepEqual(dated.attendees, ['방장', '친구']);
});

void test('date는 TIMES 밖의 값과 형식이 틀린 칸을 거절한다', () => {
  const source = dateStage(room(7, ['아침', '점심', '저녁']), `${START}|아침`);
  for (const slot of [
    `${START}|새벽`,
    `${START}|아침|점심`,
    `${START}아침`,
    `|아침`,
    '아침',
    7,
    null,
  ])
    expectRejected(source, { type: 'date', slot, manual: true });
});

const finalRoom = (overrides: Record<string, unknown> = {}) =>
  ({
    ...room(14, ['아침', '저녁']),
    members: ['방장', '친구'],
    attendees: ['방장', '친구'],
    stage: 'final',
    date: '2099-01-05|아침',
    region: '연남',
    votes: { 방장: ['연남'] },
    ...overrides,
  }) as unknown as Room;

void test('isOpenableRoom은 아침 약속일과 형식에 맞는 times만 연다', () => {
  assert.equal(isOpenableRoom(finalRoom()), true);
  assert.equal(isOpenableRoom(finalRoom({ times: undefined })), true);
  assert.equal(isOpenableRoom(finalRoom({ times: ['아침'] })), true);
  assert.equal(isOpenableRoom(finalRoom({ times: ['저녁', '아침'] })), true);
  const withoutKey = finalRoom();
  delete withoutKey.times;
  assert.equal('times' in withoutKey, false);
  assert.equal(isOpenableRoom(withoutKey), true);
  assert.equal(
    isOpenableRoom(finalRoom({ times: ['아침', '점심', '저녁'] })),
    true,
  );
  for (const times of [
    [],
    ['새벽'],
    ['아침', '아침'],
    ['아침', '점심', '저녁', '아침'],
    '아침',
    [1],
    null,
  ])
    assert.equal(
      isOpenableRoom(finalRoom({ times })),
      false,
      JSON.stringify(times),
    );
  assert.equal(isOpenableRoom(finalRoom({ date: '2099-01-05|새벽' })), false);
});

void test('/?room= 진입은 아침 확정 모임을 열고 times가 손상된 모임은 열지 않는다 (E12)', () => {
  const entry = (room: Room) =>
    decideEntry(
      { user: '방장', nickname: '방장', rooms: [room] },
      'room-times',
      '2026-12-08',
    );
  const open = finalRoom();
  assert.deepEqual(entry(open), { open });
  assert.deepEqual(entry(finalRoom({ times: ['새벽'] })), { gone: true });
});

void test('아침으로 날짜를 정하면 알림 본문에 "… 아침"이 들어간다', () => {
  const slot = '2099-12-03|아침';
  const source: Room = {
    ...newRoom(
      '알림 모임',
      '방장',
      '2099-12-01',
      '2099-12-14',
      2,
      'all',
      'room-push',
      ['아침'],
    ),
    members: ['방장', '친구'],
    stage: 'date',
    responses: { 방장: [slot], 친구: [slot] },
  };
  const result = pushNotices(
    source,
    applyAction(source, '방장', { type: 'date', slot }),
    '방장',
  );
  assert.deepEqual(
    result.map(({ account, body }) => ({ account, body })),
    [
      {
        account: '친구',
        body: '날짜가 정해졌어요 · 12월 3일 (목) 아침. 지역을 투표해 주세요.',
      },
    ],
  );
});
