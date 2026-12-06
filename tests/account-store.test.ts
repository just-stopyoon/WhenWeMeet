import assert from 'node:assert/strict';
import { createHash, pbkdf2Sync, randomUUID } from 'node:crypto';
import { mock, test } from 'node:test';
import {
  confirmAccount,
  deleteAccountRows,
  deleteOtherSessions,
  limitActions,
  logIn,
  logOut,
  sessionHash,
  sessionUser,
  signUp,
  type SessionAccount,
} from '../lib/account-store';
import { initialize } from '../lib/room-store';
import type { SqlBatchDatabase } from '../lib/sql';
import { sqliteDatabase } from './support/sqlite-database';

// Issue #32: lib/account-store.ts on node:sqlite with the real migrations.
// PINs, tokens and hashes are compared only as booleans so a failure never
// prints them (G8). The clock is fixed through mock.timers' Date only (D1).
// Counter tests start from a new database each time.

type Sqlite = ReturnType<typeof sqliteDatabase>['sqlite'];

const T0 = Date.parse('2099-01-19T16:00:00Z');
const PIN = '7316';
const OTHER_PIN = '2958';
const WRONG_PIN = '6043';
const IP = '198.51.100.7';
const shapeError = '아이디는 1~20자, 비밀번호는 숫자 4자리로 입력해 주세요.';
const nicknameError = '닉네임은 1~20자로 입력해 주세요.';
const loginError = '아이디 또는 비밀번호를 확인해 주세요.';
const tooMany = '시도가 너무 많아요. 15분 후 다시 시도해 주세요.';

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');
const isHex64 = (text: string) => /^[0-9a-f]{64}$/.test(text);
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// The raw session token is two UUIDs joined (72 characters).
const isRawToken = (text: string) => new RegExp(`^${uuid}${uuid}$`).test(text);

function fixClock(t: { after(fn: () => void): void }) {
  mock.timers.enable({ apis: ['Date'], now: T0 });
  t.after(() => mock.timers.reset());
}
function created(result: Awaited<ReturnType<typeof signUp>>) {
  if (result === 'duplicate') throw new Error('signUp returned duplicate');
  return result;
}
// The error message of a rejected call, or '' when it resolved.
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : 'non-error'),
  );
const count = (sqlite: Sqlite, sql: string, ...values: (string | number)[]) =>
  Number((sqlite.prepare(sql).get(...values) as { n: number }).n);
const rows = (sqlite: Sqlite, table: string) =>
  count(sqlite, `SELECT COUNT(*) AS n FROM ${table}`);
const attemptCount = (sqlite: Sqlite, key: string) =>
  Number(
    (
      sqlite.prepare('SELECT count FROM attempts WHERE key=?').get(key) as
        | { count: number }
        | undefined
    )?.count ?? 0,
  );
// An account row in the stored format, inserted without signUp so no attempt is counted.
function addAccount(
  sqlite: Sqlite,
  name: string,
  pin: string,
  nickname = name,
) {
  const salt = randomUUID();
  sqlite
    .prepare('INSERT INTO accounts(name,salt,hash) VALUES(?,?,?)')
    .run(
      name,
      salt,
      pbkdf2Sync(pin, salt, 100000, 32, 'sha256').toString('hex'),
    );
  sqlite
    .prepare('INSERT INTO account_profiles(account_id,nickname) VALUES(?,?)')
    .run(name, nickname);
}

void test('A1 가입하면 계정·프로필·세션이 한 행씩 생기고 세션이 그 아이디를 가리킨다', async (t) => {
  fixClock(t);
  const { sqlite, db } = sqliteDatabase();
  const result = created(
    await signUp(db, { name: 'a', pin: PIN, nickname: '에이', ip: IP }),
  );
  assert.equal(
    await sessionUser(db, result.token),
    'a',
    'sessionUser가 그 이름',
  );
  assert.equal(result.name, 'a');
  assert.equal(rows(sqlite, 'accounts'), 1);
  assert.equal(rows(sqlite, 'account_profiles'), 1);
  assert.equal(rows(sqlite, 'sessions'), 1);
});

