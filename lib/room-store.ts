import type { Room } from './meeting';
import type { UnvalidatedAction } from './room-actions';
import { expiresOn, koreanToday } from './room-rules';
import type { RoomRow, RoomSaveDeps } from './room-save';
import type { SqlBatchDatabase, SqlDatabase, SqlListDatabase } from './sql';

// Rooms, member nicknames and the table setup with expiry cleanup (issue #32).
// The clock is read where the API route read it: Korean dates and Date.now()
// at bind time, so tests fix Date instead of passing a time in.

// Must not reference the Web Push tables (drizzle/0002): a database without
// them keeps working, and deleting a session cascades to its subscriptions.
// The second batch also removes expired sessions and attempt counters.
export async function initialize(db: SqlBatchDatabase) {
  await db.batch([
    db.prepare(
      'CREATE TABLE IF NOT EXISTS accounts (name TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL)',
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, name TEXT NOT NULL, expires INTEGER NOT NULL)',
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0, expires TEXT NOT NULL)',
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)',
    ),
  ]);
  // The date and time are read after the first batch has finished.
  await db.batch([
    db.prepare('DELETE FROM rooms WHERE expires <= ?').bind(koreanToday()),
    db.prepare('DELETE FROM sessions WHERE expires < ?').bind(Date.now()),
    db.prepare('DELETE FROM attempts WHERE expires < ?').bind(Date.now()),
  ]);
}
export async function listRooms(db: SqlListDatabase, name: string) {
  const result = await db
    .prepare(
      "SELECT data FROM rooms WHERE EXISTS (SELECT 1 FROM json_each(rooms.data, '$.members') WHERE value=?) AND expires > ?",
    )
    .bind(name, koreanToday())
    .all<{ data: string }>();
  return Promise.all(
    result.results.map((row) => withNames(db, JSON.parse(row.data) as Room)),
  );
}
export async function nicknameFor(db: SqlDatabase, id: string) {
  const profile = await db
    .prepare('SELECT nickname FROM account_profiles WHERE account_id=?')
    .bind(id)
    .first<{ nickname: string }>();
  return profile?.nickname ?? id;
}
export async function withNames(
  db: SqlListDatabase,
  room: Room,
): Promise<Room> {
  const members = room.members;
  if (!members.length) return { ...room, memberNames: {} };
  const profiles = await db
    .prepare(
      `SELECT account_id, nickname FROM account_profiles WHERE account_id IN (${members.map(() => '?').join(',')})`,
    )
    .bind(...members)
    .all<{ account_id: string; nickname: string }>();
  const names = new Map(
    profiles.results.map((profile) => [profile.account_id, profile.nickname]),
  );
  return {
    ...room,
    memberNames: Object.fromEntries(
      members.map((id) => [id, names.get(id) ?? id]),
    ),
  };
}
export async function insertRoom(db: SqlDatabase, room: Room) {
  await db
    .prepare('INSERT INTO rooms(id,code,data,expires) VALUES(?,?,?,?)')
    .bind(room.id, room.code, JSON.stringify(room), expiresOn(room))
    .run();
}
// The row reads and version-conditional UPDATE for saveRoomAction (lib/room-save.ts).
export function roomRowDeps(
  db: SqlDatabase,
  action: UnvalidatedAction,
): Pick<RoomSaveDeps, 'read' | 'update'> {
  return {
    read: () =>
      action.type === 'join'
        ? db
            .prepare('SELECT id,data,version FROM rooms WHERE code=?')
            .bind(String(action.code).trim().toUpperCase())
            .first<RoomRow>()
        : db
            .prepare('SELECT id,data,version FROM rooms WHERE id=?')
            .bind(String(action.roomId))
            .first<RoomRow>(),
    update: async (row, updated) =>
      (
        await db
          .prepare(
            'UPDATE rooms SET data=?,version=version+1,expires=? WHERE id=? AND version=?',
          )
          .bind(
            JSON.stringify(updated),
            expiresOn(updated),
            row.id,
            row.version,
          )
          .run()
      ).meta.changes > 0,
  };
}
