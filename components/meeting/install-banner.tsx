import Image from 'next/image';
import { X } from 'lucide-react';
import { useInstallBanner } from '../../hooks/use-install-banner';
import { iphoneAddPath } from '../../lib/install-prompt';

const text = {
  android: {
    title: '홈 화면에 앱으로 추가해 보세요',
    body: '주소창 없이 바로 열 수 있어요.',
  },
  // No button: the text takes the freed width (#46 "남은 폭 분배").
  ios: { title: '홈 화면에 추가하면 앱처럼 쓸 수 있어요', body: iphoneAddPath },
};

// Home only (#46 Q1). onClosed moves focus on after X.
export function InstallBanner({ onClosed }: { onClosed: () => void }) {
  const { kind, working, install, close } = useInstallBanner();
  if (!kind) return null;
  return (
    // A fieldset is a role="group" without the explicit role (as in
    // create-view): a named group, not a landmark (#46 접근성).
    <fieldset className="install-banner" aria-labelledby="install-banner-title">
      <span className="brand-mini">
        <Image unoptimized src="/app-logo.png" alt="" width={34} height={34} />
      </span>
      <div className="install-banner-text">
        <b id="install-banner-title">{text[kind].title}</b>
        <p>{text[kind].body}</p>
      </div>
      {kind === 'android' && (
        <button
          className="install-banner-action"
          disabled={working}
          onClick={install}
        >
          설치하기
        </button>
      )}
      <button
        className="icon-button install-banner-close"
        aria-label="닫기"
        onClick={() => {
          close();
          onClosed();
        }}
      >
        <X size={16} />
      </button>
    </fieldset>
  );
}
