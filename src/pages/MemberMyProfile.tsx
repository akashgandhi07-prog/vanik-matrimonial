import { useEffect, useMemo, useState } from 'react';
import imageCompression from 'browser-image-compression';
import ProfileCard from '../components/ProfileCard';
import { ProfileModal } from '../member/ProfileModal';
import { ProfileThumb } from '../member/ProfileThumb';
import type { MemberPrivateRow, ProfileRow } from '../member/memberContext';
import { useMemberArea } from '../member/memberContext';
import { cmToFeetInches, HEIGHT_OPTIONS } from '../lib/heights';
import { rejectReasonIfNotJpegOrPng } from '../lib/profilePhotoAccept';
import { sanitizeText } from '../lib/sanitize';
import { isValidPlaceField } from '../lib/registerValidation';
import { invokeFunction, supabase } from '../lib/supabase';
import { userFacingAuthError } from '../lib/auth';
import { friendlyUploadError } from '../lib/uploadError';
import { normalizeLinkedInUrl } from '../lib/linkedin';
import { newErrorCode, reportError } from '../lib/errorLog';
import { useNavigate } from 'react-router-dom';
const DIET_OPTIONS = ['Veg', 'Non-veg', 'Vegan', 'Jain', 'Pescetarian'] as const;

type FormProps = {
  profile: ProfileRow;
  privateRow: MemberPrivateRow;
  loadAll: () => Promise<void>;
};

type ProfilePhoto = {
  id: string;
  storage_path: string;
  position: number;
  is_primary: boolean;
  signed_url: string | null;
};

