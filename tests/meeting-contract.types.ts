import type { Room } from '../lib/meeting';
import type {
  MeetingError,
  MeetingRequest,
  MeetingResponse,
  MeetingSnapshot,
  RoomRequest,
} from '../lib/meeting-contract';

// Compile-only checks: an accidentally widened contract must fail typecheck.
// These do not suppress compiler errors or replace malformed-input HTTP tests.
type Assignable<Source, Target> = [Source] extends [Target] ? true : false;
type Not<Value extends boolean> = Value extends true ? false : true;
type Assert<Value extends true> = Value;
type RequestOf<Type extends MeetingRequest['type']> = Extract<
  MeetingRequest,
  { type: Type }
>;

type CreateBase = {
  type: 'create';
  title: string;
  start: string;
  end: string;
  size: number;
  mode: 'all';
};
type CreateWith<Extra> = CreateBase & Extra;

export type RequestContractChecks = [
  Assert<
    Assignable<
      { type: 'schedule'; roomId: string; slots: readonly ['2026-10-05|점심'] },
      MeetingRequest
    >
  >,
  Assert<
    Assignable<
      {
        type: 'vote';
        roomId: string;
        choices: readonly ['연남'];
        round: number;
      },
      MeetingRequest
    >
  >,
  Assert<
    Assignable<{ type: 'confirm'; roomId: string; value: true }, MeetingRequest>
  >,
  Assert<
    Assignable<
      { type: 'confirm'; roomId: string; value: false; regionRevision: null },
      MeetingRequest
    >
  >,
  Assert<
    Assignable<{ type: 'date'; roomId: string; slot: string }, MeetingRequest>
  >,
  Assert<Not<Assignable<{ type: 'unsupported' }, MeetingRequest>>>,
  Assert<Not<Assignable<{ type: 'close' }, MeetingRequest>>>,
  Assert<
    Not<
      Assignable<
        { type: 'confirm'; roomId: string; value: 'true' },
        MeetingRequest
      >
    >
  >,
  Assert<
    Not<
      Assignable<
        { type: 'vote'; roomId: string; choices: readonly string[] },
        MeetingRequest
      >
    >
  >,
  Assert<
    Not<
      Assignable<
        { type: 'schedule'; roomId: string; slots: string },
        MeetingRequest
      >
    >
  >,
  Assert<
    Not<
      Assignable<
        { type: 'date'; roomId: string; slot: string; manual: 'true' },
        MeetingRequest
      >
    >
  >,
  Assert<
    Not<
      Assignable<
        {
          type: 'addLink';
          roomId: string;
          url: string;
          name: string;
          category: 'other';
        },
        MeetingRequest
      >
    >
  >,
  Assert<
    Not<
      Assignable<
        { type: 'addLink'; roomId: string; url: string; category: 'food' },
        MeetingRequest
      >
    >
  >,
  Assert<Assignable<RequestOf<'create'>, RoomRequest>>,
  // Issue #42: times is optional and only takes the three time-of-day names.
  Assert<Assignable<CreateBase, MeetingRequest>>,
  Assert<Assignable<CreateWith<{ times: ['아침', '저녁'] }>, MeetingRequest>>,
  Assert<Not<Assignable<CreateWith<{ times: ['새벽'] }>, MeetingRequest>>>,
  Assert<Not<Assignable<CreateWith<{ times: '아침' }>, MeetingRequest>>>,
  Assert<Assignable<RequestOf<'join'>, RoomRequest>>,
  Assert<Not<Assignable<RequestOf<'login'>, RoomRequest>>>,
  Assert<Not<Assignable<RequestOf<'logout'>, RoomRequest>>>,
  Assert<
    Assignable<
      {
        type: 'pushSubscribe';
        subscription: {
          endpoint: string;
          keys: { p256dh: string; auth: string };
        };
      },
      MeetingRequest
    >
  >,
  Assert<
    Not<
      Assignable<
        { type: 'pushSubscribe'; subscription: { endpoint: string } },
        MeetingRequest
      >
    >
  >,
  Assert<
    Assignable<{ type: 'pushUnsubscribe'; endpoint: string }, MeetingRequest>
  >,
  Assert<Not<Assignable<{ type: 'pushUnsubscribe' }, MeetingRequest>>>,
  Assert<Not<Assignable<RequestOf<'pushSubscribe'>, RoomRequest>>>,
  Assert<Not<Assignable<RequestOf<'pushUnsubscribe'>, RoomRequest>>>,
  Assert<
    Assignable<
      { type: 'deleteAccount'; account: string; pin: string },
      MeetingRequest
    >
  >,
  Assert<
    Not<Assignable<{ type: 'deleteAccount'; pin: string }, MeetingRequest>>
  >,
  Assert<
    Not<Assignable<{ type: 'deleteAccount'; account: string }, MeetingRequest>>
  >,
  Assert<
    Not<
      Assignable<
        { type: 'deleteAccount'; account: string; pin: number },
        MeetingRequest
      >
    >
  >,
  Assert<Not<Assignable<RequestOf<'deleteAccount'>, RoomRequest>>>,
];

export type ResponseContractChecks = [
  Assert<Assignable<MeetingResponse<RequestOf<'login'>>, MeetingSnapshot>>,
  Assert<
    Assignable<MeetingResponse<RequestOf<'logout'>>, Record<string, never>>
  >,
  Assert<Assignable<{ room: null }, MeetingResponse<RequestOf<'remove'>>>>,
  Assert<Not<Assignable<{ room: null }, MeetingResponse<RequestOf<'create'>>>>>,
  Assert<Not<Assignable<{ room: null }, MeetingResponse<RequestOf<'join'>>>>>,
  Assert<Not<Assignable<{ room: null }, MeetingResponse<RequestOf<'vote'>>>>>,
  Assert<Not<Assignable<'room', keyof MeetingResponse<RequestOf<'login'>>>>>,
  Assert<Not<Assignable<{ room: Room }, MeetingResponse<RequestOf<'logout'>>>>>,
  Assert<
    Assignable<
      MeetingResponse<RequestOf<'pushSubscribe'>>,
      Record<string, never>
    >
  >,
  Assert<
    Assignable<
      MeetingResponse<RequestOf<'pushUnsubscribe'>>,
      { removed: boolean }
    >
  >,
  Assert<
    Not<Assignable<{ room: Room }, MeetingResponse<RequestOf<'pushSubscribe'>>>>
  >,
  Assert<
    Not<Assignable<'room', keyof MeetingResponse<RequestOf<'pushUnsubscribe'>>>>
  >,
  Assert<Assignable<{ user: string; rooms: [] }, MeetingSnapshot>>,
  Assert<
    Assignable<
      { user: string; rooms: []; pushPublicKey: string },
      MeetingSnapshot
    >
  >,
  Assert<
    Not<
      Assignable<{ user: string; rooms: []; pushPublicKey: 1 }, MeetingSnapshot>
    >
  >,
  Assert<Not<Assignable<MeetingError, MeetingResponse>>>,
  Assert<Not<Assignable<null, MeetingResponse>>>,
  Assert<
    Assignable<
      MeetingResponse<RequestOf<'deleteAccount'>>,
      Record<string, never>
    >
  >,
  Assert<
    Not<Assignable<{ room: Room }, MeetingResponse<RequestOf<'deleteAccount'>>>>
  >,
];
