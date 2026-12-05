import { env, waitUntil } from 'cloudflare:workers';
import {
  limitActions,
  logIn,
  logOut,
  sessionHash,
  sessionUser,
  signUp,
} from '../../../lib/account-store';
import { newRoom, type Room } from '../../../lib/meeting';
import type {
  MeetingError,
  MeetingResponse,
  MeetingSnapshot,
} from '../../../lib/meeting-contract';
import { dispatchPushNotices } from '../../../lib/push-dispatch';
import {
  d1VapidKeyStore,
  removePushSubscription,
  savePushSubscription,
} from '../../../lib/push-store';
import {
  checkPushEndpoint,
  checkPushSubscription,
} from '../../../lib/push-subscription';
import type { UnvalidatedAction } from '../../../lib/room-actions';
import {
  createRoomError,
  expiresOn,
  koreanToday,
} from '../../../lib/room-rules';
import { discardBody } from '../../../lib/discard-body';
import {
  roomSaveConflict,
  saveRoomAction,
  type RoomRow,
} from '../../../lib/room-save';
import { withPushPublicKey } from '../../../lib/vapid-keys';
import { isPushSendBlocked } from '../../../lib/web-push';

const db = () => (env as unknown as { DB: D1Database }).DB;
// Must not reference the Web Push tables (drizzle/0002): a database without
// them keeps working, and deleting a session cascades to its subscriptions.
async function initialize() {
  await db().batch([
    db().prepare(
      'CREATE TABLE IF NOT EXISTS accounts (name TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL)',
    ),
    db().prepare(
      'CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, name TEXT NOT NULL, expires INTEGER NOT NULL)',
    ),
    db().prepare(
      'CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0, expires TEXT NOT NULL)',
    ),
    db().prepare(
      'CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)',
    ),
  ]);
  await db().batch([
    db().prepare('DELETE FROM rooms WHERE expires <= ?').bind(koreanToday()),
    db().prepare('DELETE FROM sessions WHERE expires < ?').bind(Date.now()),
    db().prepare('DELETE FROM attempts WHERE expires < ?').bind(Date.now()),
  ]);
}
const pushInvalid = '알림 구독 정보를 확인해 주세요.';
const reply = (
  data: MeetingSnapshot | MeetingResponse | MeetingError,
  status = 200,
  headers = {},
) =>
  Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });
const cookieToken = (req: Request) =>
  req.headers.get('cookie')?.match(/(?:^|;\s*)wwm_session=([^;]+)/)?.[1] || '';
const cookie = (req: Request, value: string, age: number) =>
  `wwm_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`;