void test('A2 가입은 솔트·PBKDF2 해시와 토큰 해시를 저장하고 세션은 30일 뒤 만료된다', async (t) => {
  fixClock(t);
  const { sqlite, db } = sqliteDatabase();
  const { token } = created(
    await signUp(db, { name: 'a', pin: PIN, nickname: '에이', ip: IP }),
  );
  const session = sqlite
    .prepare('SELECT token, expires FROM sessions WHERE name=?')
    .get('a') as { token: string; expires: number };
  assert.equal(session.token === sha256(token), true, '토큰 해시 일치');
  assert.equal(isRawToken(token), true, '원본 토큰은 UUID 두 개');
  assert.equal(isHex64(session.token), true, '세션 토큰은 64자 hex');
  assert.equal(session.token === token, false, '원본 토큰과 다름');
  assert.equal(session.expires, T0 + 30 * 86400000);
  const account = sqlite
    .prepare('SELECT salt, hash FROM accounts WHERE name=?')
    .get('a') as { salt: string; hash: string };
  assert.equal(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      account.salt,
    ),
    true,
    '솔트는 UUID 형식',
  );
  assert.equal(isHex64(account.hash), true, '해시는 64자 hex');
  assert.equal(
    account.hash ===
      pbkdf2Sync(PIN, account.salt, 100000, 32, 'sha256').toString('hex'),
    true,
    '해시 일치',
  );
});

void test('A3 저장 형식으로 직접 넣은 계정에 맞는 비밀번호로 로그인하고 틀린 비밀번호는 거절한다', async () => {
  const { sqlite, db } = sqliteDatabase();
  addAccount(sqlite, 'a', PIN);
  assert.equal(
    await logIn(db, { name: 'a', pin: PIN, ip: IP }).then(
      (result) => result.name,
      () => undefined,
    ),
    'a',
    '맞는 PIN 성공',
  );
  assert.equal(
    await failure(logIn(db, { name: 'a', pin: WRONG_PIN, ip: IP })),
    loginError,
  );
});

void test('A4 같은 아이디로 가입하면 duplicate이고 기존 프로필과 세션이 그대로다', async () => {
  const { sqlite, db } = sqliteDatabase();
  addAccount(sqlite, 'dup', PIN, '원래');
  sqlite
    .prepare('INSERT INTO sessions(token,name,expires) VALUES(?,?,?)')
    .run(sha256('existing-session'), 'dup', Date.now() + 86400000);
  const result = await signUp(db, {
    name: 'dup',
    pin: OTHER_PIN,
    nickname: '새이름',
    ip: IP,
  }).catch((error: unknown) => error);
  // Boolean only: a wrongly successful signUp would carry a raw token (G8).
  assert.equal(result === 'duplicate', true, "결과가 'duplicate'");
  assert.equal(
    (
      sqlite
        .prepare('SELECT nickname FROM account_profiles WHERE account_id=?')
        .get('dup') as { nickname: string }
    ).nickname,
    '원래',
  );
  assert.equal(rows(sqlite, 'sessions'), 1);
});

void test('A5 프로필 INSERT가 실패하면 먼저 실행된 계정 INSERT도 롤백된다', async () => {
  const { sqlite, db } = sqliteDatabase();
  sqlite.exec(
    "CREATE TRIGGER block_b BEFORE INSERT ON account_profiles WHEN NEW.account_id = 'b' BEGIN SELECT RAISE(ABORT, 'blocked'); END",
  );
  const result = await signUp(db, {
    name: 'b',
    pin: PIN,
    nickname: '비',
    ip: IP,
  }).catch((error: unknown) => error);
  assert.equal(result instanceof Error, true, "예외('duplicate' 아님)");
  assert.equal(
    count(sqlite, 'SELECT COUNT(*) AS n FROM accounts WHERE name=?', 'b'),
    0,
    "accounts의 'b' 0행",
  );
  assert.equal(rows(sqlite, 'sessions'), 0);
});

void test('A6 없는 아이디 로그인은 틀린 비밀번호와 같은 문구이고 세션을 만들지 않는다', async () => {
  const { sqlite, db } = sqliteDatabase();
  addAccount(sqlite, 'known', PIN);
  const wrong = await failure(
    logIn(db, { name: 'known', pin: WRONG_PIN, ip: IP }),
  );
  const missing = await failure(logIn(db, { name: 'ghost', pin: PIN, ip: IP }));
  assert.equal(missing, wrong, '문구가 같음');
  assert.equal(missing, loginError);
  assert.equal(rows(sqlite, 'sessions'), 0);
});

void test('A7 형식이 틀린 아이디·비밀번호는 시도로 세지 않고 이름은 NFC로 저장한다', async () => {
  const { sqlite, db } = sqliteDatabase();
  const inputs: { name: unknown; pin: unknown }[] = [
    ...[
      '',
      '   ',
      'a'.repeat(21),
      null,
      3,
      'prototype',
      'constructor',
      'toString',
    ].map((name) => ({ name, pin: PIN })),
    ...['123', '12345', 'abcd', 1234, null].map((pin) => ({ name: 'a', pin })),
  ];
  for (const input of inputs) {
    assert.equal(
      await failure(logIn(db, { ...input, ip: IP })),
      shapeError,
      `로그인 ${typeof input.name}·${typeof input.pin}`,
    );
    assert.equal(
      await failure(signUp(db, { ...input, nickname: '닉', ip: IP })),
      shapeError,
      `가입 ${typeof input.name}·${typeof input.pin}`,
    );
  }
  assert.equal(rows(sqlite, 'attempts'), 0, 'attempts 0행');
  created(
    await signUp(db, {
      name: '가 ',
      pin: PIN,
      nickname: '닉',
      ip: IP,
    }),
  );
  assert.equal(
    count(sqlite, 'SELECT COUNT(*) AS n FROM accounts WHERE name=?', '가'),
    1,
    'NFC 이름으로 저장',
  );
});

