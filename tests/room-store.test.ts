import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { newRoom, type Room } from '../lib/meeting';
import { expiresOn } from '../lib/room-rules';
import {
  accountRoomDeps,
  initialize,
  insertRoom,
  listRooms,
  nicknameFor,
  roomIdsWithAccount,
  roomRowDeps,
  withNames,
} from '../lib/room-store';
import type { SqlListDatabase } from '../lib/sql';
import { migrations, sqliteDatabase } from './support/sqlite-database';

// Issue #32: lib/room-store.ts on node:sqlite with the real migrations. The
// clock is fixed through mock.timers' Date only (D1). Binding types are
// node:sqlite's, so the numeric roomId check is evidence for this adapter
// only, not for D1.

type Sqlite = ReturnType<typeof sqliteDatabase>['sqlite'];

// UTC 2099-01-19 16:00 = Korean 2099-01-20 01:00.
const T0 = Date.parse('2099-01-19T16:00:00Z');
const tables = ['accounts', 'attempts', 'rooms', 'sessions'];

function fixClock(t: { after(fn: () => void): void }) {
  mock.timers.enable({ apis: ['Date'], now: T0 });
  t.after(() => mock.timers.reset());
}
// The error message of a rejected call, or '' when it resolved.
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : 'non-error'),
  );
const tableNames = (sqlite: Sqlite) =>
  (
    sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as { name: string }[]
  ).map((row) => row.name);
const has = (sqlite: Sqlite, sql: string, ...values: (string | number)[]) =>
  sqlite.prepare(sql).get(...values) !== undefined;
function room(id: string, members: string[], code = id.toUpperCase()): Room {
  const made = newRoom(
    '모임',
    members[0] ?? 'host',
    '2099-02-01',
    '2099-02-07',
    4,
    'all',
    id,
  );
  return { ...made, code, members };
}
function addRoom(sqlite: Sqlite, made: Room, expires: string) {
  sqlite
    .prepare('INSERT INTO rooms(id,code,data,expires) VALUES(?,?,?,?)')
    .run(made.id, made.code, JSON.stringify(made), expires);
}
function addExpiring(sqlite: Sqlite, key: string, expires: number) {
  sqlite
    .prepare('INSERT INTO sessions(token,name,expires) VALUES(?,?,?)')
    .run(key, 'a', expires);
  sqlite
    .prepare('INSERT INTO attempts(key,count,expires) VALUES(?,?,?)')
    .run(key, 1, expires);
}
const roomLeft = (sqlite: Sqlite, id: string) =>
  has(sqlite, 'SELECT 1 FROM rooms WHERE id=?', id);
const sessionLeft = (sqlite: Sqlite, key: string) =>
  has(sqlite, 'SELECT 1 FROM sessions WHERE token=?', key);
const attemptLeft = (sqlite: Sqlite, key: string) =>
  has(sqlite, 'SELECT 1 FROM attempts WHERE key=?', key);

void test('R1 initialize는 0002 없는 DB와 빈 DB에서도 끝나고 알림 테이블을 만들지 않는다', async () => {
  const before = sqliteDatabase(migrations.slice(0, 2));
  assert.equal(
    await failure(initialize(before.db)),
    '',
    '0002 없는 DB에서 예외 없음',
  );
  assert.equal(tableNames(before.sqlite).includes('push_subscriptions'), false);
  assert.equal(tableNames(before.sqlite).includes('push_vapid_keys'), false);
  const empty = sqliteDatabase([]);
  assert.equal(await failure(initialize(empty.db)), '', '빈 DB에서 예외 없음');
  assert.deepEqual(tableNames(empty.sqlite).sort(), tables);
});

