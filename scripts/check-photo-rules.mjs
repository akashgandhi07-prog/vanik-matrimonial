#!/usr/bin/env node
/**
 * Build guard: members must never be able to remove their last profile photo (Dec 2026: two
 * live members had removed every photo, because nothing stopped it). Fails the build if the
 * shared rule changes, if member-manage-photos stops enforcing it, or if the profile page offers
 * Remove on a member's only photo.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

// Read as text (no TypeScript import) so this runs on any Node version Vercel builds with.
const rules = readFileSync(join(ROOT, 'supabase/functions/_shared/photo-rules.ts'), 'utf8');
if (!/export const MIN_MEMBER_PHOTOS = 1;/.test(rules)) errors.push('MIN_MEMBER_PHOTOS must stay 1');
if (!/return currentCount <= MIN_MEMBER_PHOTOS \? LAST_PHOTO_MESSAGE : null;/.test(rules)) {
  errors.push('memberPhotoRemovalError must refuse removal when the member has MIN_MEMBER_PHOTOS or fewer');
}

const fn = readFileSync(join(ROOT, 'supabase/functions/member-manage-photos/index.ts'), 'utf8');
const removeBranch = fn.slice(fn.indexOf("action === 'remove'"), fn.indexOf("action === 'reorder'"));
const guardAt = removeBranch.indexOf('memberPhotoRemovalError(');
const deleteAt = removeBranch.indexOf(".delete()");
if (guardAt < 0 || deleteAt < 0 || guardAt > deleteAt) {
  errors.push("member-manage-photos 'remove' must call memberPhotoRemovalError() before deleting the photo");
}

const page = readFileSync(join(ROOT, 'src/pages/MemberMyProfile.tsx'), 'utf8');
if (!/photos\.length > 1 && \(\s*<button[\s\S]{0,300}removePhoto\(/.test(page)) {
  errors.push('MemberMyProfile.tsx must only show Remove when the member has more than one photo');
}

if (errors.length) {
  console.error('check-photo-rules failed:\n' + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}
console.log('check-photo-rules: members cannot remove their last photo');
