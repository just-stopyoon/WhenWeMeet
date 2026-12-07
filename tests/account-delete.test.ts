import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mock, test, type TestContext } from 'node:test';
import { createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useMeetingSync } from '../hooks/use-meeting-sync';
import {
  accountDeleteDeps,
  deleteAccount,
  type AccountDeleteDeps,
} from '../lib/account-delete';
import {
  confirmAccount,
  deleteAccountRows,
  logIn,
  sessionAccount,
  sessionUser,
  signUp,
} from '../lib/account-store';
import { newRoom, type Room } from '../lib/meeting';
import { saveRoomAction } from '../lib/room-save';
import { initialize, insertRoom, roomRowDeps } from '../lib/room-store';
import type { SqlBatchDatabase } from '../lib/sql';
import { sqliteDatabase } from './support/sqlite-database';

// Issue #36 T6 (G7c): the account deletion flow on node:sqlite with the real
// migrations. Other writes are put between the flow's reads and writes by
// wrapping one dependency; each one runs to its end inside the wrapper, so no
// test waits on a gate, and every test has a time limit. Salts, hashes,
// tokens and table dumps are compared only as booleans (G8).

type Sqlite = ReturnType<typeof sqliteDatabase>['sqlite'];

// UTC 2099-01-19 16:00 = Korean 2099-01-20 01:00.
const T0 = Date.parse('2099-01-19T16:00:00Z');
const PIN = '4826';
const OTHER_PIN = '1597';
const IP = '198.51.100.9';
const limit = { timeout: 10_000 };
const loginError = '아이디 또는 비밀번호를 확인해 주세요.';
const missingRoom = '모임을 찾을 수 없어요. 초대 코드를 확인해 주세요.';

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');
function fixClock(t: TestContext) {
  mock.timers.enable({ apis: ['Date'], now: T0 });
  t.after(() => mock.timers.reset());
}
// The error message of a rejected call, or '' when it resolved.
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : 'non-error'),
  );
async function join(
  db: SqlBatchDatabase,
  name: string,
  pin = PIN,
  nickname = name,
) {
  const made = await signUp(db, { name, pin, nickname, ip: IP });
  if (made === 'duplicate') throw new Error('signUp returned duplicate');
  return made.token;
}
const login = async (db: SqlBatchDatabase, name: string, pin = PIN) =>
  (await logIn(db, { name, pin, ip: IP })).token;
// The route's deletion sign-in: the session's account generation, then the PIN.
async function confirm(db: SqlBatchDatabase, token: string, pin = PIN) {
  const session = await sessionAccount(db, token);
  if (!session) throw new Error('no session');
  const key = await confirmAccount(db, session, { pin, ip: IP });
  if (!key) throw new Error('account generation gone');
  return key;
}
// A room in schedule from 2099-01-20 (Korean today) for 14 days.
async function addRoom(
  db: SqlBatchDatabase,
  id: string,
  members: string[],
  change?: (room: Room) => void,
) {
  const room = newRoom(
    id,
    members[0]!,
    '2099-01-20',
    '2099-02-02',
    4,
    'all',
    id,
  );
  room.members = [...members];
  change?.(room);
  await insertRoom(db, room);
}
const link = (id: string, author: string): Room['links'][number] => ({
  id,
  url: `https://example.com/${id}`,
  name: id,
  category: 'food',
  author,
});
// Another member's ordinary room action, as the API route saves it.
const act = (
  db: SqlBatchDatabase,
  user: string,
  action: Parameters<typeof saveRoomAction>[2],
) =>
  saveRoomAction(
    {
      ...roomRowDeps(db, action),
      dispatch: async () => {},
      schedule: () => {},
    },
    user,
    action,
  );
function stored(sqlite: Sqlite, id: string) {
  const row = sqlite
    .prepare('SELECT data, version FROM rooms WHERE id=?')
    .get(id) as { data: string; version: number } | undefined;
  return row && { room: JSON.parse(row.data) as Room, version: row.version };
}
const tables = [
  'accounts',
  'account_profiles',
  'sessions',
  'attempts',
  'rooms',
  'push_subscriptions',
];
// `skip`: an attempts key left out (the shared IP row a PIN check counts).
const dump = (sqlite: Sqlite, skip = '') =>
  JSON.stringify(
    tables.map((table) =>
      sqlite
        .prepare(`SELECT * FROM ${table} ORDER BY 1`)
        .all()
        .filter((row) => table !== 'attempts' || row.key !== skip),
    ),
  );
const ipKey = 'login-ip:' + sha256(IP);
const attemptCount = (sqlite: Sqlite, key: string) =>
  Number(
    (
      sqlite.prepare('SELECT count FROM attempts WHERE key=?').get(key) as
        | { count: number }
        | undefined
    )?.count ?? 0,
  );
const attemptRow = (sqlite: Sqlite, key: string) =>
  sqlite.prepare('SELECT 1 FROM attempts WHERE key=?').get(key) !== undefined;
// Rows that name the account in the account tables.
const accountRows = (sqlite: Sqlite, name: string) =>
  Number(
    (
      sqlite
        .prepare(
          `SELECT (SELECT COUNT(*) FROM accounts WHERE name=?)
            + (SELECT COUNT(*) FROM account_profiles WHERE account_id=?)
            + (SELECT COUNT(*) FROM sessions WHERE name=?)
            + (SELECT COUNT(*) FROM attempts WHERE key IN ('login-name:' || ?, 'action:' || ?)) AS n`,
        )
        .get(name, name, name, name, name) as { n: number }
    ).n,
  );
const deliveryOff = { dispatch: async () => {}, schedule: () => {} };
const noLaterSteps = { roomIds: 0, room: 0, deleteAccountRows: 0 };

// Counts the calls the flow makes for steps ② and ③.
function counted(deps: AccountDeleteDeps) {
  const calls = { ...noLaterSteps };
  const wrapped: AccountDeleteDeps = {
    ...deps,
    roomIds: (name) => {
      calls.roomIds += 1;
      return deps.roomIds(name);
    },
    room: (id, account) => {
      calls.room += 1;
      return deps.room(id, account);
    },
    deleteAccountRows: (account) => {
      calls.deleteAccountRows += 1;
      return deps.deleteAccountRows(account);
    },
  };
  return { deps: wrapped, calls };
}