async function list(name: string) {
  const result = await db()
    .prepare(
      "SELECT data FROM rooms WHERE EXISTS (SELECT 1 FROM json_each(rooms.data, '$.members') WHERE value=?) AND expires > ?",
    )
    .bind(name, koreanToday())
    .all<{ data: string }>();
  return Promise.all(
    result.results.map((row) => withNames(JSON.parse(row.data) as Room)),
  );
}
async function nicknameFor(id: string) {
  const profile = await db()
    .prepare('SELECT nickname FROM account_profiles WHERE account_id=?')
    .bind(id)
    .first<{ nickname: string }>();
  return profile?.nickname ?? id;
}
async function withNames(room: Room): Promise<Room> {
  const members = room.members;
  if (!members.length) return { ...room, memberNames: {} };
  const profiles = await db()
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
export async function GET(req: Request) {
  try {
    await initialize();
    const user = await sessionUser(db(), cookieToken(req));
    return reply(
      user
        ? await withPushPublicKey(
            {
              user,
              nickname: await nicknameFor(user),
              rooms: await list(user),
            },
            d1VapidKeyStore(db()),
          )
        : { user: '', rooms: [] },
    );
  } catch {
    return reply(
      { error: '모임을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' },
      503,
    );
  }
}
export async function POST(req: Request) {
  try {
    if (req.headers.get('origin') !== new URL(req.url).origin) {
      // Bounded drain of the rejected body; see lib/discard-body.ts (#13).
      await discardBody(req);
      return reply({ error: '허용되지 않은 요청이에요.' }, 403);
    }
    const raw = await req.text();
    if (raw.length > 20000) return reply({ error: '요청이 너무 커요.' }, 413);
    // This property bag is not a validated MeetingRequest. Preserve the runtime
    // validation order below, including authentication before room-action checks.
    const a = JSON.parse(raw) as UnvalidatedAction;
    await initialize();
    if (a.type === 'login' || a.type === 'signup') {
      const entry = {
        name: a.name,
        pin: a.pin,
        ip: req.headers.get('cf-connecting-ip'),
      };
      const session =
        a.type === 'signup'
          ? await signUp(db(), { ...entry, nickname: a.nickname })
          : await logIn(db(), entry);
      if (session === 'duplicate')
        return reply({ error: '이미 사용 중인 아이디예요.' }, 409);
      const { name, token } = session;
      return reply(
        await withPushPublicKey(
          {
            user: name,
            nickname: await nicknameFor(name),
            rooms: await list(name),
          },
          d1VapidKeyStore(db()),
        ),
        200,
        {
          'Set-Cookie': cookie(req, token, 30 * 86400),
        },
      );
    }
    const user = await sessionUser(db(), cookieToken(req));
    if (!user) return reply({ error: '다시 로그인해 주세요.' }, 401);
    if (a.type === 'logout') {
      await logOut(db(), cookieToken(req));
      return reply({}, 200, { 'Set-Cookie': cookie(req, '', 0) });
    }
    await limitActions(db(), user);
    if (a.type === 'pushSubscribe') {
      const subscription = await checkPushSubscription(a.subscription);
      if (!subscription) return reply({ error: pushInvalid }, 400);
      const saved = await savePushSubscription(
        db(),
        await sessionHash(cookieToken(req)),
        subscription,
      );
      if (saved === 'session-ended')
        return reply({ error: '다시 로그인해 주세요.' }, 401);
      if (saved === 'owned-elsewhere')
        return reply({ error: pushInvalid }, 400);
      return reply({});
    }
    if (a.type === 'pushUnsubscribe') {
      const endpoint = checkPushEndpoint(a.endpoint);
      if (!endpoint) return reply({ error: pushInvalid }, 400);
      return reply({
        removed: await removePushSubscription(db(), user, endpoint),
      });
    }
    if (a.type === 'create') {
      const { title, start, end, size, mode } = a;
      const error = createRoomError(
        { title, start, end, size, mode },
        koreanToday(),
      );
      if (error) throw new Error(error);
      const r = newRoom(
        (title as string).trim(),
        user,
        start as string,
        end as string,
        size as number,
        mode as 'all' | 'most',
        crypto.randomUUID(),
      );
      r.code = crypto
        .randomUUID()
        .replaceAll('-', '')
        .slice(0, 12)
        .toUpperCase();
      await db()
        .prepare('INSERT INTO rooms(id,code,data,expires) VALUES(?,?,?,?)')
        .bind(r.id, r.code, JSON.stringify(r), expiresOn(r))
        .run();
      return reply({ room: await withNames(r) });
    }
    const saved = await saveRoomAction(
      {
        read: () =>
          a.type === 'join'
            ? db()
                .prepare('SELECT id,data,version FROM rooms WHERE code=?')
                .bind(String(a.code).trim().toUpperCase())
                .first<RoomRow>()
            : db()
                .prepare('SELECT id,data,version FROM rooms WHERE id=?')
                .bind(String(a.roomId))
                .first<RoomRow>(),
        update: async (row, updated) =>
          (
            await db()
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
        dispatch: (notices) =>
          dispatchPushNotices(notices, {
            db: db(),
            vapid: d1VapidKeyStore(db()),
            // Bound call: Workers' fetch rejects a foreign `this`.
            fetch: (input, init) => fetch(input, init),
            blocked: isPushSendBlocked(env),
          }),
        schedule: waitUntil,
      },
      user,
      a,
    );
    if (saved)
      return reply({
        room: saved.members.includes(user) ? await withNames(saved) : null,
      });
    return reply(roomSaveConflict.body, roomSaveConflict.status);
  } catch (error) {
    return reply(
      {
        error:
          error instanceof Error &&
          !/D1_|SQLITE|JSON|Unexpected/.test(error.message)
            ? error.message
            : '저장하지 못했어요. 다시 시도해 주세요.',
      },
      400,
    );
  }
}
