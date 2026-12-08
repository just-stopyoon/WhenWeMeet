import { daysBetween, roomTimes, tallyRegion, type Room } from './meeting';
import {
  addLinkError,
  addRegionError,
  isEnded,
  isSelectableDate,
  koreanToday,
  regionVoteError,
} from './room-rules';

// Incoming fields are deliberately unknown until the checks below validate them.
// Keep this boundary separate from the strict outgoing MeetingRequest contract.
export type UnvalidatedAction = { type?: unknown; [key: string]: unknown };
const fail = (message: string): never => {
  throw new Error(message);
};
const requireThat = (
  condition: unknown,
  message = '지금은 이 작업을 할 수 없어요.',
) => {
  if (!condition) fail(message);
};
function updateConfirmationStage(r: Room) {
  const confirmations = r.confirmations ?? {};
  r.attendees = r.members.filter((m) => confirmations[m] === true);
  if (
    r.members.every((m) => Object.hasOwn(confirmations, m)) &&
    r.attendees.length >= 2
  )
    r.stage = 'region';
}
// Leaving a room (remove) and account deletion share this cleanup.
function dropMember(r: Room, member: string): Room {
  r.members = r.members.filter((m) => m !== member);
  r.attendees = r.attendees.filter((m) => m !== member);
  delete r.responses[member];
  delete r.votes[member];
  delete r.confirmations?.[member];
  delete r.emails[member];
  if (r.stage === 'confirm') updateConfirmationStage(r);
  else if (r.stage === 'region') return tallyRegion(r);
  return r;
}
export function applyAction(
  source: Room,
  user: string,
  a: UnvalidatedAction,
): Room {
  const r: Room = structuredClone(source);
  const today = koreanToday();
  requireThat(!isEnded(r, today), '종료된 모임이에요.');
  if (a.type === 'join') {
    if (r.members.includes(user)) return r;
    requireThat(
      r.stage === 'schedule' && r.members.length < r.size,
      '정원이 찼거나 일정 투표가 끝났어요.',
    );
    r.members.push(user);
    return r;
  }
  requireThat(r.members.includes(user), '이 모임의 참여자가 아니에요.');
  const host = () => requireThat(r.host === user, '방장만 할 수 있어요.');
  switch (a.type) {
    case 'schedule': {
      requireThat(r.stage === 'schedule');
      const times = roomTimes(r);
      const valid = daysBetween(r.start, r.end).flatMap((d) =>
        times.map((t) => d + '|' + t),
      );
      requireThat(
        Array.isArray(a.slots) &&
          a.slots.length <= valid.length &&
          a.slots.every((s) => valid.includes(s)),
      );
      r.responses[user] = [...new Set(a.slots as string[])];
      if (
        r.members.length === r.size &&
        r.members.every((m) => m in r.responses)
      )
        r.stage = 'date';
      break;
    }
    case 'date': {
      host();
      requireThat(r.stage === 'date');
      const slot = typeof a.slot === 'string' ? a.slot : '',
        date = slot.split('|')[0];
      // Only this room's times (a room saved without times: lunch·dinner).
      requireThat(
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          roomTimes(r).some((t) => slot === `${date}|${t}`),
      );
      requireThat(isSelectableDate(r, date, today));
      const attendees = r.members.filter((m) => r.responses[m]?.includes(slot));
      requireThat(a.manual === true || attendees.length >= 2);
      r.date = slot;
      r.attendees = a.manual ? [] : attendees;
      r.stage = a.manual ? 'confirm' : 'region';
      r.confirmations = {};
      r.votes = {};
      break;
    }
    case 'confirm':
      requireThat(
        r.stage === 'confirm' &&
          (a.regionRevision ?? 0) === (r.regionRevision ?? 0),
        '마감되었거나 지난 날짜의 참석 확인이에요. 새로 확인해 주세요.',
      );
      requireThat(typeof a.value === 'boolean');
      r.confirmations = { ...r.confirmations, [user]: a.value as boolean };
      updateConfirmationStage(r);
      break;
    case 'vote': {
      // The request must target the current round and date; room-rules judges the rest.
      requireThat(
        a.round === r.round &&
          (a.regionRevision ?? 0) === (r.regionRevision ?? 0),
        '마감되었거나 지난 회차의 투표예요. 새로 확인해 주세요.',
      );
      const error = regionVoteError(r, user, a.choices);
      if (error) fail(error);
      r.votes[user] = a.choices as string[];
      return tallyRegion(r);
    }
    case 'reopenDate':
      host();
      requireThat(
        r.stage === 'confirm' || r.stage === 'region' || r.stage === 'tie',
      );
      r.stage = 'date';
      delete r.date;
      delete r.region;
      delete r.tied;
      r.attendees = [];
      r.confirmations = {};
      r.votes = {};
      r.round = 1;
      r.regionRevision = (r.regionRevision ?? 0) + 1;
      break;
    case 'region': {
      const error = addRegionError(r, a.name);
      if (error) fail(error);
      r.regions.push((a.name as string).trim());
      break;
    }
    case 'runoff':
      host();
      requireThat(r.stage === 'tie');
      r.stage = 'region';
      r.round++;
      r.votes = {};
      break;
    case 'random': {
      host();
      requireThat(r.stage === 'tie' && r.tied?.length);
      const n = r.tied!.length,
        limit = Math.floor(4294967296 / n) * n;
      let value: number;
      do {
        value = crypto.getRandomValues(new Uint32Array(1))[0];
      } while (value >= limit);
      r.region = r.tied![value % n];
      r.stage = 'final';
      break;
    }
    case 'transfer':
      host();
      requireThat(typeof a.member === 'string' && r.members.includes(a.member));
      r.host = a.member as string;
      break;
    case 'remove': {
      const member = a.member as string;
      if (member !== user) host();
      requireThat(
        member !== r.host && r.members.includes(member),
        '방장은 먼저 방장을 넘겨 주세요.',
      );
      return dropMember(r, member);
    }
    case 'close':
      host();
      r.stage = 'closed';
      break;
    case 'addLink': {
      const error = addLinkError(r, {
        url: a.url,
        name: a.name,
        category: a.category,
      });
      if (error) fail(error);
      r.links.push({
        id: crypto.randomUUID(),
        author: user,
        url: new URL(a.url as string).href,
        name: a.name as string,
        category: a.category as 'food' | 'cafe',
      });
      break;
    }
    case 'deleteLink': {
      requireThat(r.stage === 'final');
      const link = r.links.find((l) => l.id === a.id);
      requireThat(link && (link.author === user || r.host === user));
      r.links = r.links.filter((l) => l.id !== a.id);
      break;
    }
    default:
      fail('지원하지 않는 작업이에요.');
  }
  return r;
}

// Account deletion (issue #36 G4): removes `id` from one room, or returns null
// when the room should be deleted. Unlike applyAction() it also runs on closed
// rooms and is never reachable as a client action.
export function withoutAccount(source: Room, id: string): Room | null {
  const r: Room = structuredClone(source);
  // Stored links are not validated: skip non-object elements, keep them as is.
  for (const link of r.links) if (link?.author === id) delete link.author;
  if (!r.members.includes(id)) return r;
  if (r.host === id) {
    const next = r.members.find((m) => m !== id);
    if (next === undefined) return null;
    r.host = next;
  }
  // A closed room keeps its stage: dropMember only recalculates confirm/region.
  return dropMember(r, id);
}
