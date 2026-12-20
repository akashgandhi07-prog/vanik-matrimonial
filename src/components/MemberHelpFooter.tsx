import { Link } from 'react-router-dom';
import { REGISTER_EMAIL } from '../lib/contact';

/**
 * Help line at the foot of every signed-in member page. The member dashboard has no public
 * footer, so without this members had no way to find who to contact (feedback, Dec 2026).
 * scripts/check-app-shell.mjs fails the build if MemberShell stops rendering it.
 */
export function MemberHelpFooter() {
  return (
    <footer className="member-help-footer">
      <div className="layout-max layout-max--footer">
        <p>
          <strong>Need help?</strong> Something not working, or a question about your membership? Email the
          register team at <a href={`mailto:${REGISTER_EMAIL}`}>{REGISTER_EMAIL}</a> and a volunteer will get back
          to you. Ideas for the site are welcome on the <Link to="/app-feedback">feedback page</Link>.
        </p>
      </div>
    </footer>
  );
}
