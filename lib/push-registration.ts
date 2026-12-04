import type { MeetingRequest } from './meeting-contract';
import {
  base64UrlDecode,
  base64UrlEncode,
  importReceiverKey,
} from './push-subscription';

// The notification registration of this device (issue #14 T5, #28). The
// first matching row of the state table wins, so the states never overlap.
export type PushState =
  | 'unknown' // signed out or first load
  | 'nokey' // the last signed-in response had no usable pushPublicKey
  | 'unsupported'
  | 'denied'
  | 'preparing' // service worker ready / subscription lookup not finished
  | 'on'
  | 'off';

export const pushOffFailed = '알림을 끄지 못했어요. 다시 시도해 주세요.';

export type PushAccount = {
  ready: boolean;
  user: string;
  // Changes on every sign-in and sign-out in this tab.
  session: number;
  publicKey: string | undefined;
};

export type PushSnapshot = Readonly<{ state: PushState; working: boolean }>;

type PushSubscribe = Extract<MeetingRequest, { type: 'pushSubscribe' }>;
type PushUnsubscribe = Extract<MeetingRequest, { type: 'pushUnsubscribe' }>;

// The browser's PushSubscription passes through as is (G2).
export type DeviceSubscription = Pick<
  PushSubscription,
  'endpoint' | 'toJSON' | 'unsubscribe'
> & { options?: { applicationServerKey: ArrayBuffer | null } };
export type DeviceRegistration = {
  pushManager: {
    getSubscription(): Promise<DeviceSubscription | null>;
    subscribe(options: {
      userVisibleOnly: true;
      applicationServerKey: Uint8Array<ArrayBuffer>;
    }): Promise<DeviceSubscription>;
  };
};
export type PushDevice = {
  supported(): boolean; // serviceWorker, PushManager and Notification
  permission(): NotificationPermission | undefined; // read again every time
  ready(): Promise<DeviceRegistration>; // serviceWorker.ready
  registration(): Promise<DeviceRegistration | undefined>; // for logout
  onVisible(listener: () => void): () => void; // the tab is shown again
};
export type PushServer = {
  // `send`: locks the buttons and shows its own error; null on failure.
  save(request: PushSubscribe | PushUnsubscribe): Promise<object | null>;
  // The quiet re-sync path; rejects on failure.
  register(subscription: PushSubscribe['subscription']): Promise<unknown>;
};

type Device =
  | { ready: false }
  | {
      ready: true;
      registration: DeviceRegistration;
      subscription: DeviceSubscription | null;
      // The verified server key the subscription was made with, or null
      // when the browser does not say (or says something invalid).
      key: string | null;
      // The epoch the lookup started in, and whether it succeeded. A failed
      // lookup keeps no subscription: an old endpoint never comes back.
      epoch: number;
      ok: boolean;
    };

type ServerKey = {
  raw: string;
  // base64url of the verified 65 bytes; null when not a P-256 point.
  canonical: string | null;
  bytes: Uint8Array<ArrayBuffer> | null;
};

// One object per (state, working), so equal snapshots are `===`.
const snapshots = new Map<string, PushSnapshot>();
function snapshotOf(state: PushState, working: boolean): PushSnapshot {
  const key = `${state}|${working}`;
  let found = snapshots.get(key);
  if (!found) snapshots.set(key, (found = { state, working }));
  return found;
}

// Byte-level check: 65 bytes, uncompressed (0x04), a point on P-256. The
// returned spelling is canonical, so equal bytes compare equal.
async function verifiedKey(bytes: Uint8Array<ArrayBuffer> | null) {
  if (!bytes || bytes.length !== 65 || bytes[0] !== 4) return null;
  try {
    await importReceiverKey(bytes);
    return base64UrlEncode(bytes);
  } catch {
    return null;
  }
}

function subscriptionBody(
  subscription: DeviceSubscription,
): PushSubscribe['subscription'] | null {
  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (typeof p256dh !== 'string' || typeof auth !== 'string') return null;
  return { endpoint: subscription.endpoint, keys: { p256dh, auth } };
}