void test('A8 닉네임 검사는 두 시도 제한 뒤에 있어서 거절돼도 시도로 센다', async () => {
  for (const nickname of ['', 'a'.repeat(21), null, 7]) {
    const { sqlite, db } = sqliteDatabase();
    assert.equal(
      await failure(signUp(db, { name: 'a', pin: PIN, nickname, ip: IP })),
      nicknameError,
    );
    assert.equal(
      attemptCount(sqlite, 'login-name:a'),
      1,
      `login-name count 1 (${typeof nickname})`,
    );
    assert.equal(attemptCount(sqlite, 'login-ip:' + sha256(IP)), 1);
    assert.equal(rows(sqlite, 'accounts'), 0);
  }
});

void test('A9 같은 아이디는 10번째 시도까지 받고 11번째는 맞는 비밀번호여도 거절한다', async () => {
  const { sqlite, db } = sqliteDatabase();
  addAccount(sqlite, 'a', PIN);
  for (let i = 1; i <= 9; i++)
    assert.equal(
      await failure(logIn(db, { name: 'a', pin: WRONG_PIN, ip: IP })),
      loginError,
    );
  assert.equal(
    await failure(logIn(db, { name: 'a', pin: PIN, ip: IP })),
    '',
    '10번째 맞는 PIN 성공',
  );
  await assert.rejects(
    logIn(db, { name: 'a', pin: PIN, ip: IP }),
    { message: tooMany },
    '11번째 거절',
  );
});

void test('A10 같은 IP는 50번째 시도까지 받고 51번째를 거절하며 IP 원문을 저장하지 않는다', async () => {
  const { sqlite, db } = sqliteDatabase();
  for (let i = 1; i <= 50; i++)
    assert.equal(
      await failure(logIn(db, { name: `u${i}`, pin: PIN, ip: IP })),
      loginError,
    );
  await assert.rejects(
    logIn(db, { name: 'u51', pin: PIN, ip: IP }),
    { message: tooMany },
    '51번째 거절',
  );
  const keys = (
    sqlite.prepare('SELECT key FROM attempts').all() as { key: string }[]
  ).map((row) => row.key);
  assert.equal(
    keys.some((key) => key.includes(IP)),
    false,
    'attempts 키에 IP 원문 없음',
  );

  const fresh = sqliteDatabase();
  for (const [i, ip] of [null, '', 'local'].entries())
    await failure(logIn(fresh.db, { name: `n${i}`, pin: PIN, ip }));
  const ipRows = fresh.sqlite
    .prepare("SELECT key, count FROM attempts WHERE key LIKE 'login-ip:%'")
    .all() as { key: string; count: number }[];
  // Separate assertions so a failure prints no key or hash.
  assert.equal(ipRows.length, 1, 'login-ip 키 하나');
  assert.equal(
    ipRows[0]?.key === 'login-ip:' + sha256('local'),
    true,
    "null·''·'local'이 같은 키",
  );
  assert.equal(ipRows[0]?.count, 3);
});

void test('A11 IP 한도를 넘긴 시도는 아이디 시도 수를 올리지 않는다', async () => {
  const { sqlite, db } = sqliteDatabase();
  for (let i = 1; i <= 50; i++)
    await failure(logIn(db, { name: `u${i}`, pin: PIN, ip: IP }));
  const before = attemptCount(sqlite, 'login-name:x');
  assert.equal(
    await failure(logIn(db, { name: 'x', pin: PIN, ip: IP })),
    tooMany,
  );
  assert.equal(attemptCount(sqlite, 'login-name:x') - before, 0, '증가량 0');
});

void test('A12 행동 한도는 사용자마다 300번째까지 받고 301번째를 거절한다', async () => {
  const { db } = sqliteDatabase();
  for (let i = 1; i <= 300; i++) await limitActions(db, 'u');
  await assert.rejects(
    limitActions(db, 'u'),
    { message: tooMany },
    '301번째 예외',
  );
  for (let i = 1; i <= 300; i++) await limitActions(db, 'v');
});

