import type { Room, TimeOfDay } from './meeting';

// Contracts for requests produced by this app. HTTP input still needs the
// server's runtime checks; these types do not validate received JSON.
export type MeetingRequest =
  | { type: 'login'; name: string; pin: string }
  | { type: 'signup'; name: string; nickname: string; pin: string }
  | { type: 'logout' }
  | { type: 'deleteAccount'; account: string; pin: string }
  | {
      type: 'create';
      title: string;
      start: string;
      end: string;
      size: number;
      mode: Room['mode'];
      times?: readonly TimeOfDay[];
    }
  | { type: 'join'; code: string }
  | { type: 'schedule'; roomId: string; slots: readonly string[] }
  | { type: 'date'; roomId: string; slot: string; manual?: boolean }
  | {
      type: 'confirm';
      roomId: string;
      value: boolean;
      regionRevision?: number | null;
    }
  | {
      type: 'vote';
      roomId: string;
      choices: readonly string[];
      round: number;
      regionRevision?: number | null;
    }
  | { type: 'reopenDate'; roomId: string }
  | { type: 'region'; roomId: string; name: string }
  | { type: 'runoff'; roomId: string }
  | { type: 'random'; roomId: string }
  | { type: 'transfer'; roomId: string; member: string }
  | { type: 'remove'; roomId: string; member: string }
  | { type: 'close'; roomId: string }
  | {
      type: 'addLink';
      roomId: string;
      url: string;
      name: string;
      category: Room['links'][number]['category'];
    }
  | { type: 'deleteLink'; roomId: string; id: string }
  | {
      type: 'pushSubscribe';
      subscription: {
        endpoint: string;
        keys: { p256dh: string; auth: string };
      };
    }
  | { type: 'pushUnsubscribe'; endpoint: string };

// Requests answered with a room. Authentication, account deletion and Web
// Push requests are not.
export type RoomRequest = Exclude<
  MeetingRequest,
  {
    type:
      | 'login'
      | 'signup'
      | 'logout'
      | 'deleteAccount'
      | 'pushSubscribe'
      | 'pushUnsubscribe';
  }
>;
export type MeetingSnapshot = {
  user: string;
  nickname?: string;
  rooms: Room[];
  // VAPID public key (base64url, 65 bytes). Missing when not signed in or
  // when the key is unavailable; the app then hides the notification UI.
  pushPublicKey?: string;
};
export type MeetingError = { error: string };

// Responses keep their existing wire shapes; only requests have a discriminator.
// A successful self-removal returns { room: null }, not a failed request.
export type MeetingResponse<R extends MeetingRequest = MeetingRequest> =
  R extends { type: 'login' | 'signup' }
    ? MeetingSnapshot
    : R extends { type: 'logout' | 'deleteAccount' | 'pushSubscribe' }
      ? Record<string, never>
      : R extends { type: 'pushUnsubscribe' }
        ? { removed: boolean }
        : R extends { type: 'remove' }
          ? { room: Room | null }
          : { room: Room };
