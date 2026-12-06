import type { SqlBatchDatabase, SqlDatabase } from './sql';

// Accounts, sessions and attempt limits (issue #32). PIN and session token
// hashing happen only here: callers pass the raw cookie token and the
// cf-connecting-ip header value. Error messages are the ones the API shows.

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
async function digest(text: string) {
  return hex(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  );
}
async function pinHash(pin: string, salt: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  return hex(
    await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: new TextEncoder().encode(salt),
        iterations: 100000,
        hash: 'SHA-256',
      },
      key,
      256,
    ),
  );
}
async function limit(db: SqlDatabase, key: string, maximum: number) {
  const row = await db
    .prepare(
      'INSERT INTO attempts(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count',
    )
    .bind(key, Date.now() + 15 * 60 * 1000)
    .first<{ count: number }>();
  if (row!.count > maximum)
    throw new Error('시도가 너무 많아요. 15분 후 다시 시도해 주세요.');
}

type Entry = { name: unknown; pin: unknown; ip: string | null };

// The shape check comes before the attempt limits, so malformed tries are not counted.
async function checkEntry(db: SqlDatabase, entry: Entry) {
  const name =
    typeof entry.name === 'string' ? entry.name.normalize('NFC').trim() : '';
  const pin = entry.pin;
  if (
    !name ||
    name.length > 20 ||
    typeof pin !== 'string' ||
    !/^\d{4}$/.test(pin) ||
    Object.hasOwn(Object.prototype, name) ||
    name === 'prototype'
  )
    throw new Error('아이디는 1~20자, 비밀번호는 숫자 4자리로 입력해 주세요.');
  await limit(db, 'login-ip:' + (await digest(entry.ip || 'local')), 50);
  await limit(db, 'login-name:' + name, 10);
  return { name, pin };
}
// The stored salt when the account exists and the PIN matches it.
async function pinSalt(db: SqlDatabase, name: string, pin: string) {
  const account = await db
    .prepare('SELECT salt, hash FROM accounts WHERE name=?')
    .bind(name)
    .first<{ salt: string; hash: string }>();
  if (account && (await pinHash(pin, account.salt)) === account.hash)
    return account.salt;
}
async function openSession(db: SqlDatabase, name: string, pin: string) {
  const salt = await pinSalt(db, name, pin);
  if (salt === undefined)
    throw new Error('아이디 또는 비밀번호를 확인해 주세요.');
  const token = crypto.randomUUID() + crypto.randomUUID();
  // Issue #36 (Q17): only the account whose salt the PIN was checked with gets
  // a session, so a login that overlaps account deletion or re-signup fails.
  const { meta } = await db
    .prepare(
      'INSERT INTO sessions(token,name,expires) SELECT ?, name, ? FROM accounts WHERE name=? AND salt=?',
    )
    .bind(await digest(token), Date.now() + 30 * 86400000, name, salt)
    .run();
  if (!meta.changes) throw new Error('아이디 또는 비밀번호를 확인해 주세요.');
  return { name, token };
}

export async function signUp(
  db: SqlBatchDatabase,
  entry: Entry & { nickname: unknown },
): Promise<{ name: string; token: string } | 'duplicate'> {
  const { name, pin } = await checkEntry(db, entry);
  const nickname =
    typeof entry.nickname === 'string'
      ? entry.nickname.normalize('NFC').trim()
      : '';
  if (!nickname || nickname.length > 20)
    throw new Error('닉네임은 1~20자로 입력해 주세요.');
  const salt = crypto.randomUUID();
  const hash = await pinHash(pin, salt);
  try {
    // One transaction: a duplicate ID cannot replace a profile or create a session.
    await db.batch([
      db
        .prepare('INSERT INTO accounts(name,salt,hash) VALUES(?,?,?)')
        .bind(name, salt, hash),
      db
        .prepare(
          'INSERT INTO account_profiles(account_id,nickname) VALUES(?,?)',
        )
        .bind(name, nickname),
    ]);
  } catch (error) {
    if (
      error instanceof Error &&
      /UNIQUE constraint failed: accounts\.name/.test(error.message)
    )
      return 'duplicate';
    throw error;
  }
  return openSession(db, name, pin);
}
export async function logIn(db: SqlDatabase, entry: Entry) {
  const { name, pin } = await checkEntry(db, entry);
  return openSession(db, name, pin);
}
// The Worker clock decides validity; an expired row stays until initialize removes it.
export async function sessionUser(db: SqlDatabase, token: string) {
  return (
    await db
      .prepare('SELECT name FROM sessions WHERE token = ? AND expires > ?')
      .bind(await digest(token), Date.now())
      .first<{ name: string }>()
  )?.name;
}
export const sessionHash = (token: string) => digest(token);
export async function logOut(db: SqlDatabase, token: string) {
  await db
    .prepare('DELETE FROM sessions WHERE token=?')
    .bind(await digest(token))
    .run();
}
export const limitActions = (db: SqlDatabase, user: string) =>
  limit(db, 'action:' + user, 300);

// Issue #36: the account a PIN check confirmed. Every account deletion write
// below runs only while this exact account (same name and salt) still exists,
// checked in the same statement, so a re-signup under the same ID is untouched.
type AccountKey = { name: string; salt: string };
const accountExists = 'EXISTS (SELECT 1 FROM accounts WHERE name=? AND salt=?)';

// The PIN check for account deletion (G3): the same shape check and attempt
// limits as login, then the stored hash. It opens no session.
export async function confirmAccount(
  db: SqlDatabase,
  entry: Entry,
): Promise<AccountKey> {
  const { name, pin } = await checkEntry(db, entry);
  const salt = await pinSalt(db, name, pin);
  if (salt === undefined) throw new Error('비밀번호를 확인해 주세요.');
  return { name, salt };
}
// Step ①: the account's sessions on other devices. `token` is the raw cookie
// token of the current session, which stays until step ③.
export async function deleteOtherSessions(
  db: SqlDatabase,
  account: AccountKey,
  token: string,
) {
  await db
    .prepare(
      `DELETE FROM sessions WHERE name=? AND token<>? AND ${accountExists}`,
    )
    .bind(account.name, await digest(token), account.name, account.salt)
    .run();
}
// Step ③ in one transaction, the account row last. Alert registrations go with
// their sessions (ON DELETE CASCADE), so the same SQL runs without the 0002
// tables. Any error, a foreign key one included, rolls the whole batch back
// and reaches the caller.
export async function deleteAccountRows(
  db: SqlBatchDatabase,
  account: AccountKey,
): Promise<'deleted' | 'conditionFailed'> {
  const { name, salt } = account;
  const results = await db.batch([
    db
      .prepare(`DELETE FROM attempts WHERE key IN (?,?) AND ${accountExists}`)
      .bind('login-name:' + name, 'action:' + name, name, salt),
    db
      .prepare(`DELETE FROM sessions WHERE name=? AND ${accountExists}`)
      .bind(name, name, salt),
    db
      .prepare(
        `DELETE FROM account_profiles WHERE account_id=? AND ${accountExists}`,
      )
      .bind(name, name, salt),
    db.prepare('DELETE FROM accounts WHERE name=? AND salt=?').bind(name, salt),
  ]);
  return results[3]!.meta.changes ? 'deleted' : 'conditionFailed';
}