function MemberMyProfileForm({ profile: p, privateRow, loadAll }: FormProps) {
  const navigate = useNavigate();
  const [education, setEducation] = useState(p.education ?? '');
  const [jobTitle, setJobTitle] = useState(p.job_title ?? '');
  const [hobbies, setHobbies] = useState(p.hobbies ?? '');
  const [future, setFuture] = useState(p.future_settlement_plans ?? '');
  const [nationality, setNationality] = useState(p.nationality ?? '');
  const [town, setTown] = useState(p.town_country_of_origin ?? '');
  const [height, setHeight] = useState<number | ''>(p.height_cm ?? '');
  const [diet, setDiet] = useState(p.diet ?? 'Veg');
  const [linkedin, setLinkedin] = useState(privateRow.linkedin_url ?? '');
  const [pwCurr, setPwCurr] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConf, setPwConf] = useState('');
  const [pwStatus, setPwStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [pwError, setPwError] = useState('');
  const [delOpen, setDelOpen] = useState(false);
  const [delConfirm, setDelConfirm] = useState('');
  const [delError, setDelError] = useState('');
  const [photos, setPhotos] = useState<ProfilePhoto[]>([]);
  const [dragPhotoIndex, setDragPhotoIndex] = useState<number | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [photoSaving, setPhotoSaving] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [seeking, setSeeking] = useState<'Male' | 'Female' | 'Both'>(() =>
    p.seeking_gender ?? (p.gender === 'Female' ? 'Male' : 'Female')
  );
  const [paused, setPaused] = useState(() => p.hidden_reason === 'member_paused');
  const [pauseSaving, setPauseSaving] = useState(false);
  const [pauseError, setPauseError] = useState('');
  const [pauseFormOpen, setPauseFormOpen] = useState(false);
  const [pauseReason, setPauseReason] = useState('');
  const [pauseNote, setPauseNote] = useState('');

  useEffect(() => {
    setSeeking(p.seeking_gender ?? (p.gender === 'Female' ? 'Male' : 'Female'));
  }, [p.seeking_gender, p.gender, p.id]);

  useEffect(() => {
    setPaused(p.hidden_reason === 'member_paused');
  }, [p.hidden_reason, p.id]);

  const nonPrimaryOrdered = useMemo(() => {
    return [...photos].filter((x) => !x.is_primary).sort((a, b) => a.position - b.position);
  }, [photos]);

  // Members may only move their own listing between "listed" and "paused by me"; a staff
  // hide or a matched flag is not theirs to clear (enforced by enforce_profile_member_update).
  const canPause = p.status === 'active' && (p.hidden_reason == null || p.hidden_reason === 'member_paused');

  async function setPauseState(next: boolean, reason?: string, note?: string) {
    if (!canPause) return;
    const prev = paused;
    setPaused(next);
    setPauseSaving(true);
    setPauseError('');
    const { error } = await supabase
      .from('profiles')
      .update({ hidden_reason: next ? 'member_paused' : null })
      .eq('id', p.id);
    if (error) {
      const code = newErrorCode();
      reportError(code, 'member_pause_save', { next, code: error.code }, error.message);
      setPauseError(`Sorry, we could not update your listing. Please try again. (Reference ${code}.)`);
      setPaused(prev);
    } else {
      if (next && reason) {
        // Best-effort: knowing why members pause matters to the register team,
        // but a logging hiccup must never block the pause itself.
        const { error: fbErr } = await supabase.from('pause_feedback').insert({
          profile_id: p.id,
          reason,
          note: note?.trim() ? note.trim().slice(0, 500) : null,
        });
        if (fbErr) console.warn('pause_feedback insert:', fbErr.message);
      }
      setPauseFormOpen(false);
      setPauseReason('');
      setPauseNote('');
      void loadAll();
    }
    setPauseSaving(false);
  }

  const heightCm = height === '' ? null : Number(height);
  const initialHeight = p.height_cm == null ? '' : Number(p.height_cm);
  const hasUnsavedChanges = useMemo(() => {
    return (
      education !== (p.education ?? '') ||
      jobTitle !== (p.job_title ?? '') ||
      hobbies !== (p.hobbies ?? '') ||
      future !== (p.future_settlement_plans ?? '') ||
      nationality !== (p.nationality ?? '') ||
      town !== (p.town_country_of_origin ?? '') ||
      height !== initialHeight ||
      diet !== (p.diet ?? 'Veg') ||
      seeking !== (p.seeking_gender ?? (p.gender === 'Female' ? 'Male' : 'Female')) ||
      linkedin !== (privateRow.linkedin_url ?? '')
    );
  }, [
    linkedin,
    privateRow.linkedin_url,
    education,
    jobTitle,
    hobbies,
    future,
    nationality,
    town,
    height,
    initialHeight,
    diet,
    seeking,
    p.education,
    p.job_title,
    p.hobbies,
    p.future_settlement_plans,
    p.nationality,
    p.town_country_of_origin,
    p.diet,
    p.seeking_gender,
    p.gender,
  ]);

  async function saveField() {
    if (!hasUnsavedChanges) return;
    const nextErrors: Record<string, string> = {};
    if (!education.trim() || education.trim().length < 3) {
      nextErrors.education = 'Enter at least 3 characters for education.';
    }
    if (!jobTitle.trim()) {
      nextErrors.jobTitle = 'Job title is required.';
    }
    if (!hobbies.trim() || hobbies.trim().length < 3) {
      nextErrors.hobbies = 'Add at least a short hobbies description.';
    }
    if (future.trim().length > 200) {
      nextErrors.future = 'Future settlement plans must be 200 characters or less.';
    }
    if (!isValidPlaceField(nationality, 100)) {
      nextErrors.nationality = 'Enter your nationality (at least 2 characters).';
    }
    if (!isValidPlaceField(town, 200)) {
      nextErrors.town = 'Enter town and country of origin.';
    }
    if (height === '') {
      nextErrors.height = 'Please select your height.';
    }
    if (!DIET_OPTIONS.includes(diet as (typeof DIET_OPTIONS)[number])) {
      nextErrors.diet = 'Please choose a valid diet option.';
    }
    if (!['Male', 'Female', 'Both'].includes(seeking)) {
      nextErrors.seeking = 'Please choose who you want to browse.';
    }
    const linkedinNormalized = normalizeLinkedInUrl(linkedin);
    if (linkedinNormalized === null) {
      nextErrors.linkedin = 'Enter your LinkedIn profile link, e.g. linkedin.com/in/your-name, or leave it blank.';
    }
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setSaveStatus('error');
      setSaveError('Please correct the highlighted fields and save again.');
      return;
    }
    setSaveStatus('saving');
    setSaveError('');
    const { error } = await supabase
      .from('profiles')
      .update({
        education: sanitizeText(education, 500),
        job_title: sanitizeText(jobTitle, 200),
        hobbies: sanitizeText(hobbies, 400),
        future_settlement_plans: sanitizeText(future, 200),
        nationality: sanitizeText(nationality, 100),
        town_country_of_origin: sanitizeText(town, 200),
        height_cm: height === '' ? null : Number(height),
        diet,
        seeking_gender: seeking,
      })
      .eq('id', p.id);
    // LinkedIn lives on member_private, which members cannot update directly.
    const linkedinError =
      !error && linkedinNormalized !== (privateRow.linkedin_url ?? '')
        ? (await supabase.rpc('set_my_linkedin_url', { p_url: linkedinNormalized ?? '' })).error
        : null;
    if (linkedinError) {
      const code = newErrorCode();
      reportError(code, 'member_linkedin_save', { code: linkedinError.code }, linkedinError.message);
      setSaveStatus('error');
      setSaveError(`Your profile was saved, but the LinkedIn link could not be. Please try again. (Reference ${code}.)`);
    } else if (error) {
      const sessionExpired = /row-level security|jwt|unauthor/i.test(error.message);
      const code = newErrorCode();
      // Report every failure that is not an expired session: a server-side rejection here
      // blocks every member from editing, so it must alert rather than sit in the console.
      if (!sessionExpired) reportError(code, 'member_profile_save', { code: error.code }, error.message);
      setSaveStatus('error');
      setSaveError(
        sessionExpired
          ? 'Your session has expired. Please sign in again and retry.'
          : `Sorry, we could not save your profile. Please try again. (Reference ${code}.)`,
      );
    } else {
      setSaveStatus('saved');
      void loadAll();
      setTimeout(() => setSaveStatus('idle'), 3000);
    }
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError('');
    if (!pwCurr) {
      setPwError('Please enter your current password.');
      return;
    }
    if (pwNew.length < 8) {
      setPwError('New password must be at least 8 characters.');
      return;
    }
    if (pwNew !== pwConf) {
      setPwError('New passwords do not match.');
      return;
    }
    setPwStatus('saving');
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const emailForReauth = (user?.email ?? privateRow.email ?? '').trim();
    if (emailForReauth) {
      const { error: reauthErr } = await supabase.auth.signInWithPassword({
        email: emailForReauth,
        password: pwCurr,
      });
      if (reauthErr) {
        setPwStatus('error');
        setPwError(userFacingAuthError({ message: 'reauth_current_password' }));
        return;
      }
    }
    const { error } = await supabase.auth.updateUser({ password: pwNew });
    if (error) {
      setPwStatus('error');
      setPwError(userFacingAuthError(error));
      return;
    }
    setPwStatus('saved');
    setPwCurr('');
    setPwNew('');
    setPwConf('');
    // Sign out after password change for security
    setTimeout(async () => {
      await supabase.auth.signOut();
      navigate('/login?reset=1');
    }, 1500);
  }

  async function loadPhotos() {
    const data = (await invokeFunction('member-manage-photos', { action: 'list' })) as {
      photos?: Array<{ id: string; storage_path: string; position: number; is_primary: boolean }>;
    };
    const rows = [...(data.photos ?? [])].sort((a, b) => a.position - b.position);
    const signed = await Promise.all(
      rows.map(async (row) => {
        const { data: signedData } = await supabase.storage.from('profile-photos').createSignedUrl(row.storage_path, 3600);
        return {
          ...row,
          signed_url: signedData?.signedUrl ?? null,
        };
      })
    );
    setPhotos(signed);
  }

  useEffect(() => {
    void loadPhotos();
  }, [p.id]);

  async function uploadOneNewPhoto(file: File): Promise<void> {
    const { data: s } = await supabase.auth.getSession();
    const uid = s.session?.user.id;
    if (!uid) throw new Error('Not signed in. Please refresh and try again.');
    const reject = rejectReasonIfNotJpegOrPng(file);
    if (reject) throw new Error(reject);
    const compressed = await imageCompression(file, {
      maxSizeMB: 0.2,
      maxWidthOrHeight: 800,
      useWebWorker: true,
    });
    const ext = compressed.type === 'image/png' ? 'png' : 'jpg';
    const path = `${p.gender}/${uid}/photo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
    const { error: upErr } = await supabase.storage.from('profile-photos').upload(path, compressed, {
      upsert: true,
      contentType: compressed.type || 'image/jpeg',
    });
    if (upErr) {
      console.error('member photo upload:', upErr.message);
      throw new Error(friendlyUploadError(upErr, 'photo'));
    }
    await invokeFunction('member-manage-photos', { action: 'add', storage_path: path });
  }

  async function addPhotosFromFileInput(files: File[]) {
    const list = Array.from(files).slice(0, 3);
    if (list.length === 0) return;
    setPhotoSaving(true);
    setPhotoError('');
    let added = false;
    try {
      let count = photos.length;
      for (const file of list) {
        if (count >= 3) break;
        await uploadOneNewPhoto(file);
        count += 1;
        added = true;
        await loadPhotos();
      }
      if (added) void loadAll();
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : 'Could not upload photo.');
    } finally {
      setPhotoSaving(false);
    }
  }

  async function removePhoto(photoId: string) {
    setPhotoSaving(true);
    setPhotoError('');
    try {
      await invokeFunction('member-manage-photos', { action: 'remove', photo_id: photoId });
      await loadPhotos();
      void loadAll();
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : 'Could not remove photo.');
    } finally {
      setPhotoSaving(false);
    }
  }

  async function setPrimary(photoId: string) {
    setPhotoSaving(true);
    setPhotoError('');
    try {
      await invokeFunction('member-manage-photos', { action: 'set_primary', photo_id: photoId });
      await loadPhotos();
      void loadAll();
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : 'Could not set primary photo.');
    } finally {
      setPhotoSaving(false);
    }
  }

  async function movePhoto(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || from >= photos.length || to >= photos.length) return;
    setPhotoSaving(true);
    setPhotoError('');
    try {
      await invokeFunction('member-manage-photos', { action: 'reorder', from_index: from, to_index: to });
      await loadPhotos();
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : 'Could not reorder photos.');
    } finally {
      setPhotoSaving(false);
    }
  }

  const primaryPhoto = useMemo(
    () => photos.find((x) => x.is_primary) ?? photos[0] ?? null,
    [photos]
  );
  const [previewCardOpen, setPreviewCardOpen] = useState(false);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);

  const liveCandidate = useMemo<ProfileRow>(
    () => ({
      ...p,
      education: education.trim() || p.education,
      job_title: jobTitle.trim() || p.job_title,
      hobbies: hobbies.trim() || p.hobbies,
      future_settlement_plans: future.trim() || p.future_settlement_plans,
      nationality: nationality.trim() || p.nationality,
      town_country_of_origin: town.trim() || p.town_country_of_origin,
      height_cm: heightCm,
      diet,
    }),
    [p, education, jobTitle, hobbies, future, nationality, town, heightCm, diet]
  );

  const signedPhotoUrls = useMemo(
    () => photos.map((ph) => ph.signed_url).filter((u): u is string => !!u),
    [photos]
  );

  return (
    <div className="member-my-profile-grid">
      <div className="card">
        <h3 style={{ marginTop: 0 }}>How others see you</h3>
        <ProfileThumb
          key={primaryPhoto ? `${primaryPhoto.id}:${primaryPhoto.storage_path}` : `${p.id}:thumb`}
          profileId={p.id}
          firstName={p.first_name}
        />
        <p style={{ marginTop: 12, marginBottom: 8 }}>
          {p.first_name}, {p.age}
        </p>
        <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '0 0 10px', lineHeight: 1.5 }}>
          In <strong>Browse</strong>, your card is anonymous (no name, photo, or contact details). Once an introduction
          is made, the other member sees your full profile, photos, and contact details.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: 13, padding: '6px 12px' }}
            onClick={() => setPreviewCardOpen((v) => !v)}
          >
            {previewCardOpen ? 'Hide Browse card preview' : 'Preview my Browse card'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: 13, padding: '6px 12px' }}
            onClick={() => setPreviewModalOpen(true)}
          >
            Preview full profile &amp; photos
          </button>
        </div>
        {previewCardOpen && (
          <div
            style={{
              marginBottom: 16,
              padding: 12,
              borderRadius: 12,
              background: 'var(--color-surface-muted)',
              border: '1px solid var(--color-border)',
            }}
          >
            <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
              <strong>Anonymous Browse card preview</strong> (updates live as you edit your details):
            </p>
            <ProfileCard
              age={liveCandidate.age}
              gender={liveCandidate.gender}
              profession={liveCandidate.job_title}
              height={liveCandidate.height_cm ? cmToFeetInches(liveCandidate.height_cm) : null}
              diet={liveCandidate.diet}
              location={liveCandidate.place_of_birth}
              religion={liveCandidate.religion}
              nationality={liveCandidate.nationality}
              education={liveCandidate.education}
              hobbies={liveCandidate.hobbies}
              settlement={liveCandidate.future_settlement_plans}
              onOpen={() => setPreviewModalOpen(true)}
            />
          </div>
        )}

        <h3 style={{ margin: '20px 0 0', fontSize: 17 }}>Your photos</h3>
        <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '6px 0 12px', lineHeight: 1.5 }}>
          Manage pictures here. The large preview above updates when you change which photo is main.
        </p>
        {photos.length < 3 && (
          <div
            style={{
              background: 'var(--color-accent-soft)',
              border: '1px solid rgba(199, 148, 51, 0.3)',
              borderRadius: 10,
              padding: '10px 12px',
              margin: '0 0 12px',
              fontSize: 14,
              lineHeight: 1.5,
            }}
          >
            <strong>
              You have {photos.length} of 3 photos. Add {3 - photos.length === 1 ? 'one more' : `${3 - photos.length} more`}.
            </strong>{' '}
            When someone receives your details, your photos are the first thing they look at. Three clear photos give
            them a much better sense of who you are and make it easier for them to get in touch.
          </div>
        )}
        <ul
          style={{
            fontSize: 13,
            color: 'var(--color-text-secondary)',
            margin: '0 0 12px',
            paddingLeft: 20,
            lineHeight: 1.5,
          }}
        >
          <li style={{ marginBottom: 8 }}>
            <strong>Up to 3 photos in total.</strong> If you only have your main picture so far, you may upload{' '}
            <strong>two more</strong> (for 3 altogether). The site never stores more than three.
          </li>
          <li style={{ marginBottom: 8 }}>
            <strong>Replace any slot.</strong> Use <strong>Remove</strong> on a photo you want to drop, then upload again,
            or free a slot first if you are already at three. Your profile always keeps at least one photo, so to
            change your only photo, upload the new one first and then remove the old one.
          </li>
          <li style={{ marginBottom: 0 }}>
            <strong>Change order or the main image.</strong> Drag rows to reorder the gallery. Use <strong>Set main</strong>{' '}
            so the right picture is the first one people see once they have your details. Pick a main
            photo where <strong>your face is clearly visible</strong>, not a distant or full-length shot.
          </li>
        </ul>
        <label className="label" htmlFor="mp-photo-file">
          Add or replace a photo (JPG or PNG)
        </label>
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '4px 0 8px' }}>
          Your main photo should be a clear close-up where your face is easy to see - head and shoulders works best.
          Full-length or distant shots are fine as extra photos. Group photos are not accepted.
        </p>
        <input
          id="mp-photo-file"
          type="file"
          accept="image/jpeg,image/png"
          multiple
          disabled={photoSaving}
          onChange={(e) => {
            // Copy the FileList before clearing the input: it is live, so
            // resetting value first would empty it and make upload a no-op.
            const picked = Array.from(e.target.files ?? []);
            e.currentTarget.value = '';
            void addPhotosFromFileInput(picked);
          }}
        />
        {photoSaving && (
          <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>
            Uploading and compressing photo…
          </p>
        )}
        {photoError && (
          <p style={{ fontSize: 13, color: 'var(--color-danger)', margin: '4px 0 0' }}>{photoError}</p>
        )}
        {photos.length > 0 && (
          <div style={{ marginTop: 10, display: 'grid', gap: 10 }}>
            {photos.map((photo, idx) => {
              const thumbSize = photo.is_primary ? 132 : 76;
              const additionalIdx = !photo.is_primary
                ? nonPrimaryOrdered.findIndex((x) => x.id === photo.id) + 1
                : 0;
              return (
                <div
                  key={photo.id}
                  draggable
                  onDragStart={() => setDragPhotoIndex(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragPhotoIndex != null) void movePhoto(dragPhotoIndex, idx);
                    setDragPhotoIndex(null);
                  }}
                  style={{
                    display: 'flex',
                    gap: 12,
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    border: photo.is_primary ? '2px solid var(--color-success)' : '1px solid var(--color-border)',
                    borderRadius: 10,
                    padding: photo.is_primary ? 12 : 8,
                    background: photo.is_primary ? 'var(--color-surface-muted)' : undefined,
                  }}
                >
                  {photo.signed_url ? (
                    <img
                      src={photo.signed_url}
                      alt={photo.is_primary ? 'Main profile photo' : `Additional photo ${additionalIdx}`}
                      style={{
                        width: thumbSize,
                        height: thumbSize,
                        objectFit: 'cover',
                        borderRadius: 8,
                        flexShrink: 0,
                        boxShadow: photo.is_primary ? '0 1px 4px rgba(0,0,0,0.12)' : undefined,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: thumbSize,
                        height: thumbSize,
                        borderRadius: 8,
                        background: 'var(--color-surface-muted)',
                        flexShrink: 0,
                      }}
                    />
                  )}
                  <div style={{ flex: 1, minWidth: 160 }}>
                    <p style={{ margin: 0, fontSize: 14, fontWeight: photo.is_primary ? 600 : 400 }}>
                      {photo.is_primary ? 'Main photo' : `Additional photo ${additionalIdx}`}
                    </p>
                    <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                      {photo.is_primary
                        ? 'First image shown in your profile after an introduction (photos are never shown on browse cards).'
                        : 'Shown in your full profile gallery after an introduction.'}
                    </p>
                    <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                      Drag this row to reorder.
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
                    {!photo.is_primary && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={photoSaving}
                        onClick={() => void setPrimary(photo.id)}
                      >
                        Set main
                      </button>
                    )}
                    {/* The last photo cannot be removed (member-manage-photos refuses it too). */}
                    {photos.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={photoSaving}
                        onClick={() => void removePhoto(photo.id)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {canPause && (
          <>
            <hr style={{ margin: '20px 0', border: 'none', borderTop: '1px solid var(--color-border)' }} />
            <h4 style={{ margin: '0 0 8px', fontSize: 15 }}>Pause my profile</h4>
            <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
              Maybe you&apos;re busy or not looking for anyone to contact you for a short time? Pausing hides you from
              browse and saved lists. People who already sent you a contact request can still see you in their My
              requests. If you&apos;re still paused after about a month, we&apos;ll send one email to remind you. Your
              membership keeps running while you&apos;re paused, and you can unpause any time.
            </p>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                cursor: pauseSaving ? 'wait' : 'pointer',
                fontSize: 14,
              }}
            >
              <input
                type="checkbox"
                checked={paused || pauseFormOpen}
                disabled={pauseSaving}
                onChange={(e) => {
                  if (e.target.checked) {
                    setPauseFormOpen(true);
                  } else {
                    setPauseFormOpen(false);
                    setPauseReason('');
                    setPauseNote('');
                    if (paused) void setPauseState(false);
                  }
                }}
              />
              <span>{paused ? 'Profile paused (hidden from browse)' : 'Pause my profile'}</span>
            </label>
            {pauseFormOpen && !paused && (
              <div
                style={{
                  marginTop: 12,
                  padding: '12px 14px',
                  borderRadius: 10,
                  border: '1px solid var(--color-border)',
                  background: 'var(--color-surface-muted)',
                }}
              >
                <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 600 }}>
                  Before you pause - may we ask why? It helps us understand how the register is working.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14 }}>
                  {(
                    [
                      ['found_here', 'I found someone through this register'],
                      ['found_elsewhere', 'I found someone elsewhere'],
                      ['taking_break', 'Taking a break for now'],
                      ['other', 'Another reason'],
                      ['prefer_not_say', 'Prefer not to say'],
                    ] as [string, string][]
                  ).map(([value, label]) => (
                    <label key={value} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name="pause-reason"
                        value={value}
                        checked={pauseReason === value}
                        onChange={() => setPauseReason(value)}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                {(pauseReason === 'other' || pauseReason === 'found_here' || pauseReason === 'found_elsewhere') && (
                  <textarea
                    value={pauseNote}
                    onChange={(e) => setPauseNote(e.target.value)}
                    rows={2}
                    maxLength={500}
                    placeholder="Anything you'd like to add (optional)"
                    style={{ width: '100%', marginTop: 10, fontSize: 13 }}
                  />
                )}
                <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={pauseSaving || !pauseReason}
                    onClick={() => void setPauseState(true, pauseReason, pauseNote)}
                  >
                    Pause my profile
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={pauseSaving}
                    onClick={() => {
                      setPauseFormOpen(false);
                      setPauseReason('');
                      setPauseNote('');
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {pauseSaving && (
              <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-text-secondary)' }}>Updating…</p>
            )}
            {pauseError && (
              <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--color-danger)' }}>{pauseError}</p>
            )}
          </>
        )}
        {p.status === 'active' && p.hidden_reason === 'matched' && (
          <>
            <hr style={{ margin: '20px 0', border: 'none', borderTop: '1px solid var(--color-border)' }} />
            <h4 style={{ margin: '0 0 8px', fontSize: 15 }}>Your profile is off the register</h4>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
              You&apos;re marked as matched, so your profile is hidden from browse. If that&apos;s changed and
              you&apos;d like to be listed again, email{' '}
              <a href="mailto:matrimonial@vanikcouncil.uk">matrimonial@vanikcouncil.uk</a>.
            </p>
          </>
        )}
        {p.status === 'active' && p.hidden_reason === 'admin' && (
          <>
            <hr style={{ margin: '20px 0', border: 'none', borderTop: '1px solid var(--color-border)' }} />
            <h4 style={{ margin: '0 0 8px', fontSize: 15 }}>Your profile is off the register</h4>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
              Your profile has been taken off the register by the register team. Please email{' '}
              <a href="mailto:matrimonial@vanikcouncil.uk">matrimonial@vanikcouncil.uk</a> if you have questions.
            </p>
          </>
        )}
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Edit profile</h3>
        <p style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          Changes save when you click &quot;Save changes&quot;. These fields do not require admin approval.
        </p>
        <div
          className="member-form-actions"
          style={{
            position: 'sticky',
            top: 8,
            zIndex: 5,
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: 10,
            padding: 10,
            margin: '0 0 10px',
          }}
        >
          <button
            type="button"
            className="btn btn-primary"
            disabled={saveStatus === 'saving' || !hasUnsavedChanges}
            onClick={() => void saveField()}
          >
            {saveStatus === 'saving' ? 'Saving…' : 'Save changes'}
          </button>
          {saveStatus === 'saved' && (
            <span style={{ color: 'var(--color-success)', fontSize: 14 }}>✓ Saved</span>
          )}
          {saveStatus === 'error' && (
            <span style={{ color: 'var(--color-danger)', fontSize: 14 }}>
              Failed to save{saveError ? `: ${saveError}` : ''}
            </span>
          )}
          {saveStatus !== 'saving' && hasUnsavedChanges && (
            <span style={{ color: 'var(--color-warning)', fontSize: 13 }}>Unsaved changes</span>
          )}
          {saveStatus !== 'saving' && !hasUnsavedChanges && saveStatus !== 'saved' && (
            <span style={{ color: 'var(--color-text-secondary)', fontSize: 13 }}>No pending changes</span>
          )}
        </div>
        <div style={{ display: 'grid', gap: 10 }}>
          <div>
            <label className="label" htmlFor="mp-seeking">
              I want to browse profiles of
            </label>
            <select id="mp-seeking" value={seeking} onChange={(e) => setSeeking(e.target.value as typeof seeking)}>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
              <option value="Both">Both</option>
            </select>
            <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>
              Who you can see and request contact details for. Save to apply.
            </p>
            {fieldErrors.seeking && <p className="field-error">{fieldErrors.seeking}</p>}
          </div>
          <div>
            <label className="label" htmlFor="mp-education">
              Education
            </label>
            <textarea
              id="mp-education"
              value={education}
              onChange={(e) => setEducation(e.target.value)}
            />
            {fieldErrors.education && <p className="field-error">{fieldErrors.education}</p>}
          </div>
          <div>
            <label className="label" htmlFor="mp-job">
              Job title
            </label>
            <input id="mp-job" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
            {fieldErrors.jobTitle && <p className="field-error">{fieldErrors.jobTitle}</p>}
          </div>
          <div>
            <label className="label" htmlFor="mp-linkedin">
              LinkedIn profile <span className="badge badge-muted">optional</span>
            </label>
            <p className="field-hint" style={{ marginTop: 0 }}>
              Only shared with members you are introduced to, alongside your mobile number. Never shown while browsing.
            </p>
            <input
              id="mp-linkedin"
              type="url"
              inputMode="url"
              placeholder="e.g. linkedin.com/in/your-name"
              value={linkedin}
              onChange={(e) => setLinkedin(e.target.value)}
              onBlur={() => {
                const n = normalizeLinkedInUrl(linkedin);
                if (n) setLinkedin(n);
              }}
            />
            {fieldErrors.linkedin && <p className="field-error">{fieldErrors.linkedin}</p>}
          </div>
          <div>
            <label className="label" htmlFor="mp-hobbies">
              Hobbies
            </label>
            <textarea
              id="mp-hobbies"
              value={hobbies}
              onChange={(e) => setHobbies(e.target.value)}
              maxLength={400}
            />
            {fieldErrors.hobbies && <p className="field-error">{fieldErrors.hobbies}</p>}
          </div>
          <div>
            <label className="label" htmlFor="mp-future">
              Future settlement plans
            </label>
            <textarea
              id="mp-future"
              value={future}
              onChange={(e) => setFuture(e.target.value)}
              maxLength={200}
            />
            {fieldErrors.future && <p className="field-error">{fieldErrors.future}</p>}
          </div>
          <div>
            <label className="label" htmlFor="mp-nationality">
              Nationality
            </label>
            <input id="mp-nationality" value={nationality} onChange={(e) => setNationality(e.target.value)} />
            {fieldErrors.nationality && <p className="field-error">{fieldErrors.nationality}</p>}
          </div>
          <div>
            <label className="label" htmlFor="mp-town">
              Town / country of origin
            </label>
            <input id="mp-town" value={town} onChange={(e) => setTown(e.target.value)} />
            {fieldErrors.town && <p className="field-error">{fieldErrors.town}</p>}
          </div>
          <div>
            <label className="label" htmlFor="mp-height">
              Height{heightCm != null && !Number.isNaN(heightCm) ? ` (${cmToFeetInches(heightCm)})` : ''}
            </label>
            <select
              id="mp-height"
              value={height === '' ? '' : String(height)}
              onChange={(e) => setHeight(e.target.value ? Number(e.target.value) : '')}
            >
              <option value="">Select…</option>
              {HEIGHT_OPTIONS.map((h) => (
                <option key={h.cm} value={h.cm}>
                  {h.label}
                </option>
              ))}
            </select>
            {fieldErrors.height && <p className="field-error">{fieldErrors.height}</p>}
          </div>
          <div>
            <label className="label" htmlFor="mp-diet">
              Diet
            </label>
            <select id="mp-diet" value={diet} onChange={(e) => setDiet(e.target.value)}>
              {DIET_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            {fieldErrors.diet && <p className="field-error">{fieldErrors.diet}</p>}
          </div>
          <div className="member-form-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={saveStatus === 'saving' || !hasUnsavedChanges}
              onClick={() => void saveField()}
            >
              {saveStatus === 'saving' ? 'Saving…' : 'Save changes'}
            </button>
            {saveStatus === 'saved' && (
              <span style={{ color: 'var(--color-success)', fontSize: 14 }}>✓ Saved</span>
            )}
            {saveStatus === 'error' && (
              <span style={{ color: 'var(--color-danger)', fontSize: 14 }}>
                Failed to save{saveError ? `: ${saveError}` : ''}
              </span>
            )}
            {saveStatus !== 'saving' && hasUnsavedChanges && (
              <span style={{ color: 'var(--color-warning)', fontSize: 13 }}>Unsaved changes</span>
            )}
          </div>
        </div>

        <hr style={{ margin: '24px 0', border: 'none', borderTop: '1px solid var(--color-border)' }} />

        <h3>Password</h3>
        <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '0 0 8px' }}>
          For security, you&apos;ll be signed out after changing your password.
        </p>
        <form onSubmit={(e) => void changePassword(e)} style={{ display: 'grid', gap: 8 }}>
          <label className="label" htmlFor="mp-pw-curr">
            Current password
          </label>
          <input
            id="mp-pw-curr"
            type="password"
            autoComplete="current-password"
            value={pwCurr}
            onChange={(e) => setPwCurr(e.target.value)}
            required
            disabled={pwStatus === 'saving' || pwStatus === 'saved'}
          />
          <label className="label" htmlFor="mp-pw-new">
            New password
          </label>
          <input
            id="mp-pw-new"
            type="password"
            autoComplete="new-password"
            value={pwNew}
            onChange={(e) => setPwNew(e.target.value)}
            minLength={8}
            disabled={pwStatus === 'saving' || pwStatus === 'saved'}
          />
          <label className="label" htmlFor="mp-pw-conf">
            Confirm new password
          </label>
          <input
            id="mp-pw-conf"
            type="password"
            autoComplete="new-password"
            value={pwConf}
            onChange={(e) => setPwConf(e.target.value)}
            minLength={8}
            disabled={pwStatus === 'saving' || pwStatus === 'saved'}
          />
          <div className="member-form-actions">
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={pwStatus === 'saving' || pwStatus === 'saved'}
            >
              {pwStatus === 'saving' ? 'Updating…' : 'Update password'}
            </button>
            {pwStatus === 'saved' && (
              <span style={{ color: 'var(--color-success)', fontSize: 14 }}>
                ✓ Password updated. Signing you out…
              </span>
            )}
          </div>
          {pwError && (
            <p style={{ color: 'var(--color-danger)', fontSize: 13, margin: 0 }}>{pwError}</p>
          )}
        </form>

        <p style={{ marginTop: 24 }}>
          <button type="button" className="btn btn-secondary" onClick={() => setDelOpen(true)}>
            Request account deletion
          </button>
        </p>
      </div>

      {delOpen && (
        <div
          role="dialog"
          aria-modal
          aria-labelledby="del-dialog-title"
          className="modal-backdrop"
          onClick={() => setDelOpen(false)}
        >
          <div className="card modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 id="del-dialog-title">Confirm deletion</h3>
            <p>
              This will permanently archive your profile and hide it from the register. Type{' '}
              <strong>DELETE</strong> to confirm.
            </p>
            <label className="label" htmlFor="mp-del-confirm">
              Confirmation
            </label>
            <input
              id="mp-del-confirm"
              value={delConfirm}
              onChange={(e) => setDelConfirm(e.target.value)}
              placeholder="DELETE"
              autoComplete="off"
            />
            <div className="modal-actions" style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setDelOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ background: 'var(--color-danger)' }}
                onClick={async () => {
                  if (delConfirm !== 'DELETE') return;
                  try {
                    setDelError('');
                    await invokeFunction('request-account-deletion', {});
                    setDelOpen(false);
                    await supabase.auth.signOut();
                    window.location.href = '/';
                  } catch (err) {
                    setDelError(err instanceof Error ? err.message : 'Failed');
                  }
                }}
              >
                Confirm
              </button>
            </div>
            {delError && (
              <p role="alert" style={{ marginTop: 10, fontSize: 13, color: 'var(--color-danger)' }}>
                {delError}
              </p>
            )}
          </div>
        </div>
      )}

      {previewModalOpen && (
        <ProfileModal
          candidate={liveCandidate}
          contactDetails={{
            mobile: privateRow.mobile_phone,
            linkedin_url: normalizeLinkedInUrl(linkedin) || privateRow.linkedin_url,
          }}
          inTray={false}
          trayFull={false}
          blocked
          bookmarked={false}
          allowRequestAction={false}
          showRequestFromBrowseHint={false}
          previewOnly
          overridePhotoUrls={signedPhotoUrls}
          onClose={() => setPreviewModalOpen(false)}
          onToggleBookmark={() => {}}
          onToggleTray={() => {}}
        />
      )}
    </div>
  );
}

export default function MemberMyProfile() {
  const { profile, privateRow, loadAll, loading } = useMemberArea();
  if (loading) {
    return (
      <div className="card" style={{ padding: 16 }}>
        Loading your profile…
      </div>
    );
  }
  if (!profile || !privateRow) {
    return (
      <div className="card" style={{ padding: 16 }}>
        <h3 style={{ marginTop: 0 }}>Could not load your profile</h3>
        <p style={{ color: 'var(--color-text-secondary)', marginBottom: 12 }}>
          We could not load your member profile right now. Try again in a moment.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => void loadAll()}>
          Retry
        </button>
      </div>
    );
  }
  return (
    <MemberMyProfileForm
      key={`${profile.id}-${profile.updated_at}`}
      profile={profile}
      privateRow={privateRow}
      loadAll={loadAll}
    />
  );
}
