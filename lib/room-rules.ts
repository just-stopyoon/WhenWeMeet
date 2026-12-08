// Meeting rules: the screen uses them only to check early; the server judges
// every request again with the same functions. A failing check returns the
// Korean message shown to the user, a passing one undefined. Rules take
// `today` instead of reading the clock.
import { addDays, daysBetween, isTimes, type Room } from './meeting';

export const ROOM_SIZE = { min: 2, max: 10 };
export const PERIOD_DAYS = { min: 7, max: 31 };
const fallback = '지금은 이 작업을 할 수 없어요.';

export const koreanToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

export function millisecondsUntilKoreanMidnight(now = new Date()) {
  const tomorrow = addDays(koreanToday(now), 1);
  return Date.parse(tomorrow + 'T00:00:00+09:00') - now.getTime();
}

export const expiresOn = (room: Room) =>
  room.date ? addDays(room.date.split('|')[0], 2) : addDays(room.end, 1);

export const isEnded = (room: Room, today: string) =>
  room.stage === 'closed' || today >= expiresOn(room);

export const isSelectableDate = (room: Room, date: string, today: string) =>
  date >= room.start && date <= room.end && date >= today;

export const regionVoteOptions = (room: Room) =>
  room.round > 1 ? (room.tied ?? []) : room.regions;

export const regionVoteLimit = (room: Room): 1 | 2 => (room.round > 1 ? 1 : 2);

export function regionVoteError(room: Room, user: string, choices: unknown) {
  if (room.stage !== 'region' || !room.attendees.includes(user))
    return '마감되었거나 지난 회차의 투표예요. 새로 확인해 주세요.';
  const options = regionVoteOptions(room);
  if (
    !Array.isArray(choices) ||
    choices.length < 1 ||
    choices.length > regionVoteLimit(room) ||
    new Set(choices).size !== choices.length ||
    !choices.every((choice) => options.includes(choice))
  )
    return fallback;
}

export function createRoomError(
  input: {
    title: unknown;
    start: unknown;
    end: unknown;
    size: unknown;
    mode: unknown;
    times?: unknown;
  },
  today: string,
) {
  const { title, start, end, size, mode, times } = input;
  const noTimes = Array.isArray(times) && times.length === 0;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    title.length > 60 ||
    typeof start !== 'string' ||
    typeof end !== 'string' ||
    !day.test(start) ||
    !day.test(end) ||
    start < today ||
    !Number.isInteger(size) ||
    Number(size) < ROOM_SIZE.min ||
    Number(size) > ROOM_SIZE.max ||
    !['all', 'most'].includes(mode as string) ||
    (times !== undefined && !noTimes && !isTimes(times))
  )
    return '모임 설정을 확인해 주세요.';
  const count = daysBetween(start, end).length;
  if (count < PERIOD_DAYS.min || count > PERIOD_DAYS.max)
    return `기간은 ${PERIOD_DAYS.min}~${PERIOD_DAYS.max}일로 선택해 주세요.`;
  if (noTimes) return '시간대를 하나 이상 골라 주세요.';
}

// Same order as the server checks always had: stage first, then the input (D11).
export function addRegionError(room: Room, name: unknown) {
  if (room.stage !== 'region' || room.round !== 1)
    return '1차 지역 투표가 마감되어 추가할 수 없어요.';
  if (typeof name !== 'string') return fallback;
  if (!name.trim()) return '지역을 입력해 주세요.';
  if (name.length > 25) return fallback;
  if (room.regions.includes(name.trim())) return '이미 있는 지역이에요.';
}

// Callers pass a string and a checked category (the screen state or addLinkError).
export function linkUrlError(
  room: Room,
  url: string,
  category: Room['links'][number]['category'],
) {
  let parsed: URL | undefined;
  try {
    parsed = new URL(url);
  } catch {
    parsed = undefined;
  }
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol))
    return '올바른 http 또는 https 링크를 입력해 주세요.';
  const { href } = parsed;
  if (room.links.some((l) => l.url === href && l.category === category))
    return '이미 추가한 링크예요.';
}

export function addLinkError(
  room: Room,
  link: { url: unknown; name: unknown; category: unknown },
) {
  const { url, name, category } = link;
  if (
    room.stage !== 'final' ||
    typeof url !== 'string' ||
    url.length > 4096 ||
    typeof name !== 'string' ||
    name.length > 120 ||
    (category !== 'food' && category !== 'cafe')
  )
    return fallback;
  return linkUrlError(room, url, category);
}
