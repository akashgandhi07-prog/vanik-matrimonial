#!/usr/bin/env node
/**
 * Build guard: wherever a member opens a profile popup, an introduced match must show their
 * contact number, whichever side made the request. (Dec 2026: Browse and Saved only looked at
 * people who had requested the member, so matches the member requested showed no number.)
 * Every page that renders <ProfileModal> with contactDetails must take them from the shared
 * introducedContacts map in memberContext, which covers both directions.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

for (const page of ['src/pages/MemberBrowse.tsx', 'src/pages/MemberSaved.tsx']) {
  const src = readFileSync(join(ROOT, page), 'utf8');
  const modal = src.slice(src.indexOf('<ProfileModal'));
  if (!modal.includes('contactDetails={introducedContacts.get(')) {
    errors.push(`${page}: <ProfileModal> must get contactDetails from introducedContacts.get(...)`);
  }
}

const ctx = readFileSync(join(ROOT, 'src/member/memberContext.tsx'), 'utf8');
if (!ctx.includes("supabase.rpc(\"member_request_profiles\"")) {
  errors.push('memberContext must load member_request_profiles so requested matches have contact details');
}
if (!/for \(const r of requestersOfMe\)[\s\S]{0,200}map\.set\(r\.id/.test(ctx)) {
  errors.push('memberContext introducedContacts must also include members who requested the viewer');
}

if (errors.length) {
  console.error('check-intro-contacts failed:\n' + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}
console.log('check-intro-contacts: profile popups show contact details for matches in both directions');
