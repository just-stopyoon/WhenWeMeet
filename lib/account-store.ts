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
// Issue #36: an account generation (same name and salt).
type AccountKey = { name: string; salt: string };
const accountExists = 'EXISTS (SELECT 1 FROM accounts WHERE name=? AND salt=?)';

// With `generation`, the count is written only while that generation exists,
// in the same statement (issue #36 B5·B25); false when it is gone.
async function limit(
  db: SqlDatabase,
  key: string,
  maximum: number,
  generation?: AccountKey,
) {
  const row = await db
    .prepare(
      generation
        ? `INSERT INTO attempts(key,count,expires) SELECT ?,1,? WHERE ${accountExists} ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count`
        : 'INSERT INTO attempts(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count',
    )
    .bind(
      key,
      Date.now() + 15 * 60 * 1000,
      ...(generation ? [generation.name, generation.salt] : []),
    )
    .first<{ count: number }>();
  if (!row) return false;
  if (row.count > maximum)
    throw new Error('시도가 너무 많아요. 15분 후 다시 시도해 주세요.');
  return true;
}

type Entry = { name: unknown; pin: unknown; ip: string | null };

// The shape check comes before the attempt limits, so malformed tries are not
// counted. The shared IP is counted first; with `generation` the per-name
// count is skipped (counted false) when that generation is gone.
async function checkEntry(
  db: SqlDatabase,
  entry: Entry,
  generation?: AccountKey,
) {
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
  const counted = await limit(db, 'login-name:' + name, 10, generation);
  return { name, pin, counted };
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
// Issue #36 (Q16·Q17): `salt` is the account generation the caller made
// (signup) or checked the PIN with (login), never one read again here.
async function openSession(db: SqlDatabase, name: string, salt: string) {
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
  return openSession(db, name, salt);
}
export async function logIn(db: SqlDatabase, entry: Entry) {
  const { name, pin } = await checkEntry(db, entry);
  const salt = await pinSalt(db, name, pin);
  if (salt === undefined)
    throw new Error('아이디 또는 비밀번호를 확인해 주세요.');
  return openSession(db, name, salt);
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

export type SessionAccount = AccountKey & { hash: string };

// Account deletion's sign-in check (issue #36 Q16): the valid session and the
// account generation it belongs to, read in one statement. A session row only
// ever belongs to the generation it was made for: it is inserted under that
// salt and deleted in the same transaction as that account row (step ③).
export async function sessionAccount(db: SqlDatabase, token: string) {
  return (
    (await db
      .prepare(
        'SELECT a.name, a.salt, a.hash FROM sessions s JOIN accounts a ON a.name = s.name WHERE s.token = ? AND s.expires > ?',
      )
      .bind(await digest(token), Date.now())
      .first<SessionAccount>()) ?? undefined
  );
}
// The PIN check for account deletion (G3): the same shape check and attempt
// limits as login, then the hash of the generation `sessionAccount` read, not
// the account row as it is now. It opens no session. The per-name count is
// that generation's only (B25): undefined, with only the shared IP counted,
// when it is gone (G7b, answered 200).
export async function confirmAccount(
  db: SqlDatabase,
  account: SessionAccount,
  entry: Omit<Entry, 'name'>,
): Promise<AccountKey | undefined> {
  const { pin, counted } = await checkEntry(
    db,
    { ...entry, name: account.name },
    account,
  );
  if (!counted) return undefined;
  if ((await pinHash(pin, account.salt)) !== account.hash)
    throw new Error('비밀번호를 확인해 주세요.');
  return { name: account.name, salt: account.salt };
}
// Step ①: the account's sessions on other devices, deleted only while this
// generation exists and the current session is still valid, checked in the
// same statement. `token` is the raw cookie token of the current session,
// which stays until step ③. 'accountGone' wins over 'sessionGone'.
export async function deleteOtherSessions(
  db: SqlDatabase,
  account: AccountKey,
  token: string,
): Promise<'ok' | 'accountGone' | 'sessionGone'> {
  const { name, salt } = account;
  const hash = await digest(token);
  const now = Date.now();
  const current =
    'EXISTS (SELECT 1 FROM sessions WHERE token=? AND name=? AND expires>?)';
  await db
    .prepare(
      `DELETE FROM sessions WHERE name=? AND token<>? AND ${accountExists} AND ${current}`,
    )
    .bind(name, hash, name, salt, hash, name, now)
    .run();
  // Both conditions only turn from true to false (a salt never comes back, a
  // deleted token never returns), so both true now means the DELETE ran with
  // both true.
  const state = await db
    .prepare(`SELECT ${accountExists} AS account, ${current} AS session`)
    .bind(name, salt, hash, name, now)
    .first<{ account: number; session: number }>();
  if (!state?.account) return 'accountGone';
  return state.session ? 'ok' : 'sessionGone';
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
