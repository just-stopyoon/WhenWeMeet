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
// F3). null: no answer arrived, its body was not JSON, or a 200 body was not
// the contract's empty object {} (another request's success shape does not
// say the account was deleted, so whether it took effect is unknown).
export async function postMeeting(
  payload: MeetingRequest,
): Promise<{ status: number; error?: string } | null> {
  try {
    const response = await fetch('/api/meeting', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data: unknown = await response.json();
    const body =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Partial<MeetingError>)
        : null;
    if (response.status === 200 && (!body || Object.keys(body).length > 0))
      return null;
    return {
      status: response.status,
      error: typeof body?.error === 'string' ? body.error : undefined,
    };
  } catch {
    return null;
  }
}