void test('A13 시도 기록의 만료는 첫 시도에 정해져 늘지 않고 initialize가 지우면 다시 1부터 센다', async (t) => {
  fixClock(t);
  const { sqlite, db } = sqliteDatabase();
  const key = 'login-name:a';
  const expires = () =>
    Number(
      (
        sqlite.prepare('SELECT expires FROM attempts WHERE key=?').get(key) as {
          expires: number;
        }
      ).expires,
    );
  await failure(logIn(db, { name: 'a', pin: PIN, ip: IP }));
  assert.equal(expires() === T0 + 900000, true, '첫 시도 expires');
  mock.timers.setTime(T0 + 5000);
  await failure(logIn(db, { name: 'a', pin: PIN, ip: IP }));
  assert.equal(expires() === T0 + 900000, true, '둘째 시도 뒤 expires 불변');
  assert.equal(attemptCount(sqlite, key), 2);
  mock.timers.setTime(T0 + 900001);
  await initialize(db);
  assert.equal(
    sqlite.prepare('SELECT 1 FROM attempts WHERE key=?').get(key),
    undefined,
    'initialize가 그 행을 지움',
  );
  await failure(logIn(db, { name: 'a', pin: PIN, ip: IP }));
  assert.equal(attemptCount(sqlite, key), 1, '다시 1부터');
  assert.equal(
    expires() === T0 + 900001 + 900000,
    true,
    '새 첫 시도의 만료 창',
  );
});

void test('A14 세션은 만료 시각과 같으면 거절하고 로그아웃은 그 세션만 지운다', async (t) => {
  fixClock(t);
  const { sqlite, db } = sqliteDatabase();
  assert.equal(await sessionUser(db, ''), undefined);
  assert.equal(await sessionUser(db, 'unknown-session'), undefined);
  addAccount(sqlite, 'a', PIN);
  sqlite
    .prepare('INSERT INTO sessions(token,name,expires) VALUES(?,?,?)')
    .run(sha256('boundary-session'), 'a', T0);
  assert.equal(
    await sessionUser(db, 'boundary-session'),
    undefined,
    '경계 행 거절',
  );
  const first = await logIn(db, { name: 'a', pin: PIN, ip: IP });
  const second = await logIn(db, { name: 'a', pin: PIN, ip: IP });
  assert.equal(
    count(
      sqlite,
      'SELECT COUNT(*) AS n FROM sessions WHERE token=?',
      await sessionHash(first.token),
    ) === 1,
    true,
    'sessionHash 일치',
  );
  await logOut(db, first.token);
  assert.equal(
    count(
      sqlite,
      'SELECT COUNT(*) AS n FROM sessions WHERE token=?',
      sha256(first.token),
    ),
    0,
    '로그아웃한 세션 행 0',
  );
  assert.equal(await sessionUser(db, first.token), undefined);
  assert.equal(await sessionUser(db, second.token), 'a');
  assert.equal(
    count(
      sqlite,
      'SELECT COUNT(*) AS n FROM sessions WHERE name=? AND expires > ?',
      'a',
      T0,
    ),
    1,
  );
});

// Issue #36 T3 (G7e, B30): account 'a' changes once between openSession's PIN
// check and its session INSERT. The hook runs just before that INSERT runs,
// so the PIN check has already passed with the old salt.
function beforeSessionInsert(db: SqlBatchDatabase, hook: () => void) {
  let calls = 0;
  const wrapped: SqlBatchDatabase = {
    ...db,
    prepare: (query) => {
      const made = db.prepare(query);
      if (!query.startsWith('INSERT INTO sessions')) return made;
      return {
        ...made,
        bind: (...values: unknown[]) => {
          const bound = made.bind(...values);
          return {
            ...bound,
            run: () => {
              calls += 1;
              hook();
              return bound.run();
            },
          };
        },
      };
    },
  };
  return { db: wrapped, calls: () => calls };
}
function removeAccount(sqlite: Sqlite, name: string) {
  sqlite.prepare('DELETE FROM account_profiles WHERE account_id=?').run(name);
  sqlite.prepare('DELETE FROM accounts WHERE name=?').run(name);
}
const accountRow = (sqlite: Sqlite, name: string) =>
  sqlite
    .prepare(
      'SELECT salt, nickname FROM accounts JOIN account_profiles ON account_id=name WHERE name=?',
    )
    .get(name) as { salt: string; nickname: string } | undefined;
