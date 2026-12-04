import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { meetingApi } from '../lib/meeting-api';
import type { MeetingRequest, MeetingResponse } from '../lib/meeting-contract';
import {
  browserPushDevice,
  createPushRegistration,
  type PushSnapshot,
} from '../lib/push-registration';

type PushSubscribe = Extract<MeetingRequest, { type: 'pushSubscribe' }>;
type PushUnsubscribe = Extract<MeetingRequest, { type: 'pushUnsubscribe' }>;
type Save = <R extends PushSubscribe | PushUnsubscribe>(
  payload: R,
) => Promise<MeetingResponse<R> | null>;

// Server render and hydration: one constant, so React sees no change.
const serverSnapshot: PushSnapshot = { state: 'unknown', working: false };
const getServerSnapshot = () => serverSnapshot;

// Shell around lib/push-registration.ts: passes the account in and renders
// the module's state. The rules and the epoch bookkeeping live there.
export function usePushNotifications({
  ready,
  user,
  publicKey,
  session,
  save,
  onError,
}: {
  ready: boolean;
  user: string;
  publicKey: string | undefined;
  // Changes on every sign-in and sign-out in this tab.
  session: number;
  save: Save;
  onError: (message: string) => void;
}) {
  // `save` is a new function on every render (G6): the module calls the
  // handlers of the latest commit.
  const [{ push, connect }] = useState(() => {
    let handlers = { save, onError };
    const push = createPushRegistration({
      device: browserPushDevice(),
      server: {
        save: (request) => handlers.save(request),
        // Re-sync stays quiet: no button lock, no toast.
        register: (subscription) =>
          meetingApi({ type: 'pushSubscribe', subscription }),
      },
      onError: (message) => handlers.onError(message),
    });
    const connect = (latest: typeof handlers) => {
      handlers = latest;
    };
    return { push, connect };
  });
  useLayoutEffect(() => connect({ save, onError }));
  const { state, working } = useSyncExternalStore(
    push.subscribe,
    () => push.snapshot({ ready, user, session, publicKey }),
    getServerSnapshot,
  );
  useLayoutEffect(() => {
    push.setAccount({ ready, user, session, publicKey });
  }, [push, ready, user, session, publicKey]);
  useEffect(() => push.start(), [push]);

  return {
    state,
    working,
    enable: push.enable,
    disable: push.disable,
    logout: push.logout,
  };
}
