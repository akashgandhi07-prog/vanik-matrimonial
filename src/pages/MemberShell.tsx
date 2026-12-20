import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { MemberHelpFooter } from '../components/MemberHelpFooter';
import { InstallAppCard } from '../member/InstallAppCard';
import { MemberAuthGate, MemberDataProvider, useMemberArea } from '../member/memberContext';
import { supabase } from '../lib/supabase';
import {
  earlyRenewalBonusAvailable,
  isInMembershipGrace,
  londonDaysUntil,
  membershipGraceEndsAt,
} from '../lib/memberStatus';
import { recordReferralEvent, referralInviteMessage, referralWhatsappUrl } from '../lib/referralShare';

/** Recommend-a-friend band: personal code, copy link, and a link to the Referrals tab. */
function ReferralBanner() {
  const location = useLocation();
  const { profile, privateRow } = useMemberArea();
  const [copied, setCopied] = useState(false);

  const code = privateRow?.referral_code ?? null;
  const active = profile?.status === 'active';
  // The Referrals tab already opens with the full pitch; no need to repeat it above.
  if (!active || !code || location.pathname === '/dashboard/referrals') return null;

  async function copyLink() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(referralInviteMessage(code));
      recordReferralEvent(code, 'share');
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* clipboard unavailable; the code itself is still visible */
    }
  }

  return (
    <div className="layout-max" style={{ marginTop: 12 }}>
      <div
        className="card"
        style={{
          padding: '10px 14px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 10,
          justifyContent: 'space-between',
          border: '1px solid rgba(146, 64, 14, 0.25)',
          background: 'rgba(254, 243, 199, 0.45)',
          fontSize: 14,
          lineHeight: 1.45,
        }}
      >
        <span style={{ flex: '1 1 260px' }}>
          <strong>Recommend a friend:</strong> every accepted friend earns you{' '}
          <strong>2 months free</strong> (they get an extra month too). Your code:{' '}
          <strong style={{ letterSpacing: '0.04em' }}>{code}</strong> -{' '}
          <NavLink to="/dashboard/referrals" style={{ whiteSpace: 'nowrap' }}>
            see your referrals
          </NavLink>
        </span>
        <span style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
          <a
            href={referralWhatsappUrl(code)}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary"
            style={{ padding: '4px 12px', fontSize: 13 }}
            onClick={() => recordReferralEvent(code, 'share')}
          >
            Share on WhatsApp
          </a>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '4px 12px', fontSize: 13 }}
            onClick={() => void copyLink()}
          >
            {copied ? 'Copied!' : 'Copy invite link'}
          </button>
        </span>
      </div>
    </div>
  );
}