// 그대로: nothing changes. 삭제됨: the account is gone. 다른 salt: the same ID
// signed up again with another PIN, so another salt.
const interleavings = [
  { label: '그대로', change: (_sqlite: Sqlite) => {} },
  { label: '삭제됨', change: (sqlite: Sqlite) => removeAccount(sqlite, 'a') },
  {
    label: '다른 salt',
    change: (sqlite: Sqlite) => {
      removeAccount(sqlite, 'a');
      addAccount(sqlite, 'a', OTHER_PIN, '새 에이');
    },
  },
];
// Runs one entry point per interleaving on a new database and checks the rows.
async function checkSessionIssue(
  attempt: (
    sqlite: Sqlite,
    db: SqlBatchDatabase,
  ) => Promise<{ name: string; token: string }>,
) {
  for (const { label, change } of interleavings) {
    const { sqlite, db } = sqliteDatabase();
    let after: ReturnType<typeof accountRow>;
    const hooked = beforeSessionInsert(db, () => {
      change(sqlite);
      after = accountRow(sqlite, 'a');
    });
    // The error message, or '' when a session was issued.
    let token = '';
    const error = await failure(
      attempt(sqlite, hooked.db).then((session) => {
        token = session.token;
        assert.equal(session.name, 'a', `${label}: 이름`);
      }),
    );
    assert.equal(hooked.calls(), 1, `${label}: 세션 INSERT 직전에 1번 끼움`);
    assert.equal(attemptCount(sqlite, 'login-name:a'), 1, `${label}: 시도 1`);
    // Booleans only, so a failure prints neither the salt nor the token (G8).
    assert.equal(
      JSON.stringify(accountRow(sqlite, 'a')) === JSON.stringify(after),
      true,
      `${label}: 계정 그대로`,
    );
    if (label === '그대로') {
      assert.equal(error, '', '그대로: 세션 발급');
      assert.equal(await sessionUser(db, token), 'a');
      assert.equal(rows(sqlite, 'sessions'), 1, '그대로: 세션 1');
    } else {
      assert.equal(error, loginError, `${label}: 실패 문구`);
      assert.equal(token === '', true, `${label}: 토큰 없음`);
      assert.equal(rows(sqlite, 'sessions'), 0, `${label}: 세션 0`);
    }
  }
}

void test('A15 로그인은 비밀번호 확인 뒤 계정이 지워지거나 솔트가 바뀌면 세션을 만들지 않는다', async () => {
  await checkSessionIssue((sqlite, db) => {
    addAccount(sqlite, 'a', PIN);
    return logIn(db, { name: 'a', pin: PIN, ip: IP });
  });
});

void test('A16 가입은 계정을 만든 뒤 세션 발급 전에 계정이 지워지거나 솔트가 바뀌면 세션을 만들지 않는다', async () => {
  await checkSessionIssue(async (_sqlite, db) =>
    created(
      await signUp(db, { name: 'a', pin: PIN, nickname: '에이', ip: IP }),
    ),
  );
});

// Issue #36 T5 (G3, G7, G7d): the PIN check for account deletion and the
// account-side deletes. Every case starts from a new database. Salts, hashes,
// tokens and table dumps are compared only as booleans (G8).
const pinError = '비밀번호를 확인해 주세요.';
const ipKey = 'login-ip:' + sha256(IP);
const withoutPush = ['0000_shared_rooms.sql', '0001_account_profiles.sql'];
const withPush = [...withoutPush, '0002_push_subscriptions.sql'];
const saltOf = (sqlite: Sqlite, name: string) =>
  (
    sqlite.prepare('SELECT salt FROM accounts WHERE name=?').get(name) as
      | { salt: string }
      | undefined
  )?.salt ?? '';
// The stored generation of `name`, as account deletion's sign-in read gives it (T6).
const generationOf = (db: SqlBatchDatabase, name: string) =>
  db
    .prepare('SELECT name, salt, hash FROM accounts WHERE name=?')
    .bind(name)
    .first<SessionAccount>()
    .then((account) => account!);
const addSession = (sqlite: Sqlite, raw: string, name: string) =>
  sqlite
    .prepare('INSERT INTO sessions(token,name,expires) VALUES(?,?,?)')
    .run(sha256(raw), name, Date.now() + 86400000);
// A row of the account `name` in any table (account, profile, session,
// its two attempt keys, alert registration).
const belongsTo = (row: Record<string, unknown>, name: string) =>
  row.name === name ||
  row.account_id === name ||
  row.key === 'login-name:' + name ||
  row.key === 'action:' + name;
// Every table's rows, optionally only those that pass `keep`.
function dump(
  sqlite: Sqlite,
  keep: (row: Record<string, unknown>) => boolean = () => true,
) {
  const tables = (
    sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
      )
      .all() as { name: string }[]
  ).map((row) => row.name);
  return tables.map((table) => [
    table,
    (
      sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all() as Record<
        string,
        unknown
      >[]
    ).filter(keep),
  ]) as [string, Record<string, unknown>[]][];
}
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
// Rows of `name` per table, as counts only.
const countsOf = (sqlite: Sqlite, name: string) =>
  Object.fromEntries(
    dump(sqlite, (row) => belongsTo(row, name)).map(([table, list]) => [
      table,
      list.length,
    ]),
  );
