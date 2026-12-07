import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, newRoom, type Room } from '../lib/meeting';
import { applyAction } from '../lib/room-actions';
import { withoutAccount } from '../lib/room-actions';
import { expiresOn } from '../lib/room-rules';

const slot = '2099-01-01|점심';
const members = ['방장', '친구', '다른친구'];
function room(overrides: Partial<Room> = {}): Room {
  return {
    ...newRoom(
      '테스트 모임',
      '방장',
      '2099-01-01',
      '2099-01-14',
      3,
      'all',
      'test',
    ),
    members: [...members],
    responses: Object.fromEntries(members.map((member) => [member, [slot]])),
    stage: 'confirm',
    date: slot,
    confirmations: {},
    ...overrides,
  };
}

for (const stage of ['confirm', 'region', 'tie'] as const) {
  void test(`방장이 ${stage}에서 날짜를 재선택하면 투표만 초기화한다`, () => {
    const source = room({
      stage,
      confirmations: { 방장: true, 친구: false },
      attendees: ['방장'],
      votes: { 방장: ['연남'] },
      tied: ['연남', '건대, 성수'],
      region: '연남',
      round: 2,
      regionRevision: 3,
    });
    const original = structuredClone(source);
    const updated = applyAction(source, '방장', { type: 'reopenDate' });

    assert.equal(updated.stage, 'date');
    assert.equal(updated.date, undefined);
    assert.equal(updated.region, undefined);
    assert.equal(updated.tied, undefined);
    assert.deepEqual(updated.attendees, []);
    assert.deepEqual(updated.confirmations, {});
    assert.deepEqual(updated.votes, {});
    assert.equal(updated.round, 1);
    assert.equal(updated.regionRevision, 4);
    assert.deepEqual(updated.responses, source.responses);
    assert.deepEqual(updated.regions, source.regions);
    assert.deepEqual(updated.members, source.members);
    assert.equal(updated.size, source.size);
    assert.equal(expiresOn(updated), addDays(updated.end, 1));
    assert.deepEqual(source, original);
  });
}

void test('날짜 재선택은 구성원인 방장에게만 허용한다', () => {
  assert.throws(
    () => applyAction(room(), '친구', { type: 'reopenDate' }),
    /방장만/,
  );
  assert.throws(
    () => applyAction(room(), '외부인', { type: 'reopenDate' }),
    /참여자가 아니/,
  );
});

void test('최종 확정, 종료, 만료된 모임은 날짜를 재선택하지 못한다', () => {
  for (const stage of ['final', 'closed'] as const)
    assert.throws(() =>
      applyAction(room({ stage }), '방장', { type: 'reopenDate' }),
    );
  assert.throws(
    () =>
      applyAction(room({ date: '2000-01-01|점심' }), '방장', {
        type: 'reopenDate',
      }),
    /종료된 모임/,
  );
});

for (const attendeeCount of [0, 1]) {
  void test(`전원 확인 후 참석 ${attendeeCount}명이면 방장이 날짜를 다시 고를 수 있다`, () => {
    let current = room();
    for (const [index, member] of members.entries())
      current = applyAction(current, member, {
        type: 'confirm',
        value: index < attendeeCount,
      });

    assert.equal(current.stage, 'confirm');
    assert.equal(current.attendees.length, attendeeCount);
    const reopened = applyAction(current, '방장', { type: 'reopenDate' });
    assert.equal(reopened.stage, 'date');
    assert.equal(reopened.regionRevision, 1);
  });
}

for (const actor of ['방장', '다른친구']) {
  void test(`마지막 미응답자를 ${actor === '방장' ? '강퇴하면' : '본인이 탈퇴하면'} 남은 찬성자들이 지역 투표로 진행한다`, () => {
    const source = room({
      confirmations: { 방장: true, 친구: true },
      attendees: ['방장', '친구'],
    });
    const updated = applyAction(source, actor, {
      type: 'remove',
      member: '다른친구',
    });
    assert.deepEqual(updated.members, ['방장', '친구']);
    assert.deepEqual(updated.attendees, ['방장', '친구']);
    assert.equal(updated.stage, 'region');
    assert.equal(updated.size, 3);
    assert.equal(updated.responses['다른친구'], undefined);
  });
}

