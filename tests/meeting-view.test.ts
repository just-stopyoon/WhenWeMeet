import assert from 'node:assert/strict';
import { test } from 'node:test';
import { daysBetween, newRoom, type Room } from '../lib/meeting';
import {
  dateCandidateView,
  reconcileRegionVoteDraft,
  regionVoteContext,
} from '../lib/meeting-view';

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

void test('방을 열면 해당 사용자의 저장한 지역 투표를 복원한다', () => {
  const current = room();
  current.votes.친구 = ['A', 'C'];
  const result = reconcileRegionVoteDraft(
    { context: '', choices: [] },
    current,
    '친구',
  );
  assert.deepEqual(result.choices, ['A', 'C']);
  assert.equal(result.context, regionVoteContext(current, '친구'));
});

void test('같은 회차의 폴링과 후보 추가는 제출하지 않은 선택을 유지한다', () => {
  const current = room();
  current.votes.친구 = ['A'];
  const draft = {
    context: regionVoteContext(current, '친구'),
    choices: ['B', 'C'],
  };
  const polled = structuredClone(current);
  polled.votes.방장 = ['A'];
  polled.regions.push('D');
  assert.strictEqual(reconcileRegionVoteDraft(draft, polled, '친구'), draft);
});

void test('결선 전환은 이전 회차의 숨은 후보를 제거한다', () => {
  const current = room();
  const draft = {
    context: regionVoteContext(current, '친구'),
    choices: ['A', 'C'],
  };
  const runoff = { ...current, round: 2, tied: ['A', 'B'], votes: {} };
  const result = reconcileRegionVoteDraft(draft, runoff, '친구');
  assert.deepEqual(result.choices, []);
});

void test('방, 사용자, 날짜 revision 변경은 이전 draft를 이어 쓰지 않는다', () => {
  const current = room();
  const draft = { context: regionVoteContext(current, '친구'), choices: ['A'] };
  for (const next of [
    { ...current, id: 'room-2' },
    { ...current, regionRevision: 1 },
  ]) {
    assert.deepEqual(reconcileRegionVoteDraft(draft, next, '친구').choices, []);
  }
  assert.deepEqual(
    reconcileRegionVoteDraft(draft, current, '방장').choices,
    [],
  );
});

void test('후보가 제거되면 남은 선택만 보존하고 비참석자의 선택은 비운다', () => {
  const current = room();
  const draft = {
    context: regionVoteContext(current, '친구'),
    choices: ['A', 'C'],
  };
  assert.deepEqual(
    reconcileRegionVoteDraft(draft, { ...current, regions: ['A', 'B'] }, '친구')
      .choices,
    ['A'],
  );
  const spectator = { ...current, attendees: ['방장'] };
  assert.deepEqual(
    reconcileRegionVoteDraft(draft, spectator, '친구').choices,
    [],
  );
});

void test('지난 날짜를 제외하고 첫 7일과 더보기의 나머지 모든 날짜를 제공한다', () => {
  const current = room();
  const slots = daysBetween(current.start, current.end).flatMap((date) => [
    date + '|점심',
    date + '|저녁',
  ]);
  current.responses = { 방장: slots, 친구: slots };
  const first = dateCandidateView(current, '2026-10-02');
  assert.deepEqual(first.dates, daysBetween('2026-10-02', '2026-10-08'));
  assert.equal(first.hasMore, true);
  assert.equal(first.slots.length, 22);
  const expanded = dateCandidateView(current, '2026-10-02', true);
  assert.deepEqual(expanded.dates, daysBetween('2026-10-02', '2026-10-12'));
  assert.equal(expanded.hasMore, false);
  const last = dateCandidateView(current, '2026-10-12');
  assert.deepEqual(last.dates, ['2026-10-12']);
  assert.equal(last.hasMore, false);
  assert.deepEqual(dateCandidateView(current, '2026-10-13').slots, []);
});

void test('다수 참석 정렬과 실제 가장 이른 날짜를 구분한다', () => {
  const current = room();
  current.mode = 'most';
  current.size = 3;
  current.members.push('친구2');
  current.responses = {
    방장: ['2026-10-02|점심', '2026-10-03|저녁'],
    친구: ['2026-10-02|점심', '2026-10-03|저녁'],
    친구2: ['2026-10-03|저녁'],
  };
  const result = dateCandidateView(current, '2026-10-02');
  assert.deepEqual(result.dates, ['2026-10-03', '2026-10-02']);
  assert.equal(result.earliestDate, '2026-10-02');
});
