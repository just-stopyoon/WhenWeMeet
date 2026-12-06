import { deleteAccountRows, deleteOtherSessions } from './account-store';
import { withoutAccount } from './room-actions';
import { editRoom, type RoomEditDeps, type RoomSaveDeps } from './room-save';
import {
  accountRoomDeps,
  roomIdsWithAccount,
  type AccountKey,
} from './room-store';
import type { SqlBatchDatabase } from './sql';

// Account deletion (issue #36 G7c): steps ① → ② → ③ in this order, and the
// only module that joins the account store and the room store. The route
// passes D1 and `waitUntil`; tests replace single dependencies to put other
// writes between the reads and the writes.
export type AccountDeleteDeps = {
  deleteOtherSessions(account: AccountKey, token: string): Promise<void>;
  roomIds(name: string): Promise<string[]>;
  room(roomId: string, account: AccountKey): RoomEditDeps;
  deleteAccountRows(
    account: AccountKey,
  ): Promise<'deleted' | 'conditionFailed'>;
};

export function accountDeleteDeps(
  db: SqlBatchDatabase,
  delivery: Pick<RoomSaveDeps, 'dispatch' | 'schedule' | 'log'>,
): AccountDeleteDeps {
  return {
    deleteOtherSessions: (account, token) =>
      deleteOtherSessions(db, account, token),
    roomIds: (name) => roomIdsWithAccount(db, name),
    room: (roomId, account) => ({
      ...accountRoomDeps(db, roomId, account),
      ...delivery,
    }),
    deleteAccountRows: (account) => deleteAccountRows(db, account),
  };
}

// `token` is the raw cookie token of the current session. 'deleted' and
// 'conditionFailed' (the confirmed account is already gone, G7b) both answer
// 200; 'exhausted' answers 409 and step ③ has not run. Errors reach the caller.
export async function deleteAccount(
  deps: AccountDeleteDeps,
  account: AccountKey,
  token: string,
): Promise<'deleted' | 'conditionFailed' | 'exhausted'> {
  await deps.deleteOtherSessions(account, token);
  for (const roomId of await deps.roomIds(account.name)) {
    const { outcome } = await editRoom(deps.room(roomId, account), {
      actor: account.name,
      apply: (room) => withoutAccount(room, account.name),
      skipUnchanged: true,
    });
    // missing / unchanged / saved / deleted: this room is done, go on.
    if (outcome === 'exhausted' || outcome === 'conditionFailed')
      return outcome;
  }
  return deps.deleteAccountRows(account);
}
