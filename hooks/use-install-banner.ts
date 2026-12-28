import { useEffect, useState } from 'react';
import {
  installBannerKind,
  isRecentDismissal,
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
// A prompt whose result has not come yet. Document-wide, so a home entered
// while waiting also waits and follows the result.
let prompting = false;
// How many prompt results have finished in this document. A home that saw a
// different count at its first decision missed that result's hideAll.
let settled = 0;
// Kept for this document even when storage refuses the write (#46 Q3).
let dismissedInMemory: number | undefined;
// Every mounted banner: hidden by appinstalled and by a prompt's result.
const hiders = new Set<() => void>();
const hideAll = () => {
  for (const hide of hiders) hide();
};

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
    hideAll();
  });
}

function readStored(): number | undefined {
  try {
    const value = window.localStorage.getItem(installDismissKey);
    return value === null ? undefined : Number(value);
  } catch {
    // Unreadable storage: only this document's memory counts.
    return undefined;
  }
}

// The latest of memory and storage that counts as closed at `now`; an
// invalid stored value (future, NaN) must not hide a valid memory one.
function dismissedAt(now: number) {
  const valid = [dismissedInMemory, readStored()].filter((at) =>
    isRecentDismissal(at, now),
  );
  return valid.length ? Math.max(...valid) : undefined;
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
  const [kind, setKind] = useState(() => {
    const now = Date.now();
    return installBannerKind({
      ua: navigator.userAgent,
      standalone: standalone(),
      dismissedAt: dismissedAt(now),
      now,
      hasEvent: held !== null,
    });
  });
  const [working, setWorking] = useState(prompting);
  const [seenSettled] = useState(settled);
  useEffect(() => {
    const hide = () => setKind(null);
    hiders.add(hide);
    // appinstalled or an earlier prompt's result may have come between the
    // first decision and this; results before the decision do not count.
    if (installed || settled !== seenSettled) hide();
    return () => {
      hiders.delete(hide);
    };
  }, [seenSettled]);

  async function install() {
    const event = held;
    held = null;
    prompting = true;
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
      prompting = false;
      settled++;
      // This home may be gone; the one shown now follows the result.
      setKind(null);
      hideAll();
    }
  }

  function close() {
    dismiss();
    setKind(null);
  }

  return { kind, working, install, close };
}
