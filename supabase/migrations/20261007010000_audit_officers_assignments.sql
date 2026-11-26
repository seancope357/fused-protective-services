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
-- The applied migrations are never edited. As 20260914120000 did, the function
-- is re-declared here in full from its newest body, with these changes only:
--   * `officers` maps to the entity type `officer`, `shift_assignments` to
--     `shift_assignment` (the vocabulary /portal/activity links by);
--   * an assignment's parent is its shift's job, so it lands on the job's
--     timeline, and its label is the officer's name;
--   * an officer's label is `full_name` (officers have no `name` column);
--   * an assignment insert/delete reads "Assigned/Removed <officer> ...".
--
-- RLS already exists on both tables (officers_staff_all / officers_self_read,
-- assignments_staff_all / assignments_officer_read / assignments_officer_clock)
-- and is unchanged here.
--
-- Additive and idempotent: replaces one function, (re)creates two triggers,
-- writes no rows, alters no column. The append-only audit_log policy is
-- untouched.
-- =============================================================================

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
        ELSE TG_TABLE_NAME END;

    IF TG_TABLE_NAME = 'settings' THEN
        v_record := '00000000-0000-4000-8000-00000000cafe';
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
