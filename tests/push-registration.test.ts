import assert from 'node:assert/strict';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  createPushRegistration,
  pushOffFailed,
  type DeviceRegistration,
  type DeviceSubscription,
  type PushAccount,
  type PushDevice,
  type PushServer,
} from '../lib/push-registration';

// Issue #28 ticket ②: the notification registration module through its own
// interface, with a fake device and a fake server. Fourteen tests keep the
// names of the push-ui e2e tests they stand for (G5); A1–A14 are new. The
// server keys are real P-256 points, so the module's own key check runs.
// Every test that holds a device or server call asserts without waiting for
// it and lets it go in `finally`, so a broken module fails instead of hanging.

const p256 = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return ecdh.getPublicKey().toString('base64url');
};
const serverKey = p256();
const me = 'pushuser';
const other = 'otherdeviceuser';

type SaveRequest = Parameters<PushServer['save']>[0];
type Body = Parameters<PushServer['register']>[0];

// The module's key checks run on WebCrypto, which promises no completion
// time. Every importKey call is counted, and the next one can be held, so
// waits end on that event instead of after a number of ticks.
const subtle = globalThis.crypto.subtle;
const importKey = subtle.importKey.bind(subtle) as (
  ...args: unknown[]
) => Promise<CryptoKey>;
const keyChecks = {
  started: 0,
  ended: 0,
  holdNext: false,
  held: [] as (() => void)[],
  release() {
    keyChecks.holdNext = false;
    for (const resolve of keyChecks.held.splice(0)) resolve();
  },
};
subtle.importKey = (async (...args: unknown[]) => {
  keyChecks.started += 1;
  try {
    if (keyChecks.holdNext) {
      keyChecks.holdNext = false;
      await new Promise<void>((resolve) => keyChecks.held.push(resolve));
    }
    return await importKey(...args);
  } finally {
    keyChecks.ended += 1;
  }
}) as typeof subtle.importKey;

const turn = () => new Promise((resolve) => setImmediate(resolve));
const timedOut = (what: string) =>
  new assert.AssertionError({ message: `timed out waiting for ${what}` });