void test('R2 만료 정리는 한국 날짜로 오늘까지의 모임과 지금보다 앞선 세션·시도만 지운다', async (t) => {
  fixClock(t);
  const { sqlite, db } = sqliteDatabase();
  addRoom(sqlite, room('d19', ['a']), '2099-01-19');
  addRoom(sqlite, room('d20', ['a']), '2099-01-20');
  addRoom(sqlite, room('d21', ['a']), '2099-01-21');
  addExpiring(sqlite, 'before', T0 - 1);
  addExpiring(sqlite, 'now', T0);
  addExpiring(sqlite, 'after', T0 + 1);
  await initialize(db);
  assert.equal(roomLeft(sqlite, 'd19'), false, "'2099-01-19' 삭제");
  assert.equal(roomLeft(sqlite, 'd20'), false, "'2099-01-20' 삭제");
  assert.equal(roomLeft(sqlite, 'd21'), true, "'2099-01-21' 잔존");
  assert.equal(sessionLeft(sqlite, 'before'), false, '세션 T0−1 삭제');
  assert.equal(sessionLeft(sqlite, 'now'), true, 'T0 행 잔존');
  assert.equal(sessionLeft(sqlite, 'after'), true, '세션 T0+1 잔존');
  assert.equal(attemptLeft(sqlite, 'before'), false, '시도 T0−1 삭제');
  assert.equal(attemptLeft(sqlite, 'now'), true, '시도 T0 잔존');
  assert.equal(attemptLeft(sqlite, 'after'), true, '시도 T0+1 잔존');
});

void test('R3 만료 세션의 알림 구독은 연쇄로 지워지고 유효 세션의 구독과 VAPID 키는 남는다', async (t) => {
  fixClock(t);
  const { sqlite, db } = sqliteDatabase();
  sqlite
    .prepare('INSERT INTO accounts(name,salt,hash) VALUES(?,?,?)')
    .run('a', 'salt', 'hash');
  const subscribe = (endpoint: string, session: string, expires: number) => {
    sqlite
      .prepare('INSERT INTO sessions(token,name,expires) VALUES(?,?,?)')
      .run(session, 'a', expires);
    sqlite
      .prepare(
        'INSERT INTO push_subscriptions(endpoint,account_id,p256dh,auth,session,generation,created) VALUES(?,?,?,?,?,?,?)',
      )
      .run(endpoint, 'a', 'p256dh', 'auth', session, 'generation', T0);
  };
  subscribe('https://push.example/old', 'old-session', T0 - 1);
  subscribe('https://push.example/new', 'new-session', T0 + 86400000);
  sqlite
    .prepare(
      'INSERT INTO push_vapid_keys(id,public_key,private_jwk) VALUES(1,?,?)',
    )
    .run('public', '{}');
  await initialize(db);
  const subscribed = (endpoint: string) =>
    has(sqlite, 'SELECT 1 FROM push_subscriptions WHERE endpoint=?', endpoint);
  assert.equal(
    subscribed('https://push.example/old'),
    false,
    '만료 세션 구독 0행',
  );
  assert.equal(subscribed('https://push.example/new'), true, '유효 세션 구독');
  assert.equal(has(sqlite, 'SELECT 1 FROM push_vapid_keys'), true, 'VAPID 키');
});

void test('R4 모임 목록은 구성원이고 한국 오늘보다 뒤에 만료되는 모임만 정확한 아이디로 고른다', async (t) => {
  fixClock(t);
  const { sqlite, db } = sqliteDatabase();
  const name = `o'%한"_`;
  addRoom(sqlite, room('today', [name, 'b']), '2099-01-20');
  addRoom(sqlite, room('mine', ['b', name]), '2099-01-21');
  addRoom(sqlite, room('other', ['b']), '2099-01-21');
  addRoom(
    sqlite,
    room('similar', [`o'x한"_`, `o'%한"_x`, 'O\'%한"_']),
    '2099-01-21',
  );
  const ids = (await listRooms(db, name)).map((item) => item.id);
  assert.equal(ids.includes('today'), false, '오늘 만료 모임 제외');
  assert.deepEqual(ids, ['mine'], '구성원인 모임만');
});

