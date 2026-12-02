import { aggregate, type Room } from './meeting';
import {
  isSelectableDate,
  regionVoteLimit,
  regionVoteOptions,
} from './room-rules';

export function dateCandidateView(room: Room, today: string, expanded = false) {
  const slots = aggregate(room).filter(({ slot }) =>
    isSelectableDate(room, slot.split('|')[0], today),
  );
  const dates = [...new Set(slots.map(({ slot }) => slot.split('|')[0]))];
  return {
    slots,
    dates: expanded ? dates : dates.slice(0, 7),
    hasMore: !expanded && dates.length > 7,
    earliestDate: [...dates].sort()[0],
  };
}

export type RegionVoteDraft = { context: string; choices: string[] };

export const regionVoteContext = (room: Room, user: string) =>
  JSON.stringify([room.id, user, room.round, room.regionRevision ?? 0]);

export function reconcileRegionVoteDraft(
  draft: RegionVoteDraft,
  room: Room,
  user: string,
): RegionVoteDraft {
  const context = regionVoteContext(room, user);
  const source =
    draft.context === context ? draft.choices : room.votes[user] || [];
  const options = regionVoteOptions(room);
  const choices = room.attendees.includes(user)
    ? [...new Set(source)]
        .filter((choice) => options.includes(choice))
        .slice(0, regionVoteLimit(room))
    : [];
  if (
    draft.context === context &&
    choices.length === draft.choices.length &&
    choices.every((choice, index) => choice === draft.choices[index])
  )
    return draft;
  return { context, choices };
}
