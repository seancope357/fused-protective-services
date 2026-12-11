-- =============================================================================
-- Telegram alert phones, connected from the portal (no chat ids to copy).
--
-- Why: owner pages (emergency lead, 2-hour unanswered, proposal accepted) go
-- over Telegram (SPEC-013). Until now each phone's chat id had to be found by
-- hand and pasted into a Vercel variable. Now an owner taps "Connect my phone"
-- in Portal → Settings; the portal stores a one-time code (hashed) and opens
-- the bot; when they press Start, the bot's webhook matches the code and
-- records the chat here. The env list TELEGRAM_ALERT_CHAT_IDS keeps working
-- and is merged with these rows.
--
--   alert_chats          staff read; an owner may mark one removed. Rows are
--                        created only by the server (service role) after a
--                        valid code, never by a browser.
--   telegram_link_codes  server only. No browser role can read or write it.
--
-- Additive and reversible.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.alert_chats (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    chat_id BIGINT NOT NULL UNIQUE,
    label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
    user_id UUID REFERENCES auth.users (id) ON DELETE SET NULL,
    connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    removed_at TIMESTAMPTZ,
    removed_by UUID
);

COMMENT ON TABLE public.alert_chats IS
    'Telegram chats that receive owner alerts. Connected via Portal → Settings; removed_at set means no longer paged.';

CREATE TABLE IF NOT EXISTS public.telegram_link_codes (
    code_hash TEXT PRIMARY KEY CHECK (code_hash ~ '^[0-9a-f]{64}$'),
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.telegram_link_codes IS
    'One-time "connect my phone" codes (sha256 only). Server-side only.';

-- The remover is recorded by the database, not taken from the client.
CREATE OR REPLACE FUNCTION public.alert_chats_stamp_removal()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.removed_at IS DISTINCT FROM OLD.removed_at THEN
        NEW.removed_by := auth.uid();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_alert_chats_stamp_removal ON public.alert_chats;
CREATE TRIGGER trg_alert_chats_stamp_removal
    BEFORE UPDATE ON public.alert_chats
    FOR EACH ROW EXECUTE FUNCTION public.alert_chats_stamp_removal();

DROP TRIGGER IF EXISTS trg_audit_alert_chats ON public.alert_chats;
CREATE TRIGGER trg_audit_alert_chats
    AFTER INSERT OR UPDATE OR DELETE ON public.alert_chats
    FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

ALTER TABLE public.alert_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_link_codes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.telegram_link_codes FROM PUBLIC, anon, authenticated;
REVOKE INSERT, DELETE, TRUNCATE ON public.alert_chats FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.alert_chats FROM anon;
GRANT SELECT ON public.alert_chats TO authenticated;
REVOKE UPDATE ON public.alert_chats FROM authenticated;
GRANT UPDATE (removed_at, removed_by) ON public.alert_chats TO authenticated;

DROP POLICY IF EXISTS "alert_chats_staff_read" ON public.alert_chats;
CREATE POLICY "alert_chats_staff_read" ON public.alert_chats
    FOR SELECT TO authenticated USING ((SELECT public.is_staff()));

DROP POLICY IF EXISTS "alert_chats_owner_remove" ON public.alert_chats;
CREATE POLICY "alert_chats_owner_remove" ON public.alert_chats
    FOR UPDATE TO authenticated
    USING ((SELECT public.current_role_name()) = 'owner' AND (SELECT public.is_staff()))
    WITH CHECK ((SELECT public.current_role_name()) = 'owner' AND (SELECT public.is_staff()));