void test('R5 구성원이 없으면 조회 없이 빈 이름표이고 닉네임은 프로필이 없으면 아이디다', async () => {
  const { sqlite, db } = sqliteDatabase();
  sqlite
    .prepare('INSERT INTO accounts(name,salt,hash) VALUES(?,?,?)')
    .run('a', 'salt', 'hash');
  sqlite
    .prepare('INSERT INTO account_profiles(account_id,nickname) VALUES(?,?)')
    .run('a', '에이');
  const named = await withNames(db, room('r', ['a', 'b']));
  assert.deepEqual(named.memberNames, { a: '에이', b: 'b' }, 'memberNames 맵');
  const noQuery: SqlListDatabase = {
    prepare: () => {
      throw new Error('query without members');
    },
  };
  const empty = await withNames(noQuery, room('e', []));
  assert.deepEqual(empty.memberNames, {}, '구성원 없음');
  assert.equal(await nicknameFor(db, 'a'), '에이');
  assert.equal(await nicknameFor(db, 'b'), 'b');
});

void test('R6 생성한 모임을 초대 코드(소문자·공백)와 id로 찾고 없는 코드는 null이다', async () => {
  const { sqlite, db } = sqliteDatabase();
  const made = room('room-1', ['a'], 'ABC123DEF456');
  await insertRoom(db, made);
  const joined = await roomRowDeps(db, {
    type: 'join',
    code: '  ' + made.code.toLowerCase() + ' ',
  }).read();
  assert.equal(joined?.id, 'room-1', '소문자·공백 코드로 찾음');
  const byId = await roomRowDeps(db, {
    type: 'schedule',
    roomId: 'room-1',
    slots: [],
  }).read();
  assert.equal(byId?.id, 'room-1', 'id로 찾음');
  assert.equal(byId?.version, 0);
  assert.equal(byId?.data, JSON.stringify(made));
  assert.equal(
    await roomRowDeps(db, { type: 'join', code: 'NOPE00000000' }).read(),
    null,
    '없는 코드는 null',
  );
  const stored = sqlite
    .prepare('SELECT expires FROM rooms WHERE id=?')
    .get('room-1') as { expires: string };
  assert.equal(stored.expires, expiresOn(made));
  addRoom(sqlite, room('123', ['a'], 'NUMERIC00123'), '2099-02-08');
  const numeric = await roomRowDeps(db, {
    type: 'schedule',
    roomId: 123,
    slots: [],
  }).read();
  assert.equal(numeric?.id, '123', '숫자 roomId로 찾음(node:sqlite 바인딩)');
  for (const wrong of [null, 3, ['x'], undefined]) {
    assert.equal(
      await roomRowDeps(db, { type: 'join', code: wrong }).read(),
      null,
      '문자열이 아닌 코드',
    );
    assert.equal(
      await roomRowDeps(db, { type: 'schedule', roomId: wrong }).read(),
      null,
      '없는 roomId',
    );
  }
  assert.equal(await roomRowDeps(db, {}).read(), null, '빠진 필드');
});

void test('R7 update는 읽은 version이면 저장하고 오래된 version이면 false이고 행을 바꾸지 않는다', async () => {
  const { sqlite, db } = sqliteDatabase();
  const made = room('room-1', ['a']);
  await insertRoom(db, made);
  const deps = roomRowDeps(db, { type: 'schedule', roomId: 'room-1' });
  const row = (await deps.read())!;
  const updated = { ...made, date: '2099-02-10|점심', stage: 'final' as const };
  assert.equal(await deps.update(row, updated), true, '읽은 version 저장');
  const stored = () =>
    sqlite
      .prepare('SELECT data, version, expires FROM rooms WHERE id=?')
      .get('room-1') as { data: string; version: number; expires: string };
  const saved = stored();
  assert.equal(saved.version, 1);
  assert.equal(saved.data, JSON.stringify(updated));
  assert.equal(saved.expires, expiresOn(updated));
  assert.equal(saved.expires, '2099-02-12');
  const stale = { ...made, title: '늦은 저장' };
  assert.equal(await deps.update(row, stale), false, '오래된 version false');
  assert.deepEqual(stored(), saved, '행 그대로');
});

