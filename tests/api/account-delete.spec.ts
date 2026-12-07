import { spawnSync } from 'node:child_process';
import { randomUUID, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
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

type Kept = {
  request: string;
  status: number;
  cacheControl: string | null;
  text: string;
};
const replies: Kept[] = [];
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
// The nine notations looked for in every raw reply and server log line: the
// five account PINs and the digits of the four malformed inputs that have any
// (null and the missing key have none). Reports name them, never show them.
const marks: readonly { label: string; value: string }[] = [
  ...Object.entries(PIN).map(([key, value]) => ({
    label: `PIN.${key}`,
    value,
  })),
  ...MALFORMED_PINS.flatMap((pin): string[] =>
    typeof pin === 'number' || typeof pin === 'string'
      ? [String(pin)]
      : Array.isArray(pin)
        ? pin.filter((entry): entry is string => typeof entry === 'string')
        : [],
  ).map((value, i) => ({ label: `MALFORMED#${i}`, value })),
];
type Mark = { label: string; value: string };
// How one occurrence is judged (issue #36 T6 boundary rule), in the raw reply
// text (by offset) and in every decoded JSON string and key (by path):
// - bounded: no ASCII letter or digit right before or after it, so the whole
//   string, a JSON number, or one after a phrase and a separator (a space, or
//   a newline or tab once the string is decoded). Fails.
// - number value: a JSON number equal to a notation however it is written.
//   Fails.
// - glued: joined to a letter or digit (part of a longer token). Recorded.
// - server link id: inside a link id the server makes with crypto.randomUUID()
//   (lib/room-actions.ts addLink), found by structure: the reply's `room`
//   object or an element object of its `rooms` array, then its `links` array,
//   an element object and its `id` key. Recorded.
type Notice = {
  label: string;
  offset: number | null;
  path: string | null;
  class: 'bounded' | 'number value' | 'glued' | 'server link id';
};
const failing = (notices: readonly { class: string }[]) =>
  notices.filter(
    (notice) => notice.class === 'bounded' || notice.class === 'number value',
  );
const glue = /[0-9A-Za-z]/;
const linkId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Reply keys of the wire schema (lib/meeting-contract.ts MeetingSnapshot and
// responses, lib/meeting.ts Room and its links). Any other key, such as an
// account ID in a map, is shown as <key>, so a path carries no reply text.
const schemaKeys = new Set([
  'user',
  'nickname',
  'rooms',
  'room',
  'pushPublicKey',
  'error',
  'removed',
  'id',
  'code',
  'title',
  'start',
  'end',
  'size',
  'mode',
  'host',
  'members',
  'memberNames',
  'responses',
  'stage',
  'regions',
  'votes',
  'round',
  'regionRevision',
  'attendees',
  'date',
  'region',
  'tied',
  'confirmations',
  'links',
  'emails',
  'demo',
  'url',
  'name',
  'category',
  'author',
]);
// Every occurrence of every notation in `text`, by label and offset only.
function hitsIn(text: string, list: readonly Mark[] = marks) {
  const hits: { label: string; offset: number; bounded: boolean }[] = [];
  for (const { label, value } of list)
    for (
      let offset = text.indexOf(value);
      offset !== -1;
      offset = text.indexOf(value, offset + 1)
    )
      hits.push({
        label,
        offset,
        bounded:
          !glue.test(text[offset - 1] ?? '') &&
          !glue.test(text[offset + value.length] ?? ''),
      });
  return hits;
}
// Every decoded string, number and key in a parsed reply, with its JSON path
// (array indexes and schema keys only).
function leaves(value: unknown, path = '$'): [string, string | number][] {
  if (typeof value === 'string' || typeof value === 'number')
    return [[path, value]];
  if (typeof value !== 'object' || value === null) return [];
  const array = Array.isArray(value);
  return Object.entries(value).flatMap(([key, entry]) => {
    const step = array
      ? `[${key}]`
      : schemaKeys.has(key)
        ? `.${key}`
        : '.<key>';
    return [
      ...(array ? [] : [[path + step, key] as [string, string]]),
      ...leaves(entry, path + step),
    ];
  });
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
// Link ids by structure (see Notice).
function linkIds(body: unknown): string[] {
  if (!isRecord(body)) return [];
  const rooms = [
    ...(isRecord(body.room) ? [body.room] : []),
    ...(Array.isArray(body.rooms) ? body.rooms.filter(isRecord) : []),
  ];
  return rooms.flatMap((room) =>
    Array.isArray(room.links)
      ? room.links
          .filter(isRecord)
          .flatMap((link) =>
            typeof link.id === 'string' && linkId.test(link.id)
              ? [link.id]
              : [],
          )
      : [],
  );
}
// Where the notations sit in one raw reply: labels, offsets, JSON paths and
// classes, with no part of the text itself.
function noticesIn(text: string, list: readonly Mark[] = marks): Notice[] {
  let body: unknown;
  let parsed: [string, string | number][] = [];
  try {
    body = JSON.parse(text) as unknown;
    parsed = leaves(body);
  } catch {
    // Not JSON: only the raw text is checked.
  }
  // Link ids every appearance of which, decoded and as a raw literal, is one
  // found by structure.
  const found = linkIds(body);
  const approved = new Set(
    found.filter((id) => {
      const atLink = found.filter((other) => other === id).length;
      return (
        parsed.filter(([, leaf]) => leaf === id).length === atLink &&
        text.split(`"${id}"`).length - 1 === atLink
      );
    }),
  );
  const spans: [number, number][] = [];
  for (const id of approved)
    for (
      let at = text.indexOf(`"${id}"`);
      at !== -1;
      at = text.indexOf(`"${id}"`, at + 1)
    )
      spans.push([at + 1, at + 1 + id.length]);
  const length = (label: string) =>
    list.find((mark) => mark.label === label)!.value.length;
  return [
    ...hitsIn(text, list).map(
      ({ label, offset, bounded }): Notice => ({
        label,
        offset,
        path: null,
        class: !bounded
          ? 'glued'
          : spans.some(
                ([from, to]) => offset >= from && offset + length(label) <= to,
              )
            ? 'server link id'
            : 'bounded',
      }),
    ),
    ...parsed.flatMap(([path, leaf]) =>
      typeof leaf === 'number'
        ? list
            .filter((mark) => leaf === Number(mark.value))
            .map(
              (mark): Notice => ({
                label: mark.label,
                offset: null,
                path,
                class: 'number value',
              }),
            )
        : hitsIn(leaf, list).map(
            ({ label, bounded }): Notice => ({
              label,
              offset: null,
              path,
              class: !bounded
                ? 'glued'
                : approved.has(leaf)
                  ? 'server link id'
                  : 'bounded',
            }),
          ),
    ),
  ];
}
// The JSON paths holding any notation, for locating a failure.
const pathsOf = (text: string, list: readonly Mark[] = marks) => {
  try {
    return leaves(JSON.parse(text) as unknown)
      .filter(([, leaf]) => hitsIn(String(leaf), list).length > 0)
      .map(([path]) => path);
  } catch {
    return ['(not JSON)'];
  }
};
function replyHits(reply: Kept, index: number) {
  const notices = noticesIn(reply.text);
  if (notices.length === 0) return [];
  const paths = pathsOf(reply.text);
  return notices.map((notice) => ({
    source: 'reply',
    index,
    request: reply.request,
    status: reply.status,
    paths,
    ...notice,
  }));
}
// Server log lines, each as written (raw) and as a copy without ANSI SGR
// codes. Inside the duration digits at the end of a Wrangler request line is
// allowed; a glued occurrence is recorded; any other is unclassified.
const requestLine =
  /^\[wrangler:info\] (GET|POST) \/api\/meeting \d{3} [A-Za-z ]+ \(\d+ms\)$/;
function logNotices(log: string, list: readonly Mark[] = marks) {
  const durationAtEnd = new RegExp(`\\((\\d+)ms\\)(?:${ansiSgr.source})*\\s*$`);
  return log.split('\n').flatMap((raw, line) => {
    const copy = raw.replace(ansiSgr, '').trim();
    const isRequest = requestLine.test(copy);
    return (['raw', 'ansi-free copy'] as const).flatMap((form) => {
      const text = form === 'raw' ? raw : copy;
      const duration = text.match(durationAtEnd);
      const from = duration ? duration.index! + 1 : -1;
      const to = duration ? from + duration[1]!.length : -1;
      return hitsIn(text, list).map(({ label, offset, bounded }) => ({
        source: 'server log',
        line,
        form,
        label,
        offset,
        class:
          isRequest &&
          offset >= from &&
          offset + list.find((m) => m.label === label)!.value.length <= to
            ? 'wrangler request duration'
            : bounded
              ? 'unclassified'
              : 'glued',
      }));
    });
  });
}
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
  const kept: Kept = {
    request:
      options.raw !== undefined
        ? 'raw'
        : post
          ? String((payload as { type?: unknown }).type)
          : 'GET',
    status: response.status,
    cacheControl: response.headers.get('cache-control'),
    text,
  };
  replies.push(kept);
  // Checked here as well as in A-API7: a failure on the way stops the serial
  // tests before A-API7 runs. Locations only, never the reply text.
  expect(
    failing(replyHits(kept, replies.length - 1)),
    'reply holds none of the nine notations',
  ).toEqual([]);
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
const userOf = (reply: Reply) => (reply.body as { user?: unknown }).user;
// Only the named fields of a listed room (names and stages, never ids or keys).
const fields = (room: Room | undefined, ...keys: (keyof Room)[]) =>
  room && Object.fromEntries(keys.map((key) => [key, room[key]]));

// Reply fields compared as a boolean, so a failure shows only the label and
// never the reply's value (issue #36 G8).
const expectSame = (actual: unknown, expected: unknown, label: string) =>
  expect(isDeepStrictEqual(actual, expected), label).toBe(true);

// Compared as booleans so a failing reply body never reaches the report.
function expectError(reply: Reply, status: number, message: string) {
  expect(reply.status).toBe(status);
  expect(
    isDeepStrictEqual(reply.body, { error: message }),
    `body is { error: '${message}' }`,
  ).toBe(true);
}

function tokenOf(reply: Reply) {
  expect(reply.status).toBe(200);
  const token = reply.setCookie?.match(/^wwm_session=([^;]+);/)?.[1];
  expect(Boolean(token), 'session cookie').toBe(true);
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
  expect(Boolean(room), `${payload.type} returned a room`).toBe(true);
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
  expectSame(latest.stage, 'date', 'stage date');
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
  expectSame(latest.stage, 'confirm', 'stage confirm');
  return latest;
}
async function toFinal(room: Room, host: Session, members: Session[]) {
  await submitAll(room, members);
  let latest = await act(host, { type: 'date', roomId: room.id, slot });
  expectSame(latest.stage, 'region', 'stage region');
  for (const member of members)
    latest = await act(member, {
      type: 'vote',
      roomId: room.id,
      choices: ['연남'],
      round: latest.round,
      regionRevision: latest.regionRevision ?? 0,
    });
  expectSame(latest.stage, 'final', 'stage final');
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

// The boundary rule against a made-up notation (never one of the nine): what
// must fail and what is only recorded. Only classes reach the report.
test('A-API7 대조: 합성 표식의 경계·숫자값 노출은 잡고 이어진 글자·서버 링크 ID 안은 기록만 한다', () => {
  const probe: readonly Mark[] = [{ label: 'SYN', value: '7395' }];
  const id = 'abcdefab-7395-4abc-8abc-abcdefabcdef';
  const esc = String.fromCharCode(27);
  // Classes in order: raw-text occurrences, then decoded strings, keys and
  // numbers.
  const replyCases: [string, Notice['class'][]][] = [
    ['{"error":"7395"}', ['bounded', 'bounded']],
    ['{"n":7395}', ['bounded', 'number value']],
    ['{"n":7395.0}', ['bounded', 'number value']],
    ['{"n":7.395e3}', ['number value']],
    ['{"7395":1}', ['bounded', 'bounded']],
    ['{"error":"비밀번호 7395"}', ['bounded', 'bounded']],
    ['{"error":"pin=7395"}', ['bounded', 'bounded']],
    ['{"error":"PIN:7395"}', ['bounded', 'bounded']],
    ['{"error":"비밀번호\\n7395"}', ['glued', 'bounded']],
    ['{"error":"비밀번호\\t7395"}', ['glued', 'bounded']],
    ['7395', ['bounded', 'number value']],
    ['pin 7395', ['bounded']],
    ['{"error":"f7395"}', ['glued', 'glued']],
    ['{"error":"7395f"}', ['glued', 'glued']],
    [
      `{"room":{"links":[{"id":"${id}"}]}}`,
      ['server link id', 'server link id'],
    ],
    [
      `{"rooms":[{"links":[{"id":"${id}"}]}]}`,
      ['server link id', 'server link id'],
    ],
    [`{"error":"${id}"}`, ['bounded', 'bounded']],
    [`{"room":{"id":"${id}"}}`, ['bounded', 'bounded']],
    [
      `{"room":{"links":[{"id":"${id}"}]},"error":"${id}"}`,
      ['bounded', 'bounded', 'bounded', 'bounded'],
    ],
    ['{"room":{"links":[{"id":"x-7395"}]}}', ['bounded', 'bounded']],
    [`{"room":{"links[0].id":"${id}"}}`, ['bounded', 'bounded']],
    [`{"room.links":[{"id":"${id}"}]}`, ['bounded', 'bounded']],
    [`{"room":{"links":{"0":{"id":"${id}"}}}}`, ['bounded', 'bounded']],
    [`{"rooms":{"links":[{"id":"${id}"}]}}`, ['bounded', 'bounded']],
    [`{"room":{"links":[["${id}"]]}}`, ['bounded', 'bounded']],
    ['{"ok":true}', []],
  ];
  const logCases: [string, string[]][] = [
    [
      `${esc}[32m[wrangler:info]${esc}[0m POST /api/meeting 200 OK (7395ms)`,
      ['wrangler request duration', 'wrangler request duration'],
    ],
    ['pin 7395', ['unclassified', 'unclassified']],
    [
      '[wrangler:info] POST /api/meeting 200 OK (12ms) 7395',
      ['unclassified', 'unclassified'],
    ],
    [`${esc}[1m7395${esc}[0m`, ['glued', 'unclassified']],
    ['abc7395', ['glued', 'glued']],
  ];
  expect(
    [...replyCases, ...logCases].every(
      ([sample]) => hitsIn(sample).length === 0,
    ),
    'samples hold none of the nine notations',
  ).toBe(true);
  expect(
    replyCases.map(([sample]) => noticesIn(sample, probe).map((n) => n.class)),
  ).toEqual(replyCases.map(([, classes]) => classes));
  expect(
    replyCases.map(([sample]) => failing(noticesIn(sample, probe)).length > 0),
  ).toEqual(
    replyCases.map(([, classes]) =>
      classes.some((c) => c === 'bounded' || c === 'number value'),
    ),
  );
  expect(
    logCases.map(([sample]) => logNotices(sample, probe).map((n) => n.class)),
  ).toEqual(logCases.map(([, classes]) => classes)); // A key outside the schema never reaches a path.
  const dynamic = '{"room":{"votes":{"zzdynamic":"7395"}}}';
  expect(
    noticesIn(dynamic, probe).map((n) => n.path),
    'dynamic key masked',
  ).toEqual([null, '$.room.votes.<key>']);
  expect(
    JSON.stringify(pathsOf(dynamic, probe)).includes('zzdynamic'),
    'paths hold no dynamic key',
  ).toBe(false);
});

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
    expectSame(aLinks.length, 2, 'two links by A');
    r.r6 = await newRoom(b, [c, a]);
    await toFinal(r.r6, b, [b, c, a]);
    await addLink(a, r.r6, 'r6-a');
    const left = await send(a.token, {
      type: 'remove',
      roomId: r.r6.id,
      member: a.name,
    } satisfies MeetingRequest);
    expect(left.status).toBe(200);
    expect(isDeepStrictEqual(left.body, { room: null }), 'room: null').toBe(
      true,
    );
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
    expect(userOf(await get(a)) === a.name, 'still signed in as A').toBe(true);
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
    expect(reply.text === '{}', 'reply is {}').toBe(true);
    // Compared as a boolean so a failure never prints a cookie.
    expect(reply.setCookie === null).toBe(true);

    for (const session of [a, a2]) {
      const snapshot = await get(session);
      expect(snapshot.status).toBe(200);
      expect(
        isDeepStrictEqual(snapshot.body, { user: '', rooms: [] }),
        'signed out: { user: "", rooms: [] }',
      ).toBe(true);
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
    expect(r.r2.id in seenByB, 'R2 listed').toBe(false);
    expectSame(
      fields(seenByB[r.r1.id], 'host', 'members', 'stage'),
      { host: b.name, members: [b.name], stage: 'schedule' },
      'R1 handed to B',
    );
    for (const seen of [seenByB, seenByC])
      expectSame(
        fields(seen[r.r3.id], 'stage', 'members', 'attendees'),
        {
          stage: 'region',
          members: [b.name, c.name],
          attendees: [b.name, c.name],
        },
        'R3 without A',
      );
    expectSame(
      fields(seenByB[r.r3b.id], 'stage', 'members', 'attendees'),
      { stage: 'confirm', members: [b.name], attendees: [b.name] },
      'R3b confirm recounted',
    );
    expectSame(
      fields(seenByB[r.r4.id], 'stage', 'host', 'members'),
      { stage: 'closed', host: b.name, members: [b.name] },
      'R4 closed without A',
    );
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
    expectSame(
      bDeleted.links.some((l) => l.id === aLinks[0]),
      false,
      'host deleted the authorless link',
    );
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
    expectSame(
      cDeleted.links.map((l) => l.id),
      [aLinks[1]],
      'only the other authorless link is left',
    );

    const name = a.name;
    const pin = PIN.aAgain;
    const again = await send(null, {
      type: 'signup',
      name,
      nickname: name,
      pin,
    } satisfies MeetingRequest);
    const renewed: Session = { name, pin, token: tokenOf(again) };
    expectSame(
      (again.body as { rooms: unknown }).rooms,
      [],
      'signup: rooms []',
    );
    const renewedList = await get(renewed);
    expect(userOf(renewedList) === name, 'signed in as the new A').toBe(true);
    expectSame(
      (renewedList.body as { rooms: unknown }).rooms,
      [],
      'new A: rooms []',
    );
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

  test('A-API7: 모든 응답이 no-store이고 아홉 표기가 응답·서버 로그에 없다', async () => {
    expect(replies.length).toBeGreaterThan(0);
    expect(
      replies.filter((reply) => reply.cacheControl !== 'no-store').length,
    ).toBe(0);
    expect(deletionReplies.length).toBe(14);
    // No JSON key named pin in any reply.
    const pinKeys: number[] = [];
    const walk = (value: unknown, index: number) => {
      if (Array.isArray(value)) value.forEach((entry) => walk(entry, index));
      else if (typeof value === 'object' && value !== null)
        for (const [key, entry] of Object.entries(value)) {
          if (key === 'pin') pinKeys.push(index);
          walk(entry, index);
        }
    };
    replies.forEach((reply, index) => {
      try {
        walk(JSON.parse(reply.text), index);
      } catch {
        pinKeys.push(index);
      }
    });
    expect(pinKeys, 'replies with a pin key or not JSON').toEqual([]);
    // Every raw reply and every server log line written during this file, by
    // the boundary rule of noticesIn and logNotices.
    const replyFound = replies.flatMap(replyHits);
    const logFound = logNotices(
      readFileSync(serverLog, 'utf8').slice(logStart),
    );
    test.info().annotations.push({
      type: 'notation scan',
      description: JSON.stringify({
        replies: replies.length,
        replyHits: replyFound,
        logHits: logFound,
      }),
    });
    expect(failing(replyFound), 'replies holding a notation').toEqual([]);
    expect(
      logFound.filter((hit) => hit.class === 'unclassified'),
      'server log notations outside a request duration',
    ).toEqual([]);
  });
});