// Accounts a, ab and b with sessions and attempts; with the 0002 tables also
// the server key and alert registrations on a's two sessions and b's session.
function seed(sqlite: Sqlite, push: boolean) {
  for (const name of ['a', 'ab', 'b']) addAccount(sqlite, name, PIN);
  addSession(sqlite, 'a-current', 'a');
  addSession(sqlite, 'a-phone', 'a');
  addSession(sqlite, 'ab-session', 'ab');
  addSession(sqlite, 'b-session', 'b');
  for (const key of [
    'login-name:a',
    'action:a',
    'login-name:ab',
    'action:ab',
    'login-name:b',
    ipKey,
  ])
    sqlite
      .prepare('INSERT INTO attempts(key,count,expires) VALUES(?,3,?)')
      .run(key, Date.now() + 900000);
  if (!push) return;
  sqlite
    .prepare(
      "INSERT INTO push_vapid_keys(id,public_key,private_jwk) VALUES(1,'pub','jwk')",
    )
    .run();
  for (const [endpoint, name, raw] of [
    ['e-a-current', 'a', 'a-current'],
    ['e-a-phone', 'a', 'a-phone'],
    ['e-b', 'b', 'b-session'],
  ])
    sqlite
      .prepare(
        "INSERT INTO push_subscriptions(endpoint,account_id,p256dh,auth,session,generation,created) VALUES(?,?,'p','u',?,'g',0)",
      )
      .run(endpoint!, name!, sha256(raw!));
}

void test('A17 탈퇴 비밀번호 확인은 형식이 틀리면 로그인과 같은 문구이고 시도로 세지 않는다', async () => {
  const pins: [string, unknown][] = [
    ['숫자', Number(PIN)],
    ['null', null],
    ['배열', [PIN]],
    ['빠짐', undefined],
    ['3자리', '123'],
    ['5자리', '12345'],
  ];
  for (const [label, pin] of pins) {
    const { sqlite, db } = sqliteDatabase();
    addAccount(sqlite, 'a', PIN);
    const before = dump(sqlite);
    assert.equal(
      await failure(
        confirmAccount(db, await generationOf(db, 'a'), { pin, ip: IP }),
      ),
      shapeError,
      `${label}: 형식 문구`,
    );
    assert.equal(attemptCount(sqlite, ipKey), 0, `${label}: IP 0`);
    assert.equal(attemptCount(sqlite, 'login-name:a'), 0, `${label}: ID 0`);
    assert.equal(same(dump(sqlite), before), true, `${label}: 모든 행 그대로`);
  }
});

void test('A18 탈퇴 비밀번호 확인은 맞든 틀리든 시도를 1씩 세고 맞으면 세션 없이 계정 식별값만 돌려준다', async () => {
  for (const [label, pin] of [
    ['오답', WRONG_PIN],
    ['정답', PIN],
  ] as const) {
    const { sqlite, db } = sqliteDatabase(withPush);
    seed(sqlite, true);
    const ip = attemptCount(sqlite, ipKey);
    const id = attemptCount(sqlite, 'login-name:a');
    const others = (row: Record<string, unknown>) =>
      row.key !== ipKey && row.key !== 'login-name:a';
    const before = dump(sqlite, others);
    let key: { name: string; salt: string } | undefined;
    const error = await failure(
      confirmAccount(db, await generationOf(db, 'a'), { pin, ip: IP }).then(
        (result) => {
          key = result;
        },
      ),
    );
    assert.equal(attemptCount(sqlite, ipKey) - ip, 1, `${label}: IP +1`);
    assert.equal(
      attemptCount(sqlite, 'login-name:a') - id,
      1,
      `${label}: ID +1`,
    );
    assert.equal(
      same(dump(sqlite, others), before),
      true,
      `${label}: 카운터 밖의 행 그대로(세션 추가 없음)`,
    );
    if (label === '오답') {
      assert.equal(error, pinError, '오답: 문구');
      assert.equal(key === undefined, true, '오답: 식별값 없음');
    } else {
      assert.equal(error, '', '정답: 통과');
      assert.equal(
        same(Object.keys(key ?? {}).sort(), ['name', 'salt']),
        true,
        '정답: name·salt만',
      );
      assert.equal(key?.name, 'a', '정답: 이름');
      assert.equal(
        key?.salt === saltOf(sqlite, 'a'),
        true,
        '정답: 저장된 salt',
      );
    }
  }
});

