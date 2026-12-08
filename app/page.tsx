'use client';
import Image from 'next/image';
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
} from 'react';
import {
  ArrowLeft,
  CalendarDays,
  Users,
  Check,
  MoreHorizontal,
} from 'lucide-react';
import {
  addDays,
  memberLabel,
  type Room,
  type TimeOfDay,
} from '../lib/meeting';
import {
  dateCandidateView,
  reconcileRegionVoteDraft,
  regionVoteContext,
  type RegionVoteDraft,
} from '../lib/meeting-view';
import {
  addRegionError,
  createRoomError,
  isEnded,
  linkUrlError,
  regionVoteError,
} from '../lib/room-rules';
import type { RoomEntryDecision } from '../lib/room-entry';
import { useKoreanToday } from '../hooks/use-korean-today';
import { useMeetingSync } from '../hooks/use-meeting-sync';
import { usePushNotifications } from '../hooks/use-push-notifications';
import type { MeetingSnapshot } from '../lib/meeting-contract';
import type { View, Sheet } from '../components/meeting/types';
import { HomeView } from '../components/meeting/home-view';
import { LoginView } from '../components/meeting/login-view';
import { ConnectionView } from '../components/meeting/connection-view';
import { CreateView } from '../components/meeting/create-view';
import { JoinView } from '../components/meeting/join-view';
import { RoomView } from '../components/meeting/room-view';
import { ScheduleView } from '../components/meeting/schedule-view';
import { DateView } from '../components/meeting/date-view';
import { ConfirmView } from '../components/meeting/confirm-view';
import { RegionView } from '../components/meeting/region-view';
import { TieView } from '../components/meeting/tie-view';
import { FinalView } from '../components/meeting/final-view';
import { MeetingSheets } from '../components/meeting/meeting-sheets';

// "나중에" on the post-create/join notification sheet: a per-device
// convenience record only (never sent to the server). Storage may throw.
const pushPromptKey = 'wwm-push-prompt-later';
function pushPromptDismissed() {
  try {
    return window.localStorage.getItem(pushPromptKey) === '1';
  } catch {
    return false;
  }
}
function dismissPushPrompt() {
  try {
    window.localStorage.setItem(pushPromptKey, '1');
  } catch {
    // The sheet still closes; it may ask again on this device.
  }
}

