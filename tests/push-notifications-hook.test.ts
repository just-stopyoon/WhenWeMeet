import assert from 'node:assert/strict';
import { createECDH } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createElement, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { usePushNotifications } from '../hooks/use-push-notifications';

// Issue #28 final review: the real hook through React's commit and re-render
// path, with only browser globals and the quiet re-sync request faked. The
// same file runs against the pre-refactor hook (94876d2), so it touches only
// what both hooks share: Notification, PushManager, navigator.serviceWorker,
// document visibility and `meetingApi`.

const browser = {
  permission: 'granted' as NotificationPermission,
  subscription: null as object | null,
  lookups: 0,
  keyChecks: 0,
  onVisible: new Set<() => void>(),
};
const page = {
  nodeType: 9,
  visibilityState: 'visible',
  activeElement: null,
  body: null,
  defaultView: globalThis,
  addEventListener: (type: string, listener: () => void) => {
    if (type === 'visibilitychange') browser.onVisible.add(listener);
  },
  removeEventListener: (type: string, listener: () => void) => {
    browser.onVisible.delete(listener);
  },
};
const globals: Record<string, unknown> = {
  window: globalThis,
  document: page,
  HTMLIFrameElement: class {},
  PushManager: class {},
  Notification: {
    get permission() {
      return browser.permission;
    },
  },
  navigator: {
    serviceWorker: {
      ready: Promise.resolve({
        pushManager: {
          getSubscription: () => {
            browser.lookups += 1;
            return Promise.resolve(browser.subscription);
          },
        },
      }),
    },
  },
};
for (const [name, value] of Object.entries(globals))
  Object.defineProperty(globalThis, name, { value, configurable: true });
// Key checks finish on WebCrypto's own time: count them to know when done.
const subtle = globalThis.crypto.subtle;
const importKey = subtle.importKey.bind(subtle) as (
  ...args: unknown[]
) => Promise<CryptoKey>;
Object.defineProperty(subtle, 'importKey', {
  configurable: true,
  value: (...args: unknown[]) =>
    importKey(...args).finally(() => {
      browser.keyChecks += 1;
    }),
});

const serverKey = (() => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return ecdh.getPublicKey();
})();
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/hook-test',
  options: {
    applicationServerKey: serverKey.buffer.slice(
      serverKey.byteOffset,
      serverKey.byteOffset + serverKey.byteLength,
    ),
  },
  toJSON: () => ({ keys: { p256dh: 'p256dh', auth: 'auth' } }),
  unsubscribe: () => Promise.resolve(true),
};

// The quiet re-sync request: answers come from `answer(n)` for call n.
// The runner compiles to CommonJS and the hook reads `meetingApi` from this
// exports object on every call, so the fake goes there.
const meetingApiExports = createRequire(__filename)('../lib/meeting-api') as {
  meetingApi: unknown;
};
function fakeRequests(answer: (call: number) => Promise<object>) {
  const sent: unknown[] = [];
  const real = meetingApiExports.meetingApi;
  meetingApiExports.meetingApi = (payload: unknown) => {
    sent.push(payload);
    return answer(sent.length);
  };
  return {
    sent,
    restore: () => {
      meetingApiExports.meetingApi = real;
    },
  };
}

const container = {
  nodeType: 1,
  tagName: 'DIV',
  namespaceURI: 'http://www.w3.org/1999/xhtml',
  textContent: '',
  ownerDocument: page,
  addEventListener: () => {},
  removeEventListener: () => {},
};

// One signed-in account that never changes; `rerender()` commits again
// with the same props, like a poll or a parent update.
function mount() {
  const seen = { commits: 0, state: '', rerender: () => {} };
  function App() {
    const [, setTick] = useState(0);
    const push = usePushNotifications({
      ready: true,
      user: 'hookuser',
      session: 1,
      publicKey: serverKey.toString('base64url'),
      save: () => Promise.resolve(null),
      onError: () => {},
    });
    useEffect(() => {
      seen.commits += 1;
      seen.state = push.state;
      seen.rerender = () => setTick((value) => value + 1);
    });
    return null;
  }
  const root = createRoot(container as unknown as Element);
  root.render(createElement(App));
  return { seen, unmount: () => root.unmount() };
}

