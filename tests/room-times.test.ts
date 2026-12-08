import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aggregate,
  newRoom,
  roomTimes,
  TIMES,
  type Room,
  type TimeOfDay,
} from '../lib/meeting';
import { dateCandidateView } from '../lib/meeting-view';

const DAY = '2026-10-02';
const NEXT = '2026-10-03';

function room(
  mode: Room['mode'],
  members: string[],
  times?: TimeOfDay[],
): Room {
  return {
    ...newRoom(
      '친구 모임',
      members[0],
      DAY,
      '2026-10-08',
      members.length,
      mode,
      'room-1',
    ),
    members,
    ...(times ? { times } : {}),
  };
}

const slotsOf = (list: { slot: string }[]) => list.map(({ slot }) => slot);

void test('roomTimes는 값이 없으면 점심·저녁, 있으면 TIMES 순서로 돌려준다', () => {
  assert.deepEqual(TIMES, ['아침', '점심', '저녁']);
  assert.deepEqual(roomTimes({}), ['점심', '저녁']);
  assert.deepEqual(roomTimes({ times: ['저녁', '아침'] }), ['아침', '저녁']);
  assert.deepEqual(roomTimes({ times: ['저녁', '점심', '아침'] }), [
    '아침',
    '점심',
    '저녁',
  ]);
});

void test('all 모임은 같은 날 시간대를 아침 → 점심 → 저녁 순서로 놓는다', () => {
  const plain = room('all', ['방장', '친구']);
  const both = [DAY + '|저녁', DAY + '|점심'];
  plain.responses = { 방장: both, 친구: both };
  assert.deepEqual(slotsOf(aggregate(plain)), [DAY + '|점심', DAY + '|저녁']);
  assert.deepEqual(slotsOf(dateCandidateView(plain, DAY).slots), [
    DAY + '|점심',
    DAY + '|저녁',
  ]);

  const three = room('all', ['방장', '친구'], ['저녁', '아침', '점심']);
  const all = [DAY + '|저녁', DAY + '|아침', DAY + '|점심'];
  three.responses = { 방장: all, 친구: all };
  assert.deepEqual(slotsOf(aggregate(three)), [
    DAY + '|아침',
    DAY + '|점심',
    DAY + '|저녁',
  ]);
});

void test('most 모임: aggregate는 인원 우선, 같은 날 칩은 시간 순서', () => {
  const plain = room('most', ['방장', '친구', '친구2']);
  plain.responses = {
    방장: [DAY + '|저녁', DAY + '|점심'],
    친구: [DAY + '|저녁', DAY + '|점심'],
    친구2: [DAY + '|저녁'],
  };
  assert.deepEqual(slotsOf(aggregate(plain)), [DAY + '|저녁', DAY + '|점심']);
  assert.deepEqual(slotsOf(dateCandidateView(plain, DAY).slots), [
    DAY + '|점심',
    DAY + '|저녁',
  ]);

  const morning = room('most', ['방장', '친구', '친구2'], ['아침', '점심']);
  morning.responses = {
    방장: [DAY + '|점심', DAY + '|아침'],
    친구: [DAY + '|점심', DAY + '|아침'],
    친구2: [DAY + '|점심'],
  };
  assert.deepEqual(slotsOf(aggregate(morning)), [DAY + '|점심', DAY + '|아침']);
  assert.deepEqual(slotsOf(dateCandidateView(morning, DAY).slots), [
    DAY + '|아침',
    DAY + '|점심',
  ]);
});

void test('most 모임의 날짜 순서는 인원이 많은 날이 먼저다', () => {
  const current = room('most', ['방장', '친구', '친구2'], ['아침', '저녁']);
  current.responses = {
    방장: [DAY + '|아침', NEXT + '|저녁'],
    친구: [DAY + '|아침', NEXT + '|저녁'],
    친구2: [NEXT + '|저녁'],
  };
  const view = dateCandidateView(current, DAY);
  assert.deepEqual(view.dates, [NEXT, DAY]);
  assert.deepEqual(slotsOf(view.slots), [NEXT + '|저녁', DAY + '|아침']);
});

void test('roomTimes는 배열이 아니거나 유효한 시간대가 없으면 점심·저녁을 돌려준다', () => {
  for (const times of [123, {}, '아침점심', [], ['새벽']])
    assert.deepEqual(
      roomTimes({ times }),
      ['점심', '저녁'],
      JSON.stringify(times),
    );
  assert.deepEqual(roomTimes({ times: ['새벽', '저녁'] }), ['저녁']);
});

void test('most 모임에서 인원이 같으면 날짜 → 시간 순서다', () => {
  const sameDay = room('most', ['방장', '친구']);
  const both = [DAY + '|저녁', DAY + '|점심'];
  sameDay.responses = { 방장: both, 친구: both };
  assert.deepEqual(slotsOf(aggregate(sameDay)), [DAY + '|점심', DAY + '|저녁']);

  const twoDays = room('most', ['방장', '친구']);
  const days = [NEXT + '|저녁', DAY + '|저녁'];
  twoDays.responses = { 방장: days, 친구: days };
  assert.deepEqual(slotsOf(aggregate(twoDays)), [
    DAY + '|저녁',
    NEXT + '|저녁',
  ]);
  assert.deepEqual(dateCandidateView(twoDays, DAY).dates, [DAY, NEXT]);
});

void test('세 시간대 most 모임: aggregate는 인원 우선, 칩은 아침 → 점심 → 저녁', () => {
  const current = room(
    'most',
    ['방장', '친구', '친구2'],
    ['아침', '점심', '저녁'],
  );
  current.responses = {
    방장: [DAY + '|저녁', DAY + '|점심', DAY + '|아침'],
    친구: [DAY + '|저녁', DAY + '|점심', DAY + '|아침'],
    친구2: [DAY + '|저녁'],
  };
  assert.deepEqual(slotsOf(aggregate(current)), [
    DAY + '|저녁',
    DAY + '|아침',
    DAY + '|점심',
  ]);
  assert.deepEqual(slotsOf(dateCandidateView(current, DAY).slots), [
    DAY + '|아침',
    DAY + '|점심',
    DAY + '|저녁',
  ]);
});
