-- Fix: enforce_profile_member_update() referenced profiles.contact_request_quota_bonus,
-- a column that has never existed (contact-request bonuses live on member_private as
-- contact_request_weekly_bonus / contact_request_monthly_bonus, which members cannot write).
-- PL/pgSQL resolves OLD/NEW fields at run time, so since 20261101180000 every non-admin
-- member UPDATE on profiles (profile save, pause/unpause) failed with
--   record "old" has no field "contact_request_quota_bonus".
-- This recreates the function unchanged apart from dropping that line.

CREATE OR REPLACE FUNCTION public.enforce_profile_member_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  admin boolean;
BEGIN
  IF auth.uid() IS NULL OR coalesce(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;
  SELECT public.is_admin() INTO admin;
  IF admin THEN
    RETURN NEW;
  END IF;

  -- A member may only move their own listing between "listed" and "paused by me".
  IF OLD.hidden_reason IS DISTINCT FROM NEW.hidden_reason
     AND NOT (
       COALESCE(OLD.hidden_reason, 'member_paused') = 'member_paused'
       AND COALESCE(NEW.hidden_reason, 'member_paused') = 'member_paused'
     )
  THEN
    RAISE EXCEPTION 'Members may only pause or unpause their own listing';
  END IF;

  -- Sensitive, moderation, billing, and identity columns are never member-writable.
  IF OLD.id IS DISTINCT FROM NEW.id
     OR OLD.auth_user_id IS DISTINCT FROM NEW.auth_user_id
     OR OLD.reference_number IS DISTINCT FROM NEW.reference_number
     OR OLD.gender IS DISTINCT FROM NEW.gender
     OR OLD.first_name IS DISTINCT FROM NEW.first_name
     OR OLD.status IS DISTINCT FROM NEW.status
     OR OLD.membership_expires_at IS DISTINCT FROM NEW.membership_expires_at
     OR OLD.last_request_at IS DISTINCT FROM NEW.last_request_at
     OR OLD.rejection_reason IS DISTINCT FROM NEW.rejection_reason
     OR OLD.place_of_birth IS DISTINCT FROM NEW.place_of_birth
     OR OLD.religion IS DISTINCT FROM NEW.religion
     OR OLD.community IS DISTINCT FROM NEW.community
     OR OLD.created_at IS DISTINCT FROM NEW.created_at
     OR OLD.delete_after IS DISTINCT FROM NEW.delete_after
     OR OLD.pause_reminder_sent_at IS DISTINCT FROM NEW.pause_reminder_sent_at
     OR OLD.photo_url IS DISTINCT FROM NEW.photo_url
     OR OLD.pending_photo_url IS DISTINCT FROM NEW.pending_photo_url
     OR OLD.photo_status IS DISTINCT FROM NEW.photo_status
     OR OLD.age IS DISTINCT FROM NEW.age
     OR OLD.inactivity_nudge_sent_at IS DISTINCT FROM NEW.inactivity_nudge_sent_at
     OR OLD.pending_since IS DISTINCT FROM NEW.pending_since
     OR (OLD.paused_at IS DISTINCT FROM NEW.paused_at AND OLD.hidden_reason IS NOT DISTINCT FROM NEW.hidden_reason)
  THEN
    RAISE EXCEPTION 'Members may only update allowed public profile fields';
  END IF;

  -- Bounds and length checks on member-editable fields.
  IF length(coalesce(NEW.education, '')) > 500
     OR length(coalesce(NEW.job_title, '')) > 500
     OR length(coalesce(NEW.hobbies, '')) > 2000
     OR length(coalesce(NEW.future_settlement_plans, '')) > 1000
     OR length(coalesce(NEW.nationality, '')) > 200
     OR length(coalesce(NEW.town_country_of_origin, '')) > 300
     OR coalesce(NEW.education, '') ~ '[<>]'
     OR coalesce(NEW.job_title, '') ~ '[<>]'
     OR coalesce(NEW.hobbies, '') ~ '[<>]'
     OR coalesce(NEW.future_settlement_plans, '') ~ '[<>]'
     OR coalesce(NEW.nationality, '') ~ '[<>]'
     OR coalesce(NEW.town_country_of_origin, '') ~ '[<>]'
  THEN
    RAISE EXCEPTION 'Profile text fields exceed maximum length or contain disallowed characters';
  END IF;

  IF (NEW.height_cm IS NOT NULL AND (NEW.height_cm < 100 OR NEW.height_cm > 250))
     OR (NEW.weight_kg IS NOT NULL AND (NEW.weight_kg < 30 OR NEW.weight_kg > 250))
  THEN
    RAISE EXCEPTION 'Height or weight is out of valid range';
  END IF;

  RETURN NEW;
END;
$$;
