/**
 * Home-screen install support: registers the service worker (public/sw.js) and keeps the
 * browser's install prompt so the member dashboard can offer an "Add to home screen" button.
 */

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function startInstallSupport() {
  if (typeof window === 'undefined') return;

  window.addEventListener('beforeinstallprompt', (e) => {
    // Keep Chrome's prompt for our own button instead of its mini-infobar.
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });

  // Dev builds skip the worker so Vite's hot reload is never intercepted.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        /* install is a nice-to-have; never break the site over it */
      });
    });
  }
}

export function subscribeInstall(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Android / desktop Chrome and Edge: true once the browser says the site can be installed. */
export function canPromptInstall() {
  return deferredPrompt !== null;
}

export async function promptInstall(): Promise<boolean> {
  const p = deferredPrompt;
  if (!p) return false;
  deferredPrompt = null;
  notify();
  await p.prompt();
  const { outcome } = await p.userChoice;
  return outcome === 'accepted';
}

/** Already opened from the home screen. */
export function isRunningAsApp() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone / iPad, where installing is manual: Share, then Add to Home Screen. */
export function isIos() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // Chrome/Firefox/Edge on iOS (CriOS/FxiOS/EdgiOS) also support Add to Home Screen from their share menu since iOS 16.4.
  return ios;
}