const identityOf = (account: PushAccount) =>
  `${account.user}\n${account.session}`;

// Ownership (#28): every async step remembers
// the epoch it started in and applies its next device call, server call or
// state change only while that epoch is still current. The epoch moves on
// any change of the signed-in account (this tab, another tab seen by a poll,
// signing out), on every sign-in/sign-out here and at logout start.
// Registrations, in-flight and failed re-syncs are keyed by `epoch|endpoint`.
// Only the latest lookup's result counts; it must have succeeded in the
// current epoch before anything is registered or shown as on.
export function createPushRegistration({
  device: api,
  server: remote,
  onError,
}: {
  device: PushDevice;
  server: PushServer;
  onError: (message: string) => void;
}) {
  let account: PushAccount = {
    ready: false,
    user: '',
    session: 0,
    publicKey: undefined,
  };
  let identity: string | null = null;
  let epoch = 0;
  // Counts sign-ins seen here (any source); a logout's background device
  // removal stops if another sign-in came after it started.
  let signIns = 0;
  let device: Device = { ready: false };
  let server: ServerKey | null = null;
  let registered: { epoch: number; endpoint: string } | null = null;
  let working = false;
  let deviceOps = 0;
  // Logouts still waiting for their answer.
  let releasing = 0;
  // Automatic work (re-sync, key-mismatch removal) runs only between
  // start() and its stop.
  let running = false;
  const inflight = new Set<string>();
  const failed = new Set<string>();
  const mismatchTried = new Set<string>();
  // Keys proven by our own subscribe() call (the browser may not report it).
  const knownKeys = new Map<string, string>();
  // The latest lookup started, and the latest one that has finished. Older
  // lookups are superseded: their results and their waiting are ignored.
  let lookupId = 0;
  let settledId = 0;
  // The permission the last committed account was judged with.
  let seenPermission: NotificationPermission | undefined;
  const listeners = new Set<() => void>();

  function stateFor(next: PushAccount): PushState {
    if (!next.ready || !next.user) return 'unknown';
    const serverKey = server && server.raw === next.publicKey ? server : null;
    if (!next.publicKey || (serverKey && !serverKey.canonical)) return 'nokey';
    if (!api.supported()) return 'unsupported';
    if (api.permission() === 'denied') return 'denied';
    // Another account than the last committed one is a new epoch already.
    const fresh = identityOf(next) === identity;
    // The device result speaks for this epoch only once a lookup in it ended.
    const deviceCurrent = fresh && device.ready && device.epoch === epoch;
    if (!deviceCurrent || !serverKey || deviceOps > 0 || lookupId > settledId)
      return 'preparing';
    const subscription = device.ready ? device.subscription : null;
    const deviceKey = device.ready ? device.key : null;
    const matches =
      !!subscription && deviceKey !== null && deviceKey === serverKey.canonical;
    if (
      matches &&
      registered?.epoch === epoch &&
      registered.endpoint === subscription?.endpoint
    )
      return 'on';
    return 'off';
  }

  function changed() {
    for (const listener of listeners) listener();
    if (running) resync();
  }

  // Reads the device's real subscription. Resolves with it when this is
  // still the latest lookup and it succeeded; undefined otherwise.
  async function lookup(retryFailed = false) {
    if (!api.supported()) return undefined;
    const id = ++lookupId;
    const started = epoch;
    changed();
    try {
      const registration = await api.ready();
      let subscription: DeviceSubscription | null = null;
      let ok = true;
      try {
        subscription = await registration.pushManager.getSubscription();
      } catch {
        ok = false;
      }
      let key: string | null = null;
      if (subscription) {
        const own = subscription.options?.applicationServerKey;
        key =
          (own ? await verifiedKey(new Uint8Array(own)) : null) ??
          knownKeys.get(subscription.endpoint) ??
          null;
      }
      if (id !== lookupId) return undefined;
      settledId = id;
      device = {
        ready: true,
        registration,
        subscription,
        key,
        epoch: started,
        ok,
      };
      // A tab return retries failed pairs only after its own lookup
      // succeeded, before the result is judged, so a pair failing again
      // during this return waits for the next one.
      if (retryFailed && ok) failed.clear();
      return ok ? subscription : undefined;
    } catch {
      if (id === lookupId) settledId = id;
      return undefined;
    } finally {
      changed();
    }
  }

  // A native unsubscribe, counted so the state shows "preparing" until it
  // ends; then the real subscription decides. True when it is gone.
  async function removeFromDevice(subscription: DeviceSubscription) {
    deviceOps += 1;
    changed();
    try {
      await subscription.unsubscribe().catch(() => false);
      const found = await lookup();
      return found !== undefined && found?.endpoint !== subscription.endpoint;
    } finally {
      deviceOps -= 1;
      changed();
    }
  }

  // Re-sync: one register per epoch and endpoint, outside `save`.
  function resync() {
    const subscription = device.ready ? device.subscription : null;
    const canonical = server?.raw === account.publicKey && server?.canonical;
    if (stateFor(account) !== 'off' || !subscription || !canonical) return;
    if (working || releasing > 0) return;
    // Only after the latest lookup ended and succeeded in this epoch.
    if (settledId !== lookupId) return;
    if (!device.ready || !device.ok || device.epoch !== epoch) return;
    // A key we could not verify is never treated as a match or a mismatch.
    if (device.key === null) return;
    if (device.key !== canonical) {
      const mark = `${subscription.endpoint}|${canonical}`;
      if (mismatchTried.has(mark)) return;
      mismatchTried.add(mark);
      void removeFromDevice(subscription);
      return;
    }
    const pair = `${epoch}|${subscription.endpoint}`;
    if (inflight.has(pair) || failed.has(pair)) return;
    const body = subscriptionBody(subscription);
    if (!body) return;
    inflight.add(pair);
    const started = epoch;
    const endpoint = subscription.endpoint;
    remote
      .register(body)
      .then(
        () => {
          if (epoch === started) registered = { epoch: started, endpoint };
        },
        () => {
          if (epoch === started) failed.add(pair);
        },
      )
      .finally(() => {
        inflight.delete(pair);
        changed();
      });
  }

  function begin() {
    working = true;
    changed();
  }
  function finish() {
    working = false;
    changed();
  }

  function verify(publicKey: string) {
    const bytes = base64UrlDecode(publicKey);
    void verifiedKey(bytes).then((canonical) => {
      if (account.publicKey !== publicKey) return;
      server = {
        raw: publicKey,
        canonical,
        bytes: canonical ? bytes : null,
      };
      changed();
    });
  }

  return {
    // Called after each commit with that render's account.
    setAccount: (next: PushAccount) => {
      const previous = account;
      const permission = api.permission();
      // Called after every commit: an unchanged account and permission has
      // nothing new to judge. Permission changes outside React (settings).
      if (
        identity !== null &&
        next.ready === previous.ready &&
        next.user === previous.user &&
        next.publicKey === previous.publicKey &&
        next.session === previous.session &&
        permission === seenPermission
      )
        return;
      seenPermission = permission;
      const nextIdentity = identityOf(next);
      if (identity !== null && identity !== nextIdentity) {
        epoch += 1;
        if (next.user) signIns += 1;
      }
      identity = nextIdentity;
      // A copy: a caller reusing one object must not change what we compare.
      account = { ...next };
      if (next.publicKey && next.publicKey !== previous.publicKey)
        verify(next.publicKey);
      // A new account, session or key decides again.
      if (
        (next.ready !== previous.ready ||
          next.user !== previous.user ||
          next.publicKey !== previous.publicKey ||
          next.session !== previous.session) &&
        next.ready &&
        next.user
      )
        void lookup();
      changed();
    },
    // Pure: judges with the given render's account, never stores it.
    snapshot: (next: PushAccount): PushSnapshot =>
      snapshotOf(stateFor(next), working),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: () => {
      running = true;
      void lookup();
      const stopVisible = api.onVisible(() => {
        void lookup(true);
        // The permission is read again on the next snapshot.
        changed();
      });
      return () => {
        running = false;
        stopVisible();
      };
    },
    // Called straight from the click handler: subscribe() must be the first
    // async step so iOS still sees the user gesture.
    enable: () => {
      if (stateFor(account) !== 'off' || working || !device.ready) return;
      // Both sheets' buttons end here; nothing starts during a logout.
      if (releasing > 0) return;
      const serverKey = server?.raw === account.publicKey ? server : null;
      const bytes = serverKey?.bytes;
      const canonical = serverKey?.canonical;
      if (!bytes || !canonical) return;
      begin();
      const { registration } = device;
      const started = epoch;
      let subscribing: Promise<DeviceSubscription>;
      try {
        subscribing = registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: bytes,
        });
      } catch (error) {
        subscribing = Promise.reject(error);
      }
      subscribing
        .then(
          async (created) => {
            knownKeys.set(created.endpoint, canonical);
            // Another account now: leave the device to its own re-sync.
            if (epoch !== started) return void (await lookup());
            const body = subscriptionBody(created);
            const saved = body
              ? await remote.save({ type: 'pushSubscribe', subscription: body })
              : null;
            if (epoch !== started) return void (await lookup());
            if (!saved) {
              failed.add(`${started}|${created.endpoint}`);
              await removeFromDevice(created);
              return;
            }
            device = {
              ready: true,
              registration,
              subscription: created,
              key: canonical,
              epoch: started,
              ok: true,
            };
            registered = { epoch: started, endpoint: created.endpoint };
            changed();
          },
          // A refusal shows on the next snapshot: permission is read live.
          () => {},
        )
        .finally(finish);
    },
    disable: async () => {
      const subscription = device.ready ? device.subscription : null;
      if (stateFor(account) !== 'on' || working || !subscription) return;
      begin();
      const started = epoch;
      try {
        const gone = await removeFromDevice(subscription);
        if (epoch !== started) return;
        if (!gone) {
          // Still subscribed and still registered: say so, allow another try.
          onError(pushOffFailed);
          return;
        }
        registered = null;
        changed();
        await remote.save({
          type: 'pushUnsubscribe',
          endpoint: subscription.endpoint,
        });
      } finally {
        finish();
      }
    },
    // At logout, whatever the state (R2, user decision A): start removing
    // this device's subscription and send the logout at once without
    // waiting for it. Work of the old epoch stops here. The removal's result
    // never reaches the screen, and it stops if another sign-in came after
    // it started. After the answer (either way) the device is read again.
    logout: async <T>(sendLogout: () => Promise<T>): Promise<T> => {
      // Before any account came in, the signed-out one counts as committed,
      // so the first sign-in after this logout is a new sign-in.
      identity ??= identityOf(account);
      epoch += 1;
      registered = null;
      releasing += 1;
      changed();
      const signedIn = signIns;
      const quiet = () => signIns === signedIn;
      void (async () => {
        const found = await api.registration();
        if (!quiet()) return;
        const existing = await found?.pushManager.getSubscription();
        if (!quiet() || !existing) return;
        // Once called, the removal holds this device's re-sync and "on"
        // until it ends; then whoever is signed in reads the real one.
        deviceOps += 1;
        changed();
        try {
          await existing.unsubscribe();
        } finally {
          deviceOps -= 1;
          // The new lookup starts before anyone judges the old result.
          void lookup();
          changed();
        }
      })().catch(() => {});
      try {
        return await sendLogout();
      } finally {
        releasing -= 1;
        void lookup();
      }
    },
  };
}

// The only place that touches browser globals; read when a method is
// called, so creating it during a server render is safe.
export function browserPushDevice(): PushDevice {
  return {
    supported: () =>
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window,
    permission: () =>
      'Notification' in window ? Notification.permission : undefined,
    ready: () => navigator.serviceWorker.ready,
    async registration() {
      if (!('serviceWorker' in navigator)) return undefined;
      const found = await navigator.serviceWorker.getRegistration();
      return found?.pushManager ? found : undefined;
    },
    onVisible(listener) {
      const onChange = () => {
        if (document.visibilityState === 'visible') listener();
      };
      document.addEventListener('visibilitychange', onChange);
      return () => document.removeEventListener('visibilitychange', onChange);
    },
  };
}