// Until the module has nothing left to do: every fake answers in microtasks
// (drained by a turn), and no key check is running except a held one.
async function idle() {
  const deadline = Date.now() + 2000;
  let quiet = 0;
  while (quiet < 2) {
    const seen = keyChecks.started;
    await turn();
    const running = keyChecks.started - keyChecks.ended - keyChecks.held.length;
    quiet = running === 0 && keyChecks.started === seen ? quiet + 1 : 0;
    if (Date.now() > deadline) throw timedOut('the module to settle');
    if (running > 0) await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

// Until a state or call count is reached, within a deadline.
async function until(reached: () => boolean, what: string) {
  const deadline = Date.now() + 2000;
  while (!reached()) {
    if (Date.now() > deadline) throw timedOut(what);
    await turn();
    if (!reached()) await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

// Logout must not wait for a held device call. A module that waits fails
// here after a second instead of hanging the run.
async function unblocked<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new assert.AssertionError({
            message: 'logout waited for a held device call',
          }),
        ),
      1000,
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

type DeviceOptions = Partial<{
  // An existing subscription made with this server key; null: the browser
  // does not say which key it used.
  existing: string | null;
  permission: NotificationPermission;
  supported: boolean;
  holdLookups: number;
  readyFails: boolean;
  failLookups: number;
  noRegistration: boolean;
  subscribeResult: 'granted' | 'denied' | 'throw';
}>;

// The browser seam, shaped like the push-ui e2e mock: the same subscription
// JSON and the same holds, failures and log.
function fakeDevice(options: DeviceOptions = {}) {
  const endpoint = `https://fcm.googleapis.com/fcm/send/node-${randomUUID()}`;
  const p256dh = p256();
  const auth = randomBytes(16).toString('base64url');
  const control = {
    log: [] as string[],
    supported: options.supported ?? true,
    permission: options.permission ?? ('default' as NotificationPermission),
    subscription: null as DeviceSubscription | null,
    // getSubscription() calls answered so far (both paths), and of those
    // the ones through getRegistration() (logout).
    lookups: 0,
    logoutLookups: 0,
    // The next n lookups through serviceWorker.ready wait for release.
    holdLookups: options.holdLookups ?? 0,
    // The next lookup through getRegistration() (logout) waits, once.
    holdLogoutLookup: false,
    failLookups: options.failLookups ?? 0,
    readyFails: options.readyFails ?? false,
    noRegistration: options.noRegistration ?? false,
    holdSubscribe: false,
    subscribeResult: options.subscribeResult ?? 'granted',
    holdUnsubscribe: false,
    unsubscribeFails: false,
  };
  const held = {
    lookups: [] as (() => void)[],
    subscribe: [] as (() => void)[],
    unsubscribes: [] as (() => void)[],
  };
  const visibleListeners = new Set<() => void>();

  function makeSubscription(key: ArrayBuffer | null) {
    const subscription: DeviceSubscription = {
      endpoint,
      options: { applicationServerKey: key },
      toJSON: () => ({
        endpoint,
        expirationTime: null,
        keys: { p256dh, auth },
      }),
      unsubscribe: () => {
        control.log.push('unsubscribe');
        return new Promise<boolean>((resolve, reject) => {
          const settle = () => {
            // A failed removal keeps the subscription on the device.
            if (control.unsubscribeFails)
              reject(new Error('unsubscribe failed'));
            else {
              if (control.subscription === subscription)
                control.subscription = null;
              resolve(true);
            }
          };
          if (control.holdUnsubscribe) held.unsubscribes.push(settle);
          else settle();
        });
      },
    };
    return subscription;
  }
  const keyBytes = (key: string) =>
    new Uint8Array(Buffer.from(key, 'base64url')).buffer;
  if (options.existing !== undefined)
    control.subscription = makeSubscription(
      options.existing === null ? null : keyBytes(options.existing),
    );

  function manager(path: 'ready' | 'logout'): DeviceRegistration {
    return {
      pushManager: {
        getSubscription: () =>
          new Promise((resolve, reject) => {
            const settle = () => {
              control.lookups += 1;
              if (path === 'logout') control.logoutLookups += 1;
              if (control.failLookups > 0) {
                control.failLookups -= 1;
                reject(new Error('lookup failed'));
              } else resolve(control.subscription);
            };
            if (path === 'logout' && control.holdLogoutLookup) {
              control.holdLogoutLookup = false;
              held.lookups.push(settle);
            } else if (path === 'ready' && control.holdLookups > 0) {
              control.holdLookups -= 1;
              held.lookups.push(settle);
            } else settle();
          }),
        subscribe: (init) => {
          control.log.push('subscribe');
          if (control.subscribeResult === 'throw')
            throw new Error('subscribe threw');
          return new Promise((resolve, reject) => {
            const settle = () => {
              if (control.subscribeResult === 'denied') {
                control.permission = 'denied';
                reject(new Error('denied'));
                return;
              }
              control.permission = 'granted';
              const created = makeSubscription(
                new Uint8Array(init.applicationServerKey).buffer,
              );
              control.subscription = created;
              resolve(created);
            };
            if (control.holdSubscribe) held.subscribe.push(settle);
            else settle();
          });
        },
      },
    };
  }
  const ready = manager('ready');
  const found = manager('logout');

  const api: PushDevice = {
    supported: () => control.supported,
    permission: () => control.permission,
    ready: () =>
      control.readyFails
        ? Promise.reject(new Error('no service worker'))
        : Promise.resolve(ready),
    registration: () =>
      Promise.resolve(control.noRegistration ? undefined : found),
    onVisible(listener) {
      visibleListeners.add(listener);
      return () => {
        visibleListeners.delete(listener);
      };
    },
  };
  const run = (list: (() => void)[]) => {
    for (const settle of list.splice(0)) settle();
  };
  const release = {
    // Also stops holding: a lookup that had not arrived yet passes.
    lookups: () => {
      control.holdLookups = 0;
      control.holdLogoutLookup = false;
      run(held.lookups);
    },
    subscribe: () => {
      control.holdSubscribe = false;
      run(held.subscribe);
    },
    // Every held call settles together (끄기 and a logout attempt).
    unsubscribes: () => {
      control.holdUnsubscribe = false;
      run(held.unsubscribes);
    },
  };
  return {
    api,
    control,
    endpoint,
    body: { endpoint, keys: { p256dh, auth } },
    // The tab is shown again.
    visible: () => {
      for (const listener of visibleListeners) listener();
    },
    held: () => ({
      lookups: held.lookups.length,
      unsubscribes: held.unsubscribes.length,
    }),
    release,
    releaseAll: () => {
      release.lookups();
      release.subscribe();
      release.unsubscribes();
    },
  };
}
type FakeDevice = ReturnType<typeof fakeDevice>;

// `save` is the page's send (null on failure), `register` the quiet re-sync
// path (rejects on failure). Both are recorded separately.
function fakeServer() {
  const saves: SaveRequest[] = [];
  const registers: Body[] = [];
  const control = {
    saveFails: false,
    holdSave: false,
    registerFails: 0,
    holdRegister: false,
  };
  const held: (() => void)[] = [];
  const wait = (hold: boolean) =>
    hold ? new Promise<void>((resolve) => held.push(resolve)) : undefined;
  const api: PushServer = {
    save: async (request) => {
      saves.push(request);
      await wait(control.holdSave);
      return control.saveFails ? null : {};
    },
    register: async (subscription) => {
      registers.push(subscription);
      await wait(control.holdRegister);
      if (control.registerFails > 0) {
        control.registerFails -= 1;
        throw new Error('503');
      }
      return {};
    },
  };
  return {
    api,
    saves,
    registers,
    control,
    release: () => {
      control.holdSave = false;
      control.holdRegister = false;
      for (const resolve of held.splice(0)) resolve();
    },
  };
}

// The hook's order on mount: setAccount (layout effect), then start.
function open(device: FakeDevice, initial: Partial<PushAccount> = {}) {
  const server = fakeServer();
  const errors: string[] = [];
  const push = createPushRegistration({
    device: device.api,
    server: server.api,
    onError: (message) => errors.push(message),
  });
  let notified = 0;
  push.subscribe(() => {
    notified += 1;
  });
  // The page's values: session moves on every sign-in and sign-out here
  // (page.tsx login and logout), the key goes with the signed-in response.
  const page = {
    account: {
      ready: true,
      user: me,
      session: 1,
      publicKey: serverKey,
      ...initial,
    } as PushAccount,
    commit(next: Partial<PushAccount>) {
      page.account = { ...page.account, ...next };
      push.setAccount(page.account);
    },
    state: () => push.snapshot(page.account).state,
    working: () => push.snapshot(page.account).working,
    signOut: () =>
      page.commit({
        user: '',
        session: page.account.session + 1,
        publicKey: undefined,
      }),
    signIn: (user: string) =>
      page.commit({
        user,
        session: page.account.session + 1,
        publicKey: serverKey,
      }),
  };
  push.setAccount(page.account);
  const stop = push.start();
  return { device, server, errors, push, page, stop, notified: () => notified };
}
type Opened = ReturnType<typeof open>;

// 'on' starts with a re-sync; on once that register answered.
async function openOn() {
  const opened = open(
    fakeDevice({ existing: serverKey, permission: 'granted' }),
  );
  await until(
    () => opened.server.registers.length === 1 && opened.page.state() === 'on',
    'the opening re-sync',
  );
  await idle();
  assert.equal(opened.server.registers.length, 1);
  assert.equal(opened.page.state(), 'on');
  return opened;
}

// page.tsx logout: the logout answer comes once the logout's device removal
// reached `answerWhen` (a round trip in the e2e); on success the page signs
// out, then another account signs in on this tab.
async function switchAccount(
  { push, page }: Opened,
  answerWhen: () => boolean,
  what: string,
) {
  const done = await unblocked(
    push.logout(async () => {
      await until(answerWhen, what);
      return {};
    }),
  );
  assert.ok(done);
  page.signOut();
  page.signIn(other);
  await idle();
}

// ------------------------------------------------ e2e → node (대응표 1–14)

// 대응표 1 (e2e 592), B4
void test('켜기에서 권한을 거절하면 거절 문구로 바뀌고 저장 요청을 보내지 않는다', async () => {
  const { device, server, push, page } = open(fakeDevice());
  await idle();
  assert.equal(page.state(), 'off');
  device.control.subscribeResult = 'denied';
  push.enable();
  await idle();
  assert.equal(page.state(), 'denied');
  assert.equal(page.working(), false);
  assert.deepEqual(server.saves, []);
  assert.deepEqual(server.registers, []);
});

// 대응표 2 (e2e 657, also kept in e2e), B5
void test('끄기에서 기기 해지가 실패하면 서버 삭제를 보내지 않고 켜짐과 오류를 보이며, 탭 복귀에도 다시 등록하지 않고 다시 끌 수 있다', async () => {
  const { device, server, errors, push, page } = await openOn();
  device.control.unsubscribeFails = true;
  await push.disable();
  await idle();
  assert.deepEqual(errors, [pushOffFailed]);
  assert.equal(page.state(), 'on');
  assert.deepEqual(device.control.log, ['unsubscribe']);
  assert.notEqual(device.control.subscription, null);
  assert.deepEqual(server.saves, []);

  const before = device.control.lookups;
  device.visible();
  await idle();
  assert.ok(device.control.lookups > before);
  assert.equal(server.registers.length, 1);
  assert.equal(page.state(), 'on');

  device.control.unsubscribeFails = false;
  await push.disable();
  await idle();
  assert.deepEqual(server.saves, [
    { type: 'pushUnsubscribe', endpoint: device.endpoint },
  ]);
  assert.equal(page.state(), 'off');
  assert.deepEqual(errors, [pushOffFailed]);
});

// 대응표 3 (e2e 702), B3·B10. V1 removes enable's epoch checks.
void test('켜기 중 이 탭의 계정이 바뀌면 이전 계정의 subscribe 결과로 저장·해지하지 않는다', async () => {
  const opened = open(fakeDevice());
  const { device, server, push, page } = opened;
  await idle();
  assert.equal(page.state(), 'off');
  device.control.holdSubscribe = true;
  push.enable();
  try {
    assert.deepEqual(device.control.log, ['subscribe']);
    await switchAccount(
      opened,
      () => device.control.logoutLookups === 1,
      'the logout lookup',
    );
  } finally {
    device.release.subscribe();
  }
  await idle();
  // The new account's own re-sync registers the device once.
  assert.deepEqual(server.saves, []);
  assert.deepEqual(server.registers, [device.body]);
  assert.deepEqual(device.control.log, ['subscribe']);
  assert.equal(page.state(), 'on');
  assert.equal(page.working(), false);
});

// 대응표 4 (e2e 728), B5
void test('끄기 중 이 탭의 계정이 바뀌면 늦게 끝난 기기 해지 뒤 서버 삭제를 보내지 않는다', async () => {
  const opened = await openOn();
  const { device, server, push } = opened;
  device.control.holdUnsubscribe = true;
  const disabling = push.disable();
  try {
    // 끄기 reached the device removal before the account changes.
    await until(() => device.held().unsubscribes === 1, 'the 끄기 removal');
    assert.deepEqual(device.control.log, ['unsubscribe']);
    assert.notEqual(device.control.subscription, null);
    await switchAccount(
      opened,
      () => device.held().unsubscribes === 2,
      'the logout removal',
    );
  } finally {
    device.release.unsubscribes();
  }
  await disabling;
  await idle();
  assert.deepEqual(server.saves, []);
});

// 대응표 5 (e2e 746), B9. V4 makes logout wait for the device removal: the
// logout is then not sent within the tick and this fails instead of hanging.
void test('로그아웃은 기기 조회를 기다리지 않고 곧바로 logout을 보내고, 늦게 끝난 조회로 다음 계정의 구독을 해지하지 않는다', async () => {
  const { device, server, push, page } = await openOn();
  // Only the logout's own lookup waits; the next sign-in's lookups pass.
  device.control.holdLogoutLookup = true;
  let sent = 0;
  const answer = {};
  const pending = push.logout(async () => {
    sent += 1;
    return answer;
  });
  try {
    await Promise.resolve();
    assert.equal(sent, 1);
    assert.deepEqual(device.control.log, []);
    await until(() => device.held().lookups === 1, 'the logout lookup');
    page.signOut();
    page.signIn(other);
    await until(
      () => server.registers.length === 2 && page.state() === 'on',
      'the new account to be on',
    );
    assert.equal(server.registers.length, 2);
    assert.equal(page.state(), 'on');
    const before = device.control.lookups;
    device.release.lookups();
    await until(
      () => device.control.lookups === before + 1,
      'the held lookup to end',
    );
    await idle();
    assert.equal(device.control.lookups, before + 1);
  } finally {
    device.releaseAll();
  }
  assert.equal(await unblocked(pending), answer);
  await idle();
  assert.deepEqual(device.control.log, []);
  assert.notEqual(device.control.subscription, null);
  assert.equal(page.state(), 'on');
});

// 대응표 6 (e2e 805), B6
void test('다시 맞추기는 폴링 중 한 번만 보내고, 실패하면 꺼짐으로 보인 뒤 탭 복귀 때 다시 보낸다', async () => {
  const { device, server, page } = open(
    fakeDevice({ existing: serverKey, permission: 'granted' }),
  );
  server.control.registerFails = 1;
  await idle();
  assert.equal(server.registers.length, 1);
  assert.equal(page.state(), 'off');
  // Later renders and decisions do not send it again.
  page.commit({});
  page.commit({});
  await idle();
  assert.equal(server.registers.length, 1);

  device.visible();
  await idle();
  assert.equal(server.registers.length, 2);
  assert.equal(page.state(), 'on');
  page.commit({});
  await idle();
  assert.equal(server.registers.length, 2);
  assert.deepEqual(device.control.log, []);
});

// 대응표 7 (e2e 842), B6
void test('진행 중인 다시 맞추기에 탭 복귀가 겹쳐도 같은 쌍을 다시 보내지 않는다', async () => {
  const { device, server, page } = open(
    fakeDevice({ existing: serverKey, permission: 'granted' }),
  );
  server.control.holdRegister = true;
  try {
    await idle();
    assert.equal(server.registers.length, 1);
    const before = device.control.lookups;
    device.visible();
    await idle();
    assert.ok(device.control.lookups > before);
    assert.equal(server.registers.length, 1);
  } finally {
    server.release();
  }
  await idle();
  assert.equal(page.state(), 'on');
  page.commit({});
  await idle();
  assert.equal(server.registers.length, 1);
});

// 대응표 8 (e2e 878), B1·B12
void test('다시 맞추기는 공개 키가 빠지거나 손상된 응답·표기만 다른 같은 키에는 기기 구독을 유지하고, 검증된 다른 키일 때만 해지한다', async () => {
  const { device, server, page } = await openOn();

  page.commit({ publicKey: undefined });
  await idle();
  assert.equal(page.state(), 'nokey');
  page.commit({ publicKey: serverKey });
  await idle();
  assert.equal(page.state(), 'on');
  assert.deepEqual(device.control.log, []);

  // 0x04 followed by zeros has the right length but is not a P-256 point.
  page.commit({
    publicKey: Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString(
      'base64url',
    ),
  });
  await idle();
  assert.equal(page.state(), 'nokey');

  // The same 65 bytes spelled with different unused trailing bits.
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const respelled =
    serverKey.slice(0, -1) + alphabet[alphabet.indexOf(serverKey.at(-1)!) ^ 1];
  assert.notEqual(respelled, serverKey);
  assert.deepEqual(
    Buffer.from(respelled, 'base64url'),
    Buffer.from(serverKey, 'base64url'),
  );
  page.commit({ publicKey: respelled });
  await idle();
  assert.equal(page.state(), 'on');
  assert.deepEqual(device.control.log, []);
  assert.equal(server.registers.length, 1);

  page.commit({ publicKey: p256() });
  await idle();
  assert.deepEqual(device.control.log, ['unsubscribe']);
  assert.equal(device.control.subscription, null);
  assert.equal(page.state(), 'off');
});

// 대응표 9 (e2e 931), B7
void test('기기 구독의 서버 키를 알 수 없으면 켜짐으로 보이거나 자동 등록·해지하지 않고, 켜기를 누르면 그 키로 켜진다', async () => {
  const { device, server, push, page } = open(
    fakeDevice({ existing: null, permission: 'granted' }),
  );
  await idle();
  assert.equal(page.state(), 'off');
  assert.deepEqual(server.saves, []);
  assert.deepEqual(server.registers, []);
  assert.deepEqual(device.control.log, []);
  push.enable();
  await idle();
  assert.deepEqual(server.saves, [
    { type: 'pushSubscribe', subscription: device.body },
  ]);
  assert.equal(page.state(), 'on');
});

// 대응표 10 (e2e 1011), B6·B8
void test('탭 복귀의 구독 조회가 실패하면 이전 구독으로 등록하지 않고 꺼짐으로 본다', async () => {
  const { device, server, page } = open(
    fakeDevice({ existing: serverKey, permission: 'granted' }),
  );
  server.control.registerFails = 1;
  await idle();
  assert.equal(server.registers.length, 1);
  // The device loses the subscription and the next lookup fails.
  device.control.subscription = null;
  device.control.failLookups = 1;
  const before = device.control.lookups;
  device.visible();
  await idle();
  assert.ok(device.control.lookups > before);
  assert.equal(server.registers.length, 1);
  assert.equal(page.state(), 'off');
});

// 대응표 11 (e2e 1048), B8. V2b drops the check that ignores an old lookup.
void test('먼저 시작한 조회가 끝나지 않아도 최신 조회가 성공하면 다시 맞추기를 한 번 보낸다', async () => {
  const { device, server, page } = open(
    fakeDevice({ existing: serverKey, permission: 'granted', holdLookups: 1 }),
  );
  try {
    await idle();
    assert.equal(server.registers.length, 1);
    assert.equal(page.state(), 'on');
  } finally {
    device.release.lookups();
  }
  await idle();
  assert.equal(server.registers.length, 1);
  assert.equal(page.state(), 'on');
});

// 대응표 12 (e2e 1075, first case), B9
void test('로그아웃 때 시작한 기기 해지가 끝나기 전에는 그 구독을 다시 등록하거나 켜짐으로 보이지 않는다(logout 실패로 같은 계정이 남음)', async () => {
  const { device, server, push, page } = await openOn();
  device.control.holdUnsubscribe = true;
  try {
    const done = await unblocked(
      push.logout(async () => {
        await until(
          () => device.held().unsubscribes === 1,
          'the logout removal',
        );
        return null;
      }),
    );
    assert.equal(done, null);
    // The removal was called and is still running.
    assert.deepEqual(device.control.log, ['unsubscribe']);
    await idle();
    assert.equal(server.registers.length, 1);
    assert.equal(page.state(), 'preparing');
  } finally {
    device.release.unsubscribes();
  }
  await idle();
  assert.equal(page.state(), 'off');
  assert.equal(server.registers.length, 1);
  assert.equal(device.control.subscription, null);
});

// 대응표 13 (e2e 1075, second case), B9
void test('로그아웃 때 시작한 기기 해지가 끝나기 전에는 그 구독을 다시 등록하거나 켜짐으로 보이지 않는다(같은 탭에서 다른 계정으로 로그인)', async () => {
  const opened = await openOn();
  const { device, server, page } = opened;
  device.control.holdUnsubscribe = true;
  try {
    await switchAccount(
      opened,
      () => device.held().unsubscribes === 1,
      'the logout removal',
    );
    assert.deepEqual(device.control.log, ['unsubscribe']);
    assert.equal(server.registers.length, 1);
    assert.equal(page.state(), 'preparing');
  } finally {
    device.release.unsubscribes();
  }
  await idle();
  assert.equal(page.state(), 'off');
  assert.equal(server.registers.length, 1);
  assert.equal(device.control.subscription, null);
});

// 대응표 14 (e2e 1112), B8. V2a drops "latest lookup unfinished → preparing".
void test('최신 구독 조회가 끝나기 전에는 이전 결과로 켜짐·꺼짐을 보이지 않고 준비 중으로 본다', async () => {
  const { device, page } = await openOn();
  // The device lost the subscription; the tab-return lookup is slow.
  device.control.subscription = null;
  device.control.holdLookups = 1;
  device.visible();
  try {
    await idle();
    assert.equal(page.state(), 'preparing');
  } finally {
    device.release.lookups();
  }
  await idle();
  assert.equal(page.state(), 'off');
});

// ------------------------------------------------------------ A1–A14

void test('A1 상태 판정은 첫 번째로 맞는 행이 이긴다: 7상태 한 건씩(B1)', async () => {
  async function judged(
    options: DeviceOptions,
    initial: Partial<PushAccount> = {},
  ) {
    const device = fakeDevice(options);
    try {
      const { page } = open(device, initial);
      await idle();
      return page.state();
    } finally {
      device.releaseAll();
    }
  }
  assert.equal(await judged({}, { ready: false }), 'unknown');
  assert.equal(await judged({}, { user: '' }), 'unknown');
  assert.equal(await judged({}, { publicKey: undefined }), 'nokey');
  assert.equal(await judged({ supported: false }), 'unsupported');
  assert.equal(await judged({ permission: 'denied' }), 'denied');
  assert.equal(await judged({ holdLookups: 2 }), 'preparing');
  assert.equal(
    await judged({ existing: serverKey, permission: 'granted' }),
    'on',
  );
  assert.equal(await judged({}), 'off');
});

// V3 puts an await before subscribe().
void test('A2 enable()이 돌아온 직후 기기 subscribe 호출이 1회다(B2, Q4)', async () => {
  const { device, page, push } = open(fakeDevice());
  await idle();
  assert.equal(page.state(), 'off');
  push.enable();
  assert.deepEqual(device.control.log, ['subscribe']);
  await idle();
  assert.equal(page.state(), 'on');
});

void test('A3 subscribe()가 동기 예외를 던지면 working이 false로 돌아오고 save는 0이다(B2)', async () => {
  const { device, server, page, push } = open(
    fakeDevice({ subscribeResult: 'throw' }),
  );
  await idle();
  assert.equal(page.state(), 'off');
  push.enable();
  await idle();
  assert.deepEqual(device.control.log, ['subscribe']);
  assert.equal(page.working(), false);
  assert.equal(page.state(), 'off');
  assert.deepEqual(server.saves, []);
});

void test('A4 계정이 바뀐 첫 판정은 setAccount 전에도 이전 계정의 켜짐을 내지 않는다(B10)', async () => {
  const { push, page } = await openOn();
  const { account } = page;
  assert.equal(push.snapshot({ ...account, user: other }).state, 'preparing');
  assert.equal(
    push.snapshot({ ...account, session: account.session + 1 }).state,
    'preparing',
  );
  assert.equal(page.state(), 'on');
});

void test('A5 setAccount 전의 snapshot은 그 자리의 공개 키로 판정한다(B1·B12)', async () => {
  const { push, page } = await openOn();
  assert.equal(
    push.snapshot({ ...page.account, publicKey: undefined }).state,
    'nokey',
  );
  assert.equal(
    push.snapshot({ ...page.account, publicKey: p256() }).state,
    'preparing',
  );
  assert.equal(page.state(), 'on');
});

void test('A6 같은 (state, working)이면 snapshot이 같은 참조다(B1)', async () => {
  const { device, push, page } = open(fakeDevice());
  await idle();
  const off = push.snapshot(page.account);
  assert.equal(push.snapshot({ ...page.account }), off);
  device.control.holdSubscribe = true;
  push.enable();
  try {
    const working = push.snapshot(page.account);
    assert.equal(working.working, true);
    assert.notEqual(working, off);
    assert.equal(push.snapshot({ ...page.account }), working);
  } finally {
    device.release.subscribe();
  }
  await idle();
});

void test('A7 켜기의 save를 기다리는 동안 계정이 바뀌면 저장 실패에도 기기 해지·등록 없이 재조회만 한다(B3)', async () => {
  const { device, server, push, page } = open(fakeDevice());
  await idle();
  server.control.holdSave = true;
  server.control.saveFails = true;
  push.enable();
  let before = 0;
  try {
    await idle();
    assert.equal(server.saves.length, 1);
    // Another tab signed out: a poll clears the user here.
    page.commit({ user: '' });
    await idle();
    before = device.control.lookups;
  } finally {
    server.release();
  }
  await idle();
  assert.deepEqual(device.control.log, ['subscribe']);
  assert.deepEqual(server.registers, []);
  assert.equal(server.saves.length, 1);
  assert.equal(device.control.lookups, before + 1);
  assert.equal(page.working(), false);
});

void test('A8 로그아웃은 기기 해지가 끝나기 전에 sendLogout을 부르고 그 결과를 돌려준다(B9)', async () => {
  const { device, push } = await openOn();
  device.control.holdUnsubscribe = true;
  let sent = 0;
  const answer = { ok: true };
  try {
    const pending = push.logout(async () => {
      sent += 1;
      return answer;
    });
    await idle();
    // The removal is called and still held.
    assert.deepEqual(device.control.log, ['unsubscribe']);
    assert.notEqual(device.control.subscription, null);
    assert.equal(sent, 1);
    assert.equal(await unblocked(pending), answer);
  } finally {
    device.release.unsubscribes();
  }
  await idle();
});

void test('A9 겹친 logout은 마지막 호출이 끝날 때까지 켜기와 다시 맞추기를 시작하지 않는다(B9)', async () => {
  // No registration found at logout: nothing is removed from the device.
  const { device, server, push, page } = open(
    fakeDevice({
      existing: serverKey,
      permission: 'granted',
      noRegistration: true,
    }),
  );
  await idle();
  assert.equal(server.registers.length, 1);
  // The answers exist before either logout, so releasing them never depends
  // on when the module calls sendLogout.
  const answer = () => {
    let release = () => {};
    const promise = new Promise<object>((resolve) => {
      release = () => resolve({});
    });
    return { promise, release };
  };
  const firstAnswer = answer();
  const secondAnswer = answer();
  const first = push.logout(() => firstAnswer.promise);
  const second = push.logout(() => secondAnswer.promise);
  try {
    firstAnswer.release();
    await unblocked(first);
    await idle();
    assert.equal(page.state(), 'off');
    push.enable();
    await idle();
    assert.deepEqual(device.control.log, []);
    assert.equal(server.registers.length, 1);
  } finally {
    firstAnswer.release();
    secondAnswer.release();
  }
  await unblocked(second);
  await idle();
  assert.equal(server.registers.length, 2);
  assert.equal(page.state(), 'on');
});

void test('A10 폴링으로 로그아웃되면(user 빈 값) 조회·기기 작업이 없다(B11)', async () => {
  const { device, server, page } = await openOn();
  const before = device.control.lookups;
  page.commit({ user: '' });
  await idle();
  assert.equal(page.state(), 'unknown');
  assert.equal(device.control.lookups, before);
  assert.deepEqual(device.control.log, []);
  assert.equal(server.registers.length, 1);
  assert.deepEqual(server.saves, []);
});

// The second key is not 65 bytes, so its check ends before any await; the
// first key's real P-256 check ends after it.
void test('A11 공개 키 검증이 역순으로 끝나도 마지막 키로 판정하고 준비 중에 갇히지 않는다(B12)', async () => {
  const { page } = open(fakeDevice({ permission: 'granted' }), {
    publicKey: undefined,
  });
  await idle();
  assert.equal(page.state(), 'nokey');
  const ended = keyChecks.ended;
  keyChecks.holdNext = true;
  try {
    page.commit({ publicKey: serverKey });
    assert.equal(keyChecks.held.length, 1);
    page.commit({ publicKey: 'AAAA' });
    await idle();
    assert.equal(page.state(), 'nokey');
  } finally {
    keyChecks.release();
  }
  await until(() => keyChecks.ended === ended + 1, 'the first key check');
  await idle();
  assert.equal(page.state(), 'nokey');
  page.commit({ publicKey: serverKey });
  await idle();
  assert.equal(page.state(), 'off');
});

void test('A12 조회 실패 두 갈래: ready() 거절은 준비 중 유지, getSubscription() 거절은 꺼짐이고 등록 없음(B8)', async () => {
  const notReady = open(
    fakeDevice({
      existing: serverKey,
      permission: 'granted',
      readyFails: true,
    }),
  );
  await idle();
  assert.equal(notReady.page.state(), 'preparing');
  assert.equal(notReady.device.control.lookups, 0);
  assert.deepEqual(notReady.server.registers, []);

  const failing = open(
    fakeDevice({
      existing: serverKey,
      permission: 'granted',
      failLookups: Number.POSITIVE_INFINITY,
    }),
  );
  await idle();
  assert.ok(failing.device.control.lookups > 0);
  assert.equal(failing.page.state(), 'off');
  assert.deepEqual(failing.server.registers, []);
});

void test('A13 stop() 뒤 늦게 끝난 조회는 다시 맞추기·키 불일치 해지를 시작하지 않고, start()를 다시 부르면 한 번 한다(B6)', async () => {
  for (const key of [serverKey, p256()]) {
    const device = fakeDevice({
      existing: key,
      permission: 'granted',
      holdLookups: 2,
    });
    const { server, push, page, stop } = open(device);
    try {
      await idle();
      assert.equal(page.state(), 'preparing');
      stop();
    } finally {
      device.release.lookups();
    }
    await idle();
    assert.deepEqual(server.registers, []);
    assert.deepEqual(device.control.log, []);
    assert.equal(page.state(), 'off');
    // The tab-return listener is gone too.
    const before = device.control.lookups;
    device.visible();
    await idle();
    assert.equal(device.control.lookups, before);

    // The restart reads the device again: nothing runs on the old result.
    device.control.holdLookups = 1;
    const stopAgain = push.start();
    try {
      await until(() => device.held().lookups === 1, 'the restart lookup');
      await idle();
      assert.deepEqual(server.registers, []);
      assert.deepEqual(device.control.log, []);
    } finally {
      device.release.lookups();
    }
    await idle();
    if (key === serverKey) {
      assert.equal(server.registers.length, 1);
      assert.equal(page.state(), 'on');
    } else {
      assert.deepEqual(server.registers, []);
      assert.deepEqual(device.control.log, ['unsubscribe']);
      assert.equal(page.state(), 'off');
    }
    stopAgain();
  }
});

void test('A14 탭 복귀에서 권한이 거절로 바뀌면 조회가 붙잡혀 있어도 거절을 낸다(B17)', async () => {
  const { device, page, notified } = await openOn();
  device.control.holdLookups = 1;
  device.control.permission = 'denied';
  const before = notified();
  const lookups = device.control.lookups;
  try {
    device.visible();
    assert.ok(notified() > before);
    assert.equal(page.state(), 'denied');
    await until(() => device.held().lookups === 1, 'the held lookup');
    assert.equal(page.state(), 'denied');
  } finally {
    device.release.lookups();
  }
  await idle();
  assert.equal(device.held().lookups, 0);
  assert.equal(device.control.lookups, lookups + 1);
});