// Wraps the deps of one room: counts its reads and writes and awaits
// `before(call)` before the n-th (from 1) call of `write` reaches the database.
function hookRoom(
  deps: AccountDeleteDeps,
  roomId: string,
  write: 'update' | 'remove',
  before: (call: number) => Promise<void> | void,
) {
  const calls = { read: 0, update: 0, remove: 0 };
  const hooked: AccountDeleteDeps = {
    ...deps,
    room: (id, account) => {
      const room = deps.room(id, account);
      if (id !== roomId) return room;
      return {
        ...room,
        read: () => {
          calls.read += 1;
          return room.read();
        },
        update: async (row, updated) => {
          calls.update += 1;
          if (write === 'update') await before(calls.update);
          return room.update(row, updated);
        },
        remove: async (row) => {
          calls.remove += 1;
          if (write === 'remove') await before(calls.remove);
          return room.remove!(row);
        },
      };
    },
  };
  return { deps: hooked, calls };
}

void test(
  'I1 다른 구성원이 먼저 저장하면 다시 읽어 그 위에 정리한다',
  limit,
  async (t) => {
    fixClock(t);
    const { sqlite, db } = sqliteDatabase();
    const token = await join(db, 'a');
    await join(db, 'b');
    await addRoom(db, 'r1', ['b', 'a']);
    const key = await confirm(db, token);
    const { deps, calls } = hookRoom(
      accountDeleteDeps(db, deliveryOff),
      'r1',
      'update',
      async (call) => {
        if (call === 1)
          await act(db, 'b', {
            type: 'schedule',
            roomId: 'r1',
            slots: ['2099-01-21|점심'],
          });
      },
    );
    assert.equal(await deleteAccount(deps, key, token), 'deleted', '결과');
    assert.equal(calls.update, 2, '갱신 2번(첫 번째는 version 충돌)');
    assert.equal(calls.read, 2, '읽기 2번');
    const after = stored(sqlite, 'r1')!;
    assert.deepEqual(after.room.members, ['b'], '구성원');
    assert.deepEqual(
      after.room.responses,
      { b: ['2099-01-21|점심'] },
      '먼저 저장한 응답이 남음',
    );
    assert.equal(after.version, 2, 'version: 구성원 저장 1 + 정리 1');
    assert.equal(accountRows(sqlite, 'a'), 0, '계정 행 0');
  },
);

void test(
  'I2 정리 대상 조회 뒤 만료로 지워진 모임은 이미 정리됨으로 보고 다음 모임을 정리한다',
  limit,
  async (t) => {
    fixClock(t);
    const { sqlite, db } = sqliteDatabase();
    const token = await join(db, 'a');
    await join(db, 'b');
    await addRoom(db, 'r1', ['b', 'a']);
    await addRoom(db, 'r2', ['b', 'a']);
    const key = await confirm(db, token);
    const plain = accountDeleteDeps(db, deliveryOff);
    const { deps, calls } = hookRoom(
      {
        ...plain,
        roomIds: async (name) => {
          const ids = await plain.roomIds(name);
          // r1 ends today: the next initialize() deletes it (B18).
          sqlite
            .prepare('UPDATE rooms SET expires=? WHERE id=?')
            .run('2099-01-20', 'r1');
          await initialize(db);
          return ids;
        },
      },
      'r1',
      'update',
      () => {},
    );
    assert.equal(await deleteAccount(deps, key, token), 'deleted', '결과');
    assert.equal(calls.read, 1, '만료된 r1: 읽기 1번');
    assert.equal(calls.update + calls.remove, 0, '만료된 r1: 쓰기 0');
    assert.equal(stored(sqlite, 'r1'), undefined, 'r1 행 없음');
    assert.deepEqual(stored(sqlite, 'r2')!.room.members, ['b'], 'r2 정리됨');
    assert.equal(accountRows(sqlite, 'a'), 0, '계정 행 0');
  },
);

void test(
  'I3 혼자였던 모임에 참가가 먼저 성공하면 위임한 뒤 뺀다',
  limit,
  async (t) => {
    fixClock(t);
    const { sqlite, db } = sqliteDatabase();
    const token = await join(db, 'a');
    await join(db, 'b');
    await addRoom(db, 'r1', ['a']);
    const key = await confirm(db, token);
    const { deps, calls } = hookRoom(
      accountDeleteDeps(db, deliveryOff),
      'r1',
      'remove',
      async (call) => {
        if (call === 1) await act(db, 'b', { type: 'join', code: 'R1' });
      },
    );
    assert.equal(await deleteAccount(deps, key, token), 'deleted', '결과');
    assert.equal(calls.remove, 1, '삭제 시도 1번(version 충돌)');
    assert.equal(calls.update, 1, '다시 읽은 뒤 갱신 1번');
    const after = stored(sqlite, 'r1')!;
    assert.equal(after.room.host, 'b', '방장 위임');
    assert.deepEqual(after.room.members, ['b'], '구성원');
    assert.equal(after.version, 2, 'version: 참가 1 + 정리 1');
    assert.equal(accountRows(sqlite, 'a'), 0, '계정 행 0');
  },
);

void test(
  'I4 모임 삭제가 먼저 끝나면 뒤이은 참가는 모임을 찾지 못한다',
  limit,
  async (t) => {
    fixClock(t);
    const { sqlite, db } = sqliteDatabase();
    const token = await join(db, 'a');
    await join(db, 'b');
    await addRoom(db, 'r1', ['a']);
    let deleted = '';
    let updates = 0;
    // b's join has read the row; the whole deletion runs before its UPDATE.
    const action = { type: 'join', code: 'R1' };
    const plain = roomRowDeps(db, action);
    const error = await failure(
      saveRoomAction(
        {
          ...plain,
          update: async (row, updated) => {
            updates += 1;
            if (updates === 1)
              deleted = await deleteAccount(
                accountDeleteDeps(db, deliveryOff),
                await confirm(db, token),
                token,
              );
            return plain.update(row, updated);
          },
          ...deliveryOff,
        },
        'b',
        action,
      ),
    );
    assert.equal(deleted, 'deleted', '탈퇴 결과');
    assert.equal(error, missingRoom, '참가 실패 문구');
    assert.equal(updates, 1, '참가 갱신 1번');
    assert.equal(stored(sqlite, 'r1'), undefined, 'r1 행 없음');
    assert.equal(accountRows(sqlite, 'a'), 0, '계정 행 0');
  },
);

