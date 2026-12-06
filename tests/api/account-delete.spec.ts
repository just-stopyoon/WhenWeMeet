import { spawnSync } from 'node:child_process';
import { randomUUID, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import {
  addDays,
  slotsFor,
  today,
  type MeetingRequest,
  type Room,
  type RoomRequest,
} from '../support/fixtures';

// Issue #36 A-API1–7: three accounts made here (A with sessions S1·S2, B, C)
// and the real route with this run's local D1. Requests go through Node's
// fetch, not Playwright's request context, so PINs and session cookies never
// reach a trace, a step title or an attachment. The shared fixture accounts
// are not used. Sign-in attempts (shared IP budget of 50): seven sign-ups,
// logins or PIN-checked deletions; malformed and mismatched ones are not
// counted by the server.

type Session = { name: string; pin: string; token: string };
type Reply = {
  status: number;
  body: unknown;
  text: string;
  setCookie: string | null;
};
type Row = Record<string, unknown>;

const replies: { cacheControl: string | null; text: string }[] = [];
const deletionReplies: string[] = [];
// Every PIN this file sends, fixed before the run (issue #36 T6): no random or
// derived value. The five account PINs differ from each other and from the
// malformed inputs, whose four-digit forms are not any account's PIN.
const PIN = {
  a: '4871',
  b: '5926',
  c: '5031',
  aWrong: '7149',
  aAgain: '5032',
} as const;
const MALFORMED_PINS: readonly unknown[] = [
  3958,
  null,
  ['5034'],
  '270',
  '94172',
];
const pins: readonly string[] = Object.values(PIN);
let base = '';
let logStart = 0;

const serverLog = join(process.cwd(), 'test-artifacts', 'server.log');
// ANSI SGR colour codes (ESC [ … m) that Wrangler writes around log fields.
const ansiSgr = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const sq = (value: string) => `'${value.replaceAll("'", "''")}'`;

// This run's D1 (scripts/test-server.mjs records its directory first).
function d1(sql: string): Row[][] {
  const directory = readFileSync(serverLog, 'utf8').match(
    /^Isolated D1 directory: (.+)$/m,
  )?.[1];
  if (!directory) throw new Error('Test server D1 directory is missing.');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_WRITE_LOGS: 'false',
    WRANGLER_LOG_PATH: join(directory, 'account-delete-logs'),
    WRANGLER_REGISTRY_PATH: join(directory, 'account-delete-registry'),
  };
  for (const key of Object.keys(env))
    if (key.startsWith('CLOUDFLARE_')) delete env[key];
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/wrangler/bin/wrangler.js',
      'd1',
      'execute',
      'DB',
      '--local',
      '--config',
      'dist/server/wrangler.json',
      '--persist-to',
      join(directory, 'state'),
      '--command',
      sql,
      '--json',
    ],
    { encoding: 'utf8', env },
  );
  if (result.status !== 0)
    throw new Error(`d1 execute failed (${String(result.status)}).`);
  return (JSON.parse(result.stdout) as { results: Row[] }[]).map(
    (statement) => statement.results,
  );
}

async function send(
  token: string | null,
  payload?: unknown,
  options: { origin?: string; raw?: string } = {},
): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (token !== null) headers.cookie = `wwm_session=${token}`;
  const post = payload !== undefined || options.raw !== undefined;
  if (post) {
    headers.origin = options.origin ?? base;
    headers['content-type'] = 'application/json';
  }
  const response = await fetch(`${base}/api/meeting`, {
    method: post ? 'POST' : 'GET',
    headers,
    body: post ? (options.raw ?? JSON.stringify(payload)) : undefined,
  });
  const text = await response.text();
  replies.push({ cacheControl: response.headers.get('cache-control'), text });
  let body: unknown;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    body = undefined;
  }
  return {
    status: response.status,
    body,
    text,
    setCookie: response.headers.get('set-cookie'),
  };
}
const get = (session: Session | null) => send(session?.token ?? null);

function expectError(reply: Reply, status: number, message: string) {
  expect(reply.status).toBe(status);
  expect(reply.body).toEqual({ error: message });
}

function tokenOf(reply: Reply) {
  expect(reply.status).toBe(200);
  const token = reply.setCookie?.match(/^wwm_session=([^;]+);/)?.[1];
  expect(token, 'session cookie').toBeTruthy();
  return token!;
}

// Letters only, so an account name never holds four digits.
const newName = () =>
  `del${randomUUID()
    .replaceAll('-', '')
    .slice(0, 12)
    .replace(/\d/g, (digit) => 'ghijklmnop'[Number(digit)]!)}`;

