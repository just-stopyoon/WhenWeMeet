import { env, waitUntil } from 'cloudflare:workers';
import { accountDeleteDeps, deleteAccount } from '../../../lib/account-delete';
import {
  confirmAccount,
  limitActions,
  logIn,
  logOut,
  sessionAccount,
  sessionHash,
  sessionUser,
  signUp,
} from '../../../lib/account-store';
import { newRoom, type TimeOfDay } from '../../../lib/meeting';
import type {
  MeetingError,
  MeetingResponse,
  MeetingSnapshot,
} from '../../../lib/meeting-contract';
import { dispatchPushNotices } from '../../../lib/push-dispatch';
import type { PushNotice } from '../../../lib/push-notices';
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
import { createRoomError, koreanToday } from '../../../lib/room-rules';
import { discardBody } from '../../../lib/discard-body';
import { roomSaveConflict, saveRoomAction } from '../../../lib/room-save';
import {
  initialize,
  insertRoom,
  listRooms,
  nicknameFor,
  roomRowDeps,
  withNames,
} from '../../../lib/room-store';
import { withPushPublicKey } from '../../../lib/vapid-keys';
import { isPushSendBlocked } from '../../../lib/web-push';

const db = () => (env as unknown as { DB: D1Database }).DB;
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
const pushDelivery = () => ({
  dispatch: (notices: PushNotice[]) =>
    dispatchPushNotices(notices, {
      db: db(),
      vapid: d1VapidKeyStore(db()),
      // Bound call: Workers' fetch rejects a foreign `this`.
      fetch: (input, init) => fetch(input, init),
      blocked: isPushSendBlocked(env),
    }),
  schedule: waitUntil,
});
const cookie = (req: Request, value: string, age: number) =>
  `wwm_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`;
export async function GET(req: Request) {
  try {
    await initialize(db());
    const user = await sessionUser(db(), cookieToken(req));
    return reply(
      user
        ? await withPushPublicKey(
            {
              user,
              nickname: await nicknameFor(db(), user),
              rooms: await listRooms(db(), user),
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
    await initialize(db());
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
            nickname: await nicknameFor(db(), name),
            rooms: await listRooms(db(), name),
          },
          d1VapidKeyStore(db()),
        ),
        200,
        {
          'Set-Cookie': cookie(req, token, 30 * 86400),
        },
      );
    }
    if (a.type === 'deleteAccount') {
      // Issue #36 Q16: the session and its account generation in one read;
      // the PIN check and every deletion write use that generation.
      const session = await sessionAccount(db(), cookieToken(req));
      if (!session) return reply({ error: '다시 로그인해 주세요.' }, 401);
      if (a.account !== session.name)
        return reply(
          { error: '로그인한 계정이 바뀌었어요. 다시 확인해 주세요.' },
          400,
        );
      const account = await confirmAccount(db(), session, {
        pin: a.pin,
        ip: req.headers.get('cf-connecting-ip'),
      });
      // The generation is already gone (G7b): nothing to delete.
      if (!account) return reply({});
      const result = await deleteAccount(
        accountDeleteDeps(db(), pushDelivery()),
        account,
        cookieToken(req),
      );
      if (result === 'exhausted')
        return reply(roomSaveConflict.body, roomSaveConflict.status);
      if (result === 'sessionGone')
        return reply({ error: '다시 로그인해 주세요.' }, 401);
      // No Set-Cookie (G1): another tab may have signed in to another account.
      return reply({});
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
      const { title, start, end, size, mode, times } = a;
      const error = createRoomError(
        { title, start, end, size, mode, times },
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
        times as TimeOfDay[] | undefined,
      );
      r.code = crypto
        .randomUUID()
        .replaceAll('-', '')
        .slice(0, 12)
        .toUpperCase();
      await insertRoom(db(), r);
      return reply({ room: await withNames(db(), r) });
    }
    const saved = await saveRoomAction(
      { ...roomRowDeps(db(), a), ...pushDelivery() },
      user,
      a,
    );
    if (saved)
      return reply({
        room: saved.members.includes(user)
          ? await withNames(db(), saved)
          : null,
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
