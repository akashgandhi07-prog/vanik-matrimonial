import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Navigate, useNavigate } from "react-router-dom";
import type { User } from "@supabase/supabase-js";
import { isAdminUser } from "../lib/auth";
import { profileNeedsMembershipExpiredRoute } from "../lib/memberStatus";
import { newErrorCode, reportError } from "../lib/errorLog";
import { invokeFunction, supabase } from "../lib/supabase";
import {
  computeMonthlyWindow,
  computeTrayCapacity,
  computeWeeklyWindow,
  effectiveMonthlyCap,
  effectiveWeeklyCap,
  hasOutstandingFeedbackBlock,
  type QuotaWindow,
} from "./requestQuota";

export type ProfileRow = {
  id: string;
  reference_number: string | null;
  gender: string;
  /** Which genders appear in browse / may be contacted (Male, Female, or Both). */
  seeking_gender?: "Male" | "Female" | "Both";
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
  photo_url?: string | null;
  pending_photo_url?: string | null;
  photo_status: string;
  status: string;
  /** Why this profile is off the register; null when listed. */
  hidden_reason: 'member_paused' | 'matched' | 'admin' | null;
  membership_expires_at: string | null;
  rejection_reason?: string | null;
};

export type MemberPrivateRow = {
  surname: string;
  email: string;
  mobile_phone: string;
  date_of_birth: string;
  /** Optional; shared only with members they are introduced to. */
  linkedin_url?: string | null;
  /** Admin-granted extra distinct-candidate slots for the rolling 7-day window (default caps: 3 + bonus). */
  contact_request_weekly_bonus?: number | null;
  /** Admin-granted extra distinct-candidate slots for the UTC calendar month (default caps: 6 + bonus). */
  contact_request_monthly_bonus?: number | null;
  /** Personal recommend-a-friend code (VR-XXXXXX); generated server-side. */
  referral_code?: string | null;
};

/** A member who requested the signed-in member (mutual introductions). */
export type IntroContact = { mobile: string; linkedin_url: string | null };

export type RequesterOfMeRow = ProfileRow & {
  request_id: string;
  requested_at: string;
  full_name: string | null;
  mobile: string | null;
  linkedin_url: string | null;
};

type MemberCtx = {
  user: User | null;
  profile: ProfileRow | null;
  privateRow: MemberPrivateRow | null;
  /** True when member-bootstrap (service role) confirmed no profile row exists for this login -
   *  the user signed up + verified email but never submitted registration. Distinct from a
   *  transient load failure, where we must NOT send them to /register (risk of double signup). */
  profileConfirmedMissing: boolean;
  /** Reference code shown to the member when the profile fails to load; detail is in client_error_log. */
  errorCode: string | null;
  loading: boolean;
  /** True while reloading browse data after the initial dashboard load (does not block the auth gate). */
  refreshing: boolean;
  candidates: ProfileRow[];
  bookmarks: string[];
  requests: {
    id: string;
    created_at: string;
    candidate_ids: string[];
    email_status: string;
  }[];
  /**
   * `request_id:candidate_id` pairs that need no more feedback: given, or the
   * candidate's account has since been purged (see `removedCandidateKeys`).
   */
  feedbackKeys: Set<string>;
  /** Pairs in `feedbackKeys` only because the candidate's account was purged. */
  removedCandidateKeys: Set<string>;
  /** Members who have requested the signed-in member, newest first. */
  requestersOfMe: RequesterOfMeRow[];
  /**
   * Contact details for everyone the member has been introduced to, in either direction
   * (people they requested and people who requested them), keyed by profile id. Browse and
   * Saved use this so a match opened there shows their number, not just My requests.
   */
  introducedContacts: Map<string, IntroContact>;
  /** request_ids for which the signed-in member has given feedback about their requester. */
  reverseFeedbackKeys: Set<string>;
  /** request_ids this member archived, by direction ("made" / "received"). */
  archivedRequests: { made: Set<string>; received: Set<string> };
  /** Candidate IDs currently in the member's introduction request tray (shared across Browse & Saved). */
  tray: string[];
  setTray: (next: string[] | ((prev: string[]) => string[])) => void;
  toggleTray: (id: string) => void;
  weeklyCap: number;
  monthlyCap: number;
  weeklyWindow: QuotaWindow;
  monthlyWindow: QuotaWindow;
  trayMax: number;
  atTrayCapacity: boolean;
  feedbackBlocking: boolean;
  notice: { type: 'error' | 'success'; text: string } | null;
  clearNotice: () => void;
  loadAll: () => Promise<void>;
  toggleBookmark: (id: string) => Promise<void>;
};

