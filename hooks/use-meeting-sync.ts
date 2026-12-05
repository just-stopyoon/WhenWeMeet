import { useCallback, useEffect, useRef, useState } from 'react';
import { meetingApi } from '../lib/meeting-api';
import {
  decideEntry,
  readEntry,
  type RoomEntryDecision,
} from '../lib/room-entry';
import type { Room } from '../lib/meeting';
import type {
  MeetingRequest,
  MeetingResponse,
  MeetingSnapshot,
} from '../lib/meeting-contract';

// Keep callbacks stable so input renders do not restart the initial request
// or polling timer. onRefresh may change with the current view and room.
type MeetingSyncOptions = {
  // The Korean date of the current render (useKoreanToday).
  today: string;
  // entry decides the first URL's kept 모임 링크 against a signed-in list
  // (null when none is kept or signed out); today is the date it used.
  onInitialLoad: (
    snapshot: MeetingSnapshot,
    inviteCode: string | null,
    entry: RoomEntryDecision | null,
    today: string,
  ) => void;
  onRefresh: (snapshot: MeetingSnapshot) => void;
  onPollError: (message: string) => void;
  onSaveStart: () => void;
  onSaveError: (message: string) => void;
};

export type InitialLoadState =
  | { status: 'loading'; retrying: boolean }
  | { status: 'error'; message: string }
  | { status: 'ready' };

type InitialRequest = {
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
};
type InitialLifecycle = {
  mounted: boolean;
  ready: boolean;
  attempt: number;
  invite: string | null | undefined;
  room: string | null;
  request: InitialRequest | null;
};

type SignInRequest = Extract<MeetingRequest, { type: 'login' | 'signup' }>;
type Logout = <T>(sendLogout: () => Promise<T>) => Promise<T>;