async function signup(pin: string): Promise<Session> {
  const name = newName();
  const reply = await send(null, {
    type: 'signup',
    name,
    nickname: name,
    pin,
  } satisfies MeetingRequest);
  return { name, pin, token: tokenOf(reply) };
}

async function act(session: Session, payload: RoomRequest): Promise<Room> {
  const reply = await send(session.token, payload);
  expect(reply.status, `${payload.type} request`).toBe(200);
  const room = (reply.body as { room: Room | null }).room;
  expect(room, `${payload.type} returned a room`).toBeTruthy();
  return room!;
}

const deletion = async (
  session: Session,
  fields: Record<string, unknown>,
  options: { origin?: string; raw?: string; token?: string | null } = {},
) => {
  const reply = await send(
    options.token === undefined ? session.token : options.token,
    { type: 'deleteAccount', ...fields },
    options,
  );
  deletionReplies.push(reply.text);
  return reply;
};
const deletionOf = (session: Session, pin: unknown) =>
  deletion(session, { account: session.name, pin });

const start = addDays(today(), 1);
const slot = `${start}|점심`;

async function newRoom(host: Session, others: Session[]): Promise<Room> {
  const room = await act(host, {
    type: 'create',
    title: `회원 탈퇴 ${randomUUID().slice(0, 8)}`,
    start,
    end: addDays(start, 13),
    size: Math.max(2, others.length + 1),
    mode: 'all',
  });
  for (const other of others)
    await act(other, { type: 'join', code: room.code });
  return room;
}
async function submitAll(room: Room, members: Session[]) {
  let latest = room;
  for (const member of members)
    latest = await act(member, {
      type: 'schedule',
      roomId: room.id,
      slots: slotsFor(room),
    });
  expect(latest.stage).toBe('date');
  return latest;
}
async function manualConfirm(room: Room, host: Session, members: Session[]) {
  await submitAll(room, members);
  const latest = await act(host, {
    type: 'date',
    roomId: room.id,
    slot,
    manual: true,
  });
  expect(latest.stage).toBe('confirm');
  return latest;
}
async function toFinal(room: Room, host: Session, members: Session[]) {
  await submitAll(room, members);
  let latest = await act(host, { type: 'date', roomId: room.id, slot });
  expect(latest.stage).toBe('region');
  for (const member of members)
    latest = await act(member, {
      type: 'vote',
      roomId: room.id,
      choices: ['연남'],
      round: latest.round,
      regionRevision: latest.regionRevision ?? 0,
    });
  expect(latest.stage).toBe('final');
  return latest;
}
const addLink = (session: Session, room: Room, tag: string) =>
  act(session, {
    type: 'addLink',
    roomId: room.id,
    url: `https://example.com/place/${room.id}/${tag}`,
    name: `${tag} 장소`,
    category: 'food',
  });

// Rows of one account and the shared IP counter (never tokens, salts or hashes).
function accountRows(name: string) {
  const [accounts, profiles, sessions, push, attempts, ip] = d1(
    [
      `SELECT count(*) AS n FROM accounts WHERE name=${sq(name)}`,
      `SELECT count(*) AS n FROM account_profiles WHERE account_id=${sq(name)}`,
      `SELECT count(*) AS n FROM sessions WHERE name=${sq(name)}`,
      `SELECT count(*) AS n FROM push_subscriptions WHERE account_id=${sq(name)}`,
      `SELECT key, count FROM attempts WHERE key IN (${sq('login-name:' + name)}, ${sq('action:' + name)}) ORDER BY key`,
      `SELECT count FROM attempts WHERE key LIKE 'login-ip:%'`,
    ].join('; '),
  );
  expect(ip, 'one IP counter').toHaveLength(1);
  return {
    accounts: accounts[0]!.n,
    profiles: profiles[0]!.n,
    sessions: sessions[0]!.n,
    push: push[0]!.n,
    attempts: Object.fromEntries(
      attempts.map((row) => [
        String(row.key).replace(name, '<name>'),
        row.count,
      ]),
    ),
    ip: ip[0]!.count as number,
  };
}
function roomRows(ids: string[]) {
  const [rows] = d1(
    `SELECT id, version, data FROM rooms WHERE id IN (${ids.map(sq).join(', ')}) ORDER BY id`,
  );
  return Object.fromEntries(
    rows!.map((row) => [
      String(row.id),
      { version: row.version as number, data: JSON.parse(String(row.data)) },
    ]),
  ) as Record<string, { version: number; data: Room }>;
}

