import { useEffect, useState } from 'react';
import { canPromptInstall, isIos, isRunningAsApp, promptInstall, subscribeInstall } from '../lib/installApp';

/**
 * Whether this browser can install the site, and how:
 * - `prompt`: Chrome / Edge (Android and desktop) fire an install prompt we can trigger;
 * - `ios`: iPhone / iPad, where the person adds it from the Share menu;
 * - `null`: already running as an installed app, or the browser offers no install.
 */
export function useInstallApp() {
  const [canPrompt, setCanPrompt] = useState(canPromptInstall);
  useEffect(() => subscribeInstall(() => setCanPrompt(canPromptInstall())), []);

  const method: 'prompt' | 'ios' | null = isRunningAsApp()
    ? null
    : canPrompt
      ? 'prompt'
      : isIos()
        ? 'ios'
        : null;

  return { method, install: promptInstall };
}