void test('A19 탈퇴 비밀번호 확인은 로그인과 아이디 시도 한도를 함께 써서 10번째까지 받고 11번째를 거절한다', async () => {
  const login = (db: SqlBatchDatabase, pin: string) =>
    failure(logIn(db, { name: 'a', pin, ip: IP }));
  const confirm = (db: SqlBatchDatabase, pin: string) =>
    failure(
      generationOf(db, 'a').then((account) =>
        confirmAccount(db, account, { pin, ip: IP }),
      ),
    );
  for (const [label, first, wrong, then] of [
    ['로그인 10 → 탈퇴 11번째', login, loginError, confirm],
    ['탈퇴 10 → 로그인 11번째', confirm, pinError, login],
  ] as const) {
    const { sqlite, db } = sqliteDatabase();
    addAccount(sqlite, 'a', PIN);
    for (let i = 1; i <= 9; i++)
      assert.equal(await first(db, WRONG_PIN), wrong, `${label}: ${i}번째`);
    assert.equal(await first(db, PIN), '', `${label}: 10번째 맞는 PIN 통과`);
    assert.equal(await then(db, PIN), tooMany, `${label}: 11번째 거절`);
  }
});

void test('A20 탈퇴 비밀번호 확인은 로그인과 IP 한도를 함께 써서 50번째까지 받고 51번째에서는 아이디 시도를 올리지 않는다', async () => {
  const { sqlite, db } = sqliteDatabase();
  addAccount(sqlite, 'a', PIN);
  for (let i = 1; i <= 49; i++)
    assert.equal(
      await failure(logIn(db, { name: `u${i}`, pin: PIN, ip: IP })),
      loginError,
    );
  assert.equal(
    await failure(
      confirmAccount(db, await generationOf(db, 'a'), { pin: PIN, ip: IP }),
    ),
    '',
    '50번째 통과',
  );
  assert.equal(attemptCount(sqlite, 'login-name:a'), 1, '50번째 ID 1');
  assert.equal(
    await failure(
      confirmAccount(db, await generationOf(db, 'a'), { pin: PIN, ip: IP }),
    ),
    tooMany,
    '51번째 거절',
  );
  assert.equal(attemptCount(sqlite, ipKey), 51, 'IP 51');
  assert.equal(attemptCount(sqlite, 'login-name:a'), 1, '51번째 ID 그대로');
});

void test('A21 다른 기기 세션 삭제는 그 계정의 현재 세션과 다른 계정 세션을 남기고 다시 불러도 같다', async () => {
  const { sqlite, db } = sqliteDatabase(withPush);
  seed(sqlite, true);
  const key = { name: 'a', salt: saltOf(sqlite, 'a') };
  // Everything except a's other session and its alert registration.
  const others = (row: Record<string, unknown>) =>
    row.token !== sha256('a-phone') && row.endpoint !== 'e-a-phone';
  const kept = dump(sqlite, others);
  await deleteOtherSessions(db, key, 'a-current');
  assert.equal(await sessionUser(db, 'a-current'), 'a', '현재 세션 남음');
  assert.equal(await sessionUser(db, 'a-phone'), undefined, '다른 기기 세션 0');
  assert.equal(await sessionUser(db, 'ab-session'), 'ab', '비슷한 이름 그대로');
  assert.equal(await sessionUser(db, 'b-session'), 'b', '다른 계정 그대로');
  assert.equal(
    count(
      sqlite,
      "SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint='e-a-phone'",
    ),
    0,
    '그 세션의 알림 등록은 연쇄로 0',
  );
  assert.equal(same(dump(sqlite), kept), true, '나머지 모든 행 그대로');
  await deleteOtherSessions(db, key, 'a-current');
  assert.equal(same(dump(sqlite), kept), true, '다시 불러도 같음');
});

void test('A22 계정 삭제 batch는 두 DB에서 그 계정의 행만 지우고 다시 불러도 같다', async () => {
  for (const [label, files, push] of [
    ['0000+0001', withoutPush, false],
    ['0002까지', withPush, true],
  ] as const) {
    const { sqlite, db } = sqliteDatabase([...files]);
    seed(sqlite, push);
    const key = { name: 'a', salt: saltOf(sqlite, 'a') };
    const expected: Record<string, number> = {
      account_profiles: 1,
      accounts: 1,
      attempts: 2,
      rooms: 0,
      sessions: 2,
    };
    if (push)
      Object.assign(expected, { push_subscriptions: 2, push_vapid_keys: 0 });
    assert.deepEqual(countsOf(sqlite, 'a'), expected, `${label}: 준비`);
    const others = dump(sqlite, (row) => !belongsTo(row, 'a'));
    assert.equal(
      await deleteAccountRows(db, key),
      'deleted',
      `${label}: 삭제됨`,
    );
    assert.deepEqual(
      countsOf(sqlite, 'a'),
      Object.fromEntries(Object.keys(expected).map((table) => [table, 0])),
      `${label}: 그 계정 행 0`,
    );
    assert.equal(attemptCount(sqlite, ipKey), 3, `${label}: login-ip 그대로`);
    assert.equal(same(dump(sqlite), others), true, `${label}: 다른 행 그대로`);
    assert.equal(
      await deleteAccountRows(db, key),
      'conditionFailed',
      `${label}: 다시 부르면 계정 없음`,
    );
    assert.equal(
      same(dump(sqlite), others),
      true,
      `${label}: 다시 불러도 같음`,
    );
  }
});

