import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { ProfileModal } from '../member/ProfileModal';
import { ProfileThumb } from '../member/ProfileThumb';
import type { ProfileRow } from '../member/memberContext';
import { useMemberArea } from '../member/memberContext';
import {
  computeMonthlyWindow,
  computeWeeklyWindow,
  effectiveMonthlyCap,
  effectiveWeeklyCap,
  maxCandidatesPerSubmit,
  outstandingFeedbackItems,
} from '../member/requestQuota';
import { IntroductionSteps } from '../member/IntroductionSteps';
import { newErrorCode, reportError } from '../lib/errorLog';
import { normalizeLinkedInUrl } from '../lib/linkedin';
import { isProfileListedOnRegister } from '../lib/memberStatus';
import { sanitizeText } from '../lib/sanitize';
import { invokeFunction, postFunctionOptionalAuth, supabase } from '../lib/supabase';
import {
  familyShareSummaryText,
  whatsappIntroText,
  whatsappShareUrl,
  whatsappUrlFromPhone,
} from '../lib/whatsapp';
import { telHref } from '../lib/profileLabels';

type ContactDetailRow = {
  request_id?: string;
  profile_id: string;
  first_name: string;
  full_name: string;
  reference_number: string;
  mobile: string;
  linkedin_url: string;
};

type RequestedProfileRpcRow = {
  request_id: string;
  profile_id: string;
  reference_number: string | null;
  gender: string;
  seeking_gender: 'Male' | 'Female' | 'Both' | null;
  first_name: string;
  age: number | null;
  created_at: string;
  updated_at: string;
  education: string | null;
  job_title: string | null;
  height_cm: number | null;
  diet: string | null;
  religion: string | null;
  community: string | null;
  nationality: string | null;
  place_of_birth: string | null;
  town_country_of_origin: string | null;
  future_settlement_plans: string | null;
  hobbies: string | null;
  photo_url: string | null;
  pending_photo_url: string | null;
  photo_status: string;
  status: string;
  hidden_reason: 'member_paused' | 'matched' | 'admin' | null;
  membership_expires_at: string | null;
  rejection_reason: string | null;
  full_name: string | null;
  mobile: string | null;
  email: string | null;
  linkedin_url: string | null;
};

function friendlyContactsError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const msg = raw.toLowerCase();
  // A missing migration or an undeployed function is a server-side problem: members get the same
  // neutral wording as any other outage, and the detail goes to the admin error log.
  if (
    msg.includes('member_request_profiles') ||
    msg.includes('function public.member_request_profiles') ||
    msg.includes('could not find the function public.member_request_profiles') ||
    (msg.includes('member-request-contacts') && (msg.includes('not found') || msg.includes('404')))
  ) {
    return 'Contact details are temporarily unavailable. Please try again shortly.';
  }
  if (
    msg.includes('could not reach edge function') ||
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('failed to send a request to the edge function')
  ) {
    return 'Contact details are temporarily unavailable. Please try again shortly.';
  }
  if (msg.includes('unauthorized') || msg.includes('not authenticated')) {
    return 'Your session has expired. Please sign in again.';
  }
  return 'Could not load contact details right now.';
}