// Bounded wait; the assertion after it reports what was really seen.
async function until(done: () => boolean) {
  for (let waited = 0; waited < 2000 && !done(); waited += 5)
    await new Promise((resolve) => setTimeout(resolve, 5));
}
async function rerender(seen: { commits: number; rerender: () => void }) {
  const before = seen.commits;
  seen.rerender();
  await until(() => seen.commits > before);
}
function returnToTab() {
  for (const listener of browser.onVisible) listener();
}
function reset(permission: NotificationPermission, present: boolean) {
  browser.permission = permission;
  browser.subscription = present ? subscription : null;
  browser.lookups = 0;
  browser.keyChecks = 0;
}

void test('같은 계정으로 다시 render할 때 거절에서 허용으로 바뀐 권한은 탭 복귀 없이 다시 맞추기를 한 번 보낸다', async () => {
  reset('denied', true);
  const requests = fakeRequests(() => Promise.resolve({}));
  const app = mount();
  try {
    // Two lookups (mount and account) and three key checks (server key and
    // the subscription's key in each lookup) end with the state denied.
    await until(
      () =>
        browser.lookups === 2 &&
        browser.keyChecks === 3 &&
        app.seen.state === 'denied',
    );
    await rerender(app.seen);
    await rerender(app.seen);
    assert.deepEqual(
      {
        state: app.seen.state,
        requests: requests.sent.length,
        lookups: browser.lookups,
      },
      { state: 'denied', requests: 0, lookups: 2 },
    );
    browser.permission = 'granted';
    for (let i = 0; i < 4; i += 1) await rerender(app.seen);
    await until(() => app.seen.state === 'on');
    assert.deepEqual(
      {
        state: app.seen.state,
        requests: requests.sent.length,
        lookups: browser.lookups,
      },
      { state: 'on', requests: 1, lookups: 2 },
    );
    returnToTab();
    await until(() => browser.lookups === 3);
    await rerender(app.seen);
    assert.deepEqual(
      {
        state: app.seen.state,
        requests: requests.sent.length,
        lookups: browser.lookups,
      },
      { state: 'on', requests: 1, lookups: 3 },
    );
  } finally {
    app.unmount();
    requests.restore();
  }
});

void test('탭 복귀로 처음 찾은 구독의 다시 맞추기가 거절되면 같은 복귀에서 다시 보내지 않고 다음 복귀에서 다시 보낸다(즉시·지연 거절)', async () => {
  for (const delay of [null, 20]) {
    reset('granted', false);
    let refused = 0;
    const refuse = () => {
      refused += 1;
      return Promise.reject(new Error('503'));
    };
    const requests = fakeRequests((call) =>
      call > 1
        ? Promise.resolve({})
        : delay === null
          ? refuse()
          : new Promise((resolve) => setTimeout(resolve, delay)).then(refuse),
    );
    const app = mount();
    try {
      await until(
        () =>
          browser.lookups === 2 &&
          browser.keyChecks === 1 &&
          app.seen.state === 'off',
      );
      browser.subscription = subscription;
      returnToTab();
      await until(() => refused === 1);
      for (let i = 0; i < 3; i += 1) await rerender(app.seen);
      await until(() => browser.keyChecks === 2);
      assert.deepEqual(
        {
          delay,
          state: app.seen.state,
          requests: requests.sent.length,
          lookups: browser.lookups,
        },
        { delay, state: 'off', requests: 1, lookups: 3 },
      );
      returnToTab();
      await until(() => app.seen.state === 'on');
      assert.deepEqual(
        {
          delay,
          state: app.seen.state,
          requests: requests.sent.length,
          lookups: browser.lookups,
        },
        { delay, state: 'on', requests: 2, lookups: 4 },
      );
    } finally {
      app.unmount();
      requests.restore();
    }
  }
});