void test(
  'I5 같은 계정의 탈퇴 두 번이 순서가 엇갈려도 계정은 한 번 지워지고 늦게 ①에 닿은 요청은 401로 멈춘다',
  limit,
  async (t) => {
    fixClock(t);
    // 'after ①': the second request runs right after the first one's step ①.
    // 'in ②': it runs between the first one's read and UPDATE of r2.
    for (const crossing of ['after ①', 'in ②'] as const) {
      const { sqlite, db } = sqliteDatabase();
      const first = await join(db, 'a');
      const second = await login(db, 'a');
      const bToken = await join(db, 'b');
      await addRoom(db, 'r1', ['b', 'a']);
      await addRoom(db, 'r2', ['b', 'a']);
      const firstKey = await confirm(db, first);
      const secondKey = await confirm(db, second);
      const others = () =>
        JSON.stringify([
          sqlite.prepare("SELECT * FROM accounts WHERE name<>'a'").all(),
          sqlite
            .prepare("SELECT * FROM account_profiles WHERE account_id<>'a'")
            .all(),
          sqlite.prepare("SELECT * FROM sessions WHERE name<>'a'").all(),
          sqlite
            .prepare(
              "SELECT * FROM attempts WHERE key NOT IN ('login-name:a','action:a')",
            )
            .all(),
        ]);
      const othersBefore = others();
      const roomRows = () =>
        Number(
          (
            sqlite.prepare('SELECT COUNT(*) AS n FROM rooms').get() as {
              n: number;
            }
          ).n,
        );
      let secondResult = '';
      const late = counted(accountDeleteDeps(db, deliveryOff));
      const runSecond = async () => {
        secondResult = await deleteAccount(late.deps, secondKey, second);
      };
      const plain = accountDeleteDeps(db, deliveryOff);
      const deps =
        crossing === 'after ①'
          ? {
              ...plain,
              deleteOtherSessions: async (
                ...args: Parameters<AccountDeleteDeps['deleteOtherSessions']>
              ) => {
                const state = await plain.deleteOtherSessions(...args);
                await runSecond();
                return state;
              },
            }
          : hookRoom(plain, 'r2', 'update', async (call) => {
              if (call === 1) await runSecond();
            }).deps;
      const firstResult = await deleteAccount(deps, firstKey, first);
      // The first request's step ① took the second session (Q16).
      assert.deepEqual(
        [firstResult, secondResult],
        ['deleted', 'sessionGone'],
        `${crossing}: 먼저 ①을 지난 요청만 삭제, 늦은 요청은 401`,
      );
      assert.deepEqual(
        late.calls,
        noLaterSteps,
        `${crossing}: 늦은 요청의 ②③ 호출 0`,
      );
      assert.equal(accountRows(sqlite, 'a'), 0, `${crossing}: 계정 행 0`);
      assert.equal(roomRows(), 2, `${crossing}: 모임 행 그대로 2`);
      for (const id of ['r1', 'r2']) {
        const after = stored(sqlite, id)!;
        assert.deepEqual(
          after.room.members,
          ['b'],
          `${crossing}: ${id} 구성원`,
        );
        assert.equal(after.version, 1, `${crossing}: ${id} 한 번만 정리`);
      }
      assert.equal(
        others() === othersBefore,
        true,
        `${crossing}: 다른 계정 행 그대로(새 행 없음)`,
      );
      assert.equal(await sessionUser(db, bToken), 'b', `${crossing}: b 세션`);
    }
  },
);

void test(
  'I6 같은 아이디로 다시 가입한 뒤 늦게 온 옛 계정의 탈퇴는 아무것도 지우지 않는다',
  limit,
  async (t) => {
    fixClock(t);
    // Both stop at step ① (G7b): with or without rooms, steps ② and ③ never run.
    for (const rooms of ['모임 있음', '모임 없음'] as const) {
      const { sqlite, db } = sqliteDatabase();
      const oldToken = await join(db, 'a');
      await join(db, 'b');
      const oldKey = await confirm(db, oldToken);
      // The old account is gone (another request finished deleting it) ...
      assert.equal(await deleteAccountRows(db, oldKey), 'deleted', '준비');
      // ... and the same ID signed up again with two sessions.
      const newToken = await join(db, 'a', OTHER_PIN);
      const otherNewToken = await login(db, 'a', OTHER_PIN);
      if (rooms === '모임 있음') {
        await addRoom(db, 'r1', ['b']);
        await act(db, 'a', { type: 'join', code: 'R1' });
        await addRoom(db, 'r2', ['a'], (room) => {
          room.links = [link('l1', 'a')];
        });
      }
      const before = dump(sqlite);
      const { deps, calls } = counted(accountDeleteDeps(db, deliveryOff));
      const result = await deleteAccount(deps, oldKey, oldToken);
      assert.equal(result, 'conditionFailed', `${rooms}: 결과(200)`);
      assert.deepEqual(calls, noLaterSteps, `${rooms}: ②③ 호출 0`);
      assert.equal(dump(sqlite) === before, true, `${rooms}: 모든 행 그대로`);
      assert.equal(await sessionUser(db, newToken), 'a', `${rooms}: 새 세션`);
      assert.equal(
        await sessionUser(db, otherNewToken),
        'a',
        `${rooms}: 새 계정의 다른 세션`,
      );
      const counter = sqlite
        .prepare('SELECT count FROM attempts WHERE key=?')
        .get('login-name:a') as { count: number };
      assert.equal(counter.count, 2, `${rooms}: 새 계정 login-name 카운터`);
    }
  },
);

