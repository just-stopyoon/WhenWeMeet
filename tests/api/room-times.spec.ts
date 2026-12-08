import { aggregate } from '../../lib/meeting';
import { isOpenableRoom } from '../../lib/room-entry';
import { d1, sq } from '../support/d1';
import {
  test,
  expect,
  action,
  addDays,
  createRoom,
  expectError,
  getRoom,
  listRooms,
  postAction,
  postRawAction,
  prepareRoom,
  today,
  uniqueTitle,
} from '../support/fixtures';

// Issue #42 ticket 02: the room's times through the real route and local D1.
// Only the worker `accounts` fixture signs in (no new sign-in attempts).

test('아침·저녁 모임은 그 시간대만 받고 아침으로 확정된다', async ({
  accounts,
}) => {
  const [a, b] = accounts;
  const start = addDays(today(), 1);
  let room = await createRoom(a, { start, size: 2, times: ['저녁', '아침'] });
  expect(room.times).toEqual(['아침', '저녁']);
  await action(b, { type: 'join', code: room.code });
  await expectError(
    await postAction(b, {
      type: 'schedule',
      roomId: room.id,
      slots: [`${start}|점심`],
    }),
    400,
  );
  room = await getRoom(a, room.id);
  expect(room.stage).toBe('schedule');
  expect(room.responses).toEqual({});

  const morning = `${start}|아침`;
  await action(a, { type: 'schedule', roomId: room.id, slots: [morning] });
  room = await action(b, {
    type: 'schedule',
    roomId: room.id,
    slots: [morning],
  });
  expect(room.stage).toBe('date');
  expect(aggregate(room).map(({ slot }) => slot)).toEqual([morning]);

  room = await action(a, { type: 'date', roomId: room.id, slot: morning });
  expect(room.stage).toBe('region');
  expect(room.date).toBe(morning);
  expect([...room.attendees].sort()).toEqual([a.name, b.name].sort());
});

test('아침·저녁 모임의 날짜 선택은 점심을 거절한다(manual 포함)', async ({
  accounts,
}) => {
  const [a, b] = accounts;
  const room = await prepareRoom([a, b], {
    start: addDays(today(), 1),
    times: ['아침', '저녁'],
  });
  expect(room.stage).toBe('date');
  const lunch = `${addDays(room.start, 1)}|점심`;
  for (const manual of [true, false])
    await expectError(
      await postAction(a, {
        type: 'date',
        roomId: room.id,
        slot: lunch,
        manual,
      }),
      400,
    );
  expect((await getRoom(a, room.id)).stage).toBe('date');
});

test('시간대 없는 만들기는 점심·저녁, 빈 시간대는 400이다', async ({
  accounts,
}) => {
  const [a] = accounts;
  expect((await createRoom(a)).times).toEqual(['점심', '저녁']);
  const title = uniqueTitle('빈 시간대');
  const start = today();
  await expectError(
    await postRawAction(a, {
      type: 'create',
      title,
      start,
      end: addDays(start, 13),
      size: 3,
      mode: 'all',
      times: [],
    }),
    400,
    /^시간대를 하나 이상 골라 주세요\.$/,
  );
  expect((await listRooms(a)).some((r) => r.title === title)).toBe(false);
});

test('times가 지워진 저장 행(실제 로컬 D1)은 점심·저녁 모임으로 열리고 진행된다', async ({
  accounts,
}) => {
  const [a, b] = accounts;
  const start = addDays(today(), 1);
  const made = await createRoom(a, { start, size: 2 });
  await action(b, { type: 'join', code: made.code });
  d1(
    `UPDATE rooms SET data = json_remove(data, '$.times') WHERE id = ${sq(made.id)}`,
  );

  let room = await getRoom(a, made.id);
  expect('times' in room).toBe(false);
  expect(isOpenableRoom(room)).toBe(true);

  const lunch = `${start}|점심`;
  room = await action(a, {
    type: 'schedule',
    roomId: room.id,
    slots: [lunch, `${start}|저녁`],
  });
  expect('times' in room).toBe(false);
  await expectError(
    await postAction(b, {
      type: 'schedule',
      roomId: room.id,
      slots: [`${start}|아침`],
    }),
    400,
  );
  room = await action(b, { type: 'schedule', roomId: room.id, slots: [lunch] });
  expect(room.stage).toBe('date');

  // manual skips the attendee count, so only the time check can refuse this.
  await expectError(
    await postAction(a, {
      type: 'date',
      roomId: room.id,
      slot: `${start}|아침`,
      manual: true,
    }),
    400,
  );
  expect((await getRoom(a, room.id)).stage).toBe('date');
  room = await action(a, { type: 'date', roomId: room.id, slot: lunch });
  expect(room.stage).toBe('region');
  expect([...room.attendees].sort()).toEqual([a.name, b.name].sort());
});