void test('A23 같은 아이디로 다시 가입한 계정은 옛 식별값의 세션 삭제와 계정 삭제가 건드리지 않는다', async () => {
  for (const [label, files, push] of [
    ['0000+0001', withoutPush, false],
    ['0002까지', withPush, true],
  ] as const) {
    const { sqlite, db } = sqliteDatabase([...files]);
    seed(sqlite, push);
    const old = { name: 'a', salt: saltOf(sqlite, 'a') };
    // The old account is gone and the same ID signed up again with new rows.
    sqlite.prepare("DELETE FROM sessions WHERE name='a'").run();
    removeAccount(sqlite, 'a');
    addAccount(sqlite, 'a', OTHER_PIN, '새 에이');
    addSession(sqlite, 'new-a-1', 'a');
    addSession(sqlite, 'new-a-2', 'a');
    if (push)
      sqlite
        .prepare(
          "INSERT INTO push_subscriptions(endpoint,account_id,p256dh,auth,session,generation,created) VALUES('e-new-a','a','p','u',?,'g',0)",
        )
        .run(sha256('new-a-2'));
    assert.equal(
      old.salt === saltOf(sqlite, 'a'),
      false,
      `${label}: salt 바뀜`,
    );
    const before = dump(sqlite);
    await deleteOtherSessions(db, old, 'new-a-1');
    assert.equal(same(dump(sqlite), before), true, `${label}: 세션 삭제 0`);
    assert.equal(
      await deleteAccountRows(db, old),
      'conditionFailed',
      `${label}: 계정 없음`,
    );
    assert.equal(same(dump(sqlite), before), true, `${label}: 모든 행 그대로`);
    assert.equal(
      await sessionUser(db, 'new-a-2'),
      'a',
      `${label}: 새 세션 유효`,
    );
  }
});

void test('A24 연쇄로 지워지지 않는 알림 등록 행이 있으면 계정 삭제 batch가 외래 키 오류로 실패하고 모든 행이 그대로다', async () => {
  const { sqlite, db } = sqliteDatabase(withPush);
  seed(sqlite, true);
  // Invariant broken on purpose: a's registration on b's session.
  sqlite
    .prepare(
      "INSERT INTO push_subscriptions(endpoint,account_id,p256dh,auth,session,generation,created) VALUES('e-stray','a','p','u',?,'g',0)",
    )
    .run(sha256('b-session'));
  const key = { name: 'a', salt: saltOf(sqlite, 'a') };
  const before = dump(sqlite);
  const error = await failure(deleteAccountRows(db, key));
  assert.equal(
    /FOREIGN KEY constraint failed/.test(error),
    true,
    '외래 키 오류를 그대로 던짐',
  );
  assert.equal(same(dump(sqlite), before), true, '앞선 삭제까지 모두 롤백');
});

void test('A25 계정 삭제 batch는 시도·세션·닉네임 행이 없어 앞 세 문장이 0행이어도 계정 행을 지우면 deleted다', async () => {
  for (const [label, files, push] of [
    ['0000+0001', withoutPush, false],
    ['0002까지', withPush, true],
  ] as const) {
    const { sqlite, db } = sqliteDatabase([...files]);
    seed(sqlite, push);
    // Account c has only its account row, so only the last statement changes a row.
    const salt = randomUUID();
    sqlite
      .prepare('INSERT INTO accounts(name,salt,hash) VALUES(?,?,?)')
      .run('c', salt, sha256('c-hash'));
    const prepared = countsOf(sqlite, 'c');
    assert.deepEqual(
      prepared,
      Object.fromEntries(
        Object.keys(prepared).map((table) => [
          table,
          table === 'accounts' ? 1 : 0,
        ]),
      ),
      `${label}: 준비(계정 행만)`,
    );
    const others = dump(sqlite, (row) => !belongsTo(row, 'c'));
    assert.equal(
      await deleteAccountRows(db, { name: 'c', salt }),
      'deleted',
      `${label}: 삭제됨`,
    );
    assert.equal(
      count(sqlite, 'SELECT COUNT(*) AS n FROM accounts WHERE name=?', 'c'),
      0,
      `${label}: 계정 행 0`,
    );
    assert.equal(same(dump(sqlite), others), true, `${label}: 다른 행 그대로`);
  }
});
