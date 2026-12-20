import { useEffect, useState } from 'react';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { canPromptInstall, isIos, isRunningAsApp, promptInstall, subscribeInstall } from '../lib/installApp';

const DISMISS_KEY = 'vanik-install-card-dismissed';

function wasDismissed() {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * "Add to your home screen" card for members on a phone. Android/Chrome gets a one-tap install
 * button; iPhone gets the two Safari steps, since iOS has no install prompt. Hidden once
 * installed, once dismissed, and on desktop.
 */
export function InstallAppCard() {
  const phone = useMediaQuery('(max-width: 720px)');
  const [canPrompt, setCanPrompt] = useState(canPromptInstall);
  const [dismissed, setDismissed] = useState(wasDismissed);
  const [showIosSteps, setShowIosSteps] = useState(false);

  useEffect(() => subscribeInstall(() => setCanPrompt(canPromptInstall())), []);

  const ios = isIos();
  if (!phone || dismissed || isRunningAsApp() || (!ios && !canPrompt)) return null;

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* private mode: hide for this visit only */
    }
    setDismissed(true);
  }

  async function install() {
    if (await promptInstall()) dismiss();
  }

  return (
    <div className="layout-max" style={{ marginTop: 12 }}>
      <div className="card install-app-card">
        <img src="/icons/icon-192.png" alt="" width={40} height={40} className="install-app-card-icon" />
        <div className="install-app-card-body">
          <strong>Add the register to your home screen</strong>
          <span>Open it like an app, one tap from your phone.</span>
          {ios && showIosSteps ? (
            <ol className="install-app-card-steps">
              <li>
                Tap the <strong>Share</strong> button{' '}
                <svg viewBox="0 0 20 20" width="16" height="16" aria-label="Share icon" role="img">
                  <path
                    d="M10 2v10M6.5 5.5 10 2l3.5 3.5M5 9H4v9h12V9h-1"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>{' '}
                in your browser.
              </li>
              <li>
                Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
              </li>
            </ol>
          ) : null}
          <span className="install-app-card-actions">
            {ios ? (
              showIosSteps ? null : (
                <button type="button" className="btn btn-primary" onClick={() => setShowIosSteps(true)}>
                  Show me how
                </button>
              )
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => void install()}>
                Add to home screen
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={dismiss}>
              {ios && showIosSteps ? 'Done' : 'Not now'}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
