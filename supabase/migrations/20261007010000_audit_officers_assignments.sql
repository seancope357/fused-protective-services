-- =============================================================================
-- SPEC-014 — audit the officer roster and shift assignments.
--
-- `20260910000009_audit_log.sql` attached public.audit_row_change() to the
-- eleven tables that existed then, and the candidates ATS migration added
-- candidate_applications. `officers` and `shift_assignments` were never
-- included: nothing wrote to them, because the portal had no way to.
--
-- SPEC-014 gives them a write path, and both are records that matter after the
-- fact. "Who assigned this officer to this post, and when?" is the question
-- asked after an incident, and an unaudited assignment table cannot answer it.
-- Officer DPS licence details are equally sensitive -- a changed licence number
-- or expiry date must leave a trail with an actor.
--
-- RLS already exists on both tables (officers_staff_all / officers_self_read,
-- assignments_staff_all / assignments_officer_read / assignments_officer_clock)
-- and is unchanged here.
--
-- Additive and idempotent: creates two triggers, writes no rows, alters no
-- column. The append-only audit_log insert policy is untouched.
-- =============================================================================

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['officers', 'shift_assignments'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON public.%I', t, t);
        EXECUTE format(
            'CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.audit_row_change()',
            t, t
        );
    END LOOP;
END $$;
