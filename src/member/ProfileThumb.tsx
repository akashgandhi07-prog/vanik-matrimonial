import { fallbackAvatarUrl, useSignedPhotoUrl } from './profilePhotos';

export function ProfileThumb({
  profileId,
  firstName,
  className,
  anonymous = false,
  /** When set, skips fetch; parent should use {@link useProfilePhotoDisplayUrl} from ./profilePhotos. */
  controlledSrc,
  /** `contain` fits the full image (e.g. modal header); `cover` fills a square crop. */
  imageFit = 'cover',
}: {
  profileId: string;
  firstName: string;
  className?: string;
  anonymous?: boolean;
  controlledSrc?: string;
  imageFit?: 'cover' | 'contain';
}) {
  const isControlled = controlledSrc !== undefined;
  const src = useSignedPhotoUrl(profileId, !anonymous && !isControlled);
  const alt = `${firstName}'s profile photo`;

  if (anonymous) {
    return null;
  }

  const fallback = fallbackAvatarUrl(firstName);
  const displaySrc = isControlled ? controlledSrc! : src ?? fallback;

  const style =
    imageFit === 'cover'
      ? { width: '100%', aspectRatio: '1', objectFit: 'cover' as const, borderRadius: 8 }
      : { width: '100%', height: 'auto', maxHeight: '100%', objectFit: 'contain' as const, borderRadius: 0 };

  return <img src={displaySrc} alt={alt} className={className} style={style} />;
}