const Ctx = createContext<MemberCtx | null>(null);

/** Colocated hook for member dashboard context (fast-refresh rule). */
// eslint-disable-next-line react-refresh/only-export-components -- hook colocated with MemberDataProvider
export function useMemberArea() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useMemberArea outside provider");
  return v;
}

export function MemberDataProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [privateRow, setPrivateRow] = useState<MemberPrivateRow | null>(null);
  const [profileConfirmedMissing, setProfileConfirmedMissing] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [candidates, setCandidates] = useState<ProfileRow[]>([]);
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [requests, setRequests] = useState<
    {
      id: string;
      created_at: string;
      candidate_ids: string[];
      email_status: string;
    }[]
  >([]);
  const [feedbackKeys, setFeedbackKeys] = useState<Set<string>>(new Set());
  const [removedCandidateKeys, setRemovedCandidateKeys] = useState<Set<string>>(new Set());
  const [requestersOfMe, setRequestersOfMe] = useState<RequesterOfMeRow[]>([]);
  const [madeIntroContacts, setMadeIntroContacts] = useState<Record<string, IntroContact>>({});
  const [reverseFeedbackKeys, setReverseFeedbackKeys] = useState<Set<string>>(new Set());
  const [archivedRequests, setArchivedRequests] = useState<{ made: Set<string>; received: Set<string> }>({
    made: new Set(),
    received: new Set(),
  });
  const [rawTray, setRawTray] = useState<string[]>([]);
  const trayHydratedForRef = useRef<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const mountedRef = useRef(false);
  /** Serialize loadAll - concurrent runs (Strict Mode + SIGNED_IN) could finish out of order and leave profile null. */
  const loadChainRef = useRef(Promise.resolve());
  /** After the first loadAll completes, subsequent runs use `refreshing` instead of blocking `loading`. */
  const initialLoadDoneRef = useRef(false);

  const loadAll = useCallback(async () => {
    const run = async () => {
      if (initialLoadDoneRef.current) setRefreshing(true);
      else setLoading(true);
      try {
        // Prefer getSession() right after sign-in - it reads the session the client just stored; getUser()
        // can lag behind navigation and yield no user, which incorrectly sent people to /register.
        const { data: sessionWrap } = await supabase.auth.getSession();
        let u = sessionWrap.session?.user ?? null;
        if (!u) {
          const { data: userWrap } = await supabase.auth.getUser();
          u = userWrap.user ?? null;
        }
        setUser(u ?? null);
        if (!u) {
          setProfile(null);
          setPrivateRow(null);
          setProfileConfirmedMissing(false);
          return;
        }
        if (isAdminUser(u)) {
          navigate("/admin", { replace: true });
          return;
        }
        // Retries: right after login the JWT may not be attached to PostgREST yet; parallel loadAll calls
        // used to overwrite a successful fetch with an empty one - see loadChainRef serialization above.
        let p: ProfileRow | null = null;
        /** Set only when `member-bootstrap` supplied `member_private` (skip flaky client read). */
        let privateFromBootstrap: MemberPrivateRow | null | undefined =
          undefined;
        /** Bootstrap answered successfully with no profile - the row genuinely does not exist. */
        let confirmedNoProfile = false;
        /** Collected for the admin-only error log when every attempt fails (never shown to members). */
        const diagnostics: {
          attempts: number;
          profile_query_errors: { code?: string; message: string }[];
          bootstrap_errors: string[];
        } = { attempts: 0, profile_query_errors: [], bootstrap_errors: [] };

        const tryBootstrap = async (): Promise<
          "admin" | "profile" | "none" | "error"
        > => {
          try {
            const boot = (await invokeFunction("member-bootstrap", {}, { idempotent: true })) as {
              profile?: ProfileRow | null;
              member_private?: MemberPrivateRow | null;
              is_admin?: boolean;
            };
            if (boot.is_admin) {
              navigate("/admin", { replace: true });
              return "admin";
            }
            if (boot.profile) {
              p = boot.profile as ProfileRow;
              privateFromBootstrap = (boot.member_private ??
                null) as MemberPrivateRow | null;
              return "profile";
            }
            confirmedNoProfile = true;
            return "none";
          } catch (e) {
            diagnostics.bootstrap_errors.push(
              e instanceof Error ? e.message : String(e),
            );
            return "error";
          }
        };

        const maxAttempts = 8;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          if (attempt > 0) {
            await new Promise((r) => setTimeout(r, 120 * attempt));
          }
          if (attempt === 2 && !p) {
            await supabase.auth.refreshSession().catch(() => {});
          }
          diagnostics.attempts = attempt + 1;
          const { data, error } = await supabase
            .from("profiles")
            .select("*")
            .eq("auth_user_id", u.id)
            .maybeSingle();
          if (error && error.code !== "PGRST116") {
            diagnostics.profile_query_errors.push({
              code: error.code,
              message: error.message,
            });
          }
          if (data) {
            p = data as ProfileRow;
            break;
          }
          if (!p && (attempt === 0 || attempt === 2 || attempt === 5)) {
            const bt = await tryBootstrap();
            if (bt === "admin") return;
            if (bt === "profile") break;
          }
        }

        if (!p) {
          const bt = await tryBootstrap();
          if (bt === "admin") return;
        }

        if (!p) {
          setProfile(null);
          setPrivateRow(null);
          setProfileConfirmedMissing(confirmedNoProfile);
          // Genuine load failure (not "never registered"): give the member a reference code and
          // send the technical detail to the admin-only error log.
          if (!confirmedNoProfile) {
            const code = newErrorCode();
            setErrorCode(code);
            reportError(
              code,
              "member_profile_load",
              { ...diagnostics, auth_user_id: u.id },
              "Profile row did not load for a signed-in user",
            );
          }
          return;
        }
        setProfile(p);
        if (trayHydratedForRef.current !== p.id) {
          trayHydratedForRef.current = p.id;
          try {
            const saved = sessionStorage.getItem(`vmr_request_tray_v1:${p.id}`);
            if (saved) {
              const parsed = JSON.parse(saved);
              if (Array.isArray(parsed)) {
                setRawTray(parsed.filter((x): x is string => typeof x === "string"));
              }
            } else {
              setRawTray([]);
            }
          } catch {
            setRawTray([]);
          }
        }
        setProfileConfirmedMissing(false);
        setErrorCode(null);
        if (privateFromBootstrap !== undefined) {
          setPrivateRow(privateFromBootstrap);
        } else {
          let { data: m } = await supabase
            .from("member_private")
            .select("*")
            .eq("profile_id", p.id)
            .maybeSingle();
          if (!m) {
            try {
              const boot = (await invokeFunction("member-bootstrap", {}, { idempotent: true })) as {
                profile?: { id?: string } | null;
                member_private?: MemberPrivateRow | null;
              };
              if (boot.profile?.id === p.id && boot.member_private) {
                m = boot.member_private as MemberPrivateRow;
              }
            } catch {
              /* ignore */
            }
          }
          setPrivateRow(m as MemberPrivateRow | null);
        }

        // Status routing for the dashboard is handled in MemberAuthGate (<Navigate />) so we never
        // flash the browse UI or double-navigate. Stop here before loading candidates/bookmarks.
        if (
          p.status === "pending_approval" ||
          p.status === "rejected" ||
          profileNeedsMembershipExpiredRoute(p)
        ) {
          return;
        }

        const viewer = p;
        const myId = viewer.id;
        const myStatus = viewer.status;

        async function loadBrowseCandidates(): Promise<ProfileRow[]> {
          const rpc = await supabase.rpc("browse_opposite_profiles");
          // Only skip the table query when RPC returns rows. An empty array is still a successful
          // response: a stale SECURITY DEFINER function can yield [] (auth.uid() null) while RLS
          // on a direct .from('profiles') select still works with the JWT.
          if (!rpc.error && Array.isArray(rpc.data) && rpc.data.length > 0) {
            return rpc.data as ProfileRow[];
          }
          if (rpc.error) {
            console.warn(
              "browse_opposite_profiles RPC:",
              rpc.error.message,
              rpc.error.code,
            );
          }
          // RLS (`profiles_select_opposite_active` + own row) enforces opposite gender, active
          // status, membership, and hidden_reason (a paused member is still SELECTable by someone
          // who already requested them). Filter on hidden_reason here so this path matches
          // browse_opposite_profiles: no hidden profiles in the browse list either way.
          const { data, error } = await supabase
            .from("profiles")
            .select(
              "id, reference_number, gender, seeking_gender, first_name, age, created_at, updated_at, education, job_title, height_cm, weight_kg, diet, religion, community, nationality, place_of_birth, town_country_of_origin, future_settlement_plans, hobbies, photo_status, status, hidden_reason, membership_expires_at"
            )
            .neq("id", myId)
            .is("hidden_reason", null);
          if (error) {
            reportError(
              newErrorCode(),
              "member_browse_fallback_load",
              { code: error.code, details: error.details },
              error.message,
            );
          }
          return (data ?? []) as ProfileRow[];
        }

        let list = await loadBrowseCandidates();
        if (
          list.length === 0 &&
          (myStatus === "active" || myStatus === "matched")
        ) {
          await new Promise((r) => setTimeout(r, 900));
          list = await loadBrowseCandidates();
        }
        setCandidates(list);

        const { data: bm } = await supabase
          .from("bookmarks")
          .select("bookmarked_id")
          .eq("member_id", myId);
        setBookmarks((bm ?? []).map((x) => x.bookmarked_id as string));

        const { data: rq } = await supabase
          .from("requests")
          .select("id, created_at, candidate_ids, email_status")
          .eq("requester_id", myId)
          .order("created_at", { ascending: false });
        setRequests(rq ?? []);

        // Contact details of the people this member requested (same source as My requests).
        // Best-effort: a failure here must not break the dashboard.
        if ((rq ?? []).length > 0) {
          const { data: madeRows, error: madeErr } = await supabase.rpc("member_request_profiles", {
            p_request_ids: null,
          });
          if (madeErr) {
            console.warn("member_request_profiles RPC:", madeErr.message);
          } else {
            const byProfile: Record<string, IntroContact> = {};
            for (const row of (Array.isArray(madeRows) ? madeRows : []) as {
              profile_id: string;
              mobile: string | null;
              linkedin_url: string | null;
            }[]) {
              if (row.mobile) byProfile[row.profile_id] = { mobile: row.mobile, linkedin_url: row.linkedin_url };
            }
            setMadeIntroContacts(byProfile);
          }
        } else {
          setMadeIntroContacts({});
        }

        const { data: fbRows } = await supabase
          .from("feedback")
          .select("request_id, candidate_id")
          .eq("requester_id", myId)
          .eq("direction", "requester_on_candidate");
        const given = new Set(
          (fbRows ?? []).map(
            (r) => `${r.request_id as string}:${r.candidate_id as string}`,
          ),
        );

        // A purged candidate owes no feedback (the server gate agrees). The
        // purge nulls feedback.candidate_id, so feedback already given stops
        // matching. member_request_profiles returns every candidate that still
        // has a profile, whatever its state, so anyone absent has been purged.
        const removed = new Set<string>();
        const pendingRequestIds = (rq ?? [])
          .filter((r) =>
            ((r.candidate_ids as string[]) ?? []).some(
              (cid) => !given.has(`${r.id}:${cid}`),
            ),
          )
          .map((r) => r.id as string);
        if (pendingRequestIds.length > 0) {
          const { data: present, error: presentErr } = await supabase.rpc(
            "member_request_profiles",
            { p_request_ids: pendingRequestIds },
          );
          if (presentErr) {
            console.warn("request profiles query:", presentErr.message);
          } else {
            const presentKeys = new Set(
              ((present ?? []) as { request_id: string; profile_id: string }[]).map(
                (p) => `${p.request_id}:${p.profile_id}`,
              ),
            );
            for (const r of rq ?? []) {
              if (!pendingRequestIds.includes(r.id as string)) continue;
              for (const cid of (r.candidate_ids as string[]) ?? []) {
                const key = `${r.id}:${cid}`;
                if (!given.has(key) && !presentKeys.has(key)) removed.add(key);
              }
            }
          }
        }
        setFeedbackKeys(new Set([...given, ...removed]));
        setRemovedCandidateKeys(removed);

        // Feedback I have given about people who requested ME (optional, never blocking).
        const { data: revRows, error: revErr } = await supabase
          .from("feedback")
          .select("request_id")
          .eq("candidate_id", myId)
          .eq("direction", "candidate_on_requester");
        if (revErr) {
          // Column may predate the migration in local dev - never break the dashboard.
          console.warn("reverse feedback query:", revErr.message);
          setReverseFeedbackKeys(new Set());
        } else {
          setReverseFeedbackKeys(
            new Set((revRows ?? []).map((r) => r.request_id as string)),
          );
        }

        const { data: archRows, error: archErr } = await supabase
          .from("member_archived_requests")
          .select("request_id, direction")
          .eq("member_id", myId);
        if (archErr) {
          console.warn("archived requests query:", archErr.message);
          setArchivedRequests({ made: new Set(), received: new Set() });
        } else {
          const made = new Set<string>();
          const received = new Set<string>();
          for (const r of archRows ?? []) {
            const id = r.request_id as string;
            if ((r.direction as string) === "received") received.add(id);
            else made.add(id);
          }
          setArchivedRequests({ made, received });
        }

        // Mutual introductions: who has requested me. Best-effort - an
        // unapplied migration must not break the dashboard.
        const { data: reqOfMe, error: reqOfMeErr } = await supabase.rpc(
          "member_requesters_of_me",
        );
        if (reqOfMeErr) {
          console.warn("member_requesters_of_me RPC:", reqOfMeErr.message);
          setRequestersOfMe([]);
        } else {
          const rows = (Array.isArray(reqOfMe) ? reqOfMe : []) as {
            request_id: string;
            requested_at: string;
            profile_id: string;
            [k: string]: unknown;
          }[];
          // The same person may have requested more than once - keep the newest.
          const seen = new Set<string>();
          const mapped: RequesterOfMeRow[] = [];
          for (const row of rows) {
            if (seen.has(row.profile_id)) continue;
            seen.add(row.profile_id);
            const { profile_id, ...rest } = row;
            mapped.push({ ...(rest as unknown as RequesterOfMeRow), id: profile_id });
          }
          setRequestersOfMe(mapped);
        }
      } catch (e) {
        console.error("member loadAll:", e);
      } finally {
        if (!initialLoadDoneRef.current) {
          initialLoadDoneRef.current = true;
          setLoading(false);
        } else {
          setRefreshing(false);
        }
      }
    };

    loadChainRef.current = loadChainRef.current.catch(() => {}).then(run);
    await loadChainRef.current;
  }, [navigate]);

  useEffect(() => {
    void loadAll();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- intentionally runs once on mount

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        void loadAll();
      }, 400);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      if (t) clearTimeout(t);
    };
  }, [loadAll]);

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN") {
        // Skip the first SIGNED_IN event which fires on session restore at mount  -
        // the mount effect above handles that initial load.
        if (!mountedRef.current) {
          mountedRef.current = true;
          return;
        }
        void loadAll();
      }
      if (event === "SIGNED_OUT") {
        initialLoadDoneRef.current = false;
        // Clear stale member state immediately so the auth gate redirects correctly
        setUser(null);
        setProfile(null);
        setPrivateRow(null);
        setProfileConfirmedMissing(false);
        setCandidates([]);
        setBookmarks([]);
        setRequests([]);
        setFeedbackKeys(new Set());
        setRemovedCandidateKeys(new Set());
        setRequestersOfMe([]);
        setMadeIntroContacts({});
        setReverseFeedbackKeys(new Set());
        setArchivedRequests({ made: new Set(), received: new Set() });
        setRawTray([]);
        trayHydratedForRef.current = null;
        navigate("/", { replace: true });
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [loadAll, navigate]);

  const weeklyCap = useMemo(
    () => effectiveWeeklyCap(privateRow?.contact_request_weekly_bonus ?? 0),
    [privateRow?.contact_request_weekly_bonus],
  );
  const monthlyCap = useMemo(
    () => effectiveMonthlyCap(privateRow?.contact_request_monthly_bonus ?? 0),
    [privateRow?.contact_request_monthly_bonus],
  );
  const weeklyWindow = useMemo(
    () => computeWeeklyWindow(requests, weeklyCap),
    [requests, weeklyCap],
  );
  const monthlyWindow = useMemo(
    () => computeMonthlyWindow(requests, monthlyCap),
    [requests, monthlyCap],
  );
  const trayMax = useMemo(
    () =>
      computeTrayCapacity(
        weeklyWindow.remaining,
        monthlyWindow.remaining,
        weeklyCap,
        monthlyCap,
      ),
    [weeklyWindow.remaining, monthlyWindow.remaining, weeklyCap, monthlyCap],
  );
  const feedbackBlocking = useMemo(
    () => hasOutstandingFeedbackBlock(requests, feedbackKeys),
    [requests, feedbackKeys],
  );

  const requestedAndIntroducedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const r of requests) {
      for (const cid of (r.candidate_ids as string[]) ?? []) ids.add(cid);
    }
    for (const r of requestersOfMe) ids.add(r.id);
    return ids;
  }, [requests, requestersOfMe]);

  const tray = useMemo(() => {
    const filtered = rawTray.filter((id) => !requestedAndIntroducedIds.has(id));
    return filtered.slice(0, trayMax);
  }, [rawTray, requestedAndIntroducedIds, trayMax]);

  const atTrayCapacity = tray.length >= trayMax;

  useEffect(() => {
    if (!profile?.id) return;
    try {
      sessionStorage.setItem(`vmr_request_tray_v1:${profile.id}`, JSON.stringify(tray));
    } catch {
      /* sessionStorage unavailable */
    }
  }, [profile?.id, tray]);

  const toggleTray = useCallback(
    (id: string) => {
      setRawTray((prev) => {
        const clean = prev.filter((x) => !requestedAndIntroducedIds.has(x)).slice(0, trayMax);
        if (clean.includes(id)) {
          return clean.filter((x) => x !== id);
        }
        if (feedbackBlocking || clean.length >= trayMax) return clean;
        return [...clean, id];
      });
    },
    [feedbackBlocking, requestedAndIntroducedIds, trayMax],
  );

  const toggleBookmark = useCallback(
    async (id: string) => {
      if (!profile) return;
      const prev = bookmarks;
      if (prev.includes(id)) {
        setBookmarks((b) => b.filter((x) => x !== id));
        const { error } = await supabase
          .from("bookmarks")
          .delete()
          .eq("member_id", profile.id)
          .eq("bookmarked_id", id);
        if (error) {
          setBookmarks(prev);
          setNotice({ type: 'error', text: `Could not remove bookmark: ${error.message}` });
        } else {
          setNotice(null);
        }
      } else {
        setBookmarks((b) => [...b, id]);
        const { error } = await supabase
          .from("bookmarks")
          .insert({ member_id: profile.id, bookmarked_id: id });
        if (error) {
          setBookmarks(prev);
          setNotice({ type: 'error', text: `Could not save bookmark: ${error.message}` });
        } else {
          setNotice({ type: 'success', text: 'Profile saved to bookmarks.' });
        }
      }
    },
    [profile, bookmarks],
  );

  const introducedContacts = useMemo(() => {
    const map = new Map<string, IntroContact>();
    for (const [id, c] of Object.entries(madeIntroContacts)) map.set(id, c);
    for (const r of requestersOfMe) {
      if (r.mobile && !map.has(r.id)) map.set(r.id, { mobile: r.mobile, linkedin_url: r.linkedin_url ?? null });
    }
    return map;
  }, [madeIntroContacts, requestersOfMe]);

  const value = useMemo(
    () => ({
      user,
      profile,
      privateRow,
      profileConfirmedMissing,
      errorCode,
      loading,
      refreshing,
      candidates,
      bookmarks,
      requests,
      feedbackKeys,
      removedCandidateKeys,
      requestersOfMe,
      introducedContacts,
      reverseFeedbackKeys,
      archivedRequests,
      tray,
      setTray: setRawTray,
      toggleTray,
      weeklyCap,
      monthlyCap,
      weeklyWindow,
      monthlyWindow,
      trayMax,
      atTrayCapacity,
      feedbackBlocking,
      notice,
      clearNotice: () => setNotice(null),
      loadAll,
      toggleBookmark,
    }),
    [
      user,
      profile,
      privateRow,
      profileConfirmedMissing,
      errorCode,
      loading,
      refreshing,
      candidates,
      bookmarks,
      requests,
      feedbackKeys,
      removedCandidateKeys,
      requestersOfMe,
      introducedContacts,
      reverseFeedbackKeys,
      archivedRequests,
      tray,
      toggleTray,
      weeklyCap,
      monthlyCap,
      weeklyWindow,
      monthlyWindow,
      trayMax,
      atTrayCapacity,
      feedbackBlocking,
      notice,
      loadAll,
      toggleBookmark,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Guards: use inside MemberDataProvider after load. */
export function MemberAuthGate({ children }: { children: ReactNode }) {
  const { user, profile, profileConfirmedMissing, errorCode, loading, loadAll } =
    useMemberArea();
  if (loading) {
    return (
      <div className="layout-max" style={{ padding: 40 }}>
        Loading…
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  // Admins do not have member profiles; never send them through /register.
  if (isAdminUser(user)) return <Navigate to="/admin" replace />;
  if (profile?.status === "pending_approval") {
    return <Navigate to="/registration-pending" replace />;
  }
  if (profile?.status === "rejected") {
    return <Navigate to="/registration-rejected" replace />;
  }
  if (profile && profileNeedsMembershipExpiredRoute(profile)) {
    return <Navigate to="/membership-expired" replace />;
  }
  // Signed in + verified, but registration was never submitted (bootstrap confirmed the profile
  // row does not exist): send them back to finish registering rather than a dead-end error.
  if (!profile && profileConfirmedMissing) {
    return <Navigate to="/register" replace />;
  }
  if (!profile) {
    return (
      <div
        className="layout-max"
        style={{ padding: "48px 16px", maxWidth: 560 }}
      >
        <h1 style={{ marginTop: 0 }}>Could not load your account</h1>
        <p style={{ color: "var(--color-text-secondary)", lineHeight: 1.55 }}>
          You are signed in, but your membership record did not load. This is
          often temporary - try again, or sign out and sign back in. If it keeps
          happening, contact{" "}
          <a href="mailto:matrimonial@vanikcouncil.uk">
            matrimonial@vanikcouncil.uk
          </a>
          .
        </p>
        {errorCode && (
          <p
            style={{
              marginTop: 16,
              fontSize: 14,
              color: "var(--color-text-secondary)",
            }}
          >
            Please quote reference{" "}
            <strong style={{ letterSpacing: "0.04em" }}>{errorCode}</strong> if
            you contact us.
          </p>
        )}
        <div
          style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 24 }}
        >
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void loadAll()}
          >
            Try again
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void supabase.auth.signOut()}
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