export default function Home() {
  const [signup, setSignup] = useState(false);
  const [accountId, setAccountId] = useState('');
  const today = useKoreanToday();
  const [view, changeView] = useState<View>('home'),
    [active, setActive] = useState('demo');
  const [sheet, changeSheet] = useState<Sheet>(null),
    [toast, setToast] = useState(''),
    [error, setError] = useState(''),
    [input, setInput] = useState(''),
    [nick, setNick] = useState(''),
    [pin, setPin] = useState(''),
    [pinVisible, setPinVisible] = useState(false),
    [sheetPinVisible, setSheetPinVisible] = useState(false),
    [deleting, setDeleting] = useState(false);
  // A second submit while the first deletion runs is ignored (C3).
  const deletingRef = useRef(false);
  // §4 (corrected after review): the account on screen when the 회원 탈퇴
  // sheet opened; the sheet only ever deletes this account.
  const [deleteOwner, setDeleteOwner] = useState('');
  const [name, setName] = useState(''),
    [start, setStart] = useState(today),
    [end, setEnd] = useState(addDays(today, 13)),
    [size, setSize] = useState(5),
    [mode, setMode] = useState<'all' | 'most'>('all'),
    [times, setTimes] = useState<TimeOfDay[]>(['점심', '저녁']),
    [code, setCode] = useState('');
  const [chosen, setChosen] = useState(today),
    [month, setMonth] = useState(today.slice(0, 7)),
    [selected, setSelected] = useState<string[]>([]),
    [regionDraft, setRegionDraft] = useState<RegionVoteDraft>({
      context: '',
      choices: [],
    }),
    [customDate, setCustomDate] = useState('');
  const [expandedDateContext, setExpandedDateContext] = useState('');
  const [previousRoomContext, setPreviousRoomContext] = useState('');
  const [category, setCategory] = useState<'food' | 'cafe'>('food'),
    [linkName, setLinkName] = useState('');
  const [editingSchedule, setEditingSchedule] = useState(false);
  // The room whose create/join just succeeded, until the push sheet decides.
  const [pushPromptRoom, setPushPromptRoom] = useState('');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const sheetInputRef = useRef<HTMLInputElement>(null);
  const appRef = useRef<HTMLDivElement>(null);
  const sheetWasOpen = useRef(false);
  // Bumped whenever the open sheet changes: a deletion whose sheet was
  // closed or switched meanwhile reports in a toast instead (C4·C5).
  const sheetRun = useRef(0);
  const lastSheet = useRef<Sheet>(null);
  // Read and written while handling responses, not during render: overlapping
  // polls can carry an old onRefresh, so only the first anonymous answer of a
  // signed-in session resets the login form (#34 G7).
  const signedIn = useRef(false);
  const sheetOrigin = useRef<{
    trigger: HTMLButtonElement | undefined;
    context: string;
  } | null>(null);
  // Setters only, so the initial callback and clicks share it; day is the
  // date the caller decided with (the selected date and month follow it).
  const openRoomAt = useCallback((r: Room, as: string, day: string) => {
    setEditingSchedule(false);
    setActive(r.id);
    setSelected(r.responses[as] || []);
    setRegionDraft(
      reconcileRegionVoteDraft({ context: '', choices: [] }, r, as),
    );
    setExpandedDateContext('');
    setChosen(r.start < day ? day : r.start);
    setMonth((r.start < day ? day : r.start).slice(0, 7));
    setError('');
    changeView('room');
  }, []);
  // Back to the first login screen after a signed-in session ends (#34 G1).
  const resetLoginForm = useCallback(() => {
    setSignup(false);
    setAccountId('');
    setNick('');
    setPin('');
    setPinVisible(false);
    setError('');
    setCode('');
  }, []);
  const onInitialLoad = useCallback(
    (
      snapshot: MeetingSnapshot,
      invite: string | null,
      entry: RoomEntryDecision | null,
      day: string,
    ) => {
      if (invite) setCode(invite.toUpperCase());
      if (snapshot.user) signedIn.current = true;
      changeView(snapshot.user ? (invite ? 'join' : 'home') : 'login');
      if (!entry) return;
      if ('open' in entry) openRoomAt(entry.open, snapshot.user, day);
      else {
        setError('');
        changeView('home');
        setToast('종료되었거나 더 이상 참여 중인 모임이 아니에요.');
      }
    },
    [openRoomAt],
  );
  const onRefresh = useCallback(
    (snapshot: MeetingSnapshot) => {
      if (view === 'room' && !snapshot.rooms.some((r) => r.id === active)) {
        changeView('home');
        changeSheet(null);
        setToast('종료되었거나 더 이상 참여 중인 모임이 아니에요.');
      }
      if (!snapshot.user) {
        // Only the contract's anonymous value ends the session; a poll answer
        // missing user (or malformed) keeps the drafts (#34 review Spec 4).
        if (snapshot.user === '' && signedIn.current) {
          signedIn.current = false;
          resetLoginForm();
        }
        changeView('login');
        // The sheet goes with what was typed in it (a PIN included).
        setInput('');
        setSheetPinVisible(false);
        changeSheet(null);
      }
    },
    [view, active, resetLoginForm],
  );
  const onPollError = useCallback((message: string) => setToast(message), []);
  const onSaveStart = useCallback(() => setError(''), []);
  const onSaveError = useCallback((message: string) => {
    setError(message);
    setToast(message);
  }, []);
  const {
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
    deleteAccount,
    session,
  } = useMeetingSync({
    today,
    onInitialLoad,
    onRefresh,
    onPollError,
    onSaveStart,
    onSaveError,
  });
  const push = usePushNotifications({
    ready: initialLoad.status === 'ready',
    user,
    publicKey: pushPublicKey,
    session,
    save: send,
    onError: setToast,
  });
  const sheetContext = JSON.stringify([
    user,
    view,
    view === 'room' ? active : null,
  ]);
  const recoveringConnection = useRef(false);
  useLayoutEffect(() => {
    if (initialLoad.status === 'error') recoveringConnection.current = true;
    else if (initialLoad.status === 'ready' && recoveringConnection.current) {
      recoveringConnection.current = false;
      appRef.current
        ?.querySelector<HTMLElement>('main h1')
        ?.focus({ preventScroll: true });
    }
  }, [initialLoad.status]);
  function setView(v: View) {
    setError('');
    changeView(v);
  }
  function setSheet(v: Sheet, trigger?: HTMLButtonElement) {
    if (v && !sheet) sheetOrigin.current = { trigger, context: sheetContext };
    if (v === 'deleteAccount') setDeleteOwner(user);
    setInput('');
    setSheetPinVisible(false);
    setError('');
    changeSheet(v);
  }
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(''), 2800);
      return () => clearTimeout(t);
    }
  }, [toast]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [view]);
  const sheetOpen = sheet !== null;
  useLayoutEffect(() => {
    if (!sheetOpen) return;
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = old;
    };
  }, [sheetOpen]);
  useLayoutEffect(() => {
    const previous = lastSheet.current;
    if (previous !== sheet) {
      lastSheet.current = sheet;
      sheetRun.current++;
    }
    if (sheet) {
      sheetWasOpen.current = true;
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (!dialog.open) {
        dialog.showModal();
        // React's mount-time autoFocus runs while the dialog is still hidden.
        sheetInputRef.current?.focus({ preventScroll: true });
      }
      // Back from 회원 탈퇴 to "내 계정": the row that opened it.
      if (sheet === 'settings' && previous === 'deleteAccount')
        dialog
          .querySelector<HTMLButtonElement>('.menu-row.danger')
          ?.focus({ preventScroll: true });
      // An internal sheet switch can remove the focused control.
      if (!dialog.contains(document.activeElement))
        dialog
          .querySelector<HTMLButtonElement>('.sheet-close')
          ?.focus({ preventScroll: true });
      return;
    }
    // Restore only after an actual close commit, never in effect cleanup.
    if (!sheetWasOpen.current) return;
    sheetWasOpen.current = false;
    const origin = sheetOrigin.current;
    sheetOrigin.current = null;
    const trigger = origin?.trigger;
    if (
      origin?.context === sheetContext &&
      trigger?.isConnected &&
      !trigger.matches(':disabled, [aria-disabled="true"]') &&
      trigger.getClientRects().length > 0 &&
      getComputedStyle(trigger).visibility === 'visible'
    ) {
      trigger.focus({ preventScroll: true });
      if (document.activeElement === trigger) return;
    }
    const heading = appRef.current?.querySelector<HTMLElement>('main h1');
    heading?.focus({ preventScroll: true });
    if (!heading || document.activeElement !== heading)
      appRef.current?.focus({ preventScroll: true });
  }, [sheet, sheetContext]);
  // G11: a deletion that ends the session lands on the login heading, also
  // when its sheet was closed before the answer (no sheet close to follow).
  const headingAfterDeletion = useRef(false);
  useLayoutEffect(() => {
    if (view !== 'login' || !headingAfterDeletion.current) return;
    headingAfterDeletion.current = false;
    appRef.current
      ?.querySelector<HTMLElement>('main h1')
      ?.focus({ preventScroll: true });
  }, [view]);
  const room = rooms.find((r) => r.id === active),
    host = room?.host === user;
  const showScheduleResults =
    !!room && user in room.responses && !editingSchedule;
  const nextRegionDraft = room
    ? reconcileRegionVoteDraft(regionDraft, room, user)
    : regionDraft;
  const regionVotes = room ? nextRegionDraft.choices : [];
  const roomContext = JSON.stringify([room?.id, room?.regionRevision ?? 0]);
  const dateContext = JSON.stringify([roomContext, today]);
  const dateCandidates = room
    ? dateCandidateView(room, today, expandedDateContext === dateContext)
    : null;
  if (nextRegionDraft !== regionDraft) setRegionDraft(nextRegionDraft);
  if (roomContext !== previousRoomContext) {
    setPreviousRoomContext(roomContext);
    // Only room sheets follow the room: 내 계정, 회원 탈퇴 and the 모임 만들기
    // 확인 sheet keep their input when a list update changes the last opened room.
    if (
      view === 'room' ||
      (sheet !== 'settings' &&
        sheet !== 'deleteAccount' &&
        sheet !== 'createConfirm')
    )
      changeSheet(null);
    setCustomDate('');
    setExpandedDateContext('');
  }
  // After a create/join success: once, only when off or unsupported, only on
  // that room's screen, and never after "나중에" on this device. While the
  // device is still preparing, or another sheet is open, wait (decided once,
  // after both). Runs after the room switch above so its sheet reset does
  // not close this sheet.
  if (pushPromptRoom) {
    if (view !== 'room' || active !== pushPromptRoom) setPushPromptRoom('');
    else if (push.state !== 'preparing' && !sheet) {
      setPushPromptRoom('');
      if (
        (push.state === 'off' || push.state === 'unsupported') &&
        !pushPromptDismissed()
      )
        changeSheet('push');
    }
  }
  // An open prompt closes once the state has no prompt (e.g. a re-sync made
  // it on, or the key went missing); focus then follows the closing rule.
  // ("preparing" is a lookup still running: the decision waits, it does not
  // close the sheet.)
  if (
    sheet === 'push' &&
    push.state !== 'off' &&
    push.state !== 'unsupported' &&
    push.state !== 'preparing'
  )
    changeSheet(null);
  // Another account (or none) on screen: the 회원 탈퇴 sheet drops its PIN
  // and visibility and closes without a request.
  if (sheet === 'deleteAccount' && user !== deleteOwner) {
    setInput('');
    setSheetPinVisible(false);
    setError('');
    changeSheet(null);
    if (user) setToast('로그인한 계정이 바뀌었어요. 다시 확인해 주세요.');
  }
  function setRegionVotes(choices: string[]) {
    if (room)
      setRegionDraft({ context: regionVoteContext(room, user), choices });
  }
  const expired = (r: Room) => isEnded(r, today);
  const notify = (s: string) => setToast(s);
  function openRoom(r: Room, as = user) {
    openRoomAt(r, as, today);
  }
  useEffect(() => {
    // Registration never asks for notification permission.
    if ('serviceWorker' in navigator)
      navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);
  async function login() {
    const result = await signIn(
      signup
        ? { type: 'signup', name: accountId.trim(), nickname: nick.trim(), pin }
        : { type: 'login', name: accountId.trim(), pin },
    );
    if (!result) return;
    signedIn.current = true;
    setPin('');
    setPinVisible(false);
    // A kept 모임 링크 decides; without one the existing rule stands.
    const entry = result.takeEntry();
    if (!entry) setView(code ? 'join' : 'home');
    else if ('open' in entry) openRoomAt(entry.open, result.user, today);
    else {
      setView('home');
      setToast('종료되었거나 더 이상 참여 중인 모임이 아니에요.');
    }
  }
  const createDraft = { title: name.trim(), start, end, size, mode, times };
  // Q8: the server's own check first; only a valid draft opens the 확인 sheet.
  function confirmCreate() {
    // The CTA keeps focus while the create request runs; keys must not reopen.
    if (busy) return;
    const invalid = createRoomError(createDraft, today);
    if (invalid) return setError(invalid);
    // The create screen's only `.bottom-action` button is its CTA (shared CTA
    // stays unchanged, so the trigger is found here).
    setSheet(
      'createConfirm',
      appRef.current?.querySelector<HTMLButtonElement>(
        '.bottom-action button',
      ) ?? undefined,
    );
  }
  async function create() {
    // Q7: the sheet closes first; a failure shows under the form.
    setSheet(null);
    const data = await send({ type: 'create', ...createDraft });
    if (data) {
      openRoom(data.room);
      setPushPromptRoom(data.room.id);
      setName('');
      notify('모임을 만들었어요. 친구들을 초대해 보세요.');
    }
  }
  async function join() {
    const data = await send({ type: 'join', code: code.trim().toUpperCase() });
    if (data) {
      openRoom(data.room);
      setPushPromptRoom(data.room.id);
      window.history.replaceState(null, '', '/');
    }
  }
  async function submit() {
    if (!room) return;
    if (await send({ type: 'schedule', roomId: room.id, slots: selected })) {
      setEditingSchedule(false);
      notify('가능한 일정을 제출했어요.');
    }
  }
  async function confirmDate(slot: string, manual = false) {
    if (!room || !host) return;
    if (!(await send({ type: 'date', roomId: room.id, slot, manual }))) return;
    setRegionVotes([]);
    notify(
      manual
        ? '참석 여부를 다시 확인해 주세요.'
        : '날짜가 정해졌어요! 이제 지역을 골라 주세요.',
    );
  }
  async function reopenDate() {
    if (!room || !host) return;
    if (
      !window.confirm(
        '날짜를 다시 선택할까요? 기존 가능 일정과 지역 후보는 유지되고, 참석 확인과 지역 투표는 초기화돼요.',
      )
    )
      return;
    if (await send({ type: 'reopenDate', roomId: room.id }))
      notify('날짜를 다시 선택해 주세요.');
  }
  async function removeMember(n: string) {
    if (!room) return;
    if (
      !window.confirm(
        n === user
          ? '모임에서 나갈까요? 제출한 표는 삭제돼요.'
          : `${memberLabel(room, n)}님을 내보내고 표를 삭제할까요?`,
      )
    )
      return;
    if (!(await send({ type: 'remove', roomId: room.id, member: n }))) return;
    if (n === user) {
      setView('home');
      setSheet(null);
    }
    notify('멤버와 표를 정리했어요. 목표 인원은 유지돼요.');
  }
  async function share(text: string) {
    try {
      if (navigator.share)
        await navigator.share({ title: '언제 만날래', text });
      else {
        await navigator.clipboard.writeText(text);
        notify('클립보드에 복사했어요.');
      }
    } catch {
      notify('공유를 취소했거나 지원하지 않는 환경이에요.');
    }
  }
  async function confirmAttendance(value: boolean) {
    if (!room) return;
    if (
      await send({
        type: 'confirm',
        roomId: room.id,
        value,
        regionRevision: room.regionRevision ?? 0,
      })
    )
      notify('참석 여부를 제출했어요.');
  }
  async function vote() {
    if (!room || regionVoteError(room, user, regionVotes) !== undefined) return;
    if (
      await send({
        type: 'vote',
        roomId: room.id,
        choices: regionVotes,
        round: room.round,
        regionRevision: room.regionRevision ?? 0,
      })
    )
      notify('지역 투표를 제출했어요.');
  }
  async function runoff() {
    if (room) await send({ type: 'runoff', roomId: room.id });
  }
  async function random() {
    if (room && (await send({ type: 'random', roomId: room.id })))
      notify('만날 지역이 정해졌어요!');
  }
  async function deleteLink(id: string) {
    if (room) await send({ type: 'deleteLink', roomId: room.id, id });
  }
  async function copyInvite() {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(
        window.location.origin + '/?join=' + room.code,
      );
      notify('초대 링크를 복사했어요.');
    } catch {
      notify('코드를 직접 선택해 복사해 주세요.');
    }
  }
  async function addRegion() {
    if (!room) return;
    const error = addRegionError(room, input);
    if (error) return setError(error);
    if (await send({ type: 'region', roomId: room.id, name: input.trim() }))
      setSheet(null);
  }
  async function addLink() {
    if (!room) return;
    const error = linkUrlError(room, input, category);
    if (error) return setError(error);
    if (
      !(await send({
        type: 'addLink',
        roomId: room.id,
        url: new URL(input).href,
        name: linkName.trim(),
        category,
      }))
    )
      return;
    setSheet(null);
    setLinkName('');
    notify('링크를 추가했어요.');
  }
  async function transfer(member: string) {
    if (!room || !(await send({ type: 'transfer', roomId: room.id, member })))
      return;
    setSheet(null);
    notify(`${memberLabel(room, member)}님에게 방장을 넘겼어요.`);
  }
  async function closeRoom() {
    if (!room || !window.confirm('모임을 종료할까요?')) return;
    if (!(await send({ type: 'close', roomId: room.id }))) return;
    setSheet(null);
    setView('home');
  }
  async function logout() {
    if (!(await signOut(push.logout))) return;
    signedIn.current = false;
    resetLoginForm();
    setView('login');
    setSheet(null);
  }
  async function submitDeleteAccount() {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    const run = sheetRun.current;
    const stillOpen = () => sheetRun.current === run;
    let result;
    try {
      result = await deleteAccount(
        { type: 'deleteAccount', account: deleteOwner, pin: input },
        stillOpen,
        push.logout,
      );
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
    // C11: another account is on screen, so the check above has already
    // dropped this sheet and its PIN; whatever is open now is left alone.
    if (result === 'skipped' || result === 'other') return;
    if (result === 'changed') {
      setSheet(null);
      setToast('로그인한 계정이 바뀌었어요. 다시 확인해 주세요.');
      return;
    }
    if (typeof result === 'object') {
      if (!stillOpen()) return setToast(result.error);
      setError(result.error);
      sheetInputRef.current?.focus({ preventScroll: true });
      return;
    }
    signedIn.current = false;
    resetLoginForm();
    headingAfterDeletion.current = true;
    setView('login');
    setSheet(null);
    setToast(
      result === 'deleted'
        ? '탈퇴했어요.'
        : result === 'signedOut'
          ? '다시 로그인해 주세요.'
          : '탈퇴 결과를 확인하지 못했어요. 다시 로그인해 확인해 주세요.',
    );
  }
  const mine = rooms.filter((r) => r.members.includes(user) && !expired(r));
  if (initialLoad.status !== 'ready')
    return <ConnectionView state={initialLoad} onRetry={retryInitialLoad} />;
  return (
    <>
      <aside className="desktop-note">
        <div className="brand-icon">
          <CalendarDays size={26} />
        </div>
        <b>언제 만날래</b>
        <p>
          날짜부터 장소까지,
          <br />
          우리 약속을 한곳에서.
        </p>
        <span>함께 정하는 우리 약속</span>
        <small>
          친구들과 같은 모임을 공유해요.
          <br />
          초대 링크로 함께 참여하세요.
        </small>
      </aside>
      <div
        ref={appRef}
        tabIndex={-1}
        className={'app-shell' + (busy ? ' is-saving' : '')}
        aria-busy={busy}
      >
        {busy && <output className="sync-status">저장하고 있어요…</output>}
        <header>
          <button
            className="icon-button"
            aria-label="내 모임으로"
            onClick={() => setView(user ? 'home' : 'login')}
          >
            {view === 'home' || view === 'login' ? (
              <span className="brand-mini">
                <Image
                  unoptimized
                  src="/app-logo.png"
                  alt=""
                  width={34}
                  height={34}
                />
              </span>
            ) : (
              <ArrowLeft size={23} />
            )}
          </button>
          <b>
            {view === 'room'
              ? room?.title
              : view === 'create'
                ? '새 모임'
                : view === 'join'
                  ? '모임 참가'
                  : '언제 만날래'}
          </b>
          <button
            className="icon-button"
            aria-label="설정"
            onClick={(event) =>
              user
                ? setSheet('settings', event.currentTarget)
                : notify('로그인하거나 회원가입해 주세요.')
            }
          >
            {view === 'room' ? (
              <MoreHorizontal />
            ) : (
              <span className="profile-dot">
                {user ? nickname[0] : <Users size={17} />}
              </span>
            )}
          </button>
        </header>
        {view === 'home' && (
          <HomeView
            user={nickname}
            today={today}
            rooms={mine}
            onOpenRoom={openRoom}
            onJoin={() => setView('join')}
            onCreate={() => setView('create')}
          />
        )}
        {view === 'login' && (
          <LoginView
            signup={signup}
            accountId={accountId}
            busy={busy}
            onIdChange={setAccountId}
            onModeChange={() => {
              setSignup(!signup);
              setPin('');
              setPinVisible(false);
              setError('');
            }}
            nick={nick}
            pin={pin}
            pinVisible={pinVisible}
            onPinVisibleChange={setPinVisible}
            error={error}
            onNickChange={setNick}
            onPinChange={setPin}
            onSubmit={login}
          />
        )}
        {view === 'create' && (
          <CreateView
            name={name}
            start={start}
            end={end}
            size={size}
            mode={mode}
            times={times}
            today={today}
            error={error}
            onNameChange={setName}
            onStartChange={setStart}
            onEndChange={setEnd}
            onSizeChange={setSize}
            onModeChange={setMode}
            onTimesChange={setTimes}
            onSubmit={confirmCreate}
          />
        )}
        {view === 'join' && (
          <JoinView
            code={code}
            error={error}
            onCodeChange={setCode}
            onSubmit={join}
          />
        )}
        {view === 'room' && room && (
          <RoomView
            room={room}
            user={user}
            host={host}
            busy={busy}
            expired={expired(room)}
            onHome={() => setView('home')}
            onReopenDate={reopenDate}
          >
            {room.stage === 'schedule' && (
              <ScheduleView
                room={room}
                user={user}
                today={today}
                month={month}
                chosen={chosen}
                selected={selected}
                showScheduleResults={showScheduleResults}
                onMonthChange={setMonth}
                onChosenChange={setChosen}
                onSelectedChange={setSelected}
                onEditSchedule={() => {
                  setSelected(room.responses[user] || []);
                  setEditingSchedule(true);
                }}
                onSubmit={submit}
                onOpenSheet={setSheet}
              />
            )}
            {room.stage === 'date' && dateCandidates && (
              <DateView
                room={room}
                host={host}
                today={today}
                dateCandidates={dateCandidates}
                customDate={customDate}
                onCustomDateChange={setCustomDate}
                onShowMore={() => setExpandedDateContext(dateContext)}
                onConfirmDate={confirmDate}
              />
            )}
            {room.stage === 'confirm' && (
              <ConfirmView
                room={room}
                user={user}
                host={host}
                busy={busy}
                onConfirm={confirmAttendance}
                onReopenDate={reopenDate}
              />
            )}
            {room.stage === 'region' && (
              <RegionView
                room={room}
                user={user}
                regionVotes={regionVotes}
                validVote={
                  regionVoteError(room, user, regionVotes) === undefined
                }
                onVotesChange={setRegionVotes}
                onVote={vote}
                onOpenSheet={setSheet}
              />
            )}
            {room.stage === 'tie' && (
              <TieView
                room={room}
                host={host}
                onRunoff={runoff}
                onRandom={random}
              />
            )}
            {room.stage === 'final' && (
              <FinalView
                room={room}
                user={user}
                host={host}
                category={category}
                onCategoryChange={setCategory}
                onDeleteLink={deleteLink}
                onShare={share}
                onOpenSheet={setSheet}
              />
            )}
          </RoomView>
        )}
        {toast && (
          <output className="toast">
            <Check size={17} />
            {toast}
          </output>
        )}
        <MeetingSheets
          sheet={sheet}
          room={room}
          view={view}
          user={user}
          nickname={nickname}
          host={host}
          chosen={chosen}
          input={input}
          linkName={linkName}
          error={error}
          dialogRef={dialogRef}
          inputRef={sheetInputRef}
          onOpenSheet={setSheet}
          onInputChange={setInput}
          onLinkNameChange={setLinkName}
          onAddRegion={addRegion}
          onAddLink={addLink}
          onTransfer={transfer}
          onRemoveMember={removeMember}
          onCloseRoom={closeRoom}
          onLogout={logout}
          onCopyInvite={copyInvite}
          pushState={push.state}
          pushWorking={push.working}
          onPushEnable={push.enable}
          onPushDisable={push.disable}
          onPushLater={() => {
            dismissPushPrompt();
            setSheet(null);
          }}
          rooms={mine}
          pinVisible={sheetPinVisible}
          onPinVisibleChange={setSheetPinVisible}
          deleting={deleting}
          onDeleteAccount={submitDeleteAccount}
          createDraft={createDraft}
          onCreateConfirm={create}
        />
      </div>
    </>
  );
}
