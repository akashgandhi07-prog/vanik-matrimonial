/** The two steps to add the site to an iPhone / iPad home screen (iOS has no install prompt). */
export function IosInstallSteps({ className }: { className?: string }) {
  return (
    <ol className={className ?? 'install-app-steps'}>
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
  );
}