void test(
  'I7 모임 정리가 충돌을 다 쓰면 계정과 현재 세션을 남기고 다시 시도하면 끝난다',
  limit,
  async (t) => {
    fixClock(t);
    const { sqlite, db } = sqliteDatabase();
    const current = await join(db, 'a');
    const otherDevice = await login(db, 'a');
    await join(db, 'b');
    await addRoom(db, 'r1', ['b', 'a']);
    await addRoom(db, 'r2', ['b', 'a']);
    const key = await confirm(db, current);
    const r2Before = stored(sqlite, 'r2')!;
    // Another member saves r2 before every UPDATE of the flow.
    const { deps, calls } = hookRoom(
      accountDeleteDeps(db, deliveryOff),
      'r2',
      'update',
      () => {
        sqlite
          .prepare('UPDATE rooms SET version=version+1 WHERE id=?')
          .run('r2');
      },
    );
    assert.equal(await deleteAccount(deps, key, current), 'exhausted', '결과');
    assert.equal(calls.update, 8, 'r2 갱신 8번');
    assert.deepEqual(stored(sqlite, 'r1')!.room.members, ['b'], 'r1 정리됨');
    const r2 = stored(sqlite, 'r2')!;
    assert.deepEqual(r2.room, r2Before.room, 'r2 내용 그대로');
    assert.equal(r2.version, 8, 'r2 version은 다른 저장만큼');
    assert.equal(await sessionUser(db, current), 'a', '현재 세션 남음');
    assert.equal(
      await sessionUser(db, otherDevice),
      undefined,
      '다른 기기 세션 0',
    );
    assert.equal(
      sqlite.prepare("SELECT 1 FROM accounts WHERE name='a'").get() !==
        undefined,
      true,
      '계정 남음',
    );
    assert.equal(
      sqlite
        .prepare("SELECT 1 FROM account_profiles WHERE account_id='a'")
        .get() !== undefined,
      true,
      '프로필 남음',
    );
    // The retry from the same session finishes what is left.
    assert.equal(
      await deleteAccount(accountDeleteDeps(db, deliveryOff), key, current),
      'deleted',
      '다시 시도 결과',
    );
    assert.deepEqual(stored(sqlite, 'r2')!.room.members, ['b'], 'r2 정리됨');
    assert.equal(accountRows(sqlite, 'a'), 0, '계정 행 0');
  },
);

// Issue #36 I8·I9 (Q17): a login of the old account passed its PIN check;
// `between` runs just before its session INSERT. The raw tokens the login
// makes are recorded so the late token itself can be looked up.
async function lateLogin(
  t: TestContext,
  sqlite: Sqlite,
  db: SqlBatchDatabase,
  between: () => Promise<void>,
) {
  const made: string[] = [];
  const original = crypto.randomUUID.bind(crypto);
  t.mock.method(crypto, 'randomUUID', () => {
    const value = original();
    made.push(value);
    return value;
  });
  let calls = 0;
  let inserted = '';
  let tokenAtInsert = '';
  let madeAtInsert = 0;
  const hooked: SqlBatchDatabase = {
    ...db,
    prepare: (query) => {
      const statement = db.prepare(query);
      if (!query.startsWith('INSERT INTO sessions')) return statement;
      return {
        ...statement,
        bind: (...values: unknown[]) => {
          const bound = statement.bind(...values);
          return {
            ...bound,
            run: async () => {
              calls += 1;
              inserted = String(values[0]);
              // logIn makes no other UUID before its INSERT.
              tokenAtInsert = made.join('');
              madeAtInsert = made.length;
              await between();
              return bound.run();
            },
          };
        },
      };
    },
  };
  const error = await failure(logIn(hooked, { name: 'a', pin: PIN, ip: IP }));
  t.mock.restoreAll();
  return {
    error,
    calls,
    token: tokenAtInsert,
    // The recorded token is the one whose hash the INSERT carried.
    tokenMatches: madeAtInsert === 2 && sha256(tokenAtInsert) === inserted,
    sessions: Number(
      (
        sqlite
          .prepare("SELECT COUNT(*) AS n FROM sessions WHERE name='a'")
          .get() as { n: number }
      ).n,
    ),
  };
}

async function checkControl(t: TestContext) {
  const { sqlite, db } = sqliteDatabase();
  await join(db, 'a');
  sqlite.prepare("DELETE FROM sessions WHERE name='a'").run();
  const control = await lateLogin(t, sqlite, db, async () => {});
  assert.equal(control.calls, 1, '대조: 끼움 자리 1번');
  assert.equal(control.error, '', '대조: 로그인 성공');
  assert.equal(control.tokenMatches, true, '대조: 기록한 토큰이 INSERT의 토큰');
  assert.equal(control.sessions, 1, '대조: 세션 1');
  assert.equal(
    await sessionUser(db, control.token),
    'a',
    '대조: 그 토큰으로 a',
  );
}

void test(
  'I8 비밀번호 확인을 마친 로그인이 탈퇴와 재가입 뒤에 세션을 만들려 하면 실패하고 새 계정은 그대로다',
  limit,
  async (t) => {
    fixClock(t);
    await checkControl(t);
    const { sqlite, db } = sqliteDatabase();
    const oldToken = await join(db, 'a');
    let newToken = '';
    const late = await lateLogin(t, sqlite, db, async () => {
      assert.equal(
        await deleteAccount(
          accountDeleteDeps(db, deliveryOff),
          await confirm(db, oldToken),
          oldToken,
        ),
        'deleted',
        '끼운 탈퇴 결과',
      );
      newToken = await join(db, 'a', OTHER_PIN, '새 에이');
    });
    assert.equal(late.calls, 1, '끼움 자리 1번');
    assert.equal(late.error, loginError, '실패 문구');
    assert.equal(late.tokenMatches, true, '기록한 토큰이 INSERT의 토큰');
    assert.equal(
      await sessionUser(db, late.token),
      undefined,
      '늦은 토큰 무효',
    );
    assert.equal(late.sessions, 1, 'a의 세션은 새 계정의 1행뿐');
    assert.equal(await sessionUser(db, newToken), 'a', '새 계정 세션');
    const profile = sqlite
      .prepare('SELECT nickname FROM account_profiles WHERE account_id=?')
      .get('a') as { nickname: string };
    assert.equal(profile.nickname, '새 에이', '새 계정 프로필');
  },
);