void test('R8 initialize는 날짜와 시각을 첫 batch가 끝난 뒤에 읽는다', async (t) => {
  fixClock(t);
  const { sqlite, db } = sqliteDatabase();
  addRoom(sqlite, room('d21', ['a']), '2099-01-21');
  addRoom(sqlite, room('d22', ['a']), '2099-01-22');
  addExpiring(sqlite, 'after', T0 + 1);
  const batch = db.batch.bind(db);
  let calls = 0;
  db.batch = async (list) => {
    const result = await batch(list);
    // Korean 2099-01-21 00:00:01, right after the table batch.
    if (++calls === 1) mock.timers.setTime(Date.parse('2099-01-20T15:00:01Z'));
    return result;
  };
  await initialize(db);
  assert.equal(calls, 2);
  assert.equal(roomLeft(sqlite, 'd21'), false, "'2099-01-21' 모임 삭제");
  assert.equal(roomLeft(sqlite, 'd22'), true, "'2099-01-22' 잔존");
  assert.equal(sessionLeft(sqlite, 'after'), false, '세션 T0+1 삭제');
  assert.equal(attemptLeft(sqlite, 'after'), false, '시도 T0+1 삭제');
});

// Issue #36 T2: the account-deletion targets and identity-conditioned writes.
const leaver = `o'%한"_`;
function addAccount(sqlite: Sqlite, name: string, salt: string) {
  sqlite
    .prepare('INSERT INTO accounts(name,salt,hash) VALUES(?,?,?)')
    .run(name, salt, 'hash');
}
const linkBy = (id: string, author?: string): Room['links'][number] => ({
  id,
  url: `https://example.com/${id}`,
  name: id,
  category: 'food',
  ...(author === undefined ? {} : { author }),
});

void test('R9 정리 대상은 구성원이거나 링크 작성자인 모든 모임을 만료·종료와 관계없이 id 순서로 고른다', async (t) => {
  fixClock(t);
  const { sqlite, db } = sqliteDatabase();
  const similar = [`o'x한"_`, `o'%한"_x`, 'O\'%한"_'];
  // Inserted out of id order on purpose.
  addRoom(
    sqlite,
    { ...room('g-both', [leaver, 'b']), links: [linkBy('l4', leaver)] },
    '2099-02-08',
  );
  addRoom(
    sqlite,
    { ...room('a-author', ['b']), links: [linkBy('l1', leaver)] },
    '2099-02-08',
  );
  addRoom(
    sqlite,
    { ...room('c-closed', ['b', leaver]), stage: 'closed' },
    '2099-02-08',
  );
  addRoom(sqlite, room('f-expired', [leaver]), '2099-01-19');
  addRoom(sqlite, room('b-member', ['b', leaver]), '2099-02-08');
  addRoom(
    sqlite,
    {
      ...room('d-other', ['b']),
      links: [linkBy('l2', 'b'), linkBy('l3')],
    },
    '2099-02-08',
  );
  addRoom(
    sqlite,
    { ...room('e-similar', similar), links: similar.map((a) => linkBy(a, a)) },
    '2099-02-08',
  );
  assert.deepEqual(await roomIdsWithAccount(db, leaver), [
    'a-author',
    'b-member',
    'c-closed',
    'f-expired',
    'g-both',
  ]);
  assert.deepEqual(await roomIdsWithAccount(db, 'nobody'), [], '없는 계정');
  assert.deepEqual(
    await roomIdsWithAccount(db, 'b'),
    ['a-author', 'b-member', 'c-closed', 'd-other', 'g-both'],
    '다른 계정은 그 계정의 모임',
  );
});