async function subscription() {
  const pair = await webcrypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const key = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/qa-delete-${randomUUID()}`,
    keys: {
      p256dh: key(
        new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey)),
      ),
      auth: key(webcrypto.getRandomValues(new Uint8Array(16))),
    },
  };
}

test.describe('회원 탈퇴 API(세 계정·두 세션)', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });

  let a: Session;
  let a2: Session;
  let b: Session;
  let c: Session;
  const r = {} as Record<
    'r1' | 'r2' | 'r3' | 'r3b' | 'r4' | 'r5' | 'r6' | 'r7',
    Room
  >;
  let aLinks: string[] = [];
  let cLink = '';
  let before: ReturnType<typeof roomRows>;
  let others: ReturnType<typeof accountRows>[];
  let vapidKeys = 0;

  test.beforeAll(async () => {
    base = test.info().project.use.baseURL!;
    logStart = readFileSync(serverLog, 'utf8').length;
    a = await signup(PIN.a);
    a2 = {
      ...a,
      token: tokenOf(
        await send(null, {
          type: 'login',
          name: a.name,
          pin: a.pin,
        } satisfies MeetingRequest),
      ),
    };
    b = await signup(PIN.b);
    c = await signup(PIN.c);
    const subscribed = await send(a2.token, {
      type: 'pushSubscribe',
      subscription: await subscription(),
    } satisfies MeetingRequest);
    expect(subscribed.status).toBe(200);

    r.r1 = await newRoom(a, [b]);
    r.r2 = await newRoom(a, []);
    r.r3 = await newRoom(b, [a, c]);
    await manualConfirm(r.r3, b, [b, a, c]);
    await act(b, { type: 'confirm', roomId: r.r3.id, value: true });
    await act(c, { type: 'confirm', roomId: r.r3.id, value: true });
    r.r3b = await newRoom(b, [a]);
    await manualConfirm(r.r3b, b, [b, a]);
    await act(b, { type: 'confirm', roomId: r.r3b.id, value: true });
    r.r4 = await newRoom(b, [a]);
    await toFinal(r.r4, b, [b, a]);
    await addLink(a, r.r4, 'r4-a');
    await act(b, { type: 'close', roomId: r.r4.id });
    r.r5 = await newRoom(b, [a, c]);
    await toFinal(r.r5, b, [b, a, c]);
    await addLink(a, r.r5, 'r5-a1');
    await addLink(a, r.r5, 'r5-a2');
    const r5 = await addLink(c, r.r5, 'r5-c');
    aLinks = r5.links.filter((l) => l.author === a.name).map((l) => l.id);
    cLink = r5.links.find((l) => l.author === c.name)!.id;
    expect(aLinks).toHaveLength(2);
    r.r6 = await newRoom(b, [c, a]);
    await toFinal(r.r6, b, [b, c, a]);
    await addLink(a, r.r6, 'r6-a');
    const left = await send(a.token, {
      type: 'remove',
      roomId: r.r6.id,
      member: a.name,
    } satisfies MeetingRequest);
    expect(left.status).toBe(200);
    expect(left.body).toEqual({ room: null });
    r.r7 = await newRoom(b, [c, a]);
    await toFinal(r.r7, b, [b, c, a]);
    await addLink(a, r.r7, 'r7-a');
    await act(b, { type: 'remove', roomId: r.r7.id, member: a.name });
    await act(b, { type: 'close', roomId: r.r7.id });

    before = roomRows(Object.values(r).map((room) => room.id));
    expect(Object.keys(before)).toHaveLength(8);
    const rows = accountRows(a.name);
    expect(rows).toMatchObject({
      accounts: 1,
      profiles: 1,
      sessions: 2,
      push: 1,
    });
  });

  test('A-API1·2: 다른 출처·큰 본문·로그인 없음은 아무것도 바꾸지 않는다', async () => {
    const rows = accountRows(a.name);
    const fields = { account: a.name, pin: a.pin };
    expectError(
      await deletion(a, fields, { origin: 'http://untrusted.invalid' }),
      403,
      '허용되지 않은 요청이에요.',
    );
    expectError(
      await deletion(a, fields, {
        raw: JSON.stringify({
          type: 'deleteAccount',
          ...fields,
          padding: 'x'.repeat(20000),
        }),
      }),
      413,
      '요청이 너무 커요.',
    );
    expectError(
      await deletion(a, fields, { token: null }),
      401,
      '다시 로그인해 주세요.',
    );
    expectError(
      await deletion(a, fields, { token: randomUUID() }),
      401,
      '다시 로그인해 주세요.',
    );
    expect(accountRows(a.name)).toEqual(rows);
    expect(roomRows(Object.keys(before))).toEqual(before);
    expect((await get(a)).body).toMatchObject({ user: a.name });
  });

  test('A-API3: 계정 불일치·형식 오류는 세지 않고 틀린 PIN은 시도만 센다', async () => {
    const rows = accountRows(a.name);
    for (const account of [b.name, 123])
      expectError(
        await deletion(a, { account, pin: a.pin }),
        400,
        '로그인한 계정이 바뀌었어요. 다시 확인해 주세요.',
      );
    const shape = '아이디는 1~20자, 비밀번호는 숫자 4자리로 입력해 주세요.';
    for (const pin of MALFORMED_PINS)
      expectError(await deletionOf(a, pin), 400, shape);
    // A missing PIN: the request JSON has no `pin` key.
    expectError(await deletion(a, { account: a.name }), 400, shape);
    expect(accountRows(a.name)).toEqual(rows);

    expectError(
      await deletionOf(a, PIN.aWrong),
      400,
      '비밀번호를 확인해 주세요.',
    );
    expect(accountRows(a.name)).toEqual({
      ...rows,
      attempts: {
        ...rows.attempts,
        'login-name:<name>': (rows.attempts['login-name:<name>'] as number) + 1,
      },
      ip: rows.ip + 1,
    });
    expect(roomRows(Object.keys(before))).toEqual(before);
  });

  test('A-API4: 맞는 PIN이면 200 {}이고 두 세션·알림 등록·계정 행이 모두 사라진다', async () => {
    others = [accountRows(b.name), accountRows(c.name)];
    vapidKeys = d1('SELECT count(*) AS n FROM push_vapid_keys')[0]![0]!
      .n as number;
    const ipBefore = accountRows(a.name).ip;

    const reply = await deletionOf(a, a.pin);
    expect(reply.status).toBe(200);
    expect(reply.text).toBe('{}');
    // Compared as a boolean so a failure never prints a cookie.
    expect(reply.setCookie === null).toBe(true);

    for (const session of [a, a2]) {
      const snapshot = await get(session);
      expect(snapshot.status).toBe(200);
      expect(snapshot.body).toEqual({ user: '', rooms: [] });
    }
    expectError(
      await send(a2.token, { type: 'join', code: r.r1.code }),
      401,
      '다시 로그인해 주세요.',
    );
    expect(accountRows(a.name)).toEqual({
      accounts: 0,
      profiles: 0,
      sessions: 0,
      push: 0,
      attempts: {},
      ip: ipBefore + 1,
    });
    expect([accountRows(b.name), accountRows(c.name)]).toEqual(
      others.map((rows) => ({ ...rows, ip: ipBefore + 1 })),
    );
    expect(d1('SELECT count(*) AS n FROM push_vapid_keys')).toEqual([
      [{ n: vapidKeys }],
    ]);
  });

  test('A-API5: 위임·삭제·참석 확인 재계산·종료된 모임 정리', async () => {
    const after = roomRows(Object.keys(before));
    expect(after[r.r2.id]).toBeUndefined();

    const list = async (session: Session) => {
      const reply = await get(session);
      expect(reply.status).toBe(200);
      return Object.fromEntries(
        (reply.body as { rooms: Room[] }).rooms.map((room) => [room.id, room]),
      );
    };
    const seenByB = await list(b);
    const seenByC = await list(c);
    expect(seenByB[r.r2.id]).toBeUndefined();
    expect(seenByB[r.r1.id]).toMatchObject({
      host: b.name,
      members: [b.name],
      stage: 'schedule',
    });
    for (const seen of [seenByB, seenByC])
      expect(seen[r.r3.id]).toMatchObject({
        stage: 'region',
        members: [b.name, c.name],
        attendees: [b.name, c.name],
      });
    expect(seenByB[r.r3b.id]).toMatchObject({
      stage: 'confirm',
      members: [b.name],
      attendees: [b.name],
    });
    expect(seenByB[r.r4.id]).toMatchObject({
      stage: 'closed',
      host: b.name,
      members: [b.name],
    });
    expect(after[r.r4.id]!.data.links.length).toBe(1);
    expect(after[r.r4.id]!.data.links.every((l) => !('author' in l))).toBe(
      true,
    );
    expect(after[r.r4.id]!.data.stage).toBe('closed');
  });

  test('A-API6: 작성자 없는 링크는 방장만 지우고, 다시 가입한 같은 아이디는 옛 모임과 무관하다', async () => {
    const after = roomRows(Object.keys(before));
    // Rooms A had only left (R6) or was removed from (R7): only link authors change.
    for (const id of [r.r5.id, r.r6.id, r.r7.id]) {
      const expected = structuredClone(before[id]!.data);
      for (const link of expected.links)
        if (link.author === a.name) delete link.author;
      if (id === r.r5.id) {
        expected.members = expected.members.filter((m) => m !== a.name);
        expected.attendees = expected.attendees.filter((m) => m !== a.name);
        delete expected.responses[a.name];
        delete expected.votes[a.name];
        delete expected.confirmations?.[a.name];
        delete expected.emails[a.name];
      }
      expect(after[id]!.data).toEqual(expected);
      expect(after[id]!.version).toBe(before[id]!.version + 1);
    }
    expect(after[r.r6.id]!.data).toMatchObject({
      stage: 'final',
      members: [b.name, c.name],
    });
    expect(after[r.r7.id]!.data).toMatchObject({
      stage: 'closed',
      members: [b.name, c.name],
    });

    const bDeleted = await act(b, {
      type: 'deleteLink',
      roomId: r.r5.id,
      id: aLinks[0]!,
    });
    expect(bDeleted.links.map((l) => l.id)).not.toContain(aLinks[0]);
    expectError(
      await send(c.token, {
        type: 'deleteLink',
        roomId: r.r5.id,
        id: aLinks[1]!,
      }),
      400,
      '지금은 이 작업을 할 수 없어요.',
    );
    const cDeleted = await act(c, {
      type: 'deleteLink',
      roomId: r.r5.id,
      id: cLink,
    });
    expect(cDeleted.links.map((l) => l.id)).toEqual([aLinks[1]]);

    const name = a.name;
    const pin = PIN.aAgain;
    const again = await send(null, {
      type: 'signup',
      name,
      nickname: name,
      pin,
    } satisfies MeetingRequest);
    const renewed: Session = { name, pin, token: tokenOf(again) };
    expect((again.body as { rooms: Room[] }).rooms).toEqual([]);
    expect((await get(renewed)).body).toMatchObject({ user: name, rooms: [] });
    expectError(
      await send(renewed.token, {
        type: 'deleteLink',
        roomId: r.r5.id,
        id: aLinks[1]!,
      }),
      400,
      '이 모임의 참여자가 아니에요.',
    );
    expect(accountRows(name).attempts).toEqual({
      'action:<name>': 1,
      'login-name:<name>': 1,
    });
  });

  test('A-API7: 모든 응답이 no-store이고 PIN이 응답·서버 로그에 없다', async () => {
    expect(replies.length).toBeGreaterThan(0);
    expect(
      replies.filter((reply) => reply.cacheControl !== 'no-store').length,
    ).toBe(0);
    // Deletion replies are fixed messages or `{}`: no digits that could
    // match a PIN by chance, so the raw text is checked.
    expect(deletionReplies.length).toBe(14);
    expect(
      deletionReplies.filter((text) => pins.some((pin) => text.includes(pin)))
        .length,
    ).toBe(0);
    // Other replies hold UUIDs and keys: no JSON field may be a PIN or named pin.
    const leaks: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === 'string' && pins.includes(value))
        leaks.push('value');
      else if (Array.isArray(value)) value.forEach(walk);
      else if (typeof value === 'object' && value !== null)
        for (const [key, entry] of Object.entries(value)) {
          if (key === 'pin') leaks.push('key');
          walk(entry);
        }
    };
    for (const reply of replies) {
      try {
        walk(JSON.parse(reply.text));
      } catch {
        leaks.push('unparsed');
      }
    }
    expect(leaks).toEqual([]);
    // Server log lines written during this file, compared on a copy without
    // ANSI SGR codes: a PIN may only sit inside the duration at the end of a
    // Wrangler request line.
    const request =
      /^\[wrangler:info\] (GET|POST) \/api\/meeting \d{3} [A-Za-z ]+ \(\d+ms\)$/;
    const lines = readFileSync(serverLog, 'utf8')
      .slice(logStart)
      .split('\n')
      .map((line) => line.replace(ansiSgr, '').trim())
      .filter((line) => pins.some((pin) => line.includes(pin)))
      .filter(
        (line) =>
          !request.test(line) ||
          pins.some((pin) => line.replace(/\(\d+ms\)$/, '').includes(pin)),
      );
    expect(lines.length).toBe(0);
  });
});
