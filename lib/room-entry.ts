import { isTimes, type Room } from './meeting';
import type { MeetingSnapshot } from './meeting-contract';
import { isEnded } from './room-rules';

// A kept 모임 링크 (/?room=) and whether it can open (issue #14 T4, S3;
// issue #30). Pure: the caller reads the URL, keeps the entry and cleans the
// URL. The client decision only picks the screen; the server decides access.
export type RoomEntryDecision = { open: Room } | { gone: true };

// The first URL. An invite wins: any join key, even an empty one, drops the
// room (S3).
export function readEntry(search: string): {
  invite: string | null;
  room: string | null;
} {
  const params = new URLSearchParams(search);
  return {
    invite: params.get('join'),
    room: params.has('join') ? null : params.get('room'),
  };
}

// The fields the room screen reads when a /?room= entry opens a room, with
// nested types and the fields each stage needs (issue #14 T4 final review,
// final review Spec 4). A room the home list can show may still lack them.
// Only the entry target is checked; the full list keeps its existing checks.
const datedStages = ['confirm', 'region', 'tie', 'final'];
export function isOpenableRoom(room: Room) {
  const r = room as Partial<Record<keyof Room, unknown>>;
  const strings = (value: unknown) =>
    Array.isArray(value) && value.every((item) => typeof item === 'string');
  const record = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
  const recordOf = (value: unknown, item: (entry: unknown) => boolean) =>
    record(value) && Object.values(value).every(item);
  // A day that exists on the calendar (the screen formats and adds days).
  const day = (value: unknown) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  };
  const slot = (value: unknown) =>
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}\|(아침|점심|저녁)$/.test(value) &&
    day(value.split('|')[0]);
  // The saving contract: absolute http(s) URLs (the cards parse them).
  const httpUrl = (value: unknown) => {
    if (typeof value !== 'string') return false;
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  };
  const link = (value: unknown) =>
    record(value) &&
    typeof value.id === 'string' &&
    httpUrl(value.url) &&
    typeof value.name === 'string' &&
    (value.category === 'food' || value.category === 'cafe');
  const stage = r.stage;
  if (
    typeof stage !== 'string' ||
    !['schedule', 'date', ...datedStages, 'closed'].includes(stage)
  )
    return false;
  return (
    typeof r.id === 'string' &&
    typeof r.code === 'string' &&
    typeof r.title === 'string' &&
    typeof r.host === 'string' &&
    day(r.start) &&
    day(r.end) &&
    typeof r.size === 'number' &&
    typeof r.round === 'number' &&
    (r.regionRevision === undefined || typeof r.regionRevision === 'number') &&
    (r.times === undefined || isTimes(r.times)) &&
    strings(r.members) &&
    strings(r.attendees) &&
    strings(r.regions) &&
    recordOf(r.responses, strings) &&
    recordOf(r.votes, strings) &&
    (r.memberNames === undefined ||
      recordOf(r.memberNames, (name) => typeof name === 'string')) &&
    (r.confirmations === undefined ||
      recordOf(r.confirmations, (value) => typeof value === 'boolean')) &&
    (r.tied === undefined || strings(r.tied)) &&
    (datedStages.includes(stage)
      ? slot(r.date)
      : r.date === undefined || typeof r.date === 'string') &&
    (stage !== 'final' ||
      (typeof r.region === 'string' &&
        Array.isArray(r.links) &&
        r.links.every(link)))
  );
}

// The kept entry against a signed-in list: the first room with that id, then
// its shape, membership and expiry (Korean date). Checked before anything
// changes, so a broken room never half-opens.
export function decideEntry(
  snapshot: MeetingSnapshot,
  roomId: string,
  today: string,
): RoomEntryDecision {
  const target = snapshot.rooms.find((r) => r.id === roomId);
  return target &&
    isOpenableRoom(target) &&
    target.members.includes(snapshot.user) &&
    !isEnded(target, today)
    ? { open: target }
    : { gone: true };
}