void test('R10 식별 조건 UPDATE는 계정과 version이 맞을 때만 저장하고 0행이면 조건을 다시 물을 수 있다', async () => {
  const { sqlite, db } = sqliteDatabase();
  addAccount(sqlite, leaver, 'salt-1');
  const made = room('room-1', [leaver, 'b']);
  await insertRoom(db, made);
  const stored = () =>
    sqlite
      .prepare('SELECT data, version, expires FROM rooms WHERE id=?')
      .get('room-1') as { data: string; version: number; expires: string };
  const deps = accountRoomDeps(db, 'room-1', { name: leaver, salt: 'salt-1' });
  const row = (await deps.read())!;
  assert.equal(row.version, 0);
  for (const [label, account] of [
    ['다른 salt', { name: leaver, salt: 'salt-2' }],
    ['없는 계정', { name: 'nobody', salt: 'salt-1' }],
  ] as const) {
    const before = stored();
    const other = accountRoomDeps(db, 'room-1', account);
    assert.equal(
      await other.update(row, { ...made, title: label }),
      false,
      `${label}: 0행`,
    );
    assert.deepEqual(stored(), before, `${label}: 행 그대로`);
    assert.equal(await other.conditionHolds(), false, `${label}: 조건 거짓`);
  }
  assert.equal(await deps.conditionHolds(), true, '조건 참');
  const updated = {
    ...made,
    members: ['b'],
    host: 'b',
    stage: 'final' as const,
    date: '2099-02-10|점심',
  };
  assert.equal(await deps.update(row, updated), true, '저장');
  const saved = stored();
  assert.equal(saved.version, 1);
  assert.equal(saved.data, JSON.stringify(updated));
  assert.equal(saved.expires, expiresOn(updated));
  assert.equal(
    await deps.update(row, { ...made, title: '늦은 저장' }),
    false,
    '오래된 version 0행',
  );
  assert.deepEqual(stored(), saved, '행 그대로');
  assert.equal(await deps.conditionHolds(), true, 'version 충돌이면 조건 참');
});

void test('R11 식별 조건 DELETE는 계정과 version이 맞을 때만 지우고 0행이면 행이 그대로다', async () => {
  const { sqlite, db } = sqliteDatabase();
  addAccount(sqlite, leaver, 'salt-1');
  await insertRoom(db, room('room-1', [leaver]));
  await insertRoom(db, room('room-2', [leaver]));
  const deps = accountRoomDeps(db, 'room-1', { name: leaver, salt: 'salt-1' });
  const row = (await deps.read())!;
  for (const account of [
    { name: leaver, salt: 'salt-2' },
    { name: 'nobody', salt: 'salt-1' },
  ]) {
    const other = accountRoomDeps(db, 'room-1', account);
    assert.equal(await other.remove(row), false, '식별 불일치 0행');
    assert.equal(roomLeft(sqlite, 'room-1'), true, '행 그대로');
  }
  assert.equal(
    await deps.remove({ ...row, version: row.version + 1 }),
    false,
    '다른 version 0행',
  );
  assert.equal(roomLeft(sqlite, 'room-1'), true, '행 그대로');
  assert.equal(await deps.remove(row), true, '삭제');
  assert.equal(roomLeft(sqlite, 'room-1'), false, '행 없음');
  assert.equal(roomLeft(sqlite, 'room-2'), true, '다른 모임 그대로');
  assert.equal(await deps.read(), null, '지운 뒤 읽기 null');
});

void test('R12 링크 배열에 객체가 아닌 원소가 섞여도 정리 대상을 고르고 행 JSON이 깨졌으면 실패한다', async (t) => {
  fixClock(t);
  const { sqlite, db } = sqliteDatabase();
  const odd = ['old', null, 5] as unknown as Room['links'];
  addRoom(
    sqlite,
    { ...room('m-unrelated', ['b']), links: [...odd, linkBy('l1', 'c')] },
    '2099-02-08',
  );
  addRoom(
    sqlite,
    { ...room('m-target', ['b']), links: [...odd, linkBy('l2', leaver)] },
    '2099-02-08',
  );
  assert.deepEqual(await roomIdsWithAccount(db, leaver), ['m-target']);
  assert.deepEqual(
    await roomIdsWithAccount(db, 'b'),
    ['m-target', 'm-unrelated'],
    '구성원 쪽',
  );
  sqlite
    .prepare('INSERT INTO rooms(id,code,data,expires) VALUES(?,?,?,?)')
    .run('z-broken', 'Z-BROKEN', 'not json', '2099-02-08');
  await assert.rejects(roomIdsWithAccount(db, leaver), /malformed JSON/);
});