export function useMeetingSync({
  today,
  onInitialLoad,
  onRefresh,
  onPollError,
  onSaveStart,
  onSaveError,
}: MeetingSyncOptions) {
  const [initialLoad, setInitialLoad] = useState<InitialLoadState>({
    status: 'loading',
    retrying: false,
  });
  const ready = initialLoad.status === 'ready';
  const [user, setUser] = useState('');
  const [nickname, setNickname] = useState('');
  const [rooms, setRooms] = useState<Room[]>([]);
  // From the last signed-in response (load, poll, login, signup).
  const [pushPublicKey, setPushPublicKey] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  // Resolved when the running save ends (sendAfterSave waits on them).
  const saveWaiters = useRef<(() => void)[]>([]);
  const generation = useRef(0);
  // Bumped on every sign-in and sign-out (push registrations belong to one).
  const [session, setSession] = useState(0);
  const loggingOut = useRef(false);
  // The kept 모임 링크, refilled from the first URL on every initial response
  // so a failed attempt keeps it for the retry; emptied once used.
  const keptEntry = useRef<string | null>(null);
  // The initial load decides with the last commit's date.
  const latestToday = useRef(today);
  useEffect(() => {
    latestToday.current = today;
  });
  const initial = useRef<InitialLifecycle>({
    mounted: false,
    ready: false,
    attempt: 0,
    invite: undefined,
    room: null,
    request: null,
  });

  const replaceSession = useCallback((snapshot: MeetingSnapshot) => {
    setUser(snapshot.user);
    setNickname(snapshot.nickname ?? snapshot.user);
    setRooms(snapshot.rooms);
    setPushPublicKey(
      typeof snapshot.pushPublicKey === 'string'
        ? snapshot.pushPublicKey
        : undefined,
    );
  }, []);
  const clearSession = useCallback(() => {
    setRooms([]);
    setPushPublicKey(undefined);
    setUser('');
    setNickname('');
  }, []);

  // The kept 모임 링크 is used once: decided, dropped, and the URL cleaned.
  const takeEntry = useCallback((snapshot: MeetingSnapshot, day: string) => {
    const roomId = keptEntry.current;
    if (roomId === null) return null;
    const entry = decideEntry(snapshot, roomId, day);
    keptEntry.current = null;
    window.history.replaceState(null, '', '/');
    return entry;
  }, []);

  const refresh = useCallback(async () => {
    const stamp = generation.current;
    const snapshot = await meetingApi();
    if (pending.current || generation.current !== stamp) return;
    replaceSession(snapshot);
    onRefresh(snapshot);
  }, [onRefresh, replaceSession]);

  const loadInitial = useCallback(
    (retrying = false) => {
      const lifecycle = initial.current;
      if (!lifecycle.mounted || lifecycle.ready || lifecycle.request) return;
      // Read once at the first attempt so failures and retries keep it.
      if (lifecycle.invite === undefined) {
        const entry = readEntry(window.location.search);
        lifecycle.invite = entry.invite;
        lifecycle.room = entry.room;
      }
      const attempt = ++lifecycle.attempt;
      const request: InitialRequest = { controller: new AbortController() };
      const isCurrent = () =>
        lifecycle.mounted && lifecycle.attempt === attempt;
      const finish = () => {
        clearTimeout(request.timer);
        if (lifecycle.request === request) lifecycle.request = null;
      };
      request.timer = setTimeout(() => {
        if (!isCurrent()) return;
        // Invalidate before aborting: even a transport that ignores abort is stale.
        lifecycle.attempt++;
        finish();
        request.controller.abort();
        setInitialLoad({
          status: 'error',
          message: '연결이 오래 걸리고 있어요. 다시 시도해 주세요.',
        });
      }, 30_000);
      lifecycle.request = request;
      setInitialLoad({ status: 'loading', retrying });
      void meetingApi(undefined, { signal: request.controller.signal })
        .then((snapshot) => {
          if (!isCurrent()) return;
          if (
            !snapshot ||
            typeof snapshot.user !== 'string' ||
            !Array.isArray(snapshot.rooms) ||
            (snapshot.nickname !== undefined &&
              typeof snapshot.nickname !== 'string')
          )
            throw new Error('Invalid initial snapshot');
          finish();
          replaceSession(snapshot);
          keptEntry.current = lifecycle.room;
          const day = latestToday.current;
          const entry = snapshot.user ? takeEntry(snapshot, day) : null;
          onInitialLoad(snapshot, lifecycle.invite ?? null, entry, day);
          lifecycle.ready = true;
          setInitialLoad({ status: 'ready' });
        })
        .catch(() => {
          if (!isCurrent()) return;
          finish();
          setInitialLoad({
            status: 'error',
            message: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.',
          });
        });
    },
    [onInitialLoad, replaceSession, takeEntry],
  );

  const retryInitialLoad = useCallback(() => loadInitial(true), [loadInitial]);

  useEffect(() => {
    const lifecycle = initial.current;
    lifecycle.mounted = true;
    loadInitial();
    return () => {
      lifecycle.mounted = false;
      lifecycle.attempt++;
      if (lifecycle.request) {
        clearTimeout(lifecycle.request.timer);
        lifecycle.request.controller.abort();
        lifecycle.request = null;
      }
    };
  }, [loadInitial]);

  useEffect(() => {
    if (!ready || !user) return;
    const timer = setInterval(() => {
      if (!pending.current && document.visibilityState === 'visible')
        refresh().catch(() =>
          onPollError('연결이 끊겼어요. 다시 연결되면 자동으로 갱신해요.'),
        );
    }, 4000);
    return () => clearInterval(timer);
  }, [ready, user, refresh, onPollError]);

  async function send<R extends MeetingRequest>(
    payload: R,
  ): Promise<MeetingResponse<R> | null> {
    if (!initial.current.ready || pending.current) return null;
    pending.current = true;
    generation.current++;
    setBusy(true);
    onSaveStart();
    try {
      const data = await meetingApi(payload);
      if ('room' in data) {
        const updated = data.room;
        if (updated)
          setRooms((prev) => [
            ...prev.filter((room) => room.id !== updated.id),
            updated,
          ]);
        else if ('roomId' in payload)
          setRooms((prev) => prev.filter((room) => room.id !== payload.roomId));
      }
      return data;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : '저장하지 못했어요.';
      onSaveError(message);
      return null;
    } finally {
      pending.current = false;
      setBusy(false);
      for (const resume of saveWaiters.current.splice(0)) resume();
    }
  }

  // Like send, but a save already running is waited for instead of refused:
  // the request is sent exactly once, right after it (no other save starts
  // in between, since the wait resumes before any new input is handled).
  async function sendAfterSave<R extends MeetingRequest>(
    payload: R,
  ): Promise<MeetingResponse<R> | null> {
    while (pending.current)
      await new Promise<void>((resume) => saveWaiters.current.push(resume));
    return send(payload);
  }

  // Login or signup. null: the request failed and nothing changed. On
  // success the caller clears the PIN first, then calls takeEntry: the kept
  // 모임 링크 decided with this render's date (null when none).
  async function signIn(request: SignInRequest) {
    const data = await send(request);
    if (!data) return null;
    replaceSession(data);
    setSession((value) => value + 1);
    return {
      user: data.user,
      takeEntry: () => (data.user ? takeEntry(data, today) : null),
    };
  }

  // logout is the push seam: it starts removing this device's registration
  // and sends the logout at once. false: already running, or it failed.
  async function signOut(logout: Logout) {
    if (loggingOut.current) return false;
    loggingOut.current = true;
    try {
      // A save already running finishes first; logout is sent exactly once.
      const done = await logout(() => sendAfterSave({ type: 'logout' }));
      if (!done) return false;
    } finally {
      loggingOut.current = false;
    }
    setSession((value) => value + 1);
    clearSession();
    return true;
  }

  return {
    ready,
    initialLoad,
    retryInitialLoad,
    user,
    nickname,
    rooms,
    pushPublicKey,
    busy,
    send,
    signIn,
    signOut,
    session,
  };
}
