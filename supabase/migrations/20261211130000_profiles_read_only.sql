-- =============================================================================
-- Profiles: read-only to every browser session.
--
-- Why: profiles_staff_all let any staff login UPDATE any profile. Because
-- current_role_name() reads profiles.role, a staff account could set its own
-- role to 'owner' and then pass every owner-only policy (settings,
-- dispatch_line, alert_chats), or attach a client login to another client and
-- read that client's invoices. The portal writes profiles only with the
-- service role (invites, client linking), which bypasses RLS.
--
--   read   own row (profiles_self_read); staff read all
--   write  service role only
--
-- Idempotent.
-- =============================================================================

DROP POLICY IF EXISTS "profiles_staff_all" ON public.profiles;

DROP POLICY IF EXISTS "profiles_staff_read" ON public.profiles;
CREATE POLICY "profiles_staff_read" ON public.profiles
    FOR SELECT TO authenticated
    USING ((SELECT public.is_staff()));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.profiles FROM anon, authenticated;
REVOKE ALL ON public.profiles FROM anon;
