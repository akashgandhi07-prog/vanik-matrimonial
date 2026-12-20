/**
 * Member photo rules. Kept free of Deno imports so scripts/check-photo-rules.mjs can run it
 * under Node at build time.
 */
export const MAX_MEMBER_PHOTOS = 3;
/** A member's profile must always keep at least one photo (it is required at registration). */
export const MIN_MEMBER_PHOTOS = 1;

export const LAST_PHOTO_MESSAGE =
  'Your profile needs at least one photo. To change it, upload the new photo first, then remove the old one.';

/** Why a member may not remove a photo right now, or null if they may. */
export function memberPhotoRemovalError(currentCount: number): string | null {
  return currentCount <= MIN_MEMBER_PHOTOS ? LAST_PHOTO_MESSAGE : null;
}