void test(
  'I9 비밀번호 확인을 마친 로그인이 탈퇴 뒤에 세션을 만들려 하면 실패한다',
  limit,
  async (t) => {
    fixClock(t);
    await checkControl(t);
    const { sqlite, db } = sqliteDatabase();
    const oldToken = await join(db, 'a');
    const late = await lateLogin(t, sqlite, db, async () => {
      assert.equal(
        await deleteAccount(
          accountDeleteDeps(db, deliveryOff),
          await confirm(db, oldToken),
          oldToken,
        ),
        'deleted',
        '끼운 탈퇴 결과',
      );
    });
    assert.equal(late.calls, 1, '끼움 자리 1번');
    assert.equal(late.error, loginError, '실패 문구');
    assert.equal(late.tokenMatches, true, '기록한 토큰이 INSERT의 토큰');
    assert.equal(
      await sessionUser(db, late.token),
      undefined,
      '늦은 토큰 무효',
    );
    assert.equal(late.sessions, 0, '세션 0');
    assert.equal(accountRows(sqlite, 'a'), 0, '계정 행 0');
  },
);

void test(
  'I10 같은 아이디·같은 PIN으로 다시 가입해도 옛 세션의 탈퇴는 새 계정의 행을 하나도 지우지 않는다',
  limit,
  async (t) => {
    fixClock(t);
    // The old account is replaced after the sign-in read and before the PIN
    // check, or after the PIN check and before step ① (Q16).
    for (const crossing of ['PIN 확인 전', '① 전'] as const) {
      const { sqlite, db } = sqliteDatabase();
      const oldToken = await join(db, 'a');
      await join(db, 'b');
      const session = (await sessionAccount(db, oldToken))!;
      let newToken = '';
      const replace = async () => {
        const old = { name: session.name, salt: session.salt };
        assert.equal(await deleteAccountRows(db, old), 'deleted', '준비');
        newToken = await join(db, 'a', PIN, '새 에이');
        await login(db, 'a');
        await addRoom(db, 'r1', ['b']);
        await act(db, 'a', { type: 'join', code: 'R1' });
        await addRoom(db, 'r2', ['a'], (room) => {
          room.links = [link('l1', 'a')];
        });
      };
      if (crossing === 'PIN 확인 전') {
        // B5·B25: the new generation's own rows as they are right after its
        // sign-up and login, before the old request's PIN check.
        await replace();
        const ipBefore = attemptCount(sqlite, ipKey);
        const nameBefore = attemptCount(sqlite, 'login-name:a');
        const before = dump(sqlite, ipKey);
        const key = await confirmAccount(db, session, { pin: PIN, ip: IP });
        assert.equal(key === undefined, true, `${crossing}: 세대 없음(200 {})`);
        assert.equal(
          attemptCount(sqlite, ipKey) - ipBefore,
          1,
          `${crossing}: IP +1`,
        );
        assert.equal(
          attemptCount(sqlite, 'login-name:a'),
          nameBefore,
          `${crossing}: 새 계정의 아이디 시도 그대로`,
        );
        assert.equal(
          dump(sqlite, ipKey) === before,
          true,
          `${crossing}: IP 행 밖의 모든 행 그대로`,
        );
        assert.equal(
          await sessionUser(db, newToken),
          'a',
          `${crossing}: 새 세션`,
        );
        continue;
      }
      const key = (await confirmAccount(db, session, { pin: PIN, ip: IP }))!;
      await replace();
      assert.equal(
        key.salt === session.salt,
        true,
        `${crossing}: 확인한 세대는 처음 읽은 세대`,
      );
      const before = dump(sqlite);
      const { deps, calls } = counted(accountDeleteDeps(db, deliveryOff));
      const result = await deleteAccount(deps, key, oldToken);
      assert.equal(result, 'conditionFailed', `${crossing}: 결과(200)`);
      assert.deepEqual(calls, noLaterSteps, `${crossing}: ②③ 호출 0`);
      assert.equal(
        dump(sqlite) === before,
        true,
        `${crossing}: 새 계정의 모든 행 그대로`,
      );
      assert.equal(
        await sessionUser(db, newToken),
        'a',
        `${crossing}: 새 세션`,
      );
    }
  },
);

void test(
  'I11 가입한 계정이 세션 발급 전에 지워지고 같은 PIN으로 다시 가입되면 먼저 한 가입은 세션을 받지 못한다',
  limit,
  async (t) => {
    fixClock(t);
    const { sqlite, db } = sqliteDatabase();
    let batches = 0;
    let newToken = '';
    // Right after the signup batch, another request deletes the new account
    // and the same ID signs up again with the same PIN.
    const hooked: SqlBatchDatabase = {
      ...db,
      batch: async (statements) => {
        const results = await db.batch(statements);
        batches += 1;
        const made = sqlite
          .prepare("SELECT name, salt FROM accounts WHERE name='a'")
          .get() as { name: string; salt: string };
        assert.equal(await deleteAccountRows(db, made), 'deleted', '준비');
        newToken = await join(db, 'a', PIN, '새 에이');
        return results;
      },
    };
    const error = await failure(
      signUp(hooked, { name: 'a', pin: PIN, nickname: '먼저', ip: IP }),
    );
    assert.equal(batches, 1, '끼움 자리 1번');
    assert.equal(error, loginError, '먼저 한 가입은 실패 문구');
    assert.equal(
      Number(
        (
          sqlite
            .prepare("SELECT COUNT(*) AS n FROM sessions WHERE name='a'")
            .get() as { n: number }
        ).n,
      ),
      1,
      'a의 세션은 다시 한 가입의 1행뿐',
    );
    assert.equal(await sessionUser(db, newToken), 'a', '새 계정 세션');
    const profile = sqlite
      .prepare('SELECT nickname FROM account_profiles WHERE account_id=?')
      .get('a') as { nickname: string };
    assert.equal(profile.nickname, '새 에이', '새 계정 프로필');
  },
);

