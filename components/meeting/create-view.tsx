import { Lock } from 'lucide-react';
import { TIMES, type Room, type TimeOfDay } from '../../lib/meeting';
import { PERIOD_DAYS, ROOM_SIZE } from '../../lib/room-rules';
import { CTA, Heading, TimeButton } from './ui';

type CreateViewProps = {
  name: string;
  start: string;
  end: string;
  size: number;
  mode: Room['mode'];
  times: TimeOfDay[];
  today: string;
  error: string;
  onNameChange: (value: string) => void;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  onSizeChange: (value: number) => void;
  onModeChange: (value: Room['mode']) => void;
  onTimesChange: (value: TimeOfDay[]) => void;
  onSubmit: () => void;
};

// 만든 뒤 바꿀 수 없는 칸의 안내(#39 2-B).
function LockedNote({ id, children }: { id?: string; children: string }) {
  return (
    <span className="locked-note" id={id}>
      <Lock size={12} aria-hidden />
      {children}
    </span>
  );
}

export function CreateView({
  name,
  start,
  end,
  size,
  mode,
  times,
  today,
  error,
  onNameChange,
  onStartChange,
  onEndChange,
  onSizeChange,
  onModeChange,
  onTimesChange,
  onSubmit,
}: CreateViewProps) {
  return (
    <>
      <main>
        <Heading
          eyebrow="새로운 약속"
          title="만나고 싶은 친구들을\n한자리에 초대해요"
        />
        <label className="field">
          {/* The note sits inside the label; aria-labelledby keeps the input's name exact. */}
          <span id="create-title-label">모임 이름</span>
          <LockedNote id="create-title-note">
            만든 뒤에는 이름을 바꿀 수 없어요
          </LockedNote>
          <input
            aria-labelledby="create-title-label"
            aria-describedby="create-title-note"
            value={name}
            maxLength={30}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="예: 오랜만에 우리 다섯 🍀"
          />
        </label>
        <div className="field">
          몇 명이 함께하나요?
          <LockedNote>만든 뒤에는 인원수를 바꿀 수 없어요</LockedNote>
          <div className="stepper">
            <span>나를 포함해서</span>
            <button
              aria-label="인원 줄이기"
              disabled={size === ROOM_SIZE.min}
              onClick={() => onSizeChange(size - 1)}
            >
              −
            </button>
            <strong>{size}명</strong>
            <button
              aria-label="인원 늘리기"
              disabled={size === ROOM_SIZE.max}
              onClick={() => onSizeChange(size + 1)}
            >
              +
            </button>
          </div>
        </div>
        <div className="field">
          언제쯤 만날까요?
          <LockedNote>만든 뒤에는 기간을 바꿀 수 없어요</LockedNote>
          <div className="date-inputs">
            <input
              aria-label="시작일"
              type="date"
              min={today}
              value={start}
              onChange={(e) => onStartChange(e.target.value)}
            />
            <span>—</span>
            <input
              aria-label="종료일"
              type="date"
              min={start}
              value={end}
              onChange={(e) => onEndChange(e.target.value)}
            />
          </div>
          <small>{`시작일과 마지막 날을 포함해 ${PERIOD_DAYS.min}~${PERIOD_DAYS.max}일`}</small>
        </div>
        <div className="field">
          <span id="create-times-label">어느 시간대에 만날까요?</span>
          <LockedNote>만든 뒤에는 시간대를 바꿀 수 없어요</LockedNote>
          {/* A fieldset is a role="group" without the explicit role. */}
          <fieldset
            className="slot-buttons"
            aria-labelledby="create-times-label"
          >
            {TIMES.map((t) => (
              <TimeButton
                key={t}
                time={t}
                pressed={times.includes(t)}
                // Rebuilt from TIMES so the state always reads 아침 → 저녁.
                onClick={() =>
                  onTimesChange(
                    TIMES.filter((x) => (x === t) !== times.includes(x)),
                  )
                }
              />
            ))}
          </fieldset>
        </div>
        <div className="field">
          날짜를 정하는 기준
          <LockedNote>만든 뒤에는 기준을 바꿀 수 없어요</LockedNote>
          {(['all', 'most'] as const).map((m) => (
            <button
              key={m}
              aria-label={
                m === 'all' ? '모두 가능한 날' : '가장 많이 모일 수 있는 날'
              }
              aria-pressed={mode === m}
              className={'radio-card ' + (mode === m ? 'selected' : '')}
              onClick={() => onModeChange(m)}
            >
              <div>
                <b>
                  {m === 'all' ? '모두 가능한 날' : '가장 많이 모일 수 있는 날'}
                </b>
                <p>
                  {m === 'all'
                    ? '한 명도 빠짐없이 함께해요'
                    : '더 많은 친구와 먼저 만나요'}
                </p>
              </div>
              <span className="radio" />
            </button>
          ))}
        </div>
        {error && <p className="error">{error}</p>}
      </main>
      <CTA onClick={onSubmit}>모임 만들기</CTA>
    </>
  );
}
