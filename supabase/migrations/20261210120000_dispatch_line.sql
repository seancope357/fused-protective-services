-- =============================================================================
-- The public dispatch number, owned by the business owner.
--
-- Why: Cameron must be able to change the line the website and portal publish
-- without a code change (Sean, 2026-12-10; docs/superpowers/specs/
-- 2026-12-10-dispatch-phone-design.md). Portal → Settings writes this row and
-- triggers the marketing deploy hook; the deploy step reads it.
--
-- A single-purpose, single-row table rather than a key in public.settings:
-- settings is writable by any staff member (settings_staff_all), and this is
-- the number customers call in an emergency.
--
--   read   anyone (it is printed on every page anyway)
--   write  an OWNER whose session satisfies their own MFA rule (is_staff():
--          aal2 once a verified factor exists). Staff, clients, officers and
--          anon cannot write; nobody can insert a second row or delete it.
--   audit  every change lands in public.audit_log with actor, old and new.
--
-- The CHECK restates src/lib/dispatch-phone.mjs: US E.164, NANP-dialable,
-- never the 555-0100..0199 fictitious block. Keep the two in step.
-- Additive. The seed never overwrites an owner's later edit.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.dispatch_line (
    id UUID PRIMARY KEY DEFAULT '00000000-0000-4000-8000-0000000d15a7'
        CONSTRAINT dispatch_line_single_row CHECK (id = '00000000-0000-4000-8000-0000000d15a7'),
    phone_e164 TEXT NOT NULL
        CONSTRAINT dispatch_line_phone_publishable CHECK (
            phone_e164 ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'
            AND phone_e164 !~ '^\+1[0-9]{3}55501[0-9]{2}$'
        ),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by UUID
);

COMMENT ON TABLE public.dispatch_line IS
    'The public dispatch phone (E.164). One row. Owner-editable in Portal → Settings; the marketing deploy step publishes it.';

INSERT INTO public.dispatch_line (phone_e164) VALUES ('+12104229994')
ON CONFLICT (id) DO NOTHING;

-- Who changed it is recorded by the database, not taken from the client.
CREATE OR REPLACE FUNCTION public.dispatch_line_stamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := NOW();
    NEW.updated_by := auth.uid();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dispatch_line_stamp ON public.dispatch_line;
CREATE TRIGGER trg_dispatch_line_stamp
    BEFORE UPDATE ON public.dispatch_line
    FOR EACH ROW EXECUTE FUNCTION public.dispatch_line_stamp();

DROP TRIGGER IF EXISTS trg_audit_dispatch_line ON public.dispatch_line;
CREATE TRIGGER trg_audit_dispatch_line
    AFTER INSERT OR UPDATE OR DELETE ON public.dispatch_line
    FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

ALTER TABLE public.dispatch_line ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, DELETE, TRUNCATE ON public.dispatch_line FROM PUBLIC, anon, authenticated;
REVOKE UPDATE ON public.dispatch_line FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.dispatch_line TO anon, authenticated;
GRANT UPDATE (phone_e164) ON public.dispatch_line TO authenticated;

DROP POLICY IF EXISTS "dispatch_line_public_read" ON public.dispatch_line;
CREATE POLICY "dispatch_line_public_read" ON public.dispatch_line
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "dispatch_line_owner_update" ON public.dispatch_line;
CREATE POLICY "dispatch_line_owner_update" ON public.dispatch_line
    FOR UPDATE TO authenticated
    USING ((SELECT public.current_role_name()) = 'owner' AND (SELECT public.is_staff()))
    WITH CHECK ((SELECT public.current_role_name()) = 'owner' AND (SELECT public.is_staff()));
