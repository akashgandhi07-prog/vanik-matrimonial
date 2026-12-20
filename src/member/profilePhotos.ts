import { useEffect, useMemo, useState } from 'react';
import { fetchPhotoSignedUrl, fetchProfilePhotoSignedUrls } from '../lib/supabase';

export function fallbackAvatarUrl(firstName: string) {
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(firstName)}&size=300&background=e8d5c4&color=7c4a2d&font-size=0.38&bold=true&format=svg`;
}

/**
 * Signed photo URL for one profile. The result is stored with the profile id it belongs to and
 * only used while that id still matches, so a reused component never shows the previous
 * profile's photo while the new URL loads (no reset-to-null render needed).
 */
export function useSignedPhotoUrl(profileId: string, enabled: boolean): string | null {
  const [loaded, setLoaded] = useState<{ id: string; url: string } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetchPhotoSignedUrl(profileId).then((url) => {
      if (alive && url) setLoaded({ id: profileId, url });
    });
    return () => {
      alive = false;
    };
  }, [profileId, enabled]);

  return enabled && loaded?.id === profileId ? loaded.url : null;
}

/** Single fetch for profile modal header + full-screen lightbox (avoids duplicate signed-URL requests). */
export function useProfilePhotoDisplayUrl(profileId: string, firstName: string, enabled: boolean): string | null {
  const signed = useSignedPhotoUrl(profileId, enabled);
  if (!enabled) return null;
  return signed ?? fallbackAvatarUrl(firstName);
}

/** Gallery URLs for the profile modal (ordered); falls back to avatar while loading or if none returned. */
export function useProfilePhotoDisplayUrls(profileId: string, firstName: string, enabled: boolean): string[] {
  const fallback = useMemo(() => fallbackAvatarUrl(firstName), [firstName]);
  const [loaded, setLoaded] = useState<{ id: string; urls: string[] } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetchProfilePhotoSignedUrls(profileId).then((urls) => {
      if (alive) setLoaded({ id: profileId, urls });
    });
    return () => {
      alive = false;
    };
  }, [profileId, enabled]);

  const signed = loaded?.id === profileId ? loaded.urls : null;
  return useMemo(() => {
    if (!enabled) return [];
    if (signed === null || signed.length === 0) return [fallback];
    return signed;
  }, [enabled, signed, fallback]);
}
