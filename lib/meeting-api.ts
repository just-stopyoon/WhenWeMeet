import type {
  MeetingError,
  MeetingRequest,
  MeetingResponse,
  MeetingSnapshot,
} from './meeting-contract';

export async function meetingApi(
  payload?: undefined,
  options?: { signal?: AbortSignal },
): Promise<MeetingSnapshot>;
export async function meetingApi<R extends MeetingRequest>(
  payload: R,
): Promise<MeetingResponse<R>>;
export async function meetingApi(
  payload?: MeetingRequest,
  options?: { signal?: AbortSignal },
): Promise<MeetingSnapshot | MeetingResponse> {
  const response = await fetch(
    '/api/meeting',
    payload
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      : { cache: 'no-store', signal: options?.signal },
  );
  const data = (await response.json()) as
    | MeetingSnapshot
    | MeetingResponse
    | MeetingError;
  if (!response.ok)
    throw new Error(
      ('error' in data && data.error) ||
        '연결하지 못했어요. 다시 시도해 주세요.',
    );
  return data as MeetingSnapshot | MeetingResponse;
}

// A POST whose status the caller judges itself (account deletion, issue #36
// F3). null: no answer arrived or its body was not JSON.
export async function postMeeting(
  payload: MeetingRequest,
): Promise<{ status: number; error?: string } | null> {
  try {
    const response = await fetch('/api/meeting', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await response.json()) as Partial<MeetingError> | null;
    return {
      status: response.status,
      error: typeof data?.error === 'string' ? data.error : undefined,
    };
  } catch {
    return null;
  }
}
