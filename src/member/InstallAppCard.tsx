import { useState } from 'react';
import { IosInstallSteps } from '../components/IosInstallSteps';
import { useInstallApp } from '../hooks/useInstallApp';
import { useMediaQuery } from '../hooks/useMediaQuery';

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
  const { method, install } = useInstallApp();
  const [dismissed, setDismissed] = useState(wasDismissed);
  const [showIosSteps, setShowIosSteps] = useState(false);

  if (!phone || dismissed || !method) return null;
  const ios = method === 'ios';

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* private mode: hide for this visit only */
    }
    setDismissed(true);
  }

  async function onInstall() {
    if (await install()) dismiss();
  }

  return (
    <div className="layout-max" style={{ marginTop: 12 }}>
      <div className="card install-app-card">
        <img src="/icons/icon-192.png" alt="" width={40} height={40} className="install-app-card-icon" />
        <div className="install-app-card-body">
          <strong>Add the register to your home screen</strong>
          <span>Open it like an app, one tap from your phone.</span>
          {ios && showIosSteps ? <IosInstallSteps /> : null}
          <span className="install-app-card-actions">
            {ios ? (
              showIosSteps ? null : (
                <button type="button" className="btn btn-primary" onClick={() => setShowIosSteps(true)}>
                  Show me how
                </button>
              )
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => void onInstall()}>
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