void test('참석자를 제거해 한 명만 남으면 확인 단계에 머문다', () => {
  const updated = applyAction(
    room({
      confirmations: { 방장: true, 친구: true, 다른친구: false },
      attendees: ['방장', '친구'],
    }),
    '방장',
    { type: 'remove', member: '친구' },
  );
  assert.equal(updated.stage, 'confirm');
  assert.deepEqual(updated.attendees, ['방장']);
  assert.deepEqual(updated.confirmations, { 방장: true, 다른친구: false });
});

void test('멤버 제거 뒤에도 미응답자가 있으면 확인 단계에 머문다', () => {
  const updated = applyAction(
    room({
      members: [...members, '네번째친구'],
      size: 4,
      confirmations: { 방장: true, 친구: true },
    }),
    '방장',
    { type: 'remove', member: '다른친구' },
  );
  assert.equal(updated.stage, 'confirm');
  assert.deepEqual(updated.attendees, ['방장', '친구']);
});

void test('기존 데이터의 같은 참석 응답을 재제출해도 진행 조건을 재계산한다', () => {
  const source = room({
    members: ['방장', '친구'],
    confirmations: { 방장: true, 친구: true },
    attendees: ['방장', '친구'],
  });
  const updated = applyAction(source, '방장', { type: 'confirm', value: true });
  assert.equal(updated.stage, 'region');
  assert.deepEqual(updated.attendees, ['방장', '친구']);
});

void test('확인 기록과 revision이 없는 기존 방은 첫 응답을 받을 수 있다', () => {
  const source = room();
  delete source.confirmations;
  const updated = applyAction(source, '방장', { type: 'confirm', value: true });
  assert.equal(updated.stage, 'confirm');
  assert.deepEqual(updated.confirmations, { 방장: true });
  assert.deepEqual(updated.attendees, ['방장']);
});

void test('같은 날짜를 다시 선택해도 이전 확인 요청은 새 확인에 적용하지 않는다', () => {
  const reopened = applyAction(room(), '방장', { type: 'reopenDate' });
  const current = applyAction(reopened, '방장', {
    type: 'date',
    slot,
    manual: true,
  });
  for (const regionRevision of [undefined, 0, 2])
    assert.throws(
      () =>
        applyAction(current, '친구', {
          type: 'confirm',
          value: true,
          regionRevision,
        }),
      /지난 날짜의 참석 확인/,
    );
  const updated = applyAction(current, '친구', {
    type: 'confirm',
    value: true,
    regionRevision: 1,
  });
  assert.deepEqual(updated.confirmations, { 친구: true });
  assert.deepEqual(current.confirmations, {});
});

void test('확인은 참여자, 확인 단계, boolean 응답 조건을 유지한다', () => {
  assert.throws(
    () => applyAction(room(), '외부인', { type: 'confirm', value: true }),
    /참여자가 아니/,
  );
  assert.throws(() =>
    applyAction(room({ stage: 'region' }), '방장', {
      type: 'confirm',
      value: true,
    }),
  );
  assert.throws(() =>
    applyAction(room(), '방장', { type: 'confirm', value: 'true' }),
  );
});

void test('일정 응답으로 정한 참석자는 지역 단계의 멤버 제거 시 유지된다', () => {
  const updated = applyAction(
    room({
      stage: 'region',
      attendees: [...members],
      votes: { 방장: ['연남'], 친구: ['연남'] },
    }),
    '방장',
    { type: 'remove', member: '다른친구' },
  );
  assert.deepEqual(updated.attendees, ['방장', '친구']);
  assert.equal(updated.stage, 'final');
  assert.equal(updated.region, '연남');
});

for (const stage of ['tie', 'region'] as const) {
  void test(`기존 ${stage}의 빈 동률 후보는 날짜 재선택으로 복구할 수 있다`, () => {
    let current = room({
      stage,
      round: stage === 'tie' ? 1 : 2,
      tied: [],
      regions: ['constructor', '연남'],
      attendees: [...members],
      votes: {
        방장: ['constructor'],
        친구: ['constructor'],
        다른친구: ['constructor'],
      },
    });
    current = applyAction(current, '방장', { type: 'reopenDate' });
    current = applyAction(current, '방장', { type: 'date', slot });
    for (const member of members)
      current = applyAction(current, member, {
        type: 'vote',
        round: 1,
        regionRevision: 1,
        choices: ['constructor'],
      });
    assert.equal(current.stage, 'final');
    assert.equal(current.region, 'constructor');
    assert.deepEqual(current.tied, ['constructor']);
  });
}