void test(
  'I12 늦게 ①에 닿은 탈퇴는 먼저 진행한 세션을 지우지 않아, 그 탈퇴가 실패해도 같은 세션으로 다시 시도하면 끝난다',
  limit,
  async (t) => {
    fixClock(t);
    // I5's crossing, then the first request fails as in I7 (② runs out of
    // tries) or as in F1 (③ batch rolls back).
    for (const failing of ['② 충돌 소진', '③ 롤백'] as const) {
      const { sqlite, db } = sqliteDatabase();
      const first = await join(db, 'a');
      const second = await login(db, 'a');
      await join(db, 'b');
      await addRoom(db, 'r1', ['b', 'a']);
      await addRoom(db, 'r2', ['b', 'a']);
      const firstKey = await confirm(db, first);
      const secondKey = await confirm(db, second);
      const plain = accountDeleteDeps(db, deliveryOff);
      const base =
        failing === '② 충돌 소진'
          ? hookRoom(plain, 'r2', 'update', () => {
              sqlite
                .prepare('UPDATE rooms SET version=version+1 WHERE id=?')
                .run('r2');
            }).deps
          : plain;
      if (failing === '③ 롤백')
        sqlite.exec(
          "CREATE TRIGGER fail_account BEFORE DELETE ON accounts BEGIN SELECT RAISE(ABORT, 'injected'); END",
        );
      const late = counted(plain);
      let secondResult = '';
      const deps: AccountDeleteDeps = {
        ...base,
        deleteOtherSessions: async (account, token) => {
          const state = await base.deleteOtherSessions(account, token);
          secondResult = await deleteAccount(late.deps, secondKey, second);
          return state;
        },
      };
      const firstResult = await deleteAccount(deps, firstKey, first).then(
        String,
        (error: unknown) =>
          error instanceof Error ? `error: ${error.message}` : 'non-error',
      );
      assert.equal(secondResult, 'sessionGone', `${failing}: 늦은 요청 401`);
      assert.deepEqual(
        late.calls,
        noLaterSteps,
        `${failing}: 늦은 요청의 ②③ 호출 0`,
      );
      assert.equal(
        firstResult,
        failing === '② 충돌 소진' ? 'exhausted' : 'error: injected',
        `${failing}: 먼저 진행한 요청의 실패`,
      );
      assert.equal(
        await sessionUser(db, first),
        'a',
        `${failing}: 먼저 진행한 세션 남음`,
      );
      assert.equal(
        await sessionUser(db, second),
        undefined,
        `${failing}: 늦은 세션은 ①에서 지워짐`,
      );
      assert.equal(
        sqlite.prepare("SELECT 1 FROM accounts WHERE name='a'").get() !==
          undefined,
        true,
        `${failing}: 계정 남음`,
      );
      if (failing === '③ 롤백') sqlite.exec('DROP TRIGGER fail_account');
      assert.equal(
        await deleteAccount(
          accountDeleteDeps(db, deliveryOff),
          await confirm(db, first),
          first,
        ),
        'deleted',
        `${failing}: 같은 세션으로 다시 시도`,
      );
      assert.equal(accountRows(sqlite, 'a'), 0, `${failing}: 계정 행 0`);
      for (const id of ['r1', 'r2'])
        assert.deepEqual(
          stored(sqlite, id)!.room.members,
          ['b'],
          `${failing}: ${id} 정리됨`,
        );
    }
  },
);

void test(
  'I13 탈퇴 비밀번호 확인은 인증한 세대가 남아 있을 때만 아이디 시도를 세고, 사라진 세대는 IP만 세고 200으로 끝난다',
  limit,
  async (t) => {
    fixClock(t);
    const tooMany = '시도가 너무 많아요. 15분 후 다시 시도해 주세요.';
    // '삭제됨': the generation is gone and nobody signed up again.
    // '재가입': the same ID signed up again with the same PIN and logged in.
    // 'IP 한도': the shared IP is at its limit, so the IP check still comes first.
    for (const crossing of [
      '삭제됨',
      '재가입',
      '틀린 PIN',
      'IP 한도',
    ] as const) {
      const { sqlite, db } = sqliteDatabase();
      const oldToken = await join(db, 'a');
      await join(db, 'b');
      const session = (await sessionAccount(db, oldToken))!;
      assert.equal(
        await deleteAccountRows(db, { name: session.name, salt: session.salt }),
        'deleted',
        `${crossing}: 준비`,
      );
      if (crossing === '재가입') {
        await join(db, 'a', PIN, '새 에이');
        await login(db, 'a');
      }
      if (crossing === 'IP 한도')
        sqlite.prepare('UPDATE attempts SET count=50 WHERE key=?').run(ipKey);
      const nameRow = attemptRow(sqlite, 'login-name:a');
      const nameBefore = attemptCount(sqlite, 'login-name:a');
      const ipBefore = attemptCount(sqlite, ipKey);
      const before = dump(sqlite, ipKey);
      let key: unknown = 'not called';
      const error = await failure(
        confirmAccount(db, session, {
          pin: crossing === '틀린 PIN' ? OTHER_PIN : PIN,
          ip: IP,
        }).then((result) => {
          key = result;
        }),
      );
      if (crossing === 'IP 한도')
        assert.equal(error, tooMany, `${crossing}: 한도 문구`);
      else {
        assert.equal(error, '', `${crossing}: 오류 없음`);
        assert.equal(key === undefined, true, `${crossing}: 세대 없음(200 {})`);
      }
      assert.equal(
        attemptCount(sqlite, ipKey) - ipBefore,
        1,
        `${crossing}: IP +1`,
      );
      assert.equal(
        attemptRow(sqlite, 'login-name:a'),
        nameRow,
        `${crossing}: 아이디 시도 행을 만들지 않음`,
      );
      assert.equal(
        attemptCount(sqlite, 'login-name:a'),
        nameBefore,
        `${crossing}: 아이디 시도 그대로`,
      );
      assert.equal(
        dump(sqlite, ipKey) === before,
        true,
        `${crossing}: IP 행 밖의 모든 행 그대로`,
      );
    }
  },
);

