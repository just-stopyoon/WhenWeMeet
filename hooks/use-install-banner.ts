import { useEffect, useState } from 'react';
import {
  installBannerKind,
  shouldTakeInstallEvent,
  type Standalone,
} from '../lib/install-prompt';

// The browser side of the install banner (#46, #47): listening, the held
// event and the "closed at" record. The rules live in lib/install-prompt.ts.
type InstallEvent = Event & {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

// A per-device convenience record only (never sent anywhere), like
// wwm-push-prompt-later. Storage may throw.
export const installDismissKey = 'wwm-install-banner-dismissed';

let held: InstallEvent | null = null;
let installed = false;
// Kept for this document even when storage refuses the write (#46 Q3).
let dismissedInMemory: number | undefined;
const onInstalled = new Set<() => void>();

function standalone(): Standalone {
  return {
    displayMode: window.matchMedia('(display-mode: standalone)').matches,
    iosStandalone:
      (window.navigator as Navigator & { standalone?: boolean }).standalone ===
      true,
  };
}

// From module load, not a screen effect: the event can arrive before home
// is drawn (#46 "실측").
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    if (installed || !shouldTakeInstallEvent(navigator.userAgent, standalone()))
      return;
    event.preventDefault();
    held = event as InstallEvent;
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    held = null;
    for (const hide of onInstalled) hide();
  });
}

function readDismissedAt(): unknown {
  let stored: number | undefined;
  try {
    const value = window.localStorage.getItem(installDismissKey);
    if (value !== null) stored = Number(value);
  } catch {
    // Unreadable storage: only this document's memory counts.
  }
  if (dismissedInMemory === undefined) return stored;
  return stored !== undefined && stored > dismissedInMemory
    ? stored
    : dismissedInMemory;
}

function dismiss() {
  dismissedInMemory = Date.now();
  try {
    window.localStorage.setItem(installDismissKey, String(dismissedInMemory));
  } catch {
    // Hidden for this document only.
  }
}

export function useInstallBanner() {
  // Decided once when home mounts (a home entry). Polls, sheets and tab
  // switches re-render without deciding again, so an event that arrives on
  // this home waits for the next entry (#46 Q1).
  const [kind, setKind] = useState(() =>
    installBannerKind({
      ua: navigator.userAgent,
      standalone: standalone(),
      dismissedAt: readDismissedAt(),
      now: Date.now(),
      hasEvent: held !== null,
    }),
  );
  const [working, setWorking] = useState(false);
  useEffect(() => {
    const hide = () => setKind(null);
    onInstalled.add(hide);
    return () => {
      onInstalled.delete(hide);
    };
  }, []);

  async function install() {
    const event = held;
    held = null;
    setWorking(true);
    try {
      if (!event) return;
      await event.prompt();
      const { outcome } = await event.userChoice;
      // A refusal counts like X; a late one after appinstalled does not.
      if (outcome === 'dismissed' && !installed) dismiss();
    } catch {
      // A failed prompt is not a refusal: nothing is stored.
    } finally {
      setKind(null);
    }
  }

  function close() {
    dismiss();
    setKind(null);
  }

  return { kind, working, install, close };
}
