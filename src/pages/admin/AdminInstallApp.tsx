import { useState } from 'react';
import { IosInstallSteps } from '../../components/IosInstallSteps';
import { useInstallApp } from '../../hooks/useInstallApp';

/**
 * "Install app" for admins, in the admin menu. Chrome / Edge (laptop or Android) open the
 * browser's install dialog; iPhone / iPad show the Share steps. Hidden once running as an app
 * or in browsers that cannot install (Firefox, desktop Safari).
 * The installed app opens on /dashboard, which sends admins straight to /admin.
 */
export function AdminInstallApp() {
  const { method, install } = useInstallApp();
  const [showSteps, setShowSteps] = useState(false);
  if (!method) return null;

  return (
    <div className="admin-install-app">
      <button
        type="button"
        className="btn btn-secondary"
        aria-expanded={method === 'ios' ? showSteps : undefined}
        onClick={() => (method === 'ios' ? setShowSteps((s) => !s) : void install())}
      >
        Install app
      </button>
      {method === 'ios' && showSteps ? (
        <div className="admin-install-app-steps">
          <p>Add the admin area to your home screen:</p>
          <IosInstallSteps />
        </div>
      ) : null}
    </div>
  );
}
