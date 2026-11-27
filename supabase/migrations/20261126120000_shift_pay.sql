-- =============================================================================
-- SPEC-020 amendment — officer pay moves to a staff-only table.
--
-- `shifts.pay_rate_cents` (20260910000004) sits on a row that clients read
-- through shifts_client_read and officers read through shifts_officer_read.
-- RLS limits rows, not columns, so any pay rate written there is readable by
-- the client being billed and by every officer on the shift. No form wrote it
-- yet, so production holds no pay data; this is the moment to move it.
--
-- public.shift_pay holds one pay rate per shift. Its only policy is staff
-- (is_staff(), which already requires aal2 for an enrolled factor). There is
-- deliberately no client or officer policy: they read zero rows. The policy
-- reads nothing but is_staff(), so the policy graph stays acyclic.
--
-- `shifts.pay_rate_cents` is NOT dropped or altered (forward-only, additive):
-- it is backfilled into shift_pay and marked deprecated. The portal no longer
-- reads or writes it.
--
-- Audit: as 20261007010000 did, public.audit_row_change() is re-declared in
-- full from its newest body with these changes only:
--   * `shift_pay` maps to the entity type `shift_pay`;
--   * its record id is shift_id (the table has no `id` column);
--   * its parent is the shift's job, so pay changes land on the job timeline
--     (audit_log is staff-read only, audit_staff_read);
--   * summaries read "Set / Changed / Cleared officer pay on a shift".
-- The backfill runs before the trigger exists, so it writes no audit rows.
--
-- Idempotent: IF NOT EXISTS, DROP POLICY/TRIGGER IF EXISTS, ON CONFLICT.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.shift_pay (
    shift_id UUID PRIMARY KEY REFERENCES public.shifts (id) ON DELETE CASCADE,
    pay_rate_cents INT NOT NULL CHECK (pay_rate_cents >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by UUID
);

COMMENT ON TABLE public.shift_pay IS
    'What the company pays each officer per hour on a shift, in cents. Staff only (SPEC-020). One row per shift; no row means not set.';

DROP TRIGGER IF EXISTS trg_shift_pay_updated_at ON public.shift_pay;
CREATE TRIGGER trg_shift_pay_updated_at
    BEFORE UPDATE ON public.shift_pay
    FOR EACH ROW EXECUTE FUNCTION public.set_current_timestamp_updated_at();

ALTER TABLE public.shift_pay ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shift_pay_staff_all" ON public.shift_pay;
CREATE POLICY "shift_pay_staff_all" ON public.shift_pay
    FOR ALL TO authenticated
    USING ((SELECT public.is_staff())) WITH CHECK ((SELECT public.is_staff()));
-- No client, officer or anon policy, on purpose.

INSERT INTO public.shift_pay (shift_id, pay_rate_cents)
SELECT id, pay_rate_cents FROM public.shifts WHERE pay_rate_cents IS NOT NULL
ON CONFLICT DO NOTHING;

COMMENT ON COLUMN public.shifts.pay_rate_cents IS
    'DEPRECATED (SPEC-020): readable by clients and officers through shifts RLS. Do not write. Officer pay lives in public.shift_pay (staff only).';

CREATE OR REPLACE FUNCTION public.audit_row_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_old JSONB := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
    v_new JSONB := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
    v_changes JSONB := '{}'::jsonb;
    v_key TEXT;
    v_keys TEXT[] := ARRAY[]::TEXT[];
    v_entity TEXT;
    v_record UUID;
    v_parent_type TEXT;
    v_parent_id UUID;
    v_summary TEXT;
    v_label TEXT;
    v_actor UUID := auth.uid();
    v_role TEXT;
    v_ignored TEXT[] := ARRAY['updated_at', 'created_at', 'snapshot', 'raw', 'legacy_source', 'pay_token', 'token'];
BEGIN
    -- Entity vocabulary shared with the notifications table.
    v_entity := CASE TG_TABLE_NAME
        WHEN 'client_quotes' THEN 'client_quote'
        WHEN 'candidate_applications' THEN 'candidate'
        WHEN 'clients' THEN 'client'
        WHEN 'sites' THEN 'site'
        WHEN 'quotes' THEN 'quote'
        WHEN 'proposals' THEN 'proposal'
        WHEN 'jobs' THEN 'job'
        WHEN 'shifts' THEN 'shift'
        WHEN 'invoices' THEN 'invoice'
        WHEN 'payments' THEN 'payment'
        WHEN 'reviews' THEN 'review'
        WHEN 'settings' THEN 'setting'
        WHEN 'officers' THEN 'officer'
        WHEN 'shift_assignments' THEN 'shift_assignment'
        WHEN 'shift_pay' THEN 'shift_pay'
        ELSE TG_TABLE_NAME END;

    IF TG_TABLE_NAME = 'settings' THEN
        v_record := '00000000-0000-4000-8000-00000000cafe';
    ELSIF TG_TABLE_NAME = 'shift_pay' THEN
        -- shift_pay is keyed by its shift; it has no id of its own.
        v_record := COALESCE((v_new ->> 'shift_id'), (v_old ->> 'shift_id'))::UUID;
    ELSE
        v_record := COALESCE((v_new ->> 'id'), (v_old ->> 'id'))::UUID;
    END IF;

    -- Parent for grouping.
    CASE TG_TABLE_NAME
        WHEN 'sites' THEN v_parent_type := 'client'; v_parent_id := COALESCE(v_new ->> 'client_id', v_old ->> 'client_id')::UUID;
        WHEN 'shifts' THEN v_parent_type := 'job'; v_parent_id := COALESCE(v_new ->> 'job_id', v_old ->> 'job_id')::UUID;
        WHEN 'invoices' THEN v_parent_type := 'job'; v_parent_id := NULLIF(COALESCE(v_new ->> 'job_id', v_old ->> 'job_id'), '')::UUID;
        WHEN 'payments' THEN v_parent_type := 'invoice'; v_parent_id := COALESCE(v_new ->> 'invoice_id', v_old ->> 'invoice_id')::UUID;
        WHEN 'proposals' THEN v_parent_type := 'quote'; v_parent_id := COALESCE(v_new ->> 'quote_id', v_old ->> 'quote_id')::UUID;
        WHEN 'reviews' THEN v_parent_type := 'job'; v_parent_id := COALESCE(v_new ->> 'job_id', v_old ->> 'job_id')::UUID;
        -- An assignment belongs on its job's timeline. The shift may already be
        -- gone when a shift delete cascades here; the parent is then unknown.
        WHEN 'shift_assignments' THEN
            v_parent_type := 'job';
            SELECT s.job_id INTO v_parent_id FROM public.shifts s WHERE s.id = COALESCE(v_new ->> 'shift_id', v_old ->> 'shift_id')::UUID;
        -- Officer pay belongs on its job's (staff-only) timeline, like an assignment.
        WHEN 'shift_pay' THEN
            v_parent_type := 'job';
            SELECT s.job_id INTO v_parent_id FROM public.shifts s WHERE s.id = COALESCE(v_new ->> 'shift_id', v_old ->> 'shift_id')::UUID;
        ELSE v_parent_type := NULL; v_parent_id := NULL;
    END CASE;

    -- Actor.
    IF v_actor IS NULL THEN
        v_role := 'system';
    ELSE
        SELECT role INTO v_role FROM public.profiles WHERE id = v_actor;
        v_role := COALESCE(v_role, 'system');
    END IF;

    -- Diff.
    IF TG_OP = 'UPDATE' THEN
        FOR v_key IN SELECT jsonb_object_keys(v_new) LOOP
            IF NOT (v_key = ANY (v_ignored)) AND (v_old -> v_key) IS DISTINCT FROM (v_new -> v_key) THEN
                v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object('old', v_old -> v_key, 'new', v_new -> v_key));
                v_keys := v_keys || v_key;
            END IF;
        END LOOP;
        IF array_length(v_keys, 1) IS NULL THEN
            RETURN NULL; -- nothing meaningful changed; no row
        END IF;
    ELSE
        v_changes := COALESCE(v_new, v_old) - v_ignored;
    END IF;

    -- Label for the summary.
    v_label := COALESCE(
        COALESCE(v_new, v_old) ->> 'invoice_number',
        COALESCE(v_new, v_old) ->> 'quote_number',
        COALESCE(v_new, v_old) ->> 'job_number',
        COALESCE(v_new, v_old) ->> 'ref_code',
        COALESCE(v_new, v_old) ->> 'name',
        COALESCE(v_new, v_old) ->> 'title',
        COALESCE(v_new, v_old) ->> 'key',
        COALESCE(v_new, v_old) ->> 'full_name',
        v_entity
    );

    -- An assignment row has no name of its own; the officer's is what a reader needs.
    IF TG_TABLE_NAME = 'shift_assignments' THEN
        SELECT o.full_name INTO v_label FROM public.officers o WHERE o.id = COALESCE(v_new ->> 'officer_id', v_old ->> 'officer_id')::UUID;
        v_label := COALESCE(v_label, 'an officer');
    END IF;

    v_summary := CASE
        WHEN TG_TABLE_NAME = 'shift_assignments' AND TG_OP = 'INSERT' THEN 'Assigned ' || v_label || ' to a shift'
        WHEN TG_TABLE_NAME = 'shift_assignments' AND TG_OP = 'DELETE' THEN 'Removed ' || v_label || ' from a shift'
        WHEN TG_TABLE_NAME = 'shift_pay' AND TG_OP = 'INSERT' THEN 'Set officer pay on a shift'
        WHEN TG_TABLE_NAME = 'shift_pay' AND TG_OP = 'DELETE' THEN 'Cleared officer pay on a shift'
        WHEN TG_TABLE_NAME = 'shift_pay' THEN 'Changed officer pay on a shift'
        WHEN TG_OP = 'INSERT' THEN 'Created ' || v_entity || ' ' || v_label
        WHEN TG_OP = 'DELETE' THEN 'Deleted ' || v_entity || ' ' || v_label
        WHEN v_changes ? 'status' THEN v_entity || ' ' || v_label || ': ' || (v_changes #>> '{status,old}') || ' → ' || (v_changes #>> '{status,new}')
            || CASE WHEN array_length(v_keys, 1) > 1 THEN ' (+' || (array_length(v_keys, 1) - 1) || ' more)' ELSE '' END
        WHEN v_changes ? 'vetting_stage' THEN v_entity || ' ' || v_label || ': ' || (v_changes #>> '{vetting_stage,old}') || ' → ' || (v_changes #>> '{vetting_stage,new}')
            || CASE WHEN array_length(v_keys, 1) > 1 THEN ' (+' || (array_length(v_keys, 1) - 1) || ' more)' ELSE '' END
        ELSE 'Updated ' || v_entity || ' ' || v_label || ': ' || array_to_string(v_keys, ', ')
    END;

    INSERT INTO public.audit_log (actor_id, actor_role, action, table_name, entity_type, record_id, parent_type, parent_id, changes, summary)
    VALUES (v_actor, v_role, lower(TG_OP), TG_TABLE_NAME, v_entity, v_record, v_parent_type, v_parent_id, v_changes, v_summary);
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_row_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_shift_pay ON public.shift_pay;
CREATE TRIGGER trg_audit_shift_pay
    AFTER INSERT OR UPDATE OR DELETE ON public.shift_pay
    FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();