void test(
  'I14 같은 세션의 탈퇴 두 번이 ②에서 엇갈리면 둘 다 성공하고 계정은 한 번, 모임은 한 번씩만 정리된다',
  limit,
  async (t) => {
    fixClock(t);
    // Two tabs of one browser: both requests carry the same valid session, so
    // both pass step ①. The second runs between the first one's read and
    // UPDATE of r2. (Two devices: I5.)
    const { sqlite, db } = sqliteDatabase();
    const token = await join(db, 'a');
    const bToken = await join(db, 'b');
    await addRoom(db, 'r1', ['b', 'a']);
    await addRoom(db, 'r2', ['b', 'a']);
    const firstKey = await confirm(db, token);
    const secondKey = await confirm(db, token);
    const versions = () =>
      ['r1', 'r2'].map((id) => stored(sqlite, id)!.version);
    const versionsBefore = versions();
    const deletions: string[] = [];
    const tally = (deps: AccountDeleteDeps): AccountDeleteDeps => ({
      ...deps,
      deleteAccountRows: async (account) => {
        const result = await deps.deleteAccountRows(account);
        deletions.push(result);
        return result;
      },
    });
    let secondResult = '';
    const second = counted(tally(accountDeleteDeps(db, deliveryOff)));
    const firstCounted = counted(tally(accountDeleteDeps(db, deliveryOff)));
    const first = hookRoom(firstCounted.deps, 'r2', 'update', async (call) => {
      if (call === 1)
        secondResult = await deleteAccount(second.deps, secondKey, token);
    });
    const firstResult = await deleteAccount(first.deps, firstKey, token);
    assert.equal(first.calls.update >= 1, true, '끼움 자리에 닿음');
    assert.equal(second.calls.roomIds, 1, '둘째 요청도 ①을 지나 ②에 들어감');
    assert.deepEqual(
      [firstResult, secondResult].sort(),
      ['conditionFailed', 'deleted'],
      '둘 다 200',
    );
    // Step ③ runs once and deletes; the other request ends at step ② when its
    // generation-conditioned room write finds the account gone (G7b).
    assert.deepEqual(deletions, ['deleted'], '③ 삭제 성공 정확히 1회');
    assert.deepEqual(
      [firstResult, firstCounted.calls.deleteAccountRows],
      ['conditionFailed', 0],
      '먼저 시작한 요청은 ②에서 conditionFailed로 끝남(③ 호출 0)',
    );
    assert.equal(accountRows(sqlite, 'a'), 0, '계정 행 0');
    assert.deepEqual(
      versions().map((version, i) => version - versionsBefore[i]!),
      [1, 1],
      '모임 version 증가 각 1회',
    );
    for (const id of ['r1', 'r2'])
      assert.deepEqual(stored(sqlite, id)!.room.members, ['b'], `${id} 구성원`);
    assert.equal(await sessionUser(db, bToken), 'b', 'b 세션');
  },
);

// Issue #36 T7 (review B): the screen's deletion through the real
// useMeetingSync. The screen cannot make the account on screen differ from
// the one being deleted right before sending (a running save holds polls and
// sign-ins), so these tests ask for another account than the signed-in one.
// Only the browser globals the hook reads and the two request seams
// (`meetingApi`, `postMeeting`, read from the module's exports on every call)
// are fake.
const meetingApiExports = createRequire(__filename)('../lib/meeting-api') as {
  meetingApi: unknown;
  postMeeting: unknown;
};
type Sync = ReturnType<typeof useMeetingSync>;
const noop = () => {};

async function mountSync(t: TestContext) {
  const page = {
    nodeType: 9,
    visibilityState: 'visible',
    activeElement: null,
    body: null,
    defaultView: globalThis,
    addEventListener: noop,
    removeEventListener: noop,
  };
  const globals: Record<string, unknown> = {
    window: globalThis,
    document: page,
    HTMLIFrameElement: class {},
    location: { search: '' },
    history: { replaceState: noop },
  };
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { value, configurable: true });
  const real = { ...meetingApiExports };
  const sent: unknown[] = [];
  meetingApiExports.meetingApi = () =>
    Promise.resolve({ user: 'me', nickname: 'me', rooms: [] });
  meetingApiExports.postMeeting = (payload: unknown) => {
    sent.push(payload);
    return Promise.resolve({ status: 200 });
  };
  const seen: { sync?: Sync } = {};
  function App() {
    const sync = useMeetingSync({
      today: '2099-01-20',
      onInitialLoad: noop,
      onRefresh: noop,
      onPollError: noop,
      onSaveStart: noop,
      onSaveError: noop,
    });
    useEffect(() => {
      seen.sync = sync;
    });
    return null;
  }
  const container = {
    nodeType: 1,
    tagName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    textContent: '',
    ownerDocument: page,
    addEventListener: noop,
    removeEventListener: noop,
  };
  const root = createRoot(container as unknown as Element);
  root.render(createElement(App));
  t.after(() => {
    root.unmount();
    Object.assign(meetingApiExports, real);
  });
  await until('처음 조회로 me 로그인', () => seen.sync?.user === 'me');
  let logouts = 0;
  const logout = <T>(send: () => Promise<T>) => {
    logouts++;
    return send();
  };
  return { seen, sent, logout, logouts: () => logouts };
}

async function until(condition: string, done: () => boolean) {
  for (let waited = 0; waited < 2000 && !done(); waited += 5)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(done(), true, `전제 미충족: ${condition}`);
}

void test(
  'T7 C7 전송 직전: 화면 계정이 아닌 계정의 탈퇴는 요청 없이 끝나고 화면 계정과 알림을 그대로 둔다',
  limit,
  async (t) => {
    const app = await mountSync(t);
    const result = await app.seen.sync!.deleteAccount(
      { type: 'deleteAccount', account: 'other', pin: 'pin' },
      () => true,
      app.logout,
    );
    assert.equal(result, 'changed', '결과');
    assert.equal(app.sent.length, 0, '탈퇴 요청 0');
    assert.equal(app.logouts(), 0, '알림 해제 seam 0');
    assert.equal(app.seen.sync!.user, 'me', '화면 계정 그대로');
    assert.equal(app.seen.sync!.busy, false, '저장 중 표시 없음');

    // Control: the signed-in account is sent once and the session ends.
    const done = await app.seen.sync!.deleteAccount(
      { type: 'deleteAccount', account: 'me', pin: 'pin' },
      () => true,
      app.logout,
    );
    assert.equal(done, 'deleted', '대조 결과');
    assert.equal(app.sent.length, 1, '대조 탈퇴 요청 1');
    assert.equal(app.logouts(), 1, '대조 알림 해제 seam 1');
    await until('세션 비움', () => app.seen.sync!.user === '');
  },
);