function MemberLayoutBody() {
  const { profile, bookmarks, requestersOfMe, archivedRequests, feedbackBlocking, loadAll } = useMemberArea();
  const [searchParams, setSearchParams] = useSearchParams();
  const [renewalPaidNotice, setRenewalPaidNotice] = useState(false);
  const [unpausing, setUnpausing] = useState(false);

  const activeRequestersCount = requestersOfMe.filter(
    (r) => !archivedRequests.received.has(r.request_id)
  ).length;
  useEffect(() => {
    if (searchParams.get('checkout') !== 'success') return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Stripe return URL triggers one-shot toast before params are stripped
    setRenewalPaidNotice(true);
    const next = new URLSearchParams(searchParams);
    next.delete('checkout');
    next.delete('session_id');
    setSearchParams(next, { replace: true });
    void loadAll();
  }, [searchParams, setSearchParams, loadAll]);

  if (!profile) return null;

  const exp = profile.membership_expires_at ? new Date(profile.membership_expires_at) : null;
  // UK calendar days, matching the reminder emails ("ends today", "ends in 3 days").
  const daysToExp = exp ? londonDaysUntil(exp) : null;
  const inGrace = isInMembershipGrace(profile.membership_expires_at);
  const bonus = earlyRenewalBonusAvailable(profile.membership_expires_at);
  const showAmber = !inGrace && daysToExp != null && daysToExp <= 30 && daysToExp > 7;
  const showRed = !inGrace && daysToExp != null && daysToExp <= 7 && daysToExp >= 0;
  const expiryClose = !inGrace && daysToExp != null && daysToExp <= 14 && daysToExp >= 0;
  const longDate = (d: Date) =>
    d.toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' });
  const expDateLabel = exp ? longDate(exp) : '';
  const graceEndLabel = exp ? longDate(membershipGraceEndsAt(exp)) : '';
  const daysLeftLabel =
    daysToExp == null ? '' : daysToExp <= 0 ? 'today' : daysToExp === 1 ? 'in 1 day' : `in ${daysToExp} days`;
  const renewLink = '/renew-membership?src=banner';
  const bonusText = bonus ? (
    <>
      {' '}
      Renew by <strong>{daysToExp === 0 ? 'the end of today' : expDateLabel}</strong> and get{' '}
      <strong>an extra month free</strong> (13 months for £10).
    </>
  ) : null;

  const navCls = ({ isActive }: { isActive: boolean }) =>
    isActive ? 'btn btn-primary' : 'btn btn-secondary';

  const isPaused = profile.hidden_reason === 'member_paused';

  // Always-visible visibility status: members should never have to infer from
  // the absence of warnings whether other members can see them.
  const visibility = !profile.hidden_reason
    ? {
        dot: 'var(--color-success)',
        text: 'Profile live on the register',
        color: 'var(--color-success)',
        bg: 'rgba(4,120,87,0.08)',
        border: 'rgba(4,120,87,0.25)',
      }
    : profile.hidden_reason === 'member_paused'
      ? {
          dot: 'var(--color-warning)',
          text: 'Paused - hidden from browse',
          color: 'var(--color-warning)',
          bg: 'rgba(161,98,7,0.08)',
          border: 'rgba(161,98,7,0.3)',
        }
      : profile.hidden_reason === 'matched'
        ? {
            dot: 'var(--color-text-secondary)',
            text: 'Off the register - matched',
            color: 'var(--color-text-secondary)',
            bg: 'var(--color-surface-muted)',
            border: 'var(--color-border)',
          }
        : {
            dot: 'var(--color-text-secondary)',
            text: 'Hidden by the register team',
            color: 'var(--color-text-secondary)',
            bg: 'var(--color-surface-muted)',
            border: 'var(--color-border)',
          };

  async function unpause() {
    setUnpausing(true);
    const { error } = await supabase.from('profiles').update({ hidden_reason: null }).eq('id', profile!.id);
    if (!error) await loadAll();
    setUnpausing(false);
  }

  return (
    <div className="member-dashboard-root" style={{ paddingBottom: 24 }}>
      <header className="member-dashboard-header member-dashboard-header--bar">
        <div className="layout-max member-dashboard-header-inner">
          <div className="member-dashboard-header-meta">
            <strong className="member-dashboard-header-title">Member area</strong>
            <span
              title="Whether other members can currently find you in browse. Manage this under My profile."
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                marginLeft: 10,
                padding: '2px 10px',
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 600,
                color: visibility.color,
                background: visibility.bg,
                border: `1px solid ${visibility.border}`,
                verticalAlign: 'middle',
              }}
            >
              <span
                aria-hidden
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: visibility.dot,
                  flexShrink: 0,
                }}
              />
              {visibility.text}
            </span>
            {exp && (
              <div className="member-dashboard-header-sub">
                {inGrace ? (
                  <strong style={{ color: 'var(--color-danger)' }}>
                    Membership ended {expDateLabel}. Profile visible until {graceEndLabel}
                  </strong>
                ) : expiryClose ? (
                  <strong style={{ color: 'var(--color-danger)' }}>
                    Membership expires {daysLeftLabel} ({expDateLabel})
                  </strong>
                ) : (
                  <span>
                    Membership expires{' '}
                    {exp.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </span>
                )}
              </div>
            )}
          </div>
          <nav className="member-dashboard-nav" aria-label="Member dashboard">
            {(
              [
                ['/dashboard/browse', 'Browse', null],
                [
                  '/dashboard/saved',
                  bookmarks.length > 0 ? `Saved (${bookmarks.length})` : 'Saved profiles',
                  null,
                ],
                [
                  '/dashboard/requests',
                  'My requests',
                  activeRequestersCount > 0
                    ? {
                        count: activeRequestersCount,
                        title: `${activeRequestersCount} ${activeRequestersCount === 1 ? 'member has' : 'members have'} requested your details`,
                        urgent: false,
                      }
                    : feedbackBlocking
                      ? {
                          count: '!',
                          title: 'Outstanding feedback required before new requests',
                          urgent: true,
                        }
                      : null,
                ],
                ['/dashboard/my-profile', 'My profile', null],
                ['/dashboard/referrals', 'Referrals', null],
              ] as const
            ).map(([to, label, badge]) => (
              <NavLink key={to} to={to} className={navCls} title={badge?.title}>
                <span>{label}</span>
                {badge && (
                  <span
                    aria-label={badge.title}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      minWidth: 20,
                      height: 20,
                      padding: '0 6px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 700,
                      lineHeight: 1,
                      background: badge.urgent ? 'var(--color-warning)' : 'var(--color-accent-soft)',
                      color: badge.urgent ? '#fff' : 'var(--color-primary)',
                      border: badge.urgent ? 'none' : '1px solid rgba(123, 46, 59, 0.25)',
                    }}
                  >
                    {badge.count}
                  </span>
                )}
              </NavLink>
            ))}
          </nav>
        </div>
        {showAmber && (
          <div className="layout-max member-dashboard-renew-banner renew-banner renew-banner--amber">
            <span>
              Your membership expires on <strong>{expDateLabel}</strong> ({daysLeftLabel}). To keep using
              Vanik Council and stay visible to other members, renew for £10/year.{bonusText}
            </span>
            <NavLink to={renewLink} className="btn btn-primary" style={{ padding: '4px 12px', fontSize: 13 }}>
              Renew for £10
            </NavLink>
          </div>
        )}
        {isPaused && (
          <div className="layout-max member-dashboard-renew-banner renew-banner renew-banner--amber">
            <span>
              Your profile is <strong>paused</strong>, so other members can&apos;t find you in browse or saved
              profiles. Your membership is unaffected.
            </span>
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: '4px 12px', fontSize: 13 }}
              disabled={unpausing}
              onClick={() => void unpause()}
            >
              {unpausing ? 'Unpausing…' : 'Unpause my profile'}
            </button>
          </div>
        )}
        {showRed && (
          <div className="layout-max member-dashboard-renew-banner renew-banner renew-banner--urgent">
            <span>
              Your membership expires <strong>{daysLeftLabel}</strong>, on <strong>{expDateLabel}</strong>. Renew
              for £10/year to stay visible to other members.{bonusText}
            </span>
            <NavLink to={renewLink} className="btn btn-primary" style={{ padding: '4px 12px', fontSize: 13 }}>
              Renew for £10
            </NavLink>
          </div>
        )}
        {inGrace && (
          <div className="layout-max member-dashboard-renew-banner renew-banner renew-banner--urgent">
            <span>
              Your membership ended on <strong>{expDateLabel}</strong>. We have kept your profile visible until{' '}
              <strong>{graceEndLabel}</strong>. After that, other members will no longer be able to find you.
              Renew for £10/year to stay on the register.{bonusText}
            </span>
            <NavLink to={renewLink} className="btn btn-primary" style={{ padding: '4px 12px', fontSize: 13 }}>
              Renew now
            </NavLink>
          </div>
        )}
      </header>

      {renewalPaidNotice && (
        <div className="layout-max" style={{ marginTop: 12 }}>
          <div
            className="card"
            role="status"
            style={{
              padding: '10px 14px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 10,
              justifyContent: 'space-between',
              background: 'rgba(22, 163, 74, 0.08)',
              border: '1px solid rgba(22, 163, 74, 0.35)',
              fontSize: 14,
            }}
          >
            <span>
              Payment received. Your membership should update within a few moments - refresh if your expiry date
              looks unchanged.
            </span>
            <button type="button" className="btn btn-secondary" onClick={() => setRenewalPaidNotice(false)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      <ReferralBanner />
      <InstallAppCard />

      <div className="layout-max member-dashboard-main" style={{ marginTop: 16 }}>
        <Outlet />
      </div>

      <MemberHelpFooter />
    </div>
  );
}

function Inner() {
  return (
    <MemberAuthGate>
      <MemberLayoutBody />
    </MemberAuthGate>
  );
}

export default function MemberShell() {
  return (
    <MemberDataProvider>
      <Inner />
    </MemberDataProvider>
  );
}