void test('날짜 재선택 후에도 이전 지역 회차와 revision 투표를 거절한다', () => {
  const current = room({
    stage: 'region',
    attendees: [...members],
    regionRevision: 1,
  });
  for (const action of [
    { round: 1, regionRevision: 0 },
    { round: 2, regionRevision: 1 },
  ])
    assert.throws(
      () =>
        applyAction(current, '친구', {
          type: 'vote',
          choices: ['연남'],
          ...action,
        }),
      /지난 회차의 투표/,
    );
});

// Issue #36 T1: withoutAccount (회원 탈퇴의 모임 정리) rules 1–6.
type Link = Room['links'][number];
type Kind =
  | 'schedule'
  | 'date'
  | 'confirm2'
  | 'confirm1'
  | 'region'
  | 'tie'
  | 'final'
  | 'closed';
const kinds: Kind[] = [
  'schedule',
  'date',
  'confirm2',
  'confirm1',
  'region',
  'tie',
  'final',
  'closed',
];
const othersOf = (target: string) => members.filter((m) => m !== target);
const link = (id: string, author: string): Link => ({
  id,
  author,
  url: `https://example.com/${id}`,
  name: id,
  category: 'food',
});
const withoutAuthor = (l: Link): Link => {
  const copy = { ...l };
  delete copy.author;
  return copy;
};
const minus = <T>(record: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
// A room of `kind` where `target` is a member; the links of the two others
// stay, and `authored` adds one link by `target`.
function cleanupRoom(kind: Kind, target: string, authored: boolean): Room {
  const [first, second] = othersOf(target);
  const base = room({
    emails: Object.fromEntries(members.map((m) => [m, `${m}@example.com`])),
    links: [
      link('l1', first),
      ...(authored ? [link('l2', target)] : []),
      link('l3', second),
    ],
  });
  switch (kind) {
    case 'schedule':
    case 'date':
      return { ...base, stage: kind, date: undefined };
    case 'confirm2':
      return {
        ...base,
        confirmations: { [first]: true, [second]: true },
        attendees: members.filter((m) => m !== target),
      };
    case 'confirm1':
      return {
        ...base,
        confirmations: { [first]: true, [second]: false },
        attendees: [first],
      };
    case 'region':
      return {
        ...base,
        stage: 'region',
        attendees: [...members],
        votes: { [first]: ['연남'], [second]: ['연남'] },
      };
    case 'tie':
      return {
        ...base,
        stage: 'tie',
        attendees: [...members],
        tied: ['연남', '건대, 성수'],
        votes: {
          [first]: ['연남'],
          [second]: ['건대, 성수'],
          [target]: ['연남'],
        },
      };
    case 'final':
      return {
        ...base,
        stage: 'final',
        region: '연남',
        tied: ['연남'],
        attendees: [...members],
        votes: Object.fromEntries(members.map((m) => [m, ['연남']])),
      };
    case 'closed':
      return {
        ...base,
        stage: 'closed',
        confirmations: { [first]: true, [second]: true },
        attendees: [],
      };
  }
}
// Stage and attendees after `target` leaves a cleanupRoom(kind) room.
function expectedAfter(kind: Kind, target: string) {
  const others = othersOf(target);
  switch (kind) {
    case 'schedule':
    case 'date':
    case 'closed':
      return { stage: kind, attendees: [] };
    case 'confirm2':
      return { stage: 'region', attendees: others };
    case 'confirm1':
      return { stage: 'confirm', attendees: [others[0]] };
    case 'region':
      return {
        stage: 'final',
        attendees: others,
        region: '연남',
        tied: ['연남'],
      };
    case 'tie':
    case 'final':
      return { stage: kind, attendees: others };
  }
}
const changedKeys = new Set([
  'members',
  'host',
  'attendees',
  'responses',
  'votes',
  'confirmations',
  'emails',
  'links',
  'stage',
  'region',
  'tied',
]);
const untouched = (r: Room) =>
  Object.fromEntries(Object.entries(r).filter(([k]) => !changedKeys.has(k)));

for (const kind of kinds) {
  void test(`회원 탈퇴 정리(${kind}): 구성원·방장이면 나가기 규칙으로 빼고 링크 작성자만 지우며 혼자인 방장이면 null`, () => {
    for (const target of ['다른친구', '방장'])
      for (const authored of [false, true]) {
        const label = `${target} authored=${authored}`;
        const source = cleanupRoom(kind, target, authored);
        const original = structuredClone(source);
        const result = withoutAccount(source, target);
        assert.ok(result, label);
        assert.deepEqual(source, original, `${label} 입력 그대로`);
        const expected = expectedAfter(kind, target);
        assert.deepEqual(result.members, othersOf(target), label);
        assert.equal(result.host, target === '방장' ? '친구' : '방장', label);
        assert.equal(result.stage, expected.stage, label);
        assert.deepEqual(result.attendees, expected.attendees, label);
        assert.equal(result.region, expected.region ?? source.region, label);
        assert.deepEqual(result.tied, expected.tied ?? source.tied, label);
        assert.deepEqual(result.responses, minus(source.responses, target));
        assert.deepEqual(result.votes, minus(source.votes, target), label);
        assert.deepEqual(result.emails, minus(source.emails, target), label);
        assert.deepEqual(
          result.confirmations,
          minus(source.confirmations ?? {}, target),
          label,
        );
        assert.deepEqual(
          result.links,
          source.links.map((l) => (l.author === target ? withoutAuthor(l) : l)),
          label,
        );
        assert.equal(
          result.links.some(
            (l) => Object.hasOwn(l, 'author') && l.author === target,
          ),
          false,
          label,
        );
        assert.deepEqual(untouched(result), untouched(source), label);

        const alone = {
          ...cleanupRoom(kind, '방장', authored),
          members: ['방장'],
        };
        assert.equal(
          withoutAccount(alone, '방장'),
          null,
          `${kind} 혼자인 방장`,
        );
      }
  });
}

void test('회원 탈퇴 정리: 비방장·진행 중·링크 비작성자이면 결과가 기존 remove와 같다', () => {
  const legacy = cleanupRoom('schedule', '다른친구', false);
  delete legacy.confirmations;
  const sources = [
    ...kinds
      .filter((kind) => kind !== 'closed')
      .map((kind) => cleanupRoom(kind, '다른친구', false)),
    legacy,
  ];
  for (const source of sources)
    assert.deepEqual(
      withoutAccount(source, '다른친구'),
      applyAction(source, '다른친구', { type: 'remove', member: '다른친구' }),
      source.stage,
    );
});

void test('회원 탈퇴 정리: 기존 remove가 거절하는 종료된 모임에서도 구성원을 빼고 단계는 그대로다', () => {
  const source = cleanupRoom('closed', '다른친구', true);
  assert.throws(
    () =>
      applyAction(source, '다른친구', { type: 'remove', member: '다른친구' }),
    /종료된 모임/,
  );
  const result = withoutAccount(source, '다른친구');
  assert.equal(result?.stage, 'closed');
  assert.deepEqual(result?.members, ['방장', '친구']);
  assert.deepEqual(result?.attendees, [], '참석자를 다시 계산하지 않음');
});

void test('회원 탈퇴 정리: 참조가 없으면 같은 내용이다', () => {
  const legacyLink = withoutAuthor(link('l9', '방장'));
  for (const source of [
    cleanupRoom('final', '다른친구', true),
    cleanupRoom('closed', '다른친구', true),
    { ...cleanupRoom('final', '다른친구', false), links: [legacyLink] },
  ])
    assert.deepEqual(withoutAccount(source, '외부인'), source, source.stage);
});

void test('회원 탈퇴 정리: 나간·강퇴된 모임에 링크만 남았으면 작성자만 지우고 다른 필드·단계는 그대로다', () => {
  const source = cleanupRoom('final', '다른친구', true);
  const left = applyAction(source, '다른친구', {
    type: 'remove',
    member: '다른친구',
  });
  const kicked = applyAction(
    applyAction(source, '방장', { type: 'remove', member: '다른친구' }),
    '방장',
    { type: 'close' },
  );
  for (const [label, current] of [
    ['나간 final', left],
    ['강퇴된 closed', kicked],
  ] as const) {
    assert.equal(current.members.includes('다른친구'), false, label);
    assert.equal(
      current.links.some((l) => l.author === '다른친구'),
      true,
      `${label} 준비: 작성자 남음`,
    );
    const original = structuredClone(current);
    assert.deepEqual(
      withoutAccount(current, '다른친구'),
      {
        ...current,
        links: current.links.map((l) =>
          l.author === '다른친구' ? withoutAuthor(l) : l,
        ),
      },
      label,
    );
    assert.deepEqual(current, original, `${label} 입력 그대로`);
  }
});

void test('회원 탈퇴 정리: 방장이면 members에서 그 ID를 뺀 첫 사람이 방장이 된다', () => {
  const result = withoutAccount(
    room({
      stage: 'schedule',
      members: ['다른친구', '방장', '친구'],
      host: '방장',
    }),
    '방장',
  );
  assert.equal(result?.host, '다른친구');
  assert.deepEqual(result?.members, ['다른친구', '친구']);
});

void test('권한 짝: 구성원의 deleteLink는 링크 author가 그 ID면 허용, 없으면 거절이고 방장은 둘 다 허용', () => {
  const authored = cleanupRoom('final', '다른친구', true);
  const authorless = {
    ...authored,
    links: authored.links.map((l) => (l.id === 'l2' ? withoutAuthor(l) : l)),
  };
  const deleteL2 = { type: 'deleteLink', id: 'l2' };
  assert.deepEqual(
    applyAction(authored, '다른친구', deleteL2).links.map((l) => l.id),
    ['l1', 'l3'],
    '작성자 있음: 허용',
  );
  assert.throws(
    () => applyAction(authorless, '다른친구', deleteL2),
    /지금은 이 작업을 할 수 없어요/,
    '작성자 없음: 거절',
  );
  for (const source of [authored, authorless])
    assert.deepEqual(
      applyAction(source, '방장', deleteL2).links.map((l) => l.id),
      ['l1', 'l3'],
      '방장',
    );
  const cleaned = withoutAccount(
    { ...authored, members: ['방장', '친구', '다른친구'] },
    '다른친구',
  )!;
  assert.throws(
    () => applyAction(cleaned, '친구', deleteL2),
    /지금은 이 작업을 할 수 없어요/,
    '정리 뒤 다른 구성원: 거절',
  );
  assert.deepEqual(
    applyAction(cleaned, '방장', deleteL2).links.map((l) => l.id),
    ['l1', 'l3'],
    '정리 뒤 방장: 허용',
  );
});

void test('회원 탈퇴 정리: 그 사람이 쓴 링크가 여럿이면 모두 작성자를 지우고 다른 링크와 순서는 그대로다', () => {
  const legacy = withoutAuthor(link('l5', '친구'));
  const links = [
    link('l1', '방장'),
    link('l2', '다른친구'),
    link('l3', '친구'),
    link('l4', '다른친구'),
    legacy,
  ];
  const member = { ...cleanupRoom('final', '다른친구', false), links };
  const left = applyAction(member, '다른친구', {
    type: 'remove',
    member: '다른친구',
  });
  for (const [label, source] of [
    ['구성원', member],
    ['나간 작성자', left],
  ] as const)
    assert.deepEqual(
      withoutAccount(source, '다른친구')?.links,
      [
        links[0],
        withoutAuthor(links[1]),
        links[2],
        withoutAuthor(links[3]),
        legacy,
      ],
      label,
    );
});

void test('회원 탈퇴 정리: 링크 배열의 객체가 아닌 원소는 그대로 두고 객체 링크만 정리한다', () => {
  const odd = ['old', null, 5];
  const mixed = [...odd, link('l2', '다른친구'), link('l3', '친구')];
  const base = cleanupRoom('final', '다른친구', false);
  const cases: [string, Room][] = [
    ['구성원', base],
    ['나간 작성자', { ...base, members: ['방장', '친구'] }],
  ];
  for (const [label, source] of cases) {
    const input = { ...source, links: mixed as unknown as Room['links'] };
    assert.deepEqual(
      withoutAccount(input, '다른친구')?.links,
      [...odd, withoutAuthor(link('l2', '다른친구')), link('l3', '친구')],
      label,
    );
  }
});