void test(
  'T7 C4: 보내기 전에 시트가 닫혔으면 요청 없이 끝나고 화면 계정을 그대로 둔다',
  limit,
  async (t) => {
    const app = await mountSync(t);
    const result = await app.seen.sync!.deleteAccount(
      { type: 'deleteAccount', account: 'me', pin: 'pin' },
      () => false,
      app.logout,
    );
    assert.equal(result, 'skipped', '결과');
    assert.equal(app.sent.length, 0, '탈퇴 요청 0');
    assert.equal(app.logouts(), 0, '알림 해제 seam 0');
    assert.equal(app.seen.sync!.user, 'me', '화면 계정 그대로');
  },
);

// A promise the test resolves itself.
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

void test(
  'T7 C11: 탈퇴가 줄 선 사이 다른 계정 로그인이 끝나면 200이 와도 그 계정의 세션과 알림을 그대로 둔다',
  limit,
  async (t) => {
    const app = await mountSync(t);
    const login = gate();
    const answer = gate();
    meetingApiExports.meetingApi = async (payload?: { type: string }) => {
      if (payload?.type !== 'login')
        return { user: 'me', nickname: 'me', rooms: [] };
      await login.opened;
      return { user: 'other', nickname: 'other', rooms: [] };
    };
    meetingApiExports.postMeeting = async (payload: unknown) => {
      app.sent.push(payload);
      await answer.opened;
      return { status: 200 };
    };
    // The login holds the save; the deletion for "me" waits behind it.
    const signing = app.seen.sync!.signIn({
      type: 'login',
      name: 'other',
      pin: 'pin',
    });
    const deleting = app.seen.sync!.deleteAccount(
      { type: 'deleteAccount', account: 'me', pin: 'pin' },
      () => true,
      app.logout,
    );
    login.open();
    await signing;
    await until('other 로그인 반영', () => app.seen.sync!.user === 'other');
    assert.equal(app.sent.length, 1, '탈퇴 요청 1(로그인 뒤 전송)');
    answer.open();
    assert.equal(await deleting, 'other', '결과');
    assert.equal(app.logouts(), 0, '알림 해제 seam 0');
    assert.equal(app.seen.sync!.user, 'other', '화면 계정 other 유지');
    assert.equal(app.seen.sync!.session, 1, '세션 세대는 로그인 한 번만');
  },
);

void test(
  'T7 로그아웃은 탈퇴 예약부터 결과까지 막혀 로그아웃 요청과 알림 해제를 하지 않는다',
  limit,
  async (t) => {
    const app = await mountSync(t);
    const save = gate();
    const answer = gate();
    const requested: string[] = [];
    meetingApiExports.meetingApi = async (payload?: { type: string }) => {
      if (!payload) return { user: 'me', nickname: 'me', rooms: [] };
      requested.push(payload.type);
      if (payload.type === 'join') await save.opened;
      return {};
    };
    meetingApiExports.postMeeting = async (payload: unknown) => {
      app.sent.push(payload);
      await answer.opened;
      return { status: 200 };
    };
    const saving = app.seen.sync!.send({ type: 'join', code: 'CODE' });
    const deleting = app.seen.sync!.deleteAccount(
      { type: 'deleteAccount', account: 'me', pin: 'pin' },
      () => true,
      app.logout,
    );
    // Reserved: waiting for the running save. An allowed logout would call
    // the push seam at once, before its own request waits for the save.
    const reserved = app.seen.sync!.signOut(app.logout);
    assert.equal(app.logouts(), 0, '예약 중 알림 해제 seam 0');
    assert.equal(await reserved, false, '예약 중');
    save.open();
    await saving;
    await until('탈퇴 전송', () => app.sent.length === 1);
    // Sent: waiting for the answer.
    const sent = app.seen.sync!.signOut(app.logout);
    assert.equal(app.logouts(), 0, '전송 뒤 알림 해제 seam 0');
    assert.equal(await sent, false, '전송 뒤');
    answer.open();
    assert.equal(await deleting, 'deleted', '결과');
    assert.deepEqual(requested, ['join'], '로그아웃 요청 0');
    assert.equal(app.logouts(), 1, '탈퇴 성공의 알림 해제 seam 1');
  },
);

// r2 Standards 1: the reverse order. A logout already sent wakes the queued
// deletion before it clears the session, so the deletion is sent once and
// the server's 401 decides (no new policy; recorded, not changed).
void test(
  'T7 보낸 로그아웃 뒤에 줄 선 탈퇴는 한 번 전송되고 401이면 signedOut이다',
  limit,
  async (t) => {
    const app = await mountSync(t);
    const answer = gate();
    const requested: string[] = [];
    meetingApiExports.meetingApi = async (payload?: { type: string }) => {
      if (!payload) return { user: 'me', nickname: 'me', rooms: [] };
      requested.push(payload.type);
      await answer.opened;
      return {};
    };
    meetingApiExports.postMeeting = async (payload: unknown) => {
      app.sent.push(payload);
      return { status: 401, error: '다시 로그인해 주세요.' };
    };
    const signingOut = app.seen.sync!.signOut(app.logout);
    await until('로그아웃 전송', () => requested.length === 1);
    const deleting = app.seen.sync!.deleteAccount(
      { type: 'deleteAccount', account: 'me', pin: 'pin' },
      () => true,
      app.logout,
    );
    answer.open();
    assert.equal(await signingOut, true, '로그아웃 결과');
    assert.equal(await deleting, 'signedOut', '탈퇴 결과');
    assert.equal(app.sent.length, 1, '탈퇴 요청 1');
    assert.deepEqual(requested, ['logout'], '로그아웃 요청 1');
    assert.equal(app.logouts(), 1, '로그아웃의 알림 해제 seam 1');
    await until('익명 화면', () => app.seen.sync!.user === '');
  },
);
