-- =============================================================================
-- Settings: staff read, owner-only writes.
--
-- Why (owner controls phase 2, §0): settings_staff_all let ANY staff login
-- write ANY key, including owner_email / owner_phone (where urgent alerts go)
-- and the pricing defaults (tax, deposit, net terms, proposal terms). A staff
-- account could quietly redirect Cameron's alerts.
--
--   read   staff (owner or staff, per their own MFA rule: is_staff())
--   write  an OWNER whose session satisfies their own MFA rule, same rule as
--          public.dispatch_line; never the scheduler heartbeat
--   heartbeat (scheduler_heartbeat) is written by the service role only,
--          which bypasses RLS
--   audit  every change except heartbeat ticks lands in public.audit_log
--
-- Idempotent.
-- =============================================================================

DROP POLICY IF EXISTS "settings_staff_all" ON public.settings;

DROP POLICY IF EXISTS "settings_staff_read" ON public.settings;
CREATE POLICY "settings_staff_read" ON public.settings
    FOR SELECT TO authenticated
    USING ((SELECT public.is_staff()));

DROP POLICY IF EXISTS "settings_owner_insert" ON public.settings;
CREATE POLICY "settings_owner_insert" ON public.settings
    FOR INSERT TO authenticated
    WITH CHECK (key <> 'scheduler_heartbeat'
        AND (SELECT public.current_role_name()) = 'owner' AND (SELECT public.is_staff()));

DROP POLICY IF EXISTS "settings_owner_update" ON public.settings;
CREATE POLICY "settings_owner_update" ON public.settings
    FOR UPDATE TO authenticated
    USING (key <> 'scheduler_heartbeat'
        AND (SELECT public.current_role_name()) = 'owner' AND (SELECT public.is_staff()))
    WITH CHECK (key <> 'scheduler_heartbeat'
        AND (SELECT public.current_role_name()) = 'owner' AND (SELECT public.is_staff()));

DROP POLICY IF EXISTS "settings_owner_delete" ON public.settings;
CREATE POLICY "settings_owner_delete" ON public.settings
    FOR DELETE TO authenticated
    USING (key <> 'scheduler_heartbeat'
        AND (SELECT public.current_role_name()) = 'owner' AND (SELECT public.is_staff()));

REVOKE ALL ON public.settings FROM anon;

DROP TRIGGER IF EXISTS trg_audit_settings ON public.settings;
DROP TRIGGER IF EXISTS trg_audit_settings_write ON public.settings;
CREATE TRIGGER trg_audit_settings_write
    AFTER INSERT OR UPDATE ON public.settings
    FOR EACH ROW
    WHEN (NEW.key <> 'scheduler_heartbeat')
    EXECUTE FUNCTION public.audit_row_change();

DROP TRIGGER IF EXISTS trg_audit_settings_delete ON public.settings;
CREATE TRIGGER trg_audit_settings_delete
    AFTER DELETE ON public.settings
    FOR EACH ROW
    WHEN (OLD.key <> 'scheduler_heartbeat')
    EXECUTE FUNCTION public.audit_row_change();
