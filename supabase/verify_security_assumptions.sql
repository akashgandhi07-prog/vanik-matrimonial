-- Run in Supabase SQL Editor after deploying migrations. Expect no rows if checks pass.
-- Confirms is_admin() does not trust client-editable user_metadata for privilege escalation.

WITH def AS (
  SELECT pg_get_functiondef(p.oid) AS src
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'is_admin' AND pg_function_is_visible(p.oid)
)
SELECT 'FAIL: is_admin definition must use app_metadata only; found user_metadata reference' AS check_name
FROM def
WHERE src ILIKE '%user_metadata%'

UNION ALL

SELECT 'FAIL: is_admin definition must require aal2 MFA verification'
FROM def
WHERE src NOT ILIKE '%aal2%'

UNION ALL

SELECT 'FAIL: enforce_profile_member_update must block pending_photo_url updates'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'enforce_profile_member_update'
    AND pg_get_functiondef(p.oid) ILIKE '%pending_photo_url%'
)

UNION ALL

-- PL/pgSQL only resolves OLD.x / NEW.x at run time, so a typo'd column makes every member
-- profile update fail in production (20261101180000 shipped one; fixed 20261220120000).
SELECT 'FAIL: enforce_profile_member_update references unknown profiles column: ' || f.col
FROM (
  SELECT DISTINCT lower((regexp_matches(pg_get_functiondef(p.oid), '(?:OLD|NEW)\.([a-z_][a-z0-9_]*)', 'gi'))[1]) AS col
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'enforce_profile_member_update'
) f
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'profiles' AND c.column_name = f.col
)

UNION ALL

SELECT 'FAIL: public table missing RLS: ' || c.relname
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND NOT c.relrowsecurity

UNION ALL

SELECT 'FAIL: id_documents_admin_select policy still references user_metadata'
WHERE EXISTS (
  SELECT 1 FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'id_documents_admin_select'
    AND qual::text ILIKE '%user_metadata%'
)

UNION ALL

SELECT 'FAIL: profile_photos_admin_select policy still references user_metadata'
WHERE EXISTS (
  SELECT 1 FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'profile_photos_admin_select'
    AND qual::text ILIKE '%user_metadata%'
);

-- If this returns 0 rows, policies match the intended app_metadata-only admin model.
