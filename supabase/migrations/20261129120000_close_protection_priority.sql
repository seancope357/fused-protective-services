-- =============================================================================
-- Close protection triages as `priority`, not `emergency`.
--
-- Why: Executive & VIP Close Protection (Level IV PPO) is a planned engagement.
-- Filing it as an emergency told every such client to call 911 first and paged
-- the owner "EMERGENCY — call this contact now" for an itinerary enquiry. The
-- old quote form also opened on this division, so an untouched form produced
-- an emergency. Decided by the project lead under Sean's delegation,
-- 2026-11-29.
--
-- Unchanged: Emergency Tactical Dispatch (and any division naming
-- "emergency") is an emergency; notes naming an urgent, immediate or threat
-- condition raise a lead to `priority`. The rule is mirrored in
-- src/data/intake.mjs (triagePriority), used by api/intake.mjs and serve.py.
--
-- Replaces the function body only; the trigger itself is untouched.
-- CREATE OR REPLACE resets function settings, so the empty search_path from
-- 20260908000000_harden_function_search_path is restated here.
-- Rerunnable. Existing rows keep the priority they were filed with.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.triage_client_quote_priority()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.service_division ILIKE '%Emergency%'
       OR NEW.service_division ILIKE '%Tactical Dispatch%' THEN
        NEW.priority = 'emergency';
    ELSIF NEW.service_division ILIKE '%Level IV PPO%'
       OR NEW.notes ILIKE '%urgent%'
       OR NEW.notes ILIKE '%threat%'
       OR NEW.notes ILIKE '%immediate%' THEN
        NEW.priority = 'priority';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql
SET search_path = '';