export default function MemberRequests() {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    profile,
    privateRow,
    candidates,
    requests,
    feedbackKeys,
    removedCandidateKeys,
    bookmarks,
    toggleBookmark,
    requestersOfMe,
    reverseFeedbackKeys,
    archivedRequests,
    loadAll,
  } = useMemberArea();
  const [archiveBusy, setArchiveBusy] = useState<string | null>(null);

  /** Only for entries whose feedback is already recorded; otherwise the UI
   *  routes through the feedback form with ?archive=1. */
  async function archiveDirect(requestId: string, direction: 'made' | 'received') {
    if (!profile) return;
    setArchiveBusy(`${direction}:${requestId}`);
    const { error } = await supabase.from('member_archived_requests').insert({
      member_id: profile.id,
      request_id: requestId,
      direction,
    });
    if (error) console.warn('archive request:', error.message);
    else await loadAll();
    setArchiveBusy(null);
  }

  async function restoreArchived(requestId: string, direction: 'made' | 'received') {
    if (!profile) return;
    setArchiveBusy(`${direction}:${requestId}`);
    const { error } = await supabase
      .from('member_archived_requests')
      .delete()
      .eq('member_id', profile.id)
      .eq('request_id', requestId)
      .eq('direction', direction);
    if (error) console.warn('restore archived:', error.message);
    else await loadAll();
    setArchiveBusy(null);
  }
  const [tab, setTab] = useState<'mine' | 'interested'>('mine');

  useEffect(() => {
    const st = location.state as { tab?: string } | null;
    if (st?.tab === 'interested') setTab('interested');
  }, [location.state]);
  const [contactsByRequest, setContactsByRequest] = useState<Record<string, ContactDetailRow[]>>({});
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactsError, setContactsError] = useState<string | null>(null);
  const [profilesById, setProfilesById] = useState<Record<string, ProfileRow>>({});
  const [selectedProfile, setSelectedProfile] = useState<{
    profile: ProfileRow;
    contactDetails?: {
      mobile?: string | null;
      linkedin_url?: string | null;
    };
  } | null>(null);
  const [fromBrowseFlash, setFromBrowseFlash] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (requests.length === 0) {
      setContactsByRequest({});
      setProfilesById({});
      setContactsError(null);
      return () => {
        cancelled = true;
      };
    }

    async function loadContacts() {
      setContactsLoading(true);
      setContactsError(null);
      try {
        const requestIds = requests.map((r) => r.id);
        const { data: rpcRows, error: rpcErr } = await supabase.rpc('member_request_profiles', {
          p_request_ids: requestIds,
        });
        if (!rpcErr && Array.isArray(rpcRows)) {
          if (cancelled) return;
          const byRequest: Record<string, ContactDetailRow[]> = {};
          const byProfile: Record<string, ProfileRow> = {};
          for (const row of rpcRows as RequestedProfileRpcRow[]) {
            const contact: ContactDetailRow = {
              request_id: row.request_id,
              profile_id: row.profile_id,
              first_name: row.first_name,
              full_name: row.full_name ?? row.first_name,
              reference_number: row.reference_number ?? '',
              mobile: row.mobile ?? '',
              linkedin_url: row.linkedin_url ?? '',
            };
            if (!byRequest[row.request_id]) byRequest[row.request_id] = [];
            byRequest[row.request_id].push(contact);
            byProfile[row.profile_id] = {
              id: row.profile_id,
              reference_number: row.reference_number,
              gender: row.gender,
              seeking_gender: row.seeking_gender ?? undefined,
              first_name: row.first_name,
              age: row.age,
              created_at: row.created_at,
              updated_at: row.updated_at,
              education: row.education,
              job_title: row.job_title,
              height_cm: row.height_cm,
              diet: row.diet,
              religion: row.religion,
              community: row.community,
              nationality: row.nationality,
              place_of_birth: row.place_of_birth,
              town_country_of_origin: row.town_country_of_origin,
              future_settlement_plans: row.future_settlement_plans,
              hobbies: row.hobbies,
              photo_url: row.photo_url,
              pending_photo_url: row.pending_photo_url,
              photo_status: row.photo_status,
              status: row.status,
              hidden_reason: row.hidden_reason,
              membership_expires_at: row.membership_expires_at,
              rejection_reason: row.rejection_reason,
            };
          }
          setContactsByRequest(byRequest);
          setProfilesById(byProfile);
          return;
        }

        const rpcMessage = rpcErr?.message ?? 'RPC failed';
        // Fallback to edge function if RPC is unavailable (e.g. migration not applied yet).
        let res: { contacts_by_request?: Record<string, ContactDetailRow[]> } | null = null;
        let edgeMessage: string | null = null;
        try {
          res = (await invokeFunction('member-request-contacts', {
            request_ids: requestIds,
          })) as {
            contacts_by_request?: Record<string, ContactDetailRow[]>;
          };
        } catch (edgeErr) {
          edgeMessage = edgeErr instanceof Error ? edgeErr.message : String(edgeErr ?? '');
        }
        if (!res) {
          throw new Error(`RPC: ${rpcMessage}. EDGE: ${edgeMessage ?? 'unknown failure'}`);
        }
        if (cancelled) return;
        setContactsByRequest((res.contacts_by_request ?? {}) as Record<string, ContactDetailRow[]>);

        // Best-effort profile fallback from browse cache and direct profile query.
        const ids = [...new Set(requests.flatMap((r) => (Array.isArray(r.candidate_ids) ? (r.candidate_ids as string[]) : [])))];
        const fromCandidates: Record<string, ProfileRow> = {};
        for (const c of candidates) fromCandidates[c.id] = c;
        const missing = ids.filter((id) => !fromCandidates[id]);
        if (missing.length === 0) {
          setProfilesById(fromCandidates);
          return;
        }
        const { data, error: profilesErr } = await supabase
          .from('profiles')
          .select(
            'id, reference_number, gender, seeking_gender, first_name, age, created_at, updated_at, education, job_title, height_cm, weight_kg, diet, religion, community, nationality, place_of_birth, town_country_of_origin, future_settlement_plans, hobbies, photo_status, status, hidden_reason, membership_expires_at'
          )
          .in('id', missing);
        if (profilesErr) reportError(newErrorCode(), 'member_request_profiles_load', { code: profilesErr.code }, profilesErr.message);
        if (cancelled) return;
        const merged: Record<string, ProfileRow> = { ...fromCandidates };
        for (const row of (data ?? []) as ProfileRow[]) merged[row.id] = row;
        setProfilesById(merged);
      } catch (e) {
        if (cancelled) return;
        const code = newErrorCode();
        // The log function resolves the member from the JWT, so no identity is needed here.
        reportError(code, 'member_contacts_load', {}, e instanceof Error ? e.message : String(e));
        setContactsError(`${friendlyContactsError(e)} (Reference ${code}.)`);
      } finally {
        if (!cancelled) setContactsLoading(false);
      }
    }

    void loadContacts();
    return () => {
      cancelled = true;
    };
  }, [requests, candidates]);

  useEffect(() => {
    const st = location.state as { fromBrowse?: boolean; focusProfileId?: string } | null;
    if (!st?.fromBrowse) return;
    setFromBrowseFlash(true);
    const next = st.focusProfileId ? { focusProfileId: st.focusProfileId } : {};
    navigate('/dashboard/requests', { replace: true, state: next });
  }, [location.state, navigate]);

  useEffect(() => {
    const focusProfileId = (location.state as { focusProfileId?: string } | null)?.focusProfileId;
    if (!focusProfileId) return;

    const prof = profilesById[focusProfileId] ?? candidates.find((x) => x.id === focusProfileId);
    if (!prof) return;

    const requestForCandidate = requests.find((r) => {
      const ids = Array.isArray(r.candidate_ids) ? (r.candidate_ids as string[]) : [];
      return ids.includes(focusProfileId);
    });
    const contacts = requestForCandidate ? contactsByRequest[requestForCandidate.id] ?? [] : [];
    const details = contacts.find((row) => row.profile_id === focusProfileId);

    setSelectedProfile({
      profile: prof,
      contactDetails: details?.mobile ? { mobile: details.mobile, linkedin_url: details.linkedin_url } : undefined,
    });

    navigate('/dashboard/requests', { replace: true, state: {} });
  }, [location.state, profilesById, candidates, contactsByRequest, requests, navigate]);

  const weeklyCap = useMemo(
    () => effectiveWeeklyCap(privateRow?.contact_request_weekly_bonus ?? 0),
    [privateRow?.contact_request_weekly_bonus]
  );
  const monthlyCap = useMemo(
    () => effectiveMonthlyCap(privateRow?.contact_request_monthly_bonus ?? 0),
    [privateRow?.contact_request_monthly_bonus]
  );
  const weeklyWindow = useMemo(() => computeWeeklyWindow(requests, weeklyCap), [requests, weeklyCap]);

  const monthlyWindow = useMemo(() => computeMonthlyWindow(requests, monthlyCap), [requests, monthlyCap]);
  /** Server-aligned batch size, so bonus allowances are described correctly. */
  const batchSize = useMemo(
    () => maxCandidatesPerSubmit(weeklyCap, monthlyCap),
    [weeklyCap, monthlyCap]
  );
  /** Introductions still missing feedback; the overdue ones block new requests. */
  const feedbackOutstanding = useMemo(
    () => outstandingFeedbackItems(requests, feedbackKeys),
    [requests, feedbackKeys]
  );
  const feedbackOverdue = useMemo(
    () => feedbackOutstanding.filter((item) => item.blocking),
    [feedbackOutstanding]
  );
  /** Due date per request, for the badges in the Feedback column. */
  const feedbackDueByRequest = useMemo(
    () => new Map(feedbackOutstanding.map((item) => [item.requestId, item])),
    [feedbackOutstanding]
  );
  const requestedByMeIds = useMemo(
    () =>
      new Set(
        requests.flatMap((r) => (Array.isArray(r.candidate_ids) ? (r.candidate_ids as string[]) : []))
      ),
    [requests]
  );
  const requestersOfMeIds = useMemo(
    () => new Set(requestersOfMe.map((r) => r.id)),
    [requestersOfMe]
  );
  const isMobile = useMediaQuery('(max-width: 720px)');

  const [feedbackModal, setFeedbackModal] = useState<{
    requestId: string;
    candidateId: string;
    candidateName: string;
    direction: 'made' | 'received';
    archiveAfter: boolean;
  } | null>(null);
  const [fbContact, setFbContact] = useState<'yes' | 'no' | null>(null);
  const [fbRec, setFbRec] = useState<'yes' | 'no' | null>(null);
  const [fbNotes, setFbNotes] = useState('');
  const [fbFlagged, setFbFlagged] = useState(false);
  const [fbBusy, setFbBusy] = useState(false);
  const [fbError, setFbError] = useState<string | null>(null);

  function openFeedbackModal(opts: {
    requestId: string;
    candidateId: string;
    candidateName: string;
    direction: 'made' | 'received';
    archiveAfter?: boolean;
  }) {
    setFeedbackModal({
      requestId: opts.requestId,
      candidateId: opts.candidateId,
      candidateName: opts.candidateName,
      direction: opts.direction,
      archiveAfter: !!opts.archiveAfter,
    });
    setFbContact(null);
    setFbRec(null);
    setFbNotes('');
    setFbFlagged(false);
    setFbError(null);
  }

  async function submitInlineFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (!feedbackModal || !profile) return;
    if (fbContact === null || fbRec === null) {
      setFbError('Please answer both questions.');
      return;
    }
    setFbBusy(true);
    setFbError(null);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const tok = sessionData.session?.access_token ?? null;
      await postFunctionOptionalAuth(
        'feedback-flow',
        {
          request_id: feedbackModal.requestId,
          candidate_id: feedbackModal.candidateId,
          ...(feedbackModal.direction === 'received' ? { direction: 'candidate_on_requester' } : {}),
          // feedback-flow (and the feedback CHECK constraints) take the answer strings, not booleans.
          made_contact: fbContact,
          recommend_retain: fbRec,
          notes: sanitizeText(fbNotes, 2000),
          is_flagged: fbFlagged,
        },
        tok
      );
      if (feedbackModal.archiveAfter) {
        await supabase.from('member_archived_requests').insert({
          member_id: profile.id,
          request_id: feedbackModal.requestId,
          direction: feedbackModal.direction,
        });
      }
      await loadAll();
      setFeedbackModal(null);
    } catch (err) {
      const code = newErrorCode();
      reportError(
        code,
        'feedback_submit_inline',
        {
          request_id: feedbackModal.requestId,
          candidate_id: feedbackModal.candidateId,
          direction: feedbackModal.direction,
        },
        err instanceof Error ? err.message : String(err)
      );
      const msg = err instanceof Error ? err.message : '';
      setFbError(
        msg === 'already_submitted'
          ? 'You have already sent feedback for this person.'
          : `Could not submit feedback (ref ${code}).`
      );
    } finally {
      setFbBusy(false);
    }
  }

  const nameForCandidate = (requestId: string, candidateId: string) =>
    (contactsByRequest[requestId] ?? []).find((row) => row.profile_id === candidateId)?.first_name ||
    candidates.find((c) => c.id === candidateId)?.first_name ||
    'this person';

  if (!profile) return null;

  const feedbackModalNode = feedbackModal && (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="inline-fb-title"
      className="modal-backdrop"
      onClick={() => !fbBusy && setFeedbackModal(null)}
    >
      <div
        className="card modal-panel"
        style={{ maxWidth: 460 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="inline-fb-title" style={{ marginTop: 0, marginBottom: 6 }}>
          Admin-only feedback: {feedbackModal.candidateName}
        </h3>
        <div
          style={{
            marginBottom: 14,
            padding: '10px 12px',
            borderRadius: 8,
            border: '1px solid var(--color-border)',
            background: 'var(--color-surface-muted)',
            fontSize: 13,
            color: 'var(--color-text-secondary)',
            lineHeight: 1.5,
          }}
        >
          <strong style={{ color: 'var(--color-text)' }}>Seen by the register team only</strong> - never shown to{' '}
          {feedbackModal.candidateName}. Takes 10 seconds.
        </div>
        <form onSubmit={(e) => void submitInlineFeedback(e)}>
          <p className="label" style={{ marginBottom: 6 }}>
            Did you make contact with {feedbackModal.candidateName}?
          </p>
          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            <button
              type="button"
              className={`btn ${fbContact === 'yes' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setFbContact('yes')}
              style={{ flex: 1 }}
            >
              Yes
            </button>
            <button
              type="button"
              className={`btn ${fbContact === 'no' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setFbContact('no')}
              style={{ flex: 1 }}
            >
              No
            </button>
          </div>
          <p className="label" style={{ marginBottom: 6 }}>
            Would you recommend retaining them on the register?
          </p>
          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            <button
              type="button"
              className={`btn ${fbRec === 'yes' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setFbRec('yes')}
              style={{ flex: 1 }}
            >
              Yes
            </button>
            <button
              type="button"
              className={`btn ${fbRec === 'no' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setFbRec('no')}
              style={{ flex: 1 }}
            >
              No
            </button>
          </div>
          <label className="label" htmlFor="inline-fb-notes">
            Optional notes for admin
          </label>
          <textarea
            id="inline-fb-notes"
            value={fbNotes}
            onChange={(e) => setFbNotes(e.target.value)}
            maxLength={2000}
            rows={2}
            placeholder="Optional context for the register team"
            style={{ marginBottom: 10 }}
          />
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 12 }}>
            <input
              type="checkbox"
              checked={fbFlagged}
              onChange={(e) => setFbFlagged(e.target.checked)}
              style={{ width: 16, height: 16 }}
            />
            Flag for urgent admin review
          </label>
          {fbError && (
            <p role="alert" style={{ color: 'var(--color-danger)', fontSize: 13, margin: '0 0 10px' }}>
              {fbError}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={fbBusy}
              onClick={() => setFeedbackModal(null)}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={fbBusy}>
              {fbBusy
                ? 'Submitting…'
                : feedbackModal.archiveAfter
                  ? 'Submit & archive'
                  : 'Submit feedback'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  const tabsBar = (
    <div role="tablist" aria-label="Requests" style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
      <button
        type="button"
        role="tab"
        aria-selected={tab === 'mine'}
        className={`btn ${tab === 'mine' ? 'btn-primary' : 'btn-secondary'}`}
        onClick={() => setTab('mine')}
      >
        My requests
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={tab === 'interested'}
        className={`btn ${tab === 'interested' ? 'btn-primary' : 'btn-secondary'}`}
        onClick={() => setTab('interested')}
      >
        Requested your details{requestersOfMe.length > 0 ? ` (${requestersOfMe.length})` : ''}
      </button>
    </div>
  );

  if (tab === 'interested') {
    return (
      <div>
        {tabsBar}
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Members who have requested you</h3>
          <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginTop: 0 }}>
            When someone requests your contact details, the register introduces you to each other: they receive
            your details, and their full profile and contact details appear here so you can get in touch too.
          </p>
          {requestersOfMe.length === 0 ? (
            <p style={{ margin: '16px 0 0', color: 'var(--color-text-secondary)' }}>
              Nobody has requested your details yet. When someone does, you will get an email and their profile
              will appear here.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
              {[...requestersOfMe]
                .sort((a, b) => {
                  // Archived entries sit beneath the active ones.
                  const aArch = archivedRequests.received.has(a.request_id) ? 1 : 0;
                  const bArch = archivedRequests.received.has(b.request_id) ? 1 : 0;
                  return aArch - bArch;
                })
                .map((r) => {
                const wa = r.mobile
                  ? whatsappUrlFromPhone(r.mobile, whatsappIntroText(r.first_name, profile.first_name))
                  : null;
                const familyShareHref = whatsappShareUrl(
                  familyShareSummaryText({
                    first_name: r.first_name,
                    age: r.age,
                    job_title: r.job_title,
                    education: r.education,
                    place_of_birth: r.place_of_birth,
                    town_country_of_origin: r.town_country_of_origin,
                    diet: r.diet,
                    religion: r.religion,
                    hobbies: r.hobbies,
                  })
                );
                const isMutual = requestedByMeIds.has(r.id);
                const isArchived = archivedRequests.received.has(r.request_id);
                const openProfile = () =>
                  setSelectedProfile({
                    profile: r,
                    contactDetails: r.mobile ? { mobile: r.mobile, linkedin_url: r.linkedin_url } : undefined,
                  });
                return (
                  <div
                    key={r.id}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: 10,
                      borderRadius: 10,
                      border: '1px solid var(--color-border)',
                      background: isArchived ? 'var(--color-surface-muted)' : 'var(--color-surface)',
                      opacity: isArchived ? 0.75 : 1,
                      cursor: 'pointer',
                    }}
                    onClick={openProfile}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openProfile();
                      }
                    }}
                    aria-label={`View full profile for ${r.full_name || r.first_name}`}
                  >
                    <div
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: 8,
                        overflow: 'hidden',
                        flexShrink: 0,
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      <ProfileThumb profileId={r.id} firstName={r.first_name} />
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>
                        {r.full_name || r.first_name}
                        {isMutual && (
                          <span className="badge badge-success" style={{ marginLeft: 8, fontWeight: 600, fontSize: 11 }}>
                            Mutual request
                          </span>
                        )}
                        {isArchived && (
                          <span className="badge badge-muted" style={{ marginLeft: 8, fontWeight: 500, fontSize: 11 }}>
                            Archived
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                        Requested your details on {new Date(r.requested_at).toLocaleDateString('en-GB')}
                      </div>
                      {r.mobile ? (
                        <div style={{ marginTop: 4, fontSize: 13 }}>
                          <a href={telHref(r.mobile)} style={{ fontWeight: 600 }} onClick={(e) => e.stopPropagation()}>
                            {r.mobile}
                          </a>
                        </div>
                      ) : null}
                      <div
                        style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {r.mobile ? (
                          <a
                            className="btn btn-secondary"
                            href={telHref(r.mobile)}
                            style={{ padding: '4px 10px', fontSize: 12 }}
                          >
                            Call
                          </a>
                        ) : null}
                        {wa ? (
                          <a
                            className="btn-whatsapp"
                            href={wa}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`WhatsApp ${r.first_name}`}
                            title="Opens WhatsApp with a warm starter message"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                          >
                            WhatsApp
                          </a>
                        ) : null}
                        {r.linkedin_url && normalizeLinkedInUrl(r.linkedin_url) ? (
                          <a
                            className="btn btn-secondary"
                            href={normalizeLinkedInUrl(r.linkedin_url)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                          >
                            LinkedIn
                          </a>
                        ) : null}
                        <a
                          className="btn btn-secondary"
                          href={familyShareHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ padding: '4px 10px', fontSize: 12 }}
                          title="Share a clean profile summary with parents or family on WhatsApp"
                        >
                          Share with family
                        </a>
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ padding: '4px 10px', fontSize: 12 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            openProfile();
                          }}
                        >
                          View full profile
                        </button>
                        {reverseFeedbackKeys.has(r.request_id) ? (
                          <span className="badge badge-success" style={{ alignSelf: 'center', fontSize: 12 }}>
                            ✓ Feedback given
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                            title="Admin-only feedback about this member. Reviewed by the register team and never shown to them. Entirely optional."
                            onClick={() =>
                              openFeedbackModal({
                                requestId: r.request_id,
                                candidateId: r.id,
                                candidateName: r.first_name,
                                direction: 'received',
                              })
                            }
                          >
                            Give admin-only feedback
                          </button>
                        )}
                        {isArchived ? (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                            disabled={archiveBusy === `received:${r.request_id}`}
                            onClick={() => void restoreArchived(r.request_id, 'received')}
                          >
                            Restore
                          </button>
                        ) : reverseFeedbackKeys.has(r.request_id) ? (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                            disabled={archiveBusy === `received:${r.request_id}`}
                            onClick={() => void archiveDirect(r.request_id, 'received')}
                          >
                            Archive
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                            title="Give brief admin-only feedback, then this introduction moves to the bottom of your list."
                            onClick={() =>
                              openFeedbackModal({
                                requestId: r.request_id,
                                candidateId: r.id,
                                candidateName: r.first_name,
                                direction: 'received',
                                archiveAfter: true,
                              })
                            }
                          >
                            Feedback &amp; archive
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {feedbackModalNode}
        {selectedProfile && (
          <ProfileModal
            candidate={selectedProfile.profile}
            contactDetails={selectedProfile.contactDetails}
            inTray={false}
            trayFull={false}
            blocked
            bookmarked={bookmarks.includes(selectedProfile.profile.id)}
            allowRequestAction={false}
            showRequestFromBrowseHint={false}
            onClose={() => setSelectedProfile(null)}
            onToggleBookmark={() => void toggleBookmark(selectedProfile.profile.id)}
            onToggleTray={() => {}}
          />
        )}
      </div>
    );
  }

  if (requests.length === 0) {
    return (
      <div>
      {tabsBar}
      <div className="card" style={{ padding: 32, textAlign: 'center', color: 'var(--color-text-secondary)' }}>
        {fromBrowseFlash && (
          <div
            role="status"
            style={{
              marginBottom: 16,
              padding: '10px 14px',
              borderRadius: 10,
              border: '1px solid rgba(22,163,74,0.25)',
              background: 'rgba(22,163,74,0.1)',
              color: 'var(--color-success)',
              fontSize: 14,
              textAlign: 'left',
            }}
          >
            <strong>Request sent.</strong> Everyone you requested has been emailed to let them know you asked, and
            given your name, profile and contact details. If your list does not appear in a few seconds, refresh the
            page.
            <button
              type="button"
              className="btn btn-secondary"
              style={{ marginLeft: 8, padding: '2px 8px' }}
              onClick={() => setFromBrowseFlash(false)}
            >
              Dismiss
            </button>
          </div>
        )}
        <p style={{ margin: 0, fontWeight: 500 }}>No requests yet</p>
        <p style={{ margin: '8px 0 0', fontSize: 14 }}>
          Go to <Link to="/dashboard/browse">Browse</Link>, add people to your tray, then submit, up to{' '}
          {batchSize} at a time, within your 7-day and monthly limits shown there.
        </p>
      </div>
      </div>
    );
  }

  const sortedRequests = [...requests].sort((a, b) => {
    const aArch = archivedRequests.made.has(a.id) ? 1 : 0;
    const bArch = archivedRequests.made.has(b.id) ? 1 : 0;
    return aArch - bArch;
  });

  const renderCandidateCard = (rId: string, id: string) => {
    const c = candidates.find((x) => x.id === id);
    const candidateProfile = profilesById[id] ?? c;
    const contacts = contactsByRequest[rId] ?? [];
    const details = contacts.find((row) => row.profile_id === id);
    const firstName = details?.first_name || candidateProfile?.first_name || 'Member';
    const displayName = details?.full_name || (candidateProfile ? candidateProfile.first_name : `Member ${id.slice(0, 8)}...`);
    const wa = details?.mobile
      ? whatsappUrlFromPhone(details.mobile, whatsappIntroText(firstName, profile.first_name))
      : null;
    const familyShareHref = candidateProfile
      ? whatsappShareUrl(
          familyShareSummaryText({
            first_name: firstName,
            age: candidateProfile.age,
            job_title: candidateProfile.job_title,
            education: candidateProfile.education,
            place_of_birth: candidateProfile.place_of_birth,
            town_country_of_origin: candidateProfile.town_country_of_origin,
            diet: candidateProfile.diet,
            religion: candidateProfile.religion,
            hobbies: candidateProfile.hobbies,
          })
        )
      : null;
    const isMutual = requestersOfMeIds.has(id);
    const hasContactDetails = !!details?.mobile;
    const noLongerListed = !!candidateProfile && !isProfileListedOnRegister(candidateProfile);
    const openProfile = candidateProfile
      ? () =>
          setSelectedProfile({
            profile: candidateProfile,
            contactDetails: details
              ? {
                  mobile: details.mobile,
                  linkedin_url: details.linkedin_url,
                }
              : undefined,
          })
      : undefined;

    return (
      <div
        key={id}
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          padding: 8,
          borderRadius: 10,
          border: '1px solid var(--color-border)',
          background: 'var(--color-surface)',
          cursor: openProfile ? 'pointer' : undefined,
        }}
        onClick={openProfile}
        role={openProfile ? 'button' : undefined}
        tabIndex={openProfile ? 0 : undefined}
        onKeyDown={
          openProfile
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openProfile();
                }
              }
            : undefined
        }
        aria-label={openProfile ? `View full profile for ${displayName}` : undefined}
      >
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: 8,
            overflow: 'hidden',
            flexShrink: 0,
            border: '1px solid var(--color-border)',
          }}
        >
          <ProfileThumb profileId={id} firstName={firstName} />
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>
            {displayName}
            {isMutual && (
              <span className="badge badge-success" style={{ marginLeft: 8, fontWeight: 600, fontSize: 11 }}>
                Mutual request
              </span>
            )}
            {noLongerListed && (
              <span
                className="badge"
                title="This member has since paused or left the register. The contact details you already received stay here for your records."
                style={{
                  marginLeft: 8,
                  fontWeight: 500,
                  background: 'var(--color-surface-muted)',
                  color: 'var(--color-text-secondary)',
                  border: '1px solid var(--color-border)',
                }}
              >
                No longer on the register
              </span>
            )}
          </div>
          {hasContactDetails ? (
            <>
              {details?.mobile ? (
                <div style={{ marginTop: 4, fontSize: 13 }}>
                  <a
                    href={telHref(details.mobile)}
                    style={{ fontWeight: 600 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {details.mobile}
                  </a>
                </div>
              ) : null}
              <div
                style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}
                onClick={(e) => e.stopPropagation()}
              >
                {details.mobile ? (
                  <a className="btn btn-secondary" href={telHref(details.mobile)} style={{ padding: '4px 10px', fontSize: 12 }}>
                    Call
                  </a>
                ) : null}
                {wa ? (
                  <a
                    className="btn-whatsapp"
                    href={wa}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`WhatsApp ${firstName}`}
                    title="Opens WhatsApp with a warm starter message"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                  >
                    WhatsApp
                  </a>
                ) : null}
                {details.linkedin_url && normalizeLinkedInUrl(details.linkedin_url) ? (
                  <a
                    className="btn btn-secondary"
                    href={normalizeLinkedInUrl(details.linkedin_url)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                  >
                    LinkedIn
                  </a>
                ) : null}
                {familyShareHref ? (
                  <a
                    className="btn btn-secondary"
                    href={familyShareHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    title="Share a clean profile summary with parents or family on WhatsApp"
                  >
                    Share with family
                  </a>
                ) : null}
                {openProfile ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      openProfile();
                    }}
                  >
                    View full profile
                  </button>
                ) : null}
              </div>
            </>
          ) : (
            <div style={{ marginTop: 4, fontSize: 12, color: 'var(--color-text-secondary)' }}>
              {contactsLoading ? 'Loading contact details…' : 'Contact details not yet available.'}
              {openProfile && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ marginLeft: 8, padding: '2px 8px', fontSize: 12 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    openProfile();
                  }}
                >
                  View profile
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderFeedbackItems = (rId: string, candidateIds: string[]) => {
    const contacts = contactsByRequest[rId] ?? [];
    return (
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {candidateIds.map((cid) => {
          const key = `${rId}:${cid}`;
          const c = candidates.find((x) => x.id === cid);
          const details = contacts.find((row) => row.profile_id === cid);
          const name = details?.first_name || c?.first_name || cid.slice(0, 8) + '…';
          if (removedCandidateKeys.has(key)) {
            return (
              <li key={key} style={{ marginBottom: 4 }}>
                Former member: <span className="badge badge-muted">Left the register - no feedback needed</span>
              </li>
            );
          }
          if (feedbackKeys.has(key)) {
            return (
              <li key={key} style={{ marginBottom: 4 }}>
                {name}: <span className="badge badge-success">✓ Submitted</span>
              </li>
            );
          }
          const outstanding = feedbackDueByRequest.get(rId);
          return (
            <li key={key} style={{ marginBottom: 6 }}>
              {name}:{' '}
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '2px 8px', fontSize: 12 }}
                title="Admin-only feedback. Reviewed by the register team and never sent to candidates."
                onClick={() =>
                  openFeedbackModal({
                    requestId: rId,
                    candidateId: cid,
                    candidateName: name,
                    direction: 'made',
                  })
                }
              >
                Give admin-only feedback
              </button>
              {outstanding && (
                <span style={{ display: 'block', marginTop: 3, fontSize: 12 }}>
                  {outstanding.blocking ? (
                    <span className="badge badge-warning">Overdue - blocking new requests</span>
                  ) : (
                    <span style={{ color: 'var(--color-text-secondary)' }}>
                      Due by {new Date(outstanding.dueAt).toLocaleDateString('en-GB')}
                    </span>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  const renderArchiveAction = (rId: string, isArchived: boolean, allFeedbackGiven: boolean) => {
    if (isArchived) {
      return (
        <button
          type="button"
          className="btn btn-secondary"
          style={{ padding: '4px 10px', fontSize: 12 }}
          disabled={archiveBusy === `made:${rId}`}
          onClick={() => void restoreArchived(rId, 'made')}
        >
          Restore
        </button>
      );
    }
    if (allFeedbackGiven) {
      return (
        <button
          type="button"
          className="btn btn-secondary"
          style={{ padding: '4px 10px', fontSize: 12 }}
          disabled={archiveBusy === `made:${rId}`}
          onClick={() => void archiveDirect(rId, 'made')}
        >
          Archive
        </button>
      );
    }
    return (
      <span
        style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}
        title="Give feedback for everyone in this request first, then you can archive it."
      >
        Feedback needed to archive
      </span>
    );
  };

  return (
    <div>
    {tabsBar}
    <div className="card">
      {fromBrowseFlash && (
        <div
          role="status"
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderRadius: 10,
            border: '1px solid rgba(22,163,74,0.25)',
            background: 'rgba(22,163,74,0.1)',
            color: 'var(--color-success)',
            fontSize: 14,
          }}
        >
          <strong>Request sent.</strong> Contact details for your chosen profiles are listed below. Everyone you
          requested has also been emailed to let them know you asked, and given your name, profile and contact
          details, so either side can make the first move.
          <button
            type="button"
            className="btn btn-secondary"
            style={{ marginLeft: 8, padding: '2px 8px' }}
            onClick={() => setFromBrowseFlash(false)}
          >
            Dismiss
          </button>
        </div>
      )}
      <h3 style={{ marginTop: 0 }}>Contact requests</h3>
      <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '0 0 12px' }}>
        Phone numbers and other details you were approved for appear here so you can follow up directly.
      </p>
      {feedbackOverdue.length > 0 ? (
        <div
          role="status"
          style={{
            marginBottom: 14,
            padding: '12px 14px',
            borderRadius: 10,
            border: '1px solid rgba(217,119,6,0.35)',
            background: 'rgba(217,119,6,0.08)',
            color: 'var(--color-warning)',
            fontSize: 14,
            lineHeight: 1.5,
          }}
        >
          <strong>New requests are on hold until you give feedback.</strong> These introductions are more than 21 days
          old and still need your admin-only feedback. It is seen by the register team only, never by the person you
          were introduced to.
          <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
            {feedbackOverdue.map((item) =>
              item.candidateIds.map((cid) => {
                const cName = nameForCandidate(item.requestId, cid);
                return (
                  <li key={`${item.requestId}:${cid}`} style={{ marginBottom: 4 }}>
                    {cName}, requested{' '}
                    {new Date(item.createdAt).toLocaleDateString('en-GB')}{' '}
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '2px 8px', fontSize: 12 }}
                      onClick={() =>
                        openFeedbackModal({
                          requestId: item.requestId,
                          candidateId: cid,
                          candidateName: cName,
                          direction: 'made',
                        })
                      }
                    >
                      Give feedback
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      ) : feedbackOutstanding.length > 0 ? (
        <p
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderRadius: 10,
            border: '1px solid var(--color-border)',
            fontSize: 13,
            color: 'var(--color-text-secondary)',
            lineHeight: 1.5,
          }}
        >
          <strong>Feedback still to come.</strong> You have{' '}
          {feedbackOutstanding.reduce((n, item) => n + item.candidateIds.length, 0)} introduction
          {feedbackOutstanding.reduce((n, item) => n + item.candidateIds.length, 0) === 1 ? '' : 's'} awaiting your
          admin-only feedback. The earliest is due by{' '}
          {new Date(feedbackOutstanding[0].dueAt).toLocaleDateString('en-GB')}; after that, new requests are paused
          until it is filled in.
        </p>
      ) : null}
      <IntroductionSteps weeklyCap={weeklyCap} monthlyCap={monthlyCap} batchSize={batchSize} showLimits={false} />
      <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '8px 0 0' }}>
        <strong>Limits:</strong> up to <strong>{weeklyCap}</strong> new {weeklyCap === 1 ? 'person' : 'people'} per rolling 7 days, and{' '}
        <strong>{monthlyCap}</strong> distinct {monthlyCap === 1 ? 'person' : 'people'} per calendar month (UTC). Outstanding
        feedback can block new requests; see the Feedback section below.
      </p>
      <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '8px 0 0' }}>
        <details>
          <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--color-text)' }}>
            Repeat requests &amp; monthly count
          </summary>
          <span style={{ display: 'block', marginTop: 8 }}>
            If you already counted someone in this month&apos;s {monthlyCap}, asking again after the 7-day wait does not use another
            monthly slot.
          </span>
        </details>
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '12px 0 16px' }}>
        <div
          style={{
            flex: '1 1 200px',
            padding: '10px 12px',
            borderRadius: 10,
            border: `1px solid ${weeklyWindow.locked ? 'rgba(217,119,6,0.3)' : 'var(--color-border)'}`,
            background: weeklyWindow.locked ? 'rgba(217,119,6,0.08)' : 'var(--color-surface)',
            fontSize: 13,
            color: weeklyWindow.locked ? 'var(--color-warning)' : 'var(--color-text-secondary)',
          }}
        >
          {weeklyWindow.locked ? (
            <>
              7-day limit: all {weeklyWindow.cap} used. Next slot frees {weeklyWindow.resetAt ?? 'soon'}.
            </>
          ) : (
            <>
              7-day limit: {weeklyWindow.used} of {weeklyWindow.cap} used · {weeklyWindow.remaining} left
            </>
          )}
        </div>
        <div
          style={{
            flex: '1 1 200px',
            padding: '10px 12px',
            borderRadius: 10,
            border: `1px solid ${monthlyWindow.locked ? 'rgba(217,119,6,0.3)' : 'var(--color-border)'}`,
            background: monthlyWindow.locked ? 'rgba(217,119,6,0.08)' : 'var(--color-surface)',
            fontSize: 13,
            color: monthlyWindow.locked ? 'var(--color-warning)' : 'var(--color-text-secondary)',
          }}
        >
          {monthlyWindow.locked ? (
            <>
              Month limit: all {monthlyWindow.cap} used. Resets {monthlyWindow.resetAt}.
            </>
          ) : (
            <>
              Month limit: {monthlyWindow.used} of {monthlyWindow.cap} used · {monthlyWindow.remaining} left
            </>
          )}
        </div>
      </div>
      {contactsLoading && (
        <p style={{ marginTop: 0, fontSize: 13, color: 'var(--color-text-secondary)' }}>Loading requested contact details...</p>
      )}
      {contactsError && (
        <p style={{ marginTop: 0, fontSize: 13, color: 'var(--color-danger)' }}>
          {contactsError} Existing request history is still shown below.
        </p>
      )}
      {isMobile ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {sortedRequests.map((r) => {
            const candidateIds = Array.isArray(r.candidate_ids) ? (r.candidate_ids as string[]) : [];
            const allFeedbackGiven = candidateIds.every((cid) => feedbackKeys.has(`${r.id}:${cid}`));
            const isArchived = archivedRequests.made.has(r.id);
            return (
              <div
                key={r.id}
                style={{
                  padding: 12,
                  borderRadius: 12,
                  border: '1px solid var(--color-border)',
                  background: isArchived
                    ? 'var(--color-surface-muted)'
                    : allFeedbackGiven
                      ? 'var(--color-surface)'
                      : 'rgba(217, 119, 6, 0.04)',
                  opacity: isArchived ? 0.75 : 1,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                    Requested {new Date(r.created_at).toLocaleDateString('en-GB')}
                    {isArchived && (
                      <span className="badge badge-muted" style={{ marginLeft: 8, fontSize: 11 }}>
                        Archived
                      </span>
                    )}
                  </div>
                  {renderArchiveAction(r.id, isArchived, allFeedbackGiven)}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {candidateIds.map((id) => renderCandidateCard(r.id, id))}
                </div>
                <div
                  style={{
                    paddingTop: 8,
                    borderTop: '1px solid var(--color-border)',
                    fontSize: 13,
                  }}
                >
                  <p style={{ margin: '0 0 6px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                    Admin-only feedback (never seen by candidates):
                  </p>
                  {renderFeedbackItems(r.id, candidateIds)}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="table-scroll">
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--color-border)' }}>
                <th style={{ padding: 8 }}>Date</th>
                <th style={{ padding: 8 }}>Candidates</th>
                <th style={{ padding: 8 }}>Feedback</th>
                <th style={{ padding: 8, width: 96 }} />
              </tr>
            </thead>
            <tbody>
              {sortedRequests.map((r) => {
                const candidateIds = Array.isArray(r.candidate_ids) ? (r.candidate_ids as string[]) : [];
                const allFeedbackGiven = candidateIds.every((cid) => feedbackKeys.has(`${r.id}:${cid}`));
                const isArchived = archivedRequests.made.has(r.id);
                return (
                  <tr
                    key={r.id}
                    style={{
                      borderBottom: '1px solid var(--color-border)',
                      background: isArchived
                        ? 'var(--color-surface-muted)'
                        : allFeedbackGiven
                          ? undefined
                          : 'rgba(217, 119, 6, 0.04)',
                      opacity: isArchived ? 0.75 : 1,
                    }}
                  >
                    <td style={{ padding: 8, whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                      {new Date(r.created_at).toLocaleDateString('en-GB')}
                      {isArchived && (
                        <span className="badge badge-muted" style={{ display: 'block', marginTop: 4, fontSize: 11 }}>
                          Archived
                        </span>
                      )}
                    </td>
                    <td style={{ padding: 8, minWidth: 0, verticalAlign: 'top' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {candidateIds.map((id) => renderCandidateCard(r.id, id))}
                      </div>
                    </td>
                    <td style={{ padding: 8, fontSize: 13, verticalAlign: 'top' }}>
                      <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                        For admin &amp; safeguarding purposes only - never seen by candidates.
                      </p>
                      {renderFeedbackItems(r.id, candidateIds)}
                    </td>
                    <td style={{ padding: 8, verticalAlign: 'top' }}>
                      {renderArchiveAction(r.id, isArchived, allFeedbackGiven)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {feedbackModalNode}
      {selectedProfile && (
        <ProfileModal
          candidate={selectedProfile.profile}
          contactDetails={selectedProfile.contactDetails}
          inTray={false}
          trayFull={false}
          blocked
          bookmarked={bookmarks.includes(selectedProfile.profile.id)}
          allowRequestAction={false}
          showRequestFromBrowseHint={false}
          onClose={() => setSelectedProfile(null)}
          onToggleBookmark={() => void toggleBookmark(selectedProfile.profile.id)}
          onToggleTray={() => {}}
        />
      )}
    </div>
    </div>
  );
}
